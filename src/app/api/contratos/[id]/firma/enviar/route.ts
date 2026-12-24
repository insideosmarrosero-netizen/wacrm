import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { engineSendTemplate, engineSendText } from '@/lib/automations/meta-send'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { getBaseUrl } from '@/lib/public-url'
import { EMAIL_RE } from '@/lib/cotizaciones/model'
import { smtpConfig } from '@/lib/cotizaciones/mail'
import { loadContract } from '@/lib/contratos/server'
import type { Contract } from '@/lib/contratos/model'
import { downloadPdf, signingUrl, type SignatureRow } from '@/lib/contratos/firma'
import { sendContractMail } from '@/lib/contratos/firma-mail'

const WINDOW_MS = 24 * 60 * 60 * 1000
/** Approved WhatsApp template used outside the 24 h window: {{1}} name, {{2}} contract, {{3}} link. */
const TEMPLATE = 'ebia_contrato_firma'

/**
 * POST /api/contratos/:id/firma/enviar
 * body: { channel: 'correo', to, message? } | { channel: 'whatsapp' } | { channel: 'enlace' }
 *
 * Sends the client the link to read and sign the contract EBIA already
 * signed. 'enlace' only returns the link, to share it by hand.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`contratos-enviar:${ctx.userId}`, { limit: 10, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const body = (await request.json().catch(() => null)) as { channel?: unknown; to?: unknown; message?: unknown } | null
  const channel = body?.channel
  if (channel !== 'correo' && channel !== 'whatsapp' && channel !== 'enlace') {
    return NextResponse.json({ error: 'Canal no válido.' }, { status: 400 })
  }
  const { id } = await params
  const db = supabaseAdmin()
  let contract: Contract
  let row: SignatureRow
  try {
    const found = await loadContract(ctx.supabase, ctx.accountId, id)
    if (!found) return NextResponse.json({ error: 'Contrato no encontrado.' }, { status: 404 })
    contract = found.contract
    if (ctx.role !== 'owner' && contract.created_by !== ctx.userId) {
      return NextResponse.json({ error: 'Solo quien creó el contrato o el propietario puede enviarlo.' }, { status: 403 })
    }
    const { data, error } = await db
      .from('ops_contract_signatures')
      .select('*')
      .eq('contract_id', id)
      .eq('account_id', ctx.accountId)
      .eq('status', 'pendiente')
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Primero firma el contrato por EBIA.' }, { status: 409 })
    row = data as SignatureRow
  } catch (err) {
    console.error('[contratos/firma/enviar] load', err)
    return NextResponse.json({ error: 'No se pudo leer el contrato.' }, { status: 500 })
  }
  if (new Date(row.expires_at) < new Date()) {
    return NextResponse.json({ error: 'El enlace caducó. Firma de nuevo por EBIA para crear otro.' }, { status: 409 })
  }
  const url = signingUrl(getBaseUrl(request), row)
  if (channel === 'enlace') return NextResponse.json({ ok: true, url })

  const person = contract.client_legal_rep || contract.client_name || 'Estimado cliente'
  let sentTo: string
  if (channel === 'correo') {
    const to = typeof body?.to === 'string' ? body.to.trim() : ''
    if (!EMAIL_RE.test(to) || to.length > 254) return NextResponse.json({ error: 'Correo del destinatario no válido.' }, { status: 400 })
    if (!smtpConfig()) {
      return NextResponse.json({ error: 'Falta configurar el correo de salida (SMTP_USER y SMTP_PASS) en el servidor.' }, { status: 503 })
    }
    const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 2000) : ''
    const { data: me } = await db.from('profiles').select('email').eq('user_id', ctx.userId).maybeSingle()
    try {
      await sendContractMail({
        to,
        bcc: true,
        replyTo: (me?.email as string | undefined) ?? null,
        mail: {
          subject: `Contrato ${contract.number} para tu firma · EBIA`,
          greeting: person,
          intro: message || `Te enviamos el contrato ${contract.number}, ya firmado por EBIA. Puedes leerlo y firmarlo desde el siguiente enlace, sin crear una cuenta.`,
          number: contract.number,
          link: { label: 'Leer y firmar el contrato', url },
          note: `El enlace es personal y vence el ${new Date(row.expires_at).toLocaleDateString('es-EC', { timeZone: 'America/Guayaquil' })}. También adjuntamos el contrato en PDF para que lo revises.`,
        },
        attachment: { filename: `${contract.number}.pdf`, content: await downloadPdf(db, ctx.accountId, row.sent_path) },
      })
    } catch (err) {
      console.error('[contratos/firma/enviar] mail', err)
      return NextResponse.json({ error: 'El servidor de correo rechazó el envío. Inténtalo de nuevo.' }, { status: 502 })
    }
    sentTo = to
  } else {
    const share = `Hola, te saluda EBIA. Aquí puedes leer y firmar el contrato ${contract.number}: ${url}`
    const phone = (contract.client_phone ?? '').replace(/\D/g, '').replace(/^0(?=9\d{8}$)/, '593')
    const manual = () =>
      NextResponse.json(
        {
          error: 'No hay una conversación abierta en las últimas 24 horas con este cliente. Puedes enviarle el enlace desde tu WhatsApp.',
          code: 'manual',
          share_url: `https://wa.me/${phone.length >= 11 ? phone : ''}?text=${encodeURIComponent(share)}`,
        },
        { status: 409 },
      )
    if (!contract.contact_id) return manual()
    const { data: conv } = await db
      .from('conversations')
      .select('id, last_inbound_at')
      .eq('account_id', ctx.accountId)
      .eq('contact_id', contract.contact_id)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle()
    if (!conv) return manual()
    const to = { accountId: ctx.accountId, userId: ctx.userId, conversationId: conv.id as string, contactId: contract.contact_id }
    try {
      if (conv.last_inbound_at && Date.now() - new Date(conv.last_inbound_at).getTime() < WINDOW_MS) {
        await engineSendText({ ...to, text: share })
      } else {
        const { data: tpl } = await db
          .from('message_templates')
          .select('id')
          .eq('account_id', ctx.accountId)
          .eq('name', TEMPLATE)
          .eq('status', 'APPROVED')
          .limit(1)
          .maybeSingle()
        if (!tpl) return manual()
        await engineSendTemplate({ ...to, templateName: TEMPLATE, language: 'es', params: [person.split(/\s+/)[0], contract.number, url] })
      }
    } catch (err) {
      console.error('[contratos/firma/enviar] whatsapp', err)
      return NextResponse.json({ error: 'WhatsApp rechazó el envío. Inténtalo de nuevo o envía el enlace por correo.' }, { status: 502 })
    }
    sentTo = 'WhatsApp del cliente'
  }

  const { error: markErr } = await db
    .from('ops_contract_signatures')
    .update({ sent_at: new Date().toISOString(), sent_to: sentTo })
    .eq('id', row.id)
  if (markErr) console.error('[contratos/firma/enviar] mark', markErr)
  const { error: stErr } = await db.from('ops_contracts').update({ status: 'enviado' }).eq('id', id).eq('status', 'aprobado')
  if (stErr) console.error('[contratos/firma/enviar] status', stErr)
  return NextResponse.json({ ok: true, sent_to: sentTo })
}
