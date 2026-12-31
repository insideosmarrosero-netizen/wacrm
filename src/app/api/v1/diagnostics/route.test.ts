import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, failing: new Set<string>(), contact: vi.fn(), run: vi.fn() }));

/** The few query-builder calls these routes make, over arrays. */
function from(name: string) {
  const rows = (h.tables[name] ??= []);
  const filters: [string, unknown][] = [];
  let op: 'select' | 'insert' | 'update' = 'select';
  let payload: Row[] = [];
  const run = () => {
    if (h.failing.has(name)) return { data: null, error: new Error(`${name} down`) };
    const match = () => rows.filter((r) => filters.every(([k, v]) => r[k] === v));
    if (op === 'insert') {
      if (name === 'company_diagnostics' && rows.some((r) => r.code === payload[0].code)) return { data: null, error: { code: '23505' } };
      const added = payload.map((p, i) => ({ id: `${name}-${rows.length + i + 1}`, ...p }));
      rows.push(...added);
      return { data: added, error: null };
    }
    if (op === 'update') match().forEach((r) => Object.assign(r, payload[0]));
    return { data: match(), error: null };
  };
  const one = async () => { const r = run(); return { ...r, data: r.data?.[0] ?? null }; };
  const q = {
    select: () => q,
    insert: (p: Row | Row[]) => { op = 'insert'; payload = [p].flat(); return q; },
    update: (p: Row) => { op = 'update'; payload = [p]; return q; },
    eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
    single: one,
    maybeSingle: one,
    then: (ok: (r: unknown) => unknown) => Promise.resolve(run()).then(ok),
  };
  return q;
}

vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: (job: () => unknown) => job() }));
vi.mock('@/lib/workcare/motor', async (original) => ({ ...(await original<typeof import('@/lib/workcare/motor')>()), runWorkcare: h.run }));
vi.mock('@/lib/auth/api-context', () => ({ requireApiKey: vi.fn(async () => ({ supabase: { from }, accountId: 'a1' })) }));
vi.mock('@/lib/operaciones/prospectos-marca', async (original) => {
  const m = await original<typeof import('@/lib/operaciones/prospectos-marca')>();
  return { ...m, PROSPECT_BRAND: m.PROSPECT_BRANDS.saluddigna };
});
vi.mock('@/lib/api/v1/contacts', () => ({ resolveAuditUserId: async () => 'u1', findOrCreateContact: h.contact }));

import { POST } from './route';
import { GET } from './[code]/route';
import { POST as COUNT } from './steps/route';

const code = 'c'.repeat(32);
const sent = {
  code, company: 'Empresa de prueba', ruc: '0190000000001', contact_name: 'Ana Prueba', contact_role: 'Gerencia', email: 'ana@example.com', phone: '+593999999999',
  meeting: 'video', workers: 65, activity: 'Comercio', score: 50, level: 'camino', points: [{ area: 'Salud', name: 'Médico', answer: 'no', step: '' }],
  profile: { trabajadores: 65 }, answers: { medico: 'no' }, consent_at: '2026-12-31T15:00:00Z', marketing_at: null, policy_version: 'v1',
};
const post = (o = {}) => POST(new Request('https://x.test', { method: 'POST', body: JSON.stringify({ ...sent, ...o }) }));
const get = (c: string) => GET(new Request('https://x.test'), { params: Promise.resolve({ code: c }) });

beforeEach(() => {
  h.failing.clear();
  h.tables = { profiles: [{ user_id: 'u1', account_id: 'a1' }, { user_id: 'u2', account_id: 'a1' }, { user_id: 'u9', account_id: 'other' }] };
  h.run.mockReset();
  h.contact.mockReset().mockResolvedValue({ id: 'c1', created: true });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('/api/v1/diagnostics', () => {
  it('keeps it, adds the company, links both and tells only this team', async () => {
    expect((await post()).status).toBe(201);
    expect(h.tables.prospects).toHaveLength(1);
    expect(h.tables.company_diagnostics[0]).toMatchObject({ account_id: 'a1', contact_id: 'c1', prospect_id: 'prospects-1' });
    expect(h.tables.notifications.map((n) => n.user_id)).toEqual(['u1', 'u2']);
  });
  it('keeps the permissions given, each with its own date, and then moves the journey', async () => {
    await post({ marketing_at: '2026-12-31T15:01:00Z' });
    expect(h.tables.workcare_permissions).toMatchObject([
      { contact_id: 'c1', email: 'ana@example.com', phone: '593999999999', kind: 'informe', granted: true, source: 'sitio', created_at: '2026-12-31T15:00:00.000Z' },
      { kind: 'informacion', granted: true, created_at: '2026-12-31T15:01:00.000Z' },
    ]);
    expect(h.run).toHaveBeenCalledTimes(1);
  });
  it('takes no commercial permission from the report alone', async () => {
    await post();
    expect(h.tables.workcare_permissions.map((p) => p.kind)).toEqual(['informe']);
  });
  it('uses the listed company with that RUC, without overwriting it', async () => {
    h.tables.prospects = [{ id: 'p7', account_id: 'a1', ruc: sent.ruc, name: 'Nombre oficial', workers: 80, status: 'nuevo', contact_person: 'Otra', email: null, whatsapp: null }];
    await post();
    expect(h.tables.prospects).toHaveLength(1);
    expect(h.tables.prospects[0]).toMatchObject({ name: 'Nombre oficial', workers: 80, contact_person: 'Otra', email: 'ana@example.com', status: 'interesado' });
  });
  it('answers a repeat without doing anything again', async () => {
    await post();
    expect((await post()).status).toBe(200);
    expect(h.tables.company_diagnostics).toHaveLength(1);
    expect(h.tables.notifications).toHaveLength(2);
  });
  it('stays saved when the contact, the company or the notice fail', async () => {
    h.contact.mockRejectedValue(new Error('down'));
    h.failing = new Set(['prospects', 'notifications', 'workcare_permissions']);
    expect((await post()).status).toBe(201);
    expect(h.tables.company_diagnostics).toHaveLength(1);
  });
  it('does not confirm what was not saved', async () => {
    h.failing.add('company_diagnostics');
    expect((await post()).status).toBe(500);
    expect((await post({ consent_at: null })).status).toBe(400);
    expect(h.contact).not.toHaveBeenCalled();
  });
  it('keeps the campaign labels and drops anything else', async () => {
    await post({ utm_campaign: 'wc-lista', utm_source: 'ana@example.com' });
    expect(h.tables.company_diagnostics[0]).toMatchObject({ utm_campaign: 'wc-lista', utm_source: null, utm_medium: null });
  });
  it('counts a step with nothing but the step and the campaign', async () => {
    const count = (o: object) => COUNT(new Request('https://x.test', { method: 'POST', body: JSON.stringify(o) }));
    expect((await count({ step: 'inicio', utm_campaign: 'wc-redes', email: 'ana@example.com' })).status).toBe(201);
    expect(h.tables.diagnostic_steps).toEqual([{ id: 'diagnostic_steps-1', account_id: 'a1', step: 'inicio', utm_source: null, utm_medium: null, utm_campaign: 'wc-redes' }]);
    expect((await count({ step: 'otro' })).status).toBe(400);
  });
  it('reads one back by its code; an unknown code is a 404', async () => {
    await post();
    expect((await get(code)).status).toBe(200);
    expect((await get('z'.repeat(32))).status).toBe(404);
    expect((await get('x')).status).toBe(404);
  });
});
