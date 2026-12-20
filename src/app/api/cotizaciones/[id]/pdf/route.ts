import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { buildQuotePdf } from '@/lib/cotizaciones/pdf'
import { loadQuote } from '@/lib/cotizaciones/server'
import { loadQuoteAssets } from '@/lib/cotizaciones/assets'

/** GET /api/cotizaciones/:id/pdf — the quote as an EBIA-branded PDF. */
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
    const found = await loadQuote(ctx.supabase, ctx.accountId, id)
    if (!found) return NextResponse.json({ error: 'Cotización no encontrada.' }, { status: 404 })
    const assets = await loadQuoteAssets(found.quote, found.items, ctx.accountId).catch(() => ({}))
    const pdf = await buildQuotePdf(found.quote, found.items, assets)
    const draft = found.quote.status === 'borrador' || found.quote.status === 'pendiente_aprobacion'
    const name = `${found.quote.number}${draft ? '-borrador' : ''}.pdf`
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${name}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    console.error('[cotizaciones/pdf]', err)
    return NextResponse.json({ error: 'No se pudo generar el PDF.' }, { status: 500 })
  }
}
