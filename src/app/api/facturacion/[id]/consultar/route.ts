import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { checkInvoice } from '@/lib/facturacion/emit'
import { UUID_RE, emitErrorResponse } from '@/lib/facturacion/route-helpers'

/** POST /api/facturacion/:id/consultar — re-query the SRI for an invoice still "En el SRI". */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`facturacion-consultar:${ctx.userId}`, { limit: 20, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 })
  try {
    const result = await checkInvoice(supabaseAdmin(), ctx.accountId, id)
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    return emitErrorResponse(err, 'consultar')
  }
}
