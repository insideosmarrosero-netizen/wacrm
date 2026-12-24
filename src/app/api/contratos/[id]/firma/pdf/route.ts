import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { UUID_RE } from '@/lib/cotizaciones/server'
import { downloadPdf } from '@/lib/contratos/firma'
import { pdfResponse } from '@/lib/contratos/firma-http'

/** GET /api/contratos/:id/firma/pdf — latest signed copy: the final one, or the one signed only by EBIA. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  let ctx
  try {
    ctx = await requireRole('viewer')
  } catch (err) {
    return toErrorResponse(err)
  }
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Contrato no encontrado.' }, { status: 404 })
  try {
    const { data, error } = await ctx.supabase
      .from('ops_contract_signatures')
      .select('sent_path, final_path')
      .eq('contract_id', id)
      .eq('account_id', ctx.accountId)
      .neq('status', 'anulada')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Este contrato aún no está firmado.' }, { status: 404 })
    const path = (data.final_path ?? data.sent_path) as string
    return pdfResponse(await downloadPdf(supabaseAdmin(), ctx.accountId, path), path.split('/').pop()!)
  } catch (err) {
    console.error('[contratos/firma/pdf]', err)
    return NextResponse.json({ error: 'No se pudo abrir el PDF.' }, { status: 500 })
  }
}
