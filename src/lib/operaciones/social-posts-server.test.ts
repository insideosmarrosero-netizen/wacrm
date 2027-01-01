import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = { posts: [] as Row[] };

/** Just enough of the query builder, plus the claim of migration 082. */
function query(rows: Row[]) {
  const filters: ((r: Row) => boolean)[] = [];
  let act: (r: Row[]) => Row[] = (r) => r;
  let single = false;
  const q = {
    select: () => q,
    insert: (row: Row) => {
      const made = { id: "new", ig_media_id: null, fb_post_id: null, ...row };
      rows.push(made);
      filters.push((r) => r === made);
      return q;
    },
    update: (patch: Row) => ((act = (hit) => hit.map((r) => Object.assign(r, patch))), q),
    delete: () => ((act = (hit) => (hit.forEach((r) => rows.splice(rows.indexOf(r), 1)), hit)), q),
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
    is: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
    in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
    single: () => ((single = true), q),
    then: (done: (r: unknown) => unknown) => {
      const hit = act(rows.filter((r) => filters.every((f) => f(r)))).map((r) => ({ ...r }));
      return Promise.resolve({ data: single ? hit[0] : hit, error: null }).then(done);
    },
  };
  return q;
}
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();
function claim() {
  const due = db.posts.find((r) => (r.status === "scheduled" && String(r.publish_at) <= iso()) || (r.status === "publishing" && String(r.locked_until) <= iso()));
  if (!due) return [];
  Object.assign(due, { status: "publishing", started_at: due.started_at ?? iso(), locked_until: iso(5 * 60_000) });
  return [{ ...due }];
}
vi.mock("@/lib/automations/admin-client", () => ({
  supabaseAdmin: () => ({
    from: () => query(db.posts),
    rpc: async () => ({ data: claim(), error: null }),
    storage: {
      from: () => ({
        getPublicUrl: (p: string) => ({ data: { publicUrl: `https://files.test/${p}` } }),
        download: async () => ({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null }),
      }),
    },
  }),
}));

import { deletePost, retryPost, runDueSocialPosts, savePost } from "./social-posts-server";
import type { PostInput } from "./social-posts";

const input: PostInput = {
  format: "post",
  to_instagram: true,
  to_facebook: true,
  caption: "Hola",
  headline: "Hola",
  media_path: "account-a1/1-imagen.jpg",
  media_paths: [],
  cover_path: null,
  custom_media: false,
  ai_generated: false,
  publish_at: "2027-01-10T15:00:00.000Z",
};
const row = (patch: Row = {}): Row => ({
  id: "p1",
  account_id: "a1",
  status: "scheduled",
  started_at: null,
  locked_until: null,
  ig_container_id: null,
  ig_media_id: null,
  ig_error: null,
  fb_attempted: false,
  fb_post_id: null,
  fb_error: null,
  fb_ai_labeled: false,
  fb_cover_set: false,
  fb_cover_error: null,
  ...input,
  ...patch,
});

let calls: { key: string; url: string; params: Record<string, string>; token: string }[];
/** Answers by "METHOD path"; a list is used up one by one, its last item repeating. */
let answers: Record<string, unknown>;
const HAPPY: Record<string, unknown> = {
  "GET 99999": { access_token: "page-token", instagram_business_account: { id: "ig1" } },
  "POST ig1/media": { id: "box1" },
  "GET box1": { status_code: "FINISHED" },
  "POST ig1/media_publish": { id: "igpost" },
  "POST 99999/photos": { id: "photo1", post_id: "fbpost" },
  "POST 99999/photo_stories": { success: true, post_id: "fbstory" },
  "POST 99999/video_reels": { success: true, video_id: "vid1" },
  "POST video-upload/vid1": { success: true },
};
const timeout = () => Object.assign(new Error("t"), { name: "TimeoutError" });
const count = (key: string) => calls.filter((c) => c.key === key).length;
const paramsOf = (key: string) => calls.find((c) => c.key === key)!.params;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-10T15:00:20Z") });
  // The pauses between checks are not worth waiting for.
  vi.stubGlobal("setTimeout", (fn: () => void) => queueMicrotask(fn));
  calls = [];
  answers = {};
  db.posts = [row()];
  vi.stubEnv("META_ADS_ACCESS_TOKEN", "secret");
  vi.stubEnv("META_ADS_PAGE_ID", "99999");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const path = u.pathname.replace(/\/v[\d.]+\//, "/").replace(/^\//, "");
    const key = `${init.method} ${path}`;
    calls.push({
      key,
      url,
      params: Object.fromEntries(init.body instanceof URLSearchParams ? init.body : u.searchParams),
      token: (init.headers as Record<string, string>).Authorization,
    });
    const planned = answers[key];
    const body = Array.isArray(planned) ? (planned.length > 1 ? planned.shift() : planned[0]) : (planned ?? HAPPY[key]);
    if (body instanceof Error) throw body;
    return { ok: !(body as Row)?.error, status: (body as Row)?.error ? 400 : 200, json: async () => body };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("publishing due posts", () => {
  it("publishes on both and does not repeat on the next tick", async () => {
    await runDueSocialPosts();
    expect(db.posts[0]).toMatchObject({ status: "published", ig_media_id: "igpost", fb_post_id: "fbpost" });
    expect(paramsOf("POST ig1/media")).toEqual({ image_url: "https://files.test/account-a1/1-imagen.jpg", caption: "Hola" });
    expect(paramsOf("POST ig1/media_publish")).toEqual({ creation_id: "box1" });
    expect(paramsOf("POST 99999/photos")).toMatchObject({ published: "true", caption: "Hola" });
    expect(calls.map((c) => c.token)).toEqual(["Bearer secret", ...calls.slice(1).map(() => "Bearer page-token")]);
    await runDueSocialPosts();
    expect(count("POST ig1/media_publish")).toBe(1);
  });

  it("leaves alone drafts and posts whose time has not come", async () => {
    db.posts = [row({ status: "draft" }), row({ id: "p2", publish_at: "2027-01-10T15:01:00.000Z" })];
    await runDueSocialPosts();
    expect(calls).toEqual([]);
  });

  it("publishes a story only after its photo is ready", async () => {
    db.posts = [row({ format: "story", caption: "" })];
    await runDueSocialPosts();
    expect(paramsOf("POST ig1/media")).toMatchObject({ media_type: "STORIES" });
    expect(paramsOf("POST 99999/photos")).toMatchObject({ published: "false" });
    expect(paramsOf("POST 99999/photo_stories")).toEqual({ photo_id: "photo1" });
    expect(db.posts[0]).toMatchObject({ status: "published", fb_post_id: "fbstory" });
  });

  describe("carousel", () => {
    const LINK = "https://sitio.test/diagnostico/?utm_source=redes&utm_campaign=wc-redes";
    beforeEach(() => {
      db.posts = [row({ format: "carousel", media_path: null, media_paths: ["account-a1/1.jpg", "account-a1/2.jpg"], caption: `Hola\n${LINK}` })];
      answers["POST ig1/media"] = [{ id: "s1" }, { id: "s2" }, { id: "box1" }];
      answers["GET s1"] = answers["GET s2"] = { status_code: "FINISHED" };
      answers["POST 99999/photos"] = [{ id: "f1" }, { id: "f2" }];
      answers["POST 99999/feed"] = { id: "fbcarousel" };
    });

    it("goes out as one post in each place, with the slides in order", async () => {
      await runDueSocialPosts();
      expect(db.posts[0]).toMatchObject({ status: "published", ig_media_id: "igpost", fb_post_id: "fbcarousel" });
      const ig = calls.filter((c) => c.key === "POST ig1/media").map((c) => c.params);
      expect(ig).toEqual([
        { image_url: "https://files.test/account-a1/1.jpg", is_carousel_item: "true" },
        { image_url: "https://files.test/account-a1/2.jpg", is_carousel_item: "true" },
        { media_type: "CAROUSEL", children: "s1,s2", caption: "Hola\nsitio.test/diagnostico" },
      ]);
      expect(calls.filter((c) => c.key === "POST 99999/photos").every((c) => c.params.published === "false")).toBe(true);
      expect(paramsOf("POST 99999/feed")).toEqual({
        message: `Hola\n${LINK}`,
        "attached_media[0]": '{"media_fbid":"f1"}',
        "attached_media[1]": '{"media_fbid":"f2"}',
      });
    });

    it("tries again later when a slide is still being processed", async () => {
      answers["GET s2"] = { status_code: "IN_PROGRESS" };
      await runDueSocialPosts();
      expect(db.posts[0]).toMatchObject({ status: "publishing", ig_container_id: null, fb_post_id: "fbcarousel" });
      answers["GET s2"] = { status_code: "FINISHED" };
      answers["POST ig1/media"] = [{ id: "s1" }, { id: "s2" }, { id: "box1" }];
      await runDueSocialPosts();
      expect(db.posts[0].status).toBe("published");
      expect(count("POST 99999/feed")).toBe(1);
    });

    it("does not publish anything when a slide cannot be uploaded", async () => {
      answers["POST 99999/photos"] = [{ id: "f1" }, { error: { code: 100 } }];
      await runDueSocialPosts();
      expect(count("POST 99999/feed")).toBe(0);
      expect(db.posts[0]).toMatchObject({ status: "error", ig_media_id: "igpost" });
    });
  });

  describe("AI label", () => {
    it("is declared to Instagram and added to the Facebook post once it is out", async () => {
      db.posts = [row({ ai_generated: true })];
      answers["POST fbpost"] = { success: true };
      await runDueSocialPosts();
      expect(db.posts[0]).toMatchObject({ status: "published", fb_ai_labeled: true });
      expect(paramsOf("POST ig1/media")).toMatchObject({ is_ai_generated: "true" });
      expect(paramsOf("POST 99999/photos")).not.toHaveProperty("is_ai_generated");
      expect(calls.find((c) => c.key === "POST fbpost")).toMatchObject({ url: expect.stringContaining("/v27.0/"), params: { is_ai_generated: "true" } });
    });

    it("goes on the group of a carousel, never on its slides", async () => {
      db.posts = [row({ format: "carousel", ai_generated: true, to_facebook: false, media_path: null, media_paths: ["account-a1/1.jpg", "account-a1/2.jpg"] })];
      answers["POST ig1/media"] = [{ id: "s1" }, { id: "s2" }, { id: "box1" }];
      answers["GET s1"] = answers["GET s2"] = { status_code: "FINISHED" };
      await runDueSocialPosts();
      expect(calls.filter((c) => c.key === "POST ig1/media").map((c) => c.params.is_ai_generated)).toEqual([undefined, undefined, "true"]);
    });

    it("goes with a reel when it is published", async () => {
      db.posts = [row({ format: "reel", ai_generated: true, media_path: "account-a1/reel.mp4" })];
      await runDueSocialPosts();
      expect(db.posts[0].status).toBe("published");
      expect(calls.filter((c) => c.key === "POST 99999/video_reels").map((c) => c.params.is_ai_generated)).toEqual([undefined, "true"]);
    });

    it("can be retried without publishing again", async () => {
      db.posts = [row({ ai_generated: true })];
      answers["POST fbpost"] = { error: { code: 100 } };
      await runDueSocialPosts();
      expect(db.posts[0]).toMatchObject({ status: "error", fb_post_id: "fbpost", fb_error: expect.stringContaining("sin la etiqueta de IA") });
      answers["POST fbpost"] = { success: true };
      await retryPost("a1", "p1");
      await runDueSocialPosts();
      expect(db.posts[0]).toMatchObject({ status: "published", fb_ai_labeled: true, fb_error: null });
      expect(count("POST 99999/photos")).toBe(1);
      expect(count("POST ig1/media_publish")).toBe(1);
    });
  });

  it("waits for a reel that Instagram is still processing, without repeating Facebook", async () => {
    db.posts = [row({ format: "reel", media_path: "account-a1/reel.mp4" })];
    answers["GET box1"] = { status_code: "IN_PROGRESS" };
    await runDueSocialPosts();
    expect(db.posts[0]).toMatchObject({ status: "publishing", fb_post_id: "vid1", ig_container_id: "box1" });
    expect(calls.find((c) => c.key === "POST video-upload/vid1")?.token).toBe("OAuth page-token");
    answers["GET box1"] = { status_code: "FINISHED" };
    await runDueSocialPosts();
    expect(db.posts[0].status).toBe("published");
    expect([count("POST ig1/media"), count("POST 99999/video_reels")]).toEqual([1, 2]);
  });

  describe("reel cover", () => {
    beforeEach(() => {
      db.posts = [row({ format: "reel", media_path: "account-a1/reel.mp4", cover_path: "account-a1/portada.jpg" })];
    });

    it("goes apart from the video in both places", async () => {
      answers["POST vid1/thumbnails"] = { success: true };
      await runDueSocialPosts();
      expect(paramsOf("POST ig1/media")).toMatchObject({ video_url: "https://files.test/account-a1/reel.mp4", cover_url: "https://files.test/account-a1/portada.jpg" });
      expect(db.posts[0]).toMatchObject({ status: "published", fb_cover_set: true, fb_cover_error: null });
      expect(count("POST vid1/thumbnails")).toBe(1);
    });

    it("is tried again while Facebook processes the reel, without publishing twice", async () => {
      answers["POST vid1/thumbnails"] = { error: { code: 100 } };
      await runDueSocialPosts();
      expect(db.posts[0]).toMatchObject({ status: "publishing", fb_post_id: "vid1", ig_media_id: "igpost" });
      answers["POST vid1/thumbnails"] = { success: true };
      await runDueSocialPosts();
      expect(db.posts[0]).toMatchObject({ status: "published", fb_cover_set: true });
      expect([count("POST 99999/video_reels"), count("POST ig1/media_publish")]).toEqual([2, 1]);
    });

    it("never turns a published reel into a failed one", async () => {
      answers["POST vid1/thumbnails"] = { error: { code: 200 } };
      await runDueSocialPosts();
      db.posts[0].started_at = iso(-6 * 60_000);
      await runDueSocialPosts();
      expect(db.posts[0]).toMatchObject({ status: "published", fb_error: null, fb_cover_error: expect.stringContaining("pages_manage_engagement") });
    });
  });

  it("recognises a post that went out although the answer was lost", async () => {
    answers["POST ig1/media_publish"] = timeout();
    answers["GET box1"] = [{ status_code: "FINISHED" }, { status_code: "PUBLISHED" }];
    await runDueSocialPosts();
    expect(db.posts[0].status).toBe("publishing");
    await runDueSocialPosts();
    expect(db.posts[0].status).toBe("published");
    expect(count("POST ig1/media_publish")).toBe(1);
  });

  it("never repeats a Facebook post on its own when the answer is lost", async () => {
    answers["POST 99999/photos"] = timeout();
    await runDueSocialPosts();
    await runDueSocialPosts();
    expect(count("POST 99999/photos")).toBe(1);
    expect(db.posts[0]).toMatchObject({ status: "error", ig_media_id: "igpost", fb_error: expect.stringContaining("Revisa la página") });
  });

  it("does not repeat Facebook after the server was cut off mid-post", async () => {
    db.posts = [row({ status: "publishing", started_at: iso(-6 * 60_000), locked_until: iso(-1000), fb_attempted: true })];
    await runDueSocialPosts();
    expect(count("POST 99999/photos")).toBe(0);
    expect(db.posts[0].fb_error).toMatch(/Revisa la página/);
  });

  it("retries only the place that failed", async () => {
    answers["POST 99999/photos"] = { error: { code: 100 } };
    await runDueSocialPosts();
    expect(db.posts[0]).toMatchObject({ status: "error", ig_media_id: "igpost" });
    answers = {};
    expect(await retryPost("a1", "p1")).toEqual({ ok: true });
    await runDueSocialPosts();
    expect(db.posts[0]).toMatchObject({ status: "published", fb_post_id: "fbpost", fb_error: null });
    expect(count("POST ig1/media_publish")).toBe(1);
  });

  it("keeps trying while Meta is busy, then gives up", async () => {
    answers["GET 99999"] = { error: { code: 4 } };
    await runDueSocialPosts();
    expect(db.posts[0].status).toBe("publishing");
    db.posts[0].started_at = iso(-31 * 60_000);
    await runDueSocialPosts();
    expect(db.posts[0]).toMatchObject({ status: "error", ig_error: expect.stringContaining("limitó") });
  });

  it("does not publish hours late after an outage", async () => {
    db.posts = [row({ publish_at: "2027-01-10T12:00:00.000Z" })];
    await runDueSocialPosts();
    expect(calls).toEqual([]);
    expect(db.posts[0]).toMatchObject({ status: "error", ig_error: expect.stringContaining("no estuvo disponible") });
  });

  it("fails a file from another account", async () => {
    db.posts = [row({ media_path: "account-b2/x.jpg" })];
    await runDueSocialPosts();
    expect(calls).toEqual([]);
    expect(db.posts[0].status).toBe("error");
  });
});

describe("saving posts", () => {
  const future = { ...input, publish_at: "2027-01-12T15:00:00.000Z" };
  const save = (patch: Partial<PostInput> = {}, schedule = true, id?: string) =>
    savePost({ accountId: "a1", userId: "u1", post: { ...future, ...patch }, schedule, id });

  it("saves drafts without asking Meta, and schedules only when it is connected", async () => {
    db.posts = [];
    expect(await save({ media_path: null }, false)).toEqual({ ok: true, id: "new" });
    expect(calls).toEqual([]);
    expect(await save({}, true, "new")).toMatchObject({ ok: true });
    expect(db.posts).toMatchObject([{ status: "scheduled" }]);
    answers["GET 99999"] = { access_token: "x" };
    expect(await save()).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("Instagram") });
    expect(await save({ to_instagram: false })).toMatchObject({ ok: true });
    vi.stubEnv("META_ADS_PAGE_ID", "");
    expect(await save()).toMatchObject({ ok: false, status: 503 });
  });

  it("asks for the file and a future time", async () => {
    expect(await save({ format: "reel", media_path: null })).toMatchObject({ ok: false, error: "Elige el video del reel." });
    expect(await save({ format: "carousel", media_paths: ["account-a1/1.jpg"] })).toMatchObject({ ok: false, error: expect.stringContaining("al menos 2") });
    expect(await save({ publish_at: "2027-01-10T14:00:00.000Z" })).toMatchObject({ ok: false, status: 400 });
  });

  it("protects what already went out and other accounts", async () => {
    db.posts = [row({ status: "error", ig_media_id: "igpost" })];
    expect(await save({}, false, "p1")).toMatchObject({ ok: false, status: 409 });
    expect(await deletePost("b2", "p1")).toMatchObject({ ok: false });
    db.posts[0].status = "publishing";
    expect(await deletePost("a1", "p1")).toMatchObject({ ok: false });
    expect(await retryPost("a1", "p1")).toMatchObject({ ok: false });
    expect(db.posts).toHaveLength(1);
  });
});
