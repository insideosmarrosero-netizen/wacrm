// ============================================================
// GET /api/v1/diagnostics/{code}  (scope: contacts:write)
//
// What the website needs to show a result again. The scope is the one of
// the POST: only the service that keeps the checks reads them back. The
// answer carries no contact data, since the link may be forwarded.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  try {
    const { supabase, accountId } = await requireApiKey(request, 'contacts:write');
    const { code } = await params;
    if (!/^[\w-]{22,64}$/.test(code)) return fail('not_found', 'Not found', 404);
    const { data, error } = await supabase
      .from('company_diagnostics')
      .select('company, activity, profile, answers, created_at')
      .eq('account_id', accountId)
      .eq('code', code)
      .maybeSingle();
    if (error) throw error;
    return data ? ok(data) : fail('not_found', 'Not found', 404);
  } catch (err) {
    console.error('[api/v1/diagnostics/code]', err);
    return toApiErrorResponse(err);
  }
}
