import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { emitInvoice, loadInvoice, loadSettings } from '@/lib/facturacion/emit'
import { deliverInvoice } from '@/lib/facturacion/deliver'
import { EMAIL_RE } from '@/lib/facturacion/model'
import { UUID_RE, emitErrorResponse } from '@/lib/facturacion/route-helpers'
import { smtpConfig } from '@/lib/cotizaciones/mail'

export const maxDuration = 60

/**
 * POST /api/facturacion/:id/emitir
 *
 * Firma la factura con el .p12 guardado, la envía al SRI y consulta la
 * autorización. Si queda autorizada y el cliente tiene correo, se le
 * envían el RIDE y el XML (y el aviso por WhatsApp) sin otro paso.
 * Only admins and the owner emit tax documents.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('admin')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`facturacion-emitir:${ctx.userId}`, { limit: 10, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 })
  const admin = supabaseAdmin()
  let result
  try {
    result = await emitInvoice(admin, ctx.accountId, ctx.userId, id)
  } catch (err) {
    return emitErrorResponse(err, 'emitir')
  }

  let delivery: { sent_to?: string; whatsapp?: string; error?: string } | null = null
  if (result.status === 'autorizada') {
    try {
      const found = await loadInvoice(admin, ctx.accountId, id)
      const to = found?.invoice.comprador_email?.trim() ?? ''
      if (found && EMAIL_RE.test(to) && smtpConfig()) {
        const settings = await loadSettings(admin, ctx.accountId)
        delivery = await deliverInvoice(admin, {
          accountId: ctx.accountId,
          userId: ctx.userId,
          invoice: found.invoice,
          items: found.items,
          settings,
          to,
        })
      }
    } catch (err) {
      console.error('[facturacion/emitir] deliver', err)
      delivery = { error: 'La factura está autorizada, pero no se pudo enviar el correo al cliente.' }
    }
  }
  return NextResponse.json({ ok: true, ...result, delivery })
}
