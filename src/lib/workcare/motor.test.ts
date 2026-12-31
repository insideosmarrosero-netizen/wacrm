import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, missing: false, mail: vi.fn(), text: vi.fn(), template: vi.fn() }));

const UNIQUE: Record<string, string[]> = { workcare_messages: ["account_id", "dedupe_key"], workcare_leads: ["account_id", "contact_id"], tags: ["account_id", "name"] };
const DEFAULTS: Record<string, Row> = { workcare_messages: { status: "enviando", detail: null }, workcare_leads: { stopped_at: null, stop_reason: null } };
let next = 0;

/** The query-builder calls the engine makes, over arrays, with the unique keys of migration 086. */
function from(name: string) {
  const rows = (h.tables[name] ??= []);
  const filters: ((r: Row) => boolean)[] = [];
  let op = "select";
  let payload: Row[] = [];
  let sort: [string, boolean] | null = null;
  let max = Infinity;
  const run = () => {
    if (h.missing && name.startsWith("workcare_")) return { data: null, error: { code: "PGRST205", message: "missing" }, count: null };
    const hit = rows.filter((r) => filters.every((f) => f(r)));
    if (op === "insert") {
      const key = UNIQUE[name];
      if (key && payload.some((p) => rows.some((r) => key.every((k) => r[k] === p[k])))) return { data: null, error: { code: "23505", message: "dup" }, count: null };
      const now = new Date().toISOString();
      const added: Row[] = payload.map((p) => ({ id: `${name}-${++next}`, created_at: now, started_at: now, ...DEFAULTS[name], ...p }));
      rows.push(...added);
      return { data: added, error: null, count: null };
    }
    if (op === "update") hit.forEach((r) => Object.assign(r, payload[0]));
    if (sort) hit.sort((a, b) => String(a[sort![0]]).localeCompare(String(b[sort![0]])) * (sort![1] ? 1 : -1));
    return { data: hit.slice(0, max).map((r) => ({ ...r })), error: null, count: hit.length };
  };
  const one = async () => { const r = run(); return { ...r, data: r.data?.[0] ?? null }; };
  const q = {
    select: () => q,
    insert: (p: Row | Row[]) => { op = "insert"; payload = [p].flat(); return q; },
    upsert: (p: Row | Row[]) => { op = "insert"; payload = [p].flat(); return q; },
    update: (p: Row) => { op = "update"; payload = [p]; return q; },
    eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
    is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q; },
    in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return q; },
    gte: (k: string, v: string) => { filters.push((r) => Date.parse(String(r[k])) >= Date.parse(v)); return q; },
    order: (k: string, o?: { ascending?: boolean }) => { sort = [k, o?.ascending !== false]; return q; },
    limit: (n: number) => { max = n; return q; },
    single: one,
    maybeSingle: one,
    then: (ok: (r: unknown) => unknown) => Promise.resolve(run()).then(ok),
  };
  return q;
}

vi.mock("@/lib/automations/admin-client", () => ({ supabaseAdmin: () => ({ from }) }));
vi.mock("@/lib/operaciones/prospectos-marca", async (original) => {
  const m = await original<typeof import("@/lib/operaciones/prospectos-marca")>();
  return { ...m, PROSPECT_BRAND: m.PROSPECT_BRANDS.saluddigna };
});
vi.mock("@/lib/api/v1/contacts", () => ({ resolveAuditUserId: async () => "u1" }));
vi.mock("@/lib/automations/meta-send", () => ({ engineSendText: h.text }));
vi.mock("@/lib/whatsapp/send-message", () => ({ sendMessageToConversation: h.template }));
vi.mock("@/lib/whatsapp/resolve-conversation", () => ({ resolveConversationByPhone: async () => ({ conversationId: "v1", contactId: "c1" }) }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: h.mail }) } }));

import { optOutByToken } from "./baja";
import { REPLIES } from "./mensajes";
import { handleWorkcareInbound, runWorkcare } from "./motor";

// Monday, 11 January 2027, 10:00 in Cuenca.
const MONDAY = Date.parse("2027-01-11T15:00:00Z");
const DAY = 86_400_000;
const at = (days: number, minutes = 0) => vi.setSystemTime(MONDAY + days * DAY + minutes * 60_000);
const tick = () => runWorkcare(new Date(), { tick: true });
const write = (text: string) => {
  h.tables.conversations[0].last_inbound_at = new Date().toISOString();
  return handleWorkcareInbound({ accountId: "a1", userId: "u1", contactId: "c1", conversationId: "v1", text });
};
const subjects = () => h.mail.mock.calls.map((c) => c[0].subject as string);
const texts = () => h.text.mock.calls.map((c) => c[0].text as string);
const allow = (kind: string, granted = true, source = "sitio") =>
  h.tables.workcare_permissions.push({ id: `p${++next}`, account_id: "a1", contact_id: "c1", email: "ana@example.com", phone: "593999999999", kind, granted, source, created_at: new Date().toISOString() });
const finishCheck = (o: Row = {}) => {
  allow("informe");
  h.tables.company_diagnostics.push({ id: `d${++next}`, account_id: "a1", contact_id: "c1", prospect_id: "p1", code: "c".repeat(32), company: "Prueba S.A.", contact_name: "Ana Prueba", email: "ana@example.com", phone: "+593999999999", level: "camino", points: [{ area: "Salud", name: "Médico", answer: "no", step: "" }], created_at: new Date().toISOString(), ...o });
};
const settings = (o: Row) => Object.assign(h.tables.workcare_settings[0], o);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(0);
  vi.stubEnv("SMTP_USER", "envios@example.com");
  vi.stubEnv("SMTP_PASS", "x");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://crm.test");
  h.missing = false;
  h.mail.mockReset().mockResolvedValue({});
  h.text.mockReset().mockResolvedValue({});
  h.template.mockReset().mockResolvedValue({});
  h.tables = {
    workcare_settings: [{ account_id: "a1", mode: "activo", active_since: new Date(MONDAY - 60_000).toISOString(), test_email: null, test_phone: null, last_tick: null }],
    workcare_leads: [], workcare_messages: [], workcare_permissions: [], company_diagnostics: [], tags: [], contact_tags: [], notifications: [], message_templates: [],
    contacts: [{ id: "c1", account_id: "a1", name: "Ana Prueba", email: null, phone: "+593999999999", company: null }],
    conversations: [{ id: "v1", account_id: "a1", contact_id: "c1", last_inbound_at: null, assigned_agent_id: null }],
    prospects: [{ id: "p1", account_id: "a1", status: "interesado" }],
    profiles: [{ user_id: "u1", account_id: "a1" }],
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("off", () => {
  it.each(["apagado", "sin fila", "sin tablas"])("sends nothing: %s", async (how) => {
    if (how === "apagado") settings({ mode: "apagado" });
    if (how === "sin fila") h.tables.workcare_settings = [];
    if (how === "sin tablas") h.missing = true;
    finishCheck();
    expect(await write("Hola, información de Workcare")).toBe(false);
    await tick();
    at(3);
    await tick();
    expect(h.mail).not.toHaveBeenCalled();
    expect(h.text).not.toHaveBeenCalled();
    expect(h.template).not.toHaveBeenCalled();
  });
  it("still keeps an opt-out, and tags it for the broadcasts", async () => {
    settings({ mode: "apagado" });
    expect(await write("BAJA")).toBe(false);
    expect(h.text).not.toHaveBeenCalled();
    expect(h.tables.workcare_permissions.map((p) => [p.kind, p.granted])).toEqual([["informe", false], ["informacion", false]]);
    expect(h.tables.tags[0].name).toBe("No contactar");
    expect(h.tables.contact_tags).toHaveLength(1);
  });
});

describe("whoever writes by WhatsApp", () => {
  it("gets the site, then the e-mail, then one invitation two business days later", async () => {
    expect(await write("Hola")).toBe(false);
    expect(await write("Quiero información de Workcare")).toBe(true);
    expect(texts()).toEqual([REPLIES.primer_contacto]);
    expect(await write("Ana, Prueba, ana@example.com")).toBe(true);
    expect(subjects()).toEqual(["Gracias por escribir a Workcare, Ana"]);
    expect(texts()[1]).toBe(REPLIES.permiso);
    expect(await write("SÍ")).toBe(true);
    at(1, 30);
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(1);
    at(2, 30);
    await tick();
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(2);
    expect(h.mail.mock.calls[1][0].headers["List-Unsubscribe"]).toMatch(/^<https:\/\/crm\.test\/api\/baja\/[a-f0-9]{48}>$/);
    at(20);
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(2);
  });
  it.each(["NO", null])("is not invited without a yes (%s)", async (answer) => {
    await write("Workcare");
    await write("ana@example.com");
    if (answer) await write(answer);
    at(3);
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(1);
  });
  it("leaves a yes that answers something else to the team", async () => {
    await write("Workcare");
    expect(await write("Sí")).toBe(false);
    expect(h.tables.workcare_permissions).toEqual([]);
  });
  it("leaves prices to the person who already has the conversation", async () => {
    await write("Workcare");
    h.tables.conversations[0].assigned_agent_id = "u1";
    expect(await write("¿Cuánto cuesta?")).toBe(false);
    h.tables.conversations[0].assigned_agent_id = null;
    expect(await write("¿Cuánto cuesta?")).toBe(true);
  });
  it("does not answer a question of a patient", async () => {
    expect(await write("¿Cuánto cuesta una ecografía?")).toBe(false);
    expect(h.tables.workcare_leads).toEqual([]);
  });
});

describe("whoever finishes the check", () => {
  it("gets the result once, one proposal, and then the team a call notice", async () => {
    finishCheck();
    await Promise.all([tick(), tick()]);
    await tick();
    expect(subjects()).toEqual(["El diagnóstico de Prueba S.A. está listo"]);
    at(2, 30);
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(1);
    at(3, 30);
    await tick();
    await tick();
    expect(subjects()[1]).toBe("Ana, ¿vemos juntos el resultado?");
    // Thursday plus two business days is Monday.
    at(6, 60);
    await tick();
    expect(h.tables.notifications).toHaveLength(0);
    at(7, 60);
    await tick();
    await tick();
    expect(h.tables.notifications).toHaveLength(1);
    expect(h.tables.notifications[0].title).toBe("Llamar a Prueba S.A.");
    expect(h.mail).toHaveBeenCalledTimes(2);
  });
  it("gets no template until Meta approves it", async () => {
    finishCheck();
    await tick();
    expect(h.template).not.toHaveBeenCalled();
    expect(h.tables.workcare_messages.find((m) => m.channel === "whatsapp")!.status).toBe("omitido");
  });
  it("gets the approved template with the code of the result", async () => {
    h.tables.message_templates.push({ account_id: "a1", name: "workcare_diagnostico_resultado", language: "es", status: "APPROVED" });
    finishCheck();
    await tick();
    expect(h.template.mock.calls[0][2]).toMatchObject({ templateName: "workcare_diagnostico_resultado", templateMessageParams: { body: ["Ana", "Prueba S.A."], buttonParams: { 0: "c".repeat(32) } } });
  });
  it.each([
    ["answers", () => { h.tables.conversations[0].last_inbound_at = new Date().toISOString(); }],
    ["is discarded by the team", () => { h.tables.prospects[0].status = "descartado"; }],
    ["is stopped", () => { h.tables.workcare_leads[0].stopped_at = new Date().toISOString(); }],
  ])("is left alone after it %s", async (_, change) => {
    finishCheck();
    await tick();
    at(1);
    change();
    at(4);
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(1);
  });
  it("tries the failed e-mail no more than once, and says why", async () => {
    h.mail.mockRejectedValue(new Error("buzón lleno"));
    finishCheck();
    await tick();
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(1);
    expect(h.tables.workcare_messages.find((m) => m.channel === "correo")).toMatchObject({ status: "error", detail: "buzón lleno" });
  });
  it("cannot use the website to flood one address", async () => {
    for (let i = 0; i < 6; i++) finishCheck();
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(3);
  });
  it("is not written to about a check from before it was switched on", async () => {
    finishCheck({ created_at: new Date(MONDAY - DAY).toISOString() });
    await tick();
    expect(h.mail).not.toHaveBeenCalled();
  });
  it("starts again with a new check after the journey ended", async () => {
    finishCheck();
    await tick();
    await write("Ahora no");
    at(1);
    finishCheck();
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(2);
  });
  it("writes the proposal only in office hours", async () => {
    finishCheck();
    await tick();
    at(5, 0);
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(1);
  });
});

describe("opt-out", () => {
  it("by WhatsApp stops everything, also after a new check on the website", async () => {
    finishCheck();
    await tick();
    expect(await write("baja")).toBe(true);
    expect(texts()).toEqual([REPLIES.baja]);
    at(1);
    finishCheck();
    await tick();
    expect(h.tables.workcare_leads[0].stop_reason).toBe("Pidió no recibir mensajes");
    at(5, 0);
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(1);
  });
  it("by the link counts for the address of the check too", async () => {
    finishCheck({ email: "otra@example.com" });
    await tick();
    const token = h.tables.workcare_leads[0].token as string;
    expect(await optOutByToken({ from } as never, token)).toBe(true);
    expect(await optOutByToken({ from } as never, "x")).toBe(false);
    expect(await optOutByToken({ from } as never, "0".repeat(48))).toBe(false);
    expect(h.tables.workcare_permissions.filter((p) => !p.granted).map((p) => p.email)).toContain("otra@example.com");
    at(4);
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(1);
  });
});

describe("test mode", () => {
  it("writes only to the addresses of the settings, a minute per day", async () => {
    settings({ mode: "prueba", test_email: "otra@example.com" });
    finishCheck();
    await tick();
    expect(await write("Workcare")).toBe(false);
    expect(h.mail).not.toHaveBeenCalled();
    settings({ test_email: "ana@example.com" });
    h.tables.contacts[0].email = "ana@example.com";
    await tick();
    at(0, 4);
    await tick();
    expect(h.mail).toHaveBeenCalledTimes(2);
    at(0, 7);
    await tick();
    expect(h.tables.notifications).toHaveLength(1);
  });
});
