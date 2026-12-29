// ============================================================
// POST /api/v1/prospects/sync  (scope: prospects:write)
//
// Adds and refreshes target companies from the public lists of the
// Superintendencia de Compañías. Called weekly by the workflow
// .github/workflows/posibles-clientes.yml, in batches.
//
//   { "companies": [OfficialCompany…], "closed": [{ "ruc", "status" }…] }
//
// Only for brands that keep companies (Salud Digna). See
// src/lib/operaciones/prospectos-sync.ts for what is never overwritten.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { PROSPECT_BRAND } from '@/lib/operaciones/prospectos-marca';
import {
  SAVED_COLUMNS,
  planSync,
  readClosed,
  readCompany,
  type OfficialCompany,
  type SavedCompany,
} from '@/lib/operaciones/prospectos-sync';

const MAX_ROWS = 200;

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'prospects:write');
    if (!PROSPECT_BRAND.company) {
      return fail('not_found', 'Not available in this CRM', 404);
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const rawCompanies = Array.isArray(body?.companies) ? body.companies : [];
    const rawClosed = Array.isArray(body?.closed) ? body.closed : [];
    if (!rawCompanies.length && !rawClosed.length) {
      return fail('bad_request', "Send 'companies' or 'closed'", 400);
    }
    if (rawCompanies.length > MAX_ROWS || rawClosed.length > MAX_ROWS) {
      return fail('bad_request', `At most ${MAX_ROWS} rows per request`, 400);
    }

    const companies = rawCompanies.map(readCompany).filter((c): c is OfficialCompany => !!c);
    const closed = readClosed(rawClosed);
    const table = () => ctx.supabase.from('prospects');
    let inserted = 0;
    let updated = 0;
    let unchanged = 0;

    if (companies.length) {
      const [withRuc, withoutRuc] = await Promise.all([
        table()
          .select(SAVED_COLUMNS)
          .eq('account_id', ctx.accountId)
          .in('ruc', companies.map((c) => c.ruc)),
        table().select(SAVED_COLUMNS).eq('account_id', ctx.accountId).is('ruc', null),
      ]);
      const readError = withRuc.error ?? withoutRuc.error;
      if (readError) throw readError;
      const saved = [...(withRuc.data ?? []), ...(withoutRuc.data ?? [])] as unknown as SavedCompany[];
      const plan = planSync(companies, saved);
      unchanged = plan.unchanged;

      if (plan.insert.length) {
        const { error } = await table().insert(plan.insert.map((row) => ({ ...row, account_id: ctx.accountId })));
        if (error) throw error;
        inserted = plan.insert.length;
      }
      for (let i = 0; i < plan.update.length; i += 20) {
        const results = await Promise.all(
          plan.update.slice(i, i + 20).map(({ id, patch }) => table().update(patch).eq('id', id).eq('account_id', ctx.accountId))
        );
        const failed = results.find((r) => r.error);
        if (failed?.error) throw failed.error;
        updated += results.length;
      }
    }

    // Companies that closed: marked, never deleted.
    let marked = 0;
    const byStatus = new Map<string, string[]>();
    for (const c of closed) byStatus.set(c.status, [...(byStatus.get(c.status) ?? []), c.ruc]);
    for (const [status, rucs] of byStatus) {
      const { data, error } = await table()
        .update({ legal_status: status })
        .eq('account_id', ctx.accountId)
        .in('ruc', rucs)
        .select('id');
      if (error) throw error;
      marked += data?.length ?? 0;
    }

    return ok({
      inserted,
      updated,
      unchanged,
      closed: marked,
      rejected: rawCompanies.length - companies.length,
    });
  } catch (err) {
    console.error('[api/v1/prospects/sync]', err);
    return toApiErrorResponse(err);
  }
}
