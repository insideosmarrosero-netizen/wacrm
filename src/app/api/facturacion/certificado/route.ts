import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { CertError, deleteCertificate, inspectP12, saveCertificate } from '@/lib/facturacion/cert'

const MAX_BYTES = 64 * 1024

/**
 * POST /api/facturacion/certificado — multipart { file: .p12, password }.
 * Owner only. The file and password are checked by opening the PKCS#12,
 * then stored encrypted (ENCRYPTION_KEY); they are never returned.
 * DELETE removes them.
 */
export async function POST(request: Request) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('owner')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`facturacion-cert:${ctx.userId}`, { limit: 10, windowMs: 10 * 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  const password = form?.get('password')
  if (!(file instanceof File) || typeof password !== 'string') {
    return NextResponse.json({ error: 'Adjunta el archivo .p12 y escribe su clave.' }, { status: 400 })
  }
  if (file.size === 0 || file.size > MAX_BYTES) {
    return NextResponse.json({ error: 'El archivo no parece una firma electrónica .p12.' }, { status: 400 })
  }
  const p12 = Buffer.from(await file.arrayBuffer())
  let info
  try {
    info = inspectP12(p12, password)
  } catch (err) {
    if (err instanceof CertError) return NextResponse.json({ error: err.message }, { status: 400 })
    console.error('[facturacion/certificado] inspect', err)
    return NextResponse.json({ error: 'No se pudo leer el archivo .p12.' }, { status: 400 })
  }
  if (info.validTo.getTime() < Date.now()) {
    return NextResponse.json({ error: 'Esta firma electrónica ya caducó.' }, { status: 400 })
  }
  try {
    await saveCertificate(supabaseAdmin(), ctx.accountId, p12, password, info)
  } catch (err) {
    console.error('[facturacion/certificado] save', err)
    return NextResponse.json({ error: 'No se pudo guardar la firma electrónica.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, subject: info.subject, valid_to: info.validTo.toISOString() })
}

export async function DELETE() {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('owner')
  } catch (err) {
    return toErrorResponse(err)
  }
  try {
    await deleteCertificate(supabaseAdmin(), ctx.accountId)
  } catch (err) {
    console.error('[facturacion/certificado] delete', err)
    return NextResponse.json({ error: 'No se pudo quitar la firma electrónica.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
