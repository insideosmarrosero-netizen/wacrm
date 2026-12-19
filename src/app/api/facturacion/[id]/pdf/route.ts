import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { loadInvoice, loadSettings } from '@/lib/facturacion/emit'
import { invoiceNumber } from '@/lib/facturacion/model'
import { buildRidePdf } from '@/lib/facturacion/ride'
import { UUID_RE } from '@/lib/facturacion/route-helpers'

/** GET /api/facturacion/:id/pdf — RIDE (watermarked until authorized). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('viewer')
  } catch (err) {
    return toErrorResponse(err)
  }
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 })
  try {
    const found = await loadInvoice(ctx.supabase, ctx.accountId, id)
    if (!found) return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 })
    const settings = await loadSettings(ctx.supabase, ctx.accountId)
    const pdf = await buildRidePdf(found.invoice, found.items, settings)
    const name = `factura-${invoiceNumber(found.invoice) ?? 'borrador'}.pdf`
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${name}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    console.error('[facturacion/pdf]', err)
    return NextResponse.json({ error: 'No se pudo generar el RIDE.' }, { status: 500 })
  }
}
