import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { EMAIL_RE } from '@/lib/cotizaciones/model'
import { removePdfs, uploadPdf } from '@/lib/contratos/firma'
import { MAX_PDF_BYTES } from '@/lib/contratos/firma-model'
import { PdfInputError, inspectUploadedPdf } from '@/lib/contratos/firma-pdf'

/** POST /api/contratos/subir — multipart { file, client_name, client_email?, title?, kind }: a draft contract from a PDF. */
export async function POST(request: Request) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`contratos-subir:${ctx.userId}`, { limit: 10, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  const field = (k: string) => {
    const v = form?.get(k)
    return typeof v === 'string' ? v.trim().slice(0, 250) : ''
  }
  if (!(file instanceof File) || !file.size) return NextResponse.json({ error: 'Adjunta el contrato en PDF.' }, { status: 400 })
  if (file.size > MAX_PDF_BYTES) return NextResponse.json({ error: 'El PDF pesa más de 15 MB.' }, { status: 400 })
  if (!field('client_name')) return NextResponse.json({ error: 'Escribe la razón social del cliente.' }, { status: 400 })
  const email = field('client_email')
  if (email && !EMAIL_RE.test(email)) return NextResponse.json({ error: 'El correo del cliente no es válido.' }, { status: 400 })

  const pdf = Buffer.from(await file.arrayBuffer())
  const admin = supabaseAdmin()
  try {
    await inspectUploadedPdf(pdf)
    const path = await uploadPdf(admin, ctx.accountId, 'contrato', pdf)
    // Through the caller's client: RLS and the numbering trigger apply.
    const { data, error } = await ctx.supabase
      .from('ops_contracts')
      .insert({
        account_id: ctx.accountId,
        kind: field('kind') === 'venta' ? 'venta' : 'mantenimiento',
        client_name: field('client_name'),
        client_email: email || null,
        title: field('title') || null,
        external_pdf_path: path,
      })
      .select('id')
      .single()
    if (error || !data) {
      await removePdfs(admin, [path])
      throw error ?? new Error('insert')
    }
    return NextResponse.json({ ok: true, id: data.id })
  } catch (err) {
    if (err instanceof PdfInputError) return NextResponse.json({ error: err.message }, { status: 400 })
    console.error('[contratos/subir]', err)
    return NextResponse.json({ error: 'No se pudo subir el contrato.' }, { status: 500 })
  }
}
