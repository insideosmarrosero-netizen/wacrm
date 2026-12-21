import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { bookDemo } from '@/lib/demos/server'
import { EMAIL_RE } from '@/lib/demos/slots'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

/**
 * GET  /api/demos            demos ASTRA de la cuenta (desde hace 7 días)
 * POST /api/demos            agenda una demo a mano
 *   body: { inicio: "YYYY-MM-DD HH:mm", nombre, institucion, correo, contact_id? }
 */
export async function GET() {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('viewer')
  } catch (err) {
    return toErrorResponse(err)
  }
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
  const { data, error } = await supabaseAdmin()
    .from('demo_bookings')
    .select(
      'id, contact_id, conversation_id, deal_id, starts_at, ends_at, status, client_name, institution, email, phone, meet_url, calendar_event_url, calendar_status, email_status, email_error, source, created_at',
    )
    .eq('account_id', ctx.accountId)
    .gte('starts_at', since)
    .order('starts_at', { ascending: true })
    .limit(200)
  if (error) return NextResponse.json({ error: 'No se pudieron leer las demos.' }, { status: 500 })
  return NextResponse.json({ demos: data ?? [] })
}

export async function POST(request: Request) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`demos-agendar:${ctx.userId}`, { limit: 6, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const inicio = String(body?.inicio ?? '').trim()
  const nombre = String(body?.nombre ?? '').trim().slice(0, 120)
  const institucion = String(body?.institucion ?? '').trim().slice(0, 160)
  const correo = String(body?.correo ?? '').trim().toLowerCase()
  const contactId = typeof body?.contact_id === 'string' && body.contact_id ? body.contact_id : null
  if (!inicio || !nombre || !institucion || !EMAIL_RE.test(correo)) {
    return NextResponse.json({ error: 'Completa horario, nombre, institución y un correo válido.' }, { status: 400 })
  }

  const db = supabaseAdmin()
  let phone: string | null = null
  if (contactId) {
    const { data: c } = await db.from('contacts').select('id, phone').eq('id', contactId).eq('account_id', ctx.accountId).maybeSingle()
    if (!c) return NextResponse.json({ error: 'Contacto no encontrado.' }, { status: 404 })
    phone = (c.phone as string) ?? null
  }

  const r = await bookDemo({
    accountId: ctx.accountId,
    actorUserId: ctx.userId,
    contactId,
    conversationId: null,
    request: { inicio, nombre, institucion, correo },
    phone,
    source: 'manual',
  })
  if (!r.ok) {
    const status = r.reason === 'slot_taken' || r.reason === 'slot_invalid' ? 409 : 502
    return NextResponse.json({ error: r.message, code: r.reason }, { status })
  }
  return NextResponse.json({ demo: r.booking, email_enviado: r.emailSent })
}
