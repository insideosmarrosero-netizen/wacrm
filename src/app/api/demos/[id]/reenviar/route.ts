import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { deliverDemoEmail } from '@/lib/demos/server'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

/** POST /api/demos/:id/reenviar — vuelve a enviar el correo de marca ASTRA. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`demos-reenviar:${ctx.userId}`, { limit: 5, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { id } = await params
  const { data: b } = await supabaseAdmin().from('demo_bookings').select('id').eq('id', id).eq('account_id', ctx.accountId).maybeSingle()
  if (!b) return NextResponse.json({ error: 'Reserva no encontrada.' }, { status: 404 })
  const sent = await deliverDemoEmail(id, { force: true })
  if (!sent) return NextResponse.json({ error: 'No se pudo enviar el correo (revisa el estado de la reserva).' }, { status: 502 })
  return NextResponse.json({ ok: true })
}
