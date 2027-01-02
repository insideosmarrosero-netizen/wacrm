import { describe, expect, it } from "vitest";
import {
  dayLabel,
  feedOrder,
  isLate,
  localToIso,
  monthGrid,
  monthRange,
  parsePost,
  postFiles,
  postProblem,
  postThumb,
  postTitle,
  scheduleProblem,
  toEcuadorLocal,
  type Post,
  type PostInput,
} from "./social-posts";

const post: PostInput = {
  format: "post",
  to_instagram: true,
  to_facebook: true,
  caption: "Saber a tiempo es lo justo.\nSube tu orden.",
  headline: "Saber a tiempo es lo justo.",
  media_path: null,
  media_paths: [],
  cover_path: null,
  custom_media: false,
  ai_generated: false,
  publish_at: "2027-01-15T15:00:00.000Z",
};
const errorOf = (patch: Record<string, unknown>) => {
  const r = parsePost({ ...post, ...patch }, "a1");
  return r.ok ? null : r.error;
};

describe("post validation", () => {
  it("accepts a complete post and drops unknown fields", () => {
    expect(parsePost({ ...post, status: "published", ig_media_id: "1" }, "a1")).toEqual({ ok: true, post });
  });

  it.each([
    [{ to_instagram: false, to_facebook: false }, /Instagram, Facebook/],
    [{ caption: " " }, /texto/],
    [{ caption: "a".repeat(2201) }, /2.200/],
    [{ caption: Array.from({ length: 31 }, (_, i) => `#salud${i}`).join(" ") }, /30 etiquetas/],
    [{ headline: "" }, /titular/],
    [{ publish_at: "" }, /día y la hora/],
    [{ format: "toString" }, /qué vas a publicar/],
    [{ media_path: "account-b2/x.jpg" }, /archivo/],
    [{ media_path: "account-a1/x.mp4" }, /formato/],
    [{ format: "reel", media_path: "account-a1/x.jpg" }, /formato/],
  ])("rejects %j", (patch, message) => {
    expect(errorOf(patch)).toMatch(message);
  });

  it("does not ask for what the format does not use", () => {
    const story = parsePost({ ...post, format: "story", caption: "se ignora" }, "a1");
    expect(story.ok && story.post.caption).toBe("");
    expect(errorOf({ format: "reel", headline: "" })).toBeNull();
    expect(errorOf({ headline: "", media_path: "account-a1/x.jpg", custom_media: true })).toBeNull();
  });

  it("takes the slides of a carousel in order, only from the account", () => {
    const slides = ["account-a1/2.jpg", "account-a1/1.jpg"];
    const r = parsePost({ ...post, format: "carousel", media_paths: slides, media_path: "account-a1/x.jpg" }, "a1");
    expect(r.ok && r.post).toMatchObject({ media_path: null, media_paths: slides, headline: "" });
    expect(r.ok && postFiles(r.post)).toEqual(slides);
    expect(errorOf({ format: "carousel", media_paths: ["account-b2/x.jpg"] })).toMatch(/no es válida/);
    expect(errorOf({ format: "carousel", media_paths: ["account-a1/x.mp4"] })).toMatch(/no es válida/);
    expect(errorOf({ format: "carousel", media_paths: Array(11).fill("account-a1/x.jpg") })).toMatch(/hasta 10/);
    expect(postFiles({ format: "carousel", media_path: null, media_paths: slides.slice(1) })).toEqual([]);
  });

  it("keeps the cover only for reels", () => {
    const cover_path = "account-a1/c.jpg";
    const reel = parsePost({ ...post, format: "reel", cover_path }, "a1");
    expect(reel.ok && reel.post.cover_path).toBe(cover_path);
    const photo = parsePost({ ...post, cover_path }, "a1");
    expect(photo.ok && photo.post.cover_path).toBeNull();
    expect(errorOf({ format: "reel", cover_path: "account-b2/c.jpg" })).toMatch(/portada/);
    expect(errorOf({ format: "reel", cover_path: "account-a1/c.mp4" })).toMatch(/portada/);
  });

  it("schedules only in the future", () => {
    expect(scheduleProblem(post, new Date("2027-01-15T14:59:00Z"))).toBeNull();
    expect(scheduleProblem(post, new Date("2027-01-15T15:00:00Z"))).toMatch(/aún no haya pasado/);
  });
});

describe("post calendar", () => {
  it("converts to and from Ecuador time across midnight", () => {
    expect(localToIso("2027-01-31", "22:30")).toBe("2027-02-01T03:30:00.000Z");
    expect(toEcuadorLocal("2027-02-01T03:30:00.000Z")).toBe("2027-01-31T22:30");
    expect(localToIso("2027-01-31", "")).toBeNull();
    expect(monthRange("2027-01")).toEqual({ from: "2027-01-01T05:00:00.000Z", to: "2027-02-01T05:00:00.000Z" });
  });

  it("starts the week on Monday", () => {
    const grid = monthGrid("2027-01");
    expect(grid.indexOf("2027-01-01")).toBe(4);
    expect(grid).toHaveLength(35);
    expect(monthGrid("2027-02").indexOf("2027-02-01")).toBe(0);
    expect(dayLabel("2027-01-12")).toBe("mar 12");
  });

  it("names posts and explains partial failures", () => {
    expect(postTitle(post)).toBe("Saber a tiempo es lo justo");
    expect(postTitle({ format: "reel", caption: "", headline: "" })).toBe("Reel");
    const failed = { ...post, ig_media_id: "1", ig_error: null, fb_post_id: null, fb_error: "no aceptó la imagen." } as Post;
    expect(postProblem(failed)).toBe("Ya salió en Instagram. Facebook: no aceptó la imagen.");
  });

  it("orders the profile newest first, without stories, and picks each image", () => {
    const at = (format: Post["format"], publish_at: string) => ({ format, publish_at });
    const list = [at("post", "2027-01-19T15:00:00Z"), at("story", "2027-01-20T15:00:00Z"), at("reel", "2027-01-27T15:00:00Z")];
    expect(feedOrder(list).map((p) => p.format)).toEqual(["reel", "post"]);
    const files = { media_path: "m", media_paths: ["a", "b"], cover_path: "c" };
    expect((["post", "carousel", "reel"] as const).map((format) => postThumb({ ...files, format }))).toEqual(["m", "a", "c"]);
    expect(postThumb({ format: "carousel", media_path: null, media_paths: [], cover_path: null })).toBeNull();
  });

  it("notices when the clock is not running", () => {
    const at = (min: number) => isLate({ status: "scheduled", publish_at: post.publish_at }, new Date(Date.parse(post.publish_at) + min * 60_000));
    expect([at(5), at(11)]).toEqual([false, true]);
  });
});
