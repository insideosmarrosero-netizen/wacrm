import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = { plans: [] as Row[], log: [] as Row[], image: new Uint8Array([0xff, 0xd8, 1]) };

/** Just enough of the query builder for the plan queries. */
function query(rows: Row[]) {
  const filters: ((r: Row) => boolean)[] = [];
  let act: (r: Row[]) => Row[] = (r) => r;
  let single = false;
  const q = {
    select: () => q,
    insert: (row: Row) => {
      rows.push({ id: "new", status: "draft", ...row });
      filters.push((r) => r === rows.at(-1));
      return q;
    },
    update: (patch: Row) => {
      act = (hit) => hit.map((r) => Object.assign(r, patch));
      return q;
    },
    delete: () => {
      act = (hit) => {
        hit.forEach((r) => rows.splice(rows.indexOf(r), 1));
        return hit;
      };
      return q;
    },
    eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
    in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
    lt: (k: string, v: string) => (filters.push((r) => String(r[k]) < v), q),
    single: () => ((single = true), q),
    maybeSingle: () => ((single = true), q),
    then: (done: (r: unknown) => unknown) => {
      const hit = act(rows.filter((r) => filters.every((f) => f(r)))).map((r) => ({ ...r }));
      return Promise.resolve({ data: single ? (hit[0] ?? null) : hit, error: null }).then(done);
    },
  };
  return q;
}
vi.mock("@/lib/automations/admin-client", () => ({
  supabaseAdmin: () => ({
    from: (t: string) => query(t === "meta_ads_plans" ? db.plans : db.log),
    storage: { from: () => ({ download: async () => ({ data: new Blob([db.image as BlobPart]), error: null }) }) },
  }),
}));

import { deletePlan, savePlan, sendPlan } from "./meta-ads-plans-server";
import type { PlanInput } from "./meta-ads-plan";

const input: PlanInput = {
  objective: "whatsapp",
  service: "laboratorio",
  headline: "Saber a tiempo es lo justo.",
  body: "Sube tu orden.",
  image_path: "account-a1/1-anuncio.jpg",
  custom_image: false,
  daily_budget_cents: 550,
  total_cap_cents: null,
  variant: "",
  starts_on: "2027-01-18",
  ends_on: "2027-01-31",
  city: "Cuenca",
  radius_km: 17,
  age_min: 25,
  age_max: 65,
};
const row = (patch: Row = {}): Row => ({ id: "p1", account_id: "a1", name: "Laboratorio · Mensajes", status: "draft", meta_campaign_id: null, updated_at: "2027-01-10T14:00:00.000Z", ...input, ...patch });
const req = { accountId: "a1", userId: "u1", id: "p1" };

type Call = { method: string; path: string; params: Record<string, string> };
let calls: Call[];
/** Answers by "METHOD path"; anything not listed gets the happy answer. */
let answers: Record<string, unknown>;
const HAPPY: Record<string, unknown> = {
  "GET act_123456": { currency: "USD" },
  "POST act_123456/campaigns": { id: "c1" },
  "POST act_123456/adsets": { id: "s1" },
  "POST act_123456/adimages": { images: { bytes: { hash: "h1" } } },
  "POST act_123456/adcreatives": { id: "cr1" },
  "POST act_123456/ads": { id: "ad1" },
  "DELETE c1": { success: true },
};
const did = () => calls.map((c) => `${c.method} ${c.path}`);
const sent = (path: string) => calls.find((c) => c.method === "POST" && c.path === `act_123456/${path}`)!.params;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-10T15:00:00Z") });
  calls = [];
  answers = {};
  db.plans = [row()];
  db.log = [];
  db.image = new Uint8Array([0xff, 0xd8, 1]);
  vi.stubEnv("META_ADS_ACCOUNT_ID", "123456");
  vi.stubEnv("META_ADS_ACCESS_TOKEN", "secret");
  vi.stubEnv("META_ADS_PAGE_ID", "99999");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/v[\d.]+\//, "");
    const params = Object.fromEntries((init.body as URLSearchParams) ?? u.searchParams);
    calls.push({ method: init.method!, path, params });
    const key = `${init.method} ${path}`;
    const body = answers[key] ?? HAPPY[key];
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

describe("sending a plan to Meta", () => {
  it("creates the campaign paused and keeps Meta's ids", async () => {
    expect(await sendPlan(req)).toEqual({ ok: true, name: "Laboratorio · Mensajes" });
    expect(sent("campaigns")).toMatchObject({ status: "PAUSED", objective: "OUTCOME_ENGAGEMENT", special_ad_categories: "[]" });
    expect(sent("campaigns")).not.toHaveProperty("spend_cap");
    const adset = sent("adsets");
    expect(adset).toMatchObject({
      campaign_id: "c1",
      daily_budget: "550",
      optimization_goal: "CONVERSATIONS",
      destination_type: "WHATSAPP",
      start_time: "2027-01-18T00:00:00-0500",
      end_time: "2027-02-01T00:00:00-0500",
    });
    expect(JSON.parse(adset.promoted_object)).toEqual({ page_id: "99999" });
    expect(JSON.parse(adset.targeting)).toMatchObject({
      age_min: 25,
      age_max: 65,
      geo_locations: { custom_locations: [{ latitude: -2.9006, longitude: -79.0045, radius: 17, distance_unit: "kilometer" }] },
      targeting_automation: { advantage_audience: 0 },
    });
    expect(sent("adimages").bytes).toBe(Buffer.from([0xff, 0xd8, 1]).toString("base64"));
    expect(JSON.parse(sent("adcreatives").object_story_spec).link_data).toMatchObject({ image_hash: "h1", name: input.headline, message: input.body });
    expect(db.plans[0]).toMatchObject({ status: "sent", meta_campaign_id: "c1", meta_adset_id: "s1", meta_creative_id: "cr1", meta_ad_id: "ad1", error: null });
    expect(db.log).toHaveLength(1);
  });

  it("caps the total spend and sends Workcare ads to its assessment, in every city", async () => {
    const link = "https://saluddignaecuador.com/empresas/diagnostico/?utm_source=meta&utm_medium=anuncio&utm_campaign=wc-anuncios";
    db.plans = [row({ objective: "web", service: "workcare", variant: "A", total_cap_cents: 15_000, city: "Cuenca, Azogues, Machala y Loja" })];
    expect(await sendPlan(req)).toMatchObject({ ok: true });
    expect(sent("campaigns")).toMatchObject({ name: "Workcare · Visitas · A", spend_cap: "15000", status: "PAUSED" });
    expect(JSON.parse(sent("adsets").targeting).geo_locations.custom_locations).toHaveLength(4);
    expect(JSON.parse(sent("adcreatives").object_story_spec).link_data).toMatchObject({ link, call_to_action: { type: "LEARN_MORE", value: { link } } });
  });

  it("does not create two campaigns when it is sent twice", async () => {
    const both = await Promise.all([sendPlan(req), sendPlan(req)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await sendPlan(req)).toMatchObject({ ok: false, status: 409, error: "Esta campaña ya está en Meta." });
    expect(did().filter((c) => c === "POST act_123456/campaigns")).toHaveLength(1);
  });

  it("removes the unfinished campaign when a later step fails, and can be retried", async () => {
    answers["POST act_123456/adsets"] = { error: { code: 100, error_user_msg: "El presupuesto es muy bajo." } };
    expect(await sendPlan(req)).toMatchObject({ ok: false, error: "Meta no aceptó la solicitud (código 100): El presupuesto es muy bajo." });
    expect(did().at(-1)).toBe("DELETE c1");
    expect(db.plans[0]).toMatchObject({ status: "error", meta_campaign_id: null });
    answers = {};
    expect(await sendPlan(req)).toMatchObject({ ok: true });
  });

  it("remembers a campaign it could not remove and cleans it up next time", async () => {
    answers["POST act_123456/ads"] = { error: { code: 100 } };
    answers["DELETE c1"] = { error: { code: 2 } };
    expect(await sendPlan(req)).toMatchObject({ ok: false, error: expect.stringContaining("sin terminar, en pausa") });
    expect(db.plans[0]).toMatchObject({ status: "error", meta_campaign_id: "c1" });
    calls = [];
    answers = { "GET c1/ads": { data: [] }, "POST act_123456/campaigns": { id: "c2" } };
    expect(await sendPlan(req)).toMatchObject({ ok: true });
    expect(did().slice(1, 4)).toEqual(["GET c1/ads", "DELETE c1", "POST act_123456/campaigns"]);
    expect(db.plans[0]).toMatchObject({ status: "sent", meta_campaign_id: "c2" });
  });

  it("adopts a finished campaign when the send was cut off before saving it", async () => {
    db.plans = [row({ status: "sending", meta_campaign_id: "c1", updated_at: "2027-01-10T14:55:00.000Z" })];
    expect(await sendPlan(req)).toMatchObject({ ok: false, status: 409 });
    db.plans[0].updated_at = "2027-01-10T14:40:00.000Z";
    answers["GET c1/ads"] = { data: [{ id: "ad1" }] };
    expect(await sendPlan(req)).toMatchObject({ ok: true });
    expect(did().some((c) => c.startsWith("POST"))).toBe(false);
    expect(db.plans[0]).toMatchObject({ status: "sent", meta_ad_id: "ad1" });
  });

  it("warns about a possible duplicate when Meta never answered", async () => {
    answers["POST act_123456/campaigns"] = Object.assign(new Error("t"), { name: "TimeoutError" });
    expect(await sendPlan(req)).toMatchObject({ ok: false, status: 504, error: expect.stringContaining("revisa en Administrar") });
  });

  it.each([
    ["an account in another currency", () => void (answers["GET act_123456"] = { currency: "COP" }), /no está en dólares/],
    ["a missing Facebook Page", () => void vi.stubEnv("META_ADS_PAGE_ID", ""), /página de Facebook/],
    ["a past start date", () => void (db.plans[0].starts_on = "2027-01-09"), /ya pasó/],
    ["a file that is not a JPEG", () => void (db.image = new Uint8Array([1, 2, 3])), /imagen/],
    ["another account's image", () => void (db.plans[0].image_path = "account-b2/x.jpg"), /imagen/],
  ])("creates nothing with %s", async (_name, setUp, message) => {
    setUp();
    const r = await sendPlan(req);
    expect(!r.ok && r.error).toMatch(message);
    expect(did().some((c) => c.startsWith("POST"))).toBe(false);
    expect(db.plans[0].status).toBe("error");
  });

  it("does not reach another account's plan", async () => {
    expect(await sendPlan({ ...req, accountId: "b2" })).toMatchObject({ ok: false, status: 404 });
    expect(calls).toEqual([]);
  });
});

describe("saving and deleting plans", () => {
  it("creates a draft and edits it, but not once it was sent", async () => {
    db.plans = [];
    const r = await savePlan({ accountId: "a1", userId: "u1", plan: input });
    expect(r).toEqual({ ok: true, id: "new" });
    expect(await savePlan({ accountId: "a1", userId: "u1", plan: { ...input, objective: "web" }, id: "new" })).toMatchObject({ ok: true });
    expect(db.plans[0]).toMatchObject({ name: "Laboratorio · Visitas", created_by: "u1" });
    db.plans[0].status = "sent";
    expect(await savePlan({ accountId: "a1", userId: "u1", plan: input, id: "new" })).toMatchObject({ ok: false, status: 409 });
  });

  it("keeps a plan whose campaign is still in Meta", async () => {
    db.plans = [row({ status: "sent", meta_campaign_id: "c1" })];
    answers["GET act_123456/campaigns"] = { data: [{ id: "c1", name: "x", effective_status: "PAUSED" }] };
    expect(await deletePlan("a1", "p1")).toMatchObject({ ok: false, status: 409 });
    answers["GET act_123456/campaigns"] = { data: [] };
    expect(await deletePlan("a1", "p1")).toEqual({ ok: true });
    expect(db.plans).toEqual([]);
    expect(did().some((c) => c.startsWith("DELETE"))).toBe(false);
  });
});
