import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { buildQuotePdf } from '@/lib/cotizaciones/pdf'
import { sendQuoteEmail, smtpConfig, whatsappNotice } from '@/lib/cotizaciones/mail'
import { EMAIL_RE } from '@/lib/cotizaciones/model'
import { loadQuote } from '@/lib/cotizaciones/server'
import { loadQuoteAssets } from '@/lib/cotizaciones/assets'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { engineSendTemplate, engineSendText } from '@/lib/automations/meta-send'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { astraPipeline, loadAstraSettings, sendAstraEmail } from '@/lib/demos/astra-mail'

/**
 * POST /api/cotizaciones/:id/enviar
 * body: { to: string, cc?: string[], message?: string, whatsapp?: boolean }
 *
 * Only an APPROVED quote can go out, and only its author or the owner
 * sends it. Order: claim the send (so two clicks cannot mail twice) →
 * e-mail the PDF from SMTP_USER → mark it enviada → best-effort WhatsApp
 * notice to the client (free text inside the 24 h window, otherwise the
 * template configured in ops_quote_settings, otherwise skipped).
 */
const WINDOW_MS = 24 * 60 * 60 * 1000

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`cotizaciones-enviar:${ctx.userId}`, { limit: 10, windowMs: 60_000 })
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
  const cc = Array.isArray(body?.cc) ? body.cc.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean) : []
  if (cc.length > 5 || cc.some((x) => !EMAIL_RE.test(x) || x.length > 254)) {
    return NextResponse.json({ error: 'Revisa los correos en copia (máximo 5).' }, { status: 400 })
  }
  const message = typeof body?.message === 'string' ? body.message.slice(0, 2000) : null
  const notifyWhatsapp = body?.whatsapp !== false

  const { id } = await params
  let found
  try {
    found = await loadQuote(ctx.supabase, ctx.accountId, id)
  } catch (err) {
    console.error('[cotizaciones/enviar] load', err)
    return NextResponse.json({ error: 'No se pudo leer la cotización.' }, { status: 500 })
  }
  if (!found) return NextResponse.json({ error: 'Cotización no encontrada.' }, { status: 404 })
  const { quote, items } = found
  if (quote.status !== 'aprobada') {
    return NextResponse.json({ error: 'Solo se envían cotizaciones aprobadas.' }, { status: 409 })
  }
  if (quote.created_by !== ctx.userId && ctx.role !== 'owner') {
    return NextResponse.json({ error: 'Solo quien creó la cotización o el propietario puede enviarla.' }, { status: 403 })
  }
  if (!items.length) {
    return NextResponse.json({ error: 'La cotización no tiene ítems.' }, { status: 409 })
  }

  const db = supabaseAdmin()
  // Claim: only one request gets past this point per approved quote.
  const { data: claimed, error: claimErr } = await db
    .from('ops_quotes')
    .update({ sent_at: new Date().toISOString() })
    .eq('id', quote.id)
    .eq('account_id', ctx.accountId)
    .eq('status', 'aprobada')
    .is('sent_at', null)
    .select('id')
  if (claimErr) {
    console.error('[cotizaciones/enviar] claim', claimErr)
    return NextResponse.json({ error: 'No se pudo preparar el envío.' }, { status: 500 })
  }
  if (!claimed?.length) {
    return NextResponse.json({ error: 'La cotización ya se está enviando o ya se envió.' }, { status: 409 })
  }

  const { data: me } = await db.from('profiles').select('email').eq('user_id', ctx.userId).maybeSingle()
  try {
    const assets = await loadQuoteAssets(quote, items, ctx.accountId).catch(() => ({}))
    const pdf = await buildQuotePdf(quote, items, assets)
    // EBIA: a quote of an ASTRA PACS deal goes out as the ASTRA "propuesta"
    // e-mail (same PDF attached) once the ASTRA e-mails are switched on.
    const astra = quote.deal_id && !cc.length ? await astraProposal(db, ctx.accountId, quote.deal_id) : false
    if (astra) {
      const r = await sendAstraEmail({
        accountId: ctx.accountId,
        kind: 'propuesta',
        dedupeKey: `propuesta:${quote.id}`,
        to,
        vars: {
          nombre: quote.attention || quote.client_name || '',
          institucion: quote.client_name || '',
          cotizacion: `Cotización ${quote.number}`,
          validaHasta: quote.valid_until ? quote.valid_until.split('-').reverse().join('/') : null,
          ctaUrl: astra.whatsappUrl,
        },
        contactId: quote.contact_id,
        dealId: quote.deal_id,
        source: 'manual',
        sentBy: ctx.userId,
        force: true,
        attachments: [{ filename: `${quote.number}.pdf`, content: Buffer.from(pdf), contentType: 'application/pdf' }],
      })
      if (!r.ok) throw new Error(r.message)
    } else {
      await sendQuoteEmail({ quote, pdf, to, cc, message, replyTo: (me?.email as string | undefined) ?? null })
    }
  } catch (err) {
    console.error('[cotizaciones/enviar] mail', err)
    await db.from('ops_quotes').update({ sent_at: null }).eq('id', quote.id)
    return NextResponse.json(
      { error: 'El servidor de correo rechazó el envío. Revisa la configuración SMTP e inténtalo de nuevo.' },
      { status: 502 },
    )
  }

  const sentTo = [to, ...cc].join(', ').slice(0, 500)
  const { error: markErr } = await db
    .from('ops_quotes')
    .update({ status: 'enviada', sent_to: sentTo, sent_at: new Date().toISOString() })
    .eq('id', quote.id)
  if (markErr) console.error('[cotizaciones/enviar] mark', markErr)

  let whatsapp: 'enviado' | 'plantilla' | 'omitido' | 'error' | 'sin_contacto' = 'sin_contacto'
  if (notifyWhatsapp && quote.contact_id) {
    whatsapp = await notifyClient(ctx.accountId, ctx.userId, quote.contact_id, quote, to).catch((err) => {
      console.error('[cotizaciones/enviar] whatsapp', err)
      return 'error' as const
    })
  } else if (!notifyWhatsapp) whatsapp = 'omitido'

  return NextResponse.json({ ok: true, sent_to: sentTo, whatsapp })
}

async function notifyClient(
  accountId: string,
  userId: string,
  contactId: string,
  quote: Parameters<typeof whatsappNotice>[0],
  to: string,
): Promise<'enviado' | 'plantilla' | 'omitido'> {
  const db = supabaseAdmin()
  const { data: conv } = await db
    .from('conversations')
    .select('id, last_inbound_at')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle()
  if (!conv) return 'omitido'
  const open = conv.last_inbound_at && Date.now() - new Date(conv.last_inbound_at).getTime() < WINDOW_MS
  if (open) {
    await engineSendText({ accountId, userId, conversationId: conv.id, contactId, text: whatsappNotice(quote, to) })
    return 'enviado'
  }
  const { data: settings } = await db
    .from('ops_quote_settings')
    .select('whatsapp_template')
    .eq('account_id', accountId)
    .maybeSingle()
  const template = settings?.whatsapp_template?.trim()
  if (!template) return 'omitido'
  const first = (quote.attention || quote.client_name || 'cliente').split(/\s+/)[0]
  await engineSendTemplate({
    accountId,
    userId,
    conversationId: conv.id,
    contactId,
    templateName: template,
    language: 'es',
    params: [first, quote.number],
  })
  return 'plantilla'
}

async function astraProposal(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  dealId: string,
): Promise<{ whatsappUrl: string | null } | false> {
  const settings = await loadAstraSettings(db, accountId)
  if (!settings.enabled) return false
  const pipe = await astraPipeline(db, accountId)
  if (!pipe) return false
  const { data: deal } = await db.from('deals').select('pipeline_id').eq('id', dealId).eq('account_id', accountId).maybeSingle()
  return deal?.pipeline_id === pipe.id ? { whatsappUrl: settings.whatsapp_url } : false
}
