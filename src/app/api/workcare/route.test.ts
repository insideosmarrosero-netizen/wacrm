import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "@/lib/auth/account";

const h = vi.hoisted(() => ({ role: "admin", settings: {} as Record<string, unknown> | null, saved: [] as [string, unknown][], existing: [] as { name: string }[], smtp: true, isPublic: true, optOut: vi.fn(), allow: vi.fn(), stop: vi.fn(), send: vi.fn() }));

vi.mock("@/lib/auth/account", async (original) => {
  const m = await original<typeof import("@/lib/auth/account")>();
  return {
    ...m,
    requireRole: vi.fn(async (min: string) => {
      const order = ["viewer", "agent", "admin"];
      if (order.indexOf(h.role) < order.indexOf(min)) throw new m.ForbiddenError();
      return { accountId: "a1", userId: "u1", supabase: { from: table } };
    }),
  };
});
function table(name: string) {
  const answer = { data: name === "contacts" ? { id: "c1", email: "ana@example.com", phone: "+593999999999" } : name === "message_templates" ? h.existing : null, error: null };
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "delete"]) q[m] = () => q;
  for (const m of ["insert", "upsert"]) q[m] = (row: unknown) => { h.saved.push([name, row]); return q; };
  q.maybeSingle = async () => answer;
  q.then = (ok: (r: unknown) => unknown) => Promise.resolve(answer).then(ok);
  return q;
}
vi.mock("@/lib/automations/admin-client", () => ({ supabaseAdmin: () => ({ from: table }) }));
vi.mock("@/lib/cotizaciones/mail", () => ({ smtpConfig: () => (h.smtp ? {} : null) }));
vi.mock("@/lib/operaciones/prospectos-marca", async (original) => {
  const m = await original<typeof import("@/lib/operaciones/prospectos-marca")>();
  return { ...m, PROSPECT_BRAND: m.PROSPECT_BRANDS.saluddigna };
});
vi.mock("@/lib/workcare/motor", () => ({ loadSettings: async () => h.settings, optOut: h.optOut, recordPermission: h.allow, stopLead: h.stop, sendEmail: h.send, optOutUrl: (t: string) => `https://crm.test/baja/${t}` }));
vi.mock("@/lib/workcare/panel", async (original) => ({ ...(await original<typeof import("@/lib/workcare/panel")>()), checkIsPublic: async () => h.isPublic, loadPanel: async () => null }));

import { GET, POST } from "./route";
const post = (o: object) => POST(new Request("https://x.test", { method: "POST", body: JSON.stringify(o) }));

beforeEach(() => {
  Object.assign(h, { role: "admin", smtp: true, isPublic: true, saved: [], existing: [], settings: { mode: "apagado", active_since: null, test_email: "yo@example.com", last_tick: new Date().toISOString() } });
  for (const f of [h.optOut, h.allow, h.stop, h.send]) f.mockReset();
});

describe("/api/workcare", () => {
  it("lets only an admin change it, and nobody read without the migration", async () => {
    h.role = "agent";
    for (const action of ["settings", "test", "drafts"]) expect((await post({ action, mode: "activo" })).status).toBe(403);
    expect(h.saved).toEqual([]);
    expect(new ForbiddenError().status).toBe(403);
    expect((await GET()).status).toBe(409);
  });
  it.each([
    ["the outgoing mail", () => { h.smtp = false; }],
    ["the clock", () => { h.settings!.last_tick = new Date(Date.now() - 600_000).toISOString(); }],
    ["the page of the check", () => { h.isPublic = false; }],
  ])("does not switch on without %s", async (_, remove) => {
    remove();
    expect((await post({ action: "settings", mode: "activo" })).status).toBe(400);
    expect(h.saved).toEqual([]);
  });
  it("counts from the moment it is switched on, and saving again keeps it", async () => {
    expect((await post({ action: "settings", mode: "activo" })).status).toBe(200);
    expect(Date.parse((h.saved[0][1] as { active_since: string }).active_since)).toBeGreaterThan(Date.now() - 5_000);
    h.settings = { ...h.settings, mode: "activo", active_since: "2027-01-01T00:00:00Z" };
    await post({ action: "settings", mode: "activo", testPhone: "+593 99 999 9999" });
    expect(h.saved[1][1]).toMatchObject({ active_since: "2027-01-01T00:00:00Z", test_phone: "593999999999" });
    await post({ action: "settings", mode: "apagado" });
    expect(h.saved[2][1]).toMatchObject({ mode: "apagado", active_since: null });
  });
  it("needs an address to test, and refuses a local phone", async () => {
    expect((await post({ action: "settings", mode: "prueba" })).status).toBe(400);
    expect((await post({ action: "settings", mode: "prueba", testPhone: "0999999999" })).status).toBe(400);
    expect((await post({ action: "settings", mode: "prueba", testEmail: "yo@example.com" })).status).toBe(200);
  });
  it("sends the four samples to the saved test address only", async () => {
    await post({ action: "test", testEmail: "otra@example.com" });
    expect(h.send).toHaveBeenCalledTimes(4);
    for (const c of h.send.mock.calls) expect(c[0]).toBe("yo@example.com");
  });
  it("saves the missing templates as drafts, never sent to Meta", async () => {
    h.existing = [{ name: "workcare_bienvenida" }];
    await post({ action: "drafts" });
    const rows = h.saved[0][1] as Record<string, unknown>[];
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r).toMatchObject({ status: "DRAFT", account_id: "a1" });
    expect(rows.every((r) => !("image" in r) && !r.meta_template_id)).toBe(true);
  });
  it("records an opt-out by the team, and asks how a new permission was given", async () => {
    h.role = "agent";
    await post({ action: "permission", contactId: "c1", granted: false });
    expect(h.optOut).toHaveBeenCalledTimes(1);
    expect((await post({ action: "permission", contactId: "c1", granted: true })).status).toBe(400);
    await post({ action: "permission", contactId: "c1", granted: true, detail: "Llamó hoy" });
    expect(h.allow.mock.calls[0]).toMatchObject([{}, "a1", { contactId: "c1" }, ["informe", "informacion"], true, "equipo", { detail: "Llamó hoy", by: "u1" }]);
  });
});
