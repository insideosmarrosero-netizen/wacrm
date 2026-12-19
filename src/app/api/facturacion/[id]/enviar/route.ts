import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { smtpConfig } from '@/lib/cotizaciones/mail'
import { deliverInvoice } from '@/lib/facturacion/deliver'
import { loadInvoice, loadSettings } from '@/lib/facturacion/emit'
import { EMAIL_RE } from '@/lib/facturacion/model'
import { UUID_RE } from '@/lib/facturacion/route-helpers'

/**
 * POST /api/facturacion/:id/enviar
 * body: { to: string, cc?: string[], message?: string, whatsapp?: boolean }
 * (Re)send an authorized invoice's RIDE + XML to the client.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`facturacion-enviar:${ctx.userId}`, { limit: 10, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  if (!smtpConfig()) {
    return NextResponse.json(
      { error: 'Falta configurar el correo de salida (SMTP_USER y SMTP_PASS) en el servidor.', code: 'not_configured' },
      { status: 503 },
    )
  }
  const body = (await request.json().catch(() => null)) as
    | { to?: unknown; cc?: unknown; message?: unknown; whatsapp?: unknown }
    | null
  const to = typeof body?.to === 'string' ? body.to.trim() : ''
  if (!EMAIL_RE.test(to) || to.length > 254) {
    return NextResponse.json({ error: 'Correo del destinatario no válido.' }, { status: 400 })
  }
  const cc = Array.isArray(body?.cc)
    ? body.cc.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
    : []
  if (cc.length > 5 || cc.some((x) => !EMAIL_RE.test(x) || x.length > 254)) {
    return NextResponse.json({ error: 'Revisa los correos en copia (máximo 5).' }, { status: 400 })
  }
  const message = typeof body?.message === 'string' ? body.message.slice(0, 2000) : null

  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 })
  const admin = supabaseAdmin()
  const found = await loadInvoice(admin, ctx.accountId, id).catch(() => null)
  if (!found) return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 })
  if (found.invoice.status !== 'autorizada') {
    return NextResponse.json({ error: 'Solo se envían facturas autorizadas por el SRI.' }, { status: 409 })
  }
  try {
    const settings = await loadSettings(admin, ctx.accountId)
    const result = await deliverInvoice(admin, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      invoice: found.invoice,
      items: found.items,
      settings,
      to,
      cc,
      message,
      whatsapp: body?.whatsapp !== false,
    })
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    console.error('[facturacion/enviar]', err)
    return NextResponse.json(
      { error: 'El servidor de correo rechazó el envío. Revisa la configuración SMTP e inténtalo de nuevo.' },
      { status: 502 },
    )
  }
}
