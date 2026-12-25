import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { buildContractPdf } from '@/lib/contratos/pdf'
import { loadContract } from '@/lib/contratos/server'
import { downloadPdf } from '@/lib/contratos/firma'
import { supabaseAdmin } from '@/lib/automations/admin-client'

/** GET /api/contratos/:id/pdf — the contract, ready to print and sign. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('viewer')
  } catch (err) {
    return toErrorResponse(err)
  }
  const { id } = await params
  try {
    const found = await loadContract(ctx.supabase, ctx.accountId, id)
    if (!found) return NextResponse.json({ error: 'Contrato no encontrado.' }, { status: 404 })
    const pdf = found.contract.external_pdf_path
      ? await downloadPdf(supabaseAdmin(), ctx.accountId, found.contract.external_pdf_path)
      : await buildContractPdf(found.contract, { quoteNumber: found.quoteNumber }, found.signer)
    const c = found.contract
    const draft = c.status === 'borrador' || c.status === 'pendiente_aprobacion'
    const name = `${c.number}${draft ? '-borrador' : ''}.pdf`
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${name}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    console.error('[contratos/pdf]', err)
    return NextResponse.json({ error: 'No se pudo generar el PDF.' }, { status: 500 })
  }
}
