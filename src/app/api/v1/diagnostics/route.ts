// ============================================================
// POST /api/v1/diagnostics  (scope: contacts:write)
//
// Keeps a free compliance check done on the Salud Digna website, links it
// to a contact and to a company of Posibles clientes, and rings the bell.
// Adds no tag, so it starts no automation. Keeps the permissions given, and
// the Workcare journey sends the result only if the team switched it on.
//
// The check is saved first: if a link or the notice fails, it is logged
// and the check stays. Repeating a code answers 200 without a second row.
// ============================================================

import { after } from 'next/server';
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { findOrCreateContact, resolveAuditUserId } from '@/lib/api/v1/contacts';
import { isUniqueViolation } from '@/lib/contacts/dedupe';
import { newCompany, noticeFor, patchForCompany, readDiagnostic, type LinkedCompany } from '@/lib/operaciones/diagnosticos';
import { PROSPECT_BRAND } from '@/lib/operaciones/prospectos-marca';
import { recordPermission, runWorkcare } from '@/lib/workcare/motor';

export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireApiKey(request, 'contacts:write');
    if (!PROSPECT_BRAND.company) return fail('not_found', 'Not available in this CRM', 404);

    const d = readDiagnostic(await request.json().catch(() => null));
    if (typeof d === 'string') return fail('bad_request', `'${d}' is missing or not valid`, 400);

    const { data: saved, error } = await supabase
      .from('company_diagnostics')
      .insert({ ...d, account_id: accountId })
      .select('id')
      .single();
    if (isUniqueViolation(error)) return ok({ code: d.code, created: false });
    if (error) throw error;

    const attempt = async <T>(what: string, run: () => Promise<T>): Promise<T | null> => {
      try {
        return await run();
      } catch (err) {
        console.error(`[api/v1/diagnostics] ${what}:`, err);
        return null;
      }
    };

    const contactId = await attempt('contact', async () => {
      const auditUserId = await resolveAuditUserId(supabase, accountId);
      return (await findOrCreateContact(supabase, accountId, auditUserId, { phone: d.phone, name: d.contact_name, email: d.email, company: d.company })).id;
    });

    const prospectId = await attempt('company', async () => {
      const table = () => supabase.from('prospects');
      if (d.ruc) {
        const { data, error: readError } = await table()
          .select('id, status, contact_person, email, whatsapp')
          .eq('account_id', accountId)
          .eq('ruc', d.ruc)
          .maybeSingle();
        if (readError) throw readError;
        if (data) {
          const patch = patchForCompany(d, data as LinkedCompany);
          if (Object.keys(patch).length) {
            const { error: patchError } = await table().update(patch).eq('id', data.id).eq('account_id', accountId);
            if (patchError) throw patchError;
          }
          return data.id as string;
        }
      }
      const { data, error: insertError } = await table()
        .insert({ ...newCompany(d), account_id: accountId })
        .select('id')
        .single();
      if (insertError) throw insertError;
      return data.id as string;
    });

    if (contactId || prospectId) {
      await attempt('links', async () => {
        const { error: linkError } = await supabase
          .from('company_diagnostics')
          .update({ contact_id: contactId, prospect_id: prospectId })
          .eq('id', saved.id)
          .eq('account_id', accountId);
        if (linkError) throw linkError;
      });
    }

    // Before migration 086 this only logs: the check keeps both dates anyway.
    await attempt('permissions', async () => {
      const who = { contactId, email: d.email, phone: d.phone };
      const detail = `Diagnóstico del sitio, política ${d.policy_version}`;
      await recordPermission(supabase, accountId, who, ['informe'], true, 'sitio', { at: d.consent_at, detail });
      if (d.marketing_at) await recordPermission(supabase, accountId, who, ['informacion'], true, 'sitio', { at: d.marketing_at, detail });
    });

    await attempt('notice', async () => {
      const { data: team, error: teamError } = await supabase.from('profiles').select('user_id').eq('account_id', accountId);
      if (teamError) throw teamError;
      if (!team?.length) return;
      const { error: noticeError } = await supabase
        .from('notifications')
        .insert(team.map((m) => ({ account_id: accountId, user_id: m.user_id, type: 'site_lead', contact_id: contactId, link: '/prospectos', ...noticeFor(d) })));
      if (noticeError) throw noticeError;
    });

    after(() => runWorkcare());
    return ok({ code: d.code, created: true }, 201);
  } catch (err) {
    console.error('[api/v1/diagnostics]', err);
    return toApiErrorResponse(err);
  }
}
