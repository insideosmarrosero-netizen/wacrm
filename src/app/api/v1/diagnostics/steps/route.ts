// ============================================================
// POST /api/v1/diagnostics/steps  (scope: contacts:write)
//
// Counts that someone started the free compliance check or reached the
// result. Keeps the step, the day and the campaign labels, nothing else.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { readCampaign, STEPS } from '@/lib/operaciones/diagnosticos';
import { PROSPECT_BRAND } from '@/lib/operaciones/prospectos-marca';

export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireApiKey(request, 'contacts:write');
    if (!PROSPECT_BRAND.company) return fail('not_found', 'Not available in this CRM', 404);
    const body = await request.json().catch(() => null);
    const step = STEPS.find((s) => s === body?.step);
    if (!step) return fail('bad_request', "'step' is missing or not valid", 400);
    const { error } = await supabase.from('diagnostic_steps').insert({ account_id: accountId, step, ...readCampaign(body) });
    if (error) throw error;
    return ok({ counted: true }, 201);
  } catch (err) {
    console.error('[api/v1/diagnostics/steps]', err);
    return toApiErrorResponse(err);
  }
}
