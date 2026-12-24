import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { getBaseUrl } from '@/lib/public-url'
import { EMAIL_RE } from '@/lib/cotizaciones/model'
import { FirmaError, announceSigned, roundByToken, signForClient, signatureImage, type ClientSignature } from '@/lib/contratos/firma'
import { MAX_PDF_BYTES } from '@/lib/contratos/firma-model'
import { SignedPdfError } from '@/lib/contratos/cms'

type Ctx = { params: Promise<{ token: string }> }

/**
 * Public endpoints behind the token of the client's link.
 * PATCH records that the client opened it (called by the page, so link
 * previews of WhatsApp or mail scanners do not count).
 * POST signs, multipart: { method: 'dibujo', image, name, id_number,
 * title?, accept, email? } or { method: 'certificado', file, email? }.
 */
export async function PATCH(request: Request, { params }: Ctx) {
  const limit = checkRateLimit(`firmar-visto:${getClientIp(request)}`, { limit: 30, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token } = await params
  const admin = supabaseAdmin()
  const round = await roundByToken(admin, token).catch(() => null)
  if (round && round.row.status === 'pendiente' && !round.expired) {
    await admin.from('ops_contract_signatures').update({ viewed_at: new Date().toISOString() }).eq('id', round.row.id).is('viewed_at', null)
  }
  return NextResponse.json({ ok: true })
}

export async function POST(request: Request, { params }: Ctx) {
  const ip = getClientIp(request)
  const limit = checkRateLimit(`firmar:${ip}`, { limit: 10, windowMs: 10 * 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
  if (Number(request.headers.get('content-length') ?? 0) > MAX_PDF_BYTES + 5 * 1024 * 1024) return bad('El archivo es demasiado grande.', 413)
  const { token } = await params
  const admin = supabaseAdmin()
  try {
    const round = await roundByToken(admin, token)
    if (!round) return bad('Este enlace ya no está disponible.', 404)
    if (round.expired) return bad('El enlace caducó. Pide a EBIA que te envíe uno nuevo.', 410)
    if (round.row.status !== 'pendiente') return bad('Este contrato ya está firmado.', 409)

    const form = await request.formData().catch(() => null)
    const text = (k: string, max: number) => {
      const v = form?.get(k)
      return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : ''
    }
    const email = text('email', 254)
    if (email && !EMAIL_RE.test(email)) return bad('Revisa el correo para enviarte la copia.')
    let sig: ClientSignature
    if (form?.get('method') === 'certificado') {
      const file = form.get('file')
      if (!(file instanceof File) || !file.size) return bad('Adjunta el contrato firmado en PDF.')
      if (file.size > MAX_PDF_BYTES + 5 * 1024 * 1024) return bad('El archivo es demasiado grande.', 413)
      sig = { method: 'certificado', pdf: Buffer.from(await file.arrayBuffer()) }
    } else {
      const image = signatureImage(form?.get('image'))
      const name = text('name', 120)
      const idNumber = text('id_number', 20)
      if (!image) return bad('Dibuja tu firma en el recuadro.')
      if (name.length < 5) return bad('Escribe tu nombre completo.')
      if (!/^[A-Za-z0-9-]{5,20}$/.test(idNumber)) return bad('Revisa tu número de cédula o pasaporte.')
      if (form?.get('accept') !== 'si') return bad('Para firmar debes aceptar la declaración.')
      sig = { method: 'dibujo', image, name, idNumber, title: text('title', 120) }
    }
    const { final, signerName } = await signForClient(admin, round, sig, {
      ip,
      userAgent: request.headers.get('user-agent') ?? '',
      email: email || null,
    })
    const mailed = await announceSigned(admin, round, final, signerName, email || null, `${getBaseUrl(request)}/firmar/${token}`)
    return NextResponse.json({ ok: true, mailed })
  } catch (err) {
    if (err instanceof FirmaError) return bad(err.message, err.status)
    if (err instanceof SignedPdfError) return bad(err.message, 422)
    console.error('[firmar]', err)
    return bad('No se pudo registrar tu firma. Inténtalo de nuevo o escríbenos.', 500)
  }
}
