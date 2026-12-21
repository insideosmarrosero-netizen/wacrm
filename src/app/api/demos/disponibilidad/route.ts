import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { availableSlots } from '@/lib/demos/server'
import { humanDate, humanTime, slotCode } from '@/lib/demos/slots'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

/** GET /api/demos/disponibilidad — horarios libres para demos ASTRA (próximos 5 días hábiles). */
export async function GET() {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`demos-disponibilidad:${ctx.userId}`, { limit: 10, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  try {
    const slots = await availableSlots(ctx.accountId)
    return NextResponse.json({
      horarios: slots.map((s) => ({ codigo: slotCode(s), dia: humanDate(s), hora: humanTime(s), inicio: s.toISOString() })),
    })
  } catch (err) {
    console.error('[demos] disponibilidad', err)
    return NextResponse.json({ error: 'No se pudo leer Google Calendar.' }, { status: 502 })
  }
}
