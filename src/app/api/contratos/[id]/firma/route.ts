import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { loadContract } from '@/lib/contratos/server'
import { contractProblems } from '@/lib/contratos/model'
import { FirmaError, signForIssuer, signatureImage } from '@/lib/contratos/firma'
import { CertError } from '@/lib/facturacion/cert'

/**
 * POST /api/contratos/:id/firma — the owner signs for EBIA.
 * body: { method: 'certificado' | 'dibujo', name, title?, image? }
 * Signing again voids the previous link. DELETE voids the open link.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('owner')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`contratos-firma:${ctx.userId}`, { limit: 10, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const method = body?.method
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 120) : ''
  const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 120) : ''
  if ((method !== 'certificado' && method !== 'dibujo') || !name) {
    return NextResponse.json({ error: 'Escribe quién firma por EBIA.' }, { status: 400 })
  }
  const { id } = await params
  try {
    const found = await loadContract(ctx.supabase, ctx.accountId, id)
    if (!found) return NextResponse.json({ error: 'Contrato no encontrado.' }, { status: 404 })
    if (!['aprobado', 'enviado'].includes(found.contract.status)) {
      return NextResponse.json({ error: 'Solo se firman contratos aprobados.' }, { status: 409 })
    }
    const missing = contractProblems(found.contract)
    if (missing.length) return NextResponse.json({ error: `Falta completar: ${missing.join(', ')}.` }, { status: 409 })
    const res = await signForIssuer(supabaseAdmin(), {
      contract: found.contract,
      accountId: ctx.accountId,
      userId: ctx.userId,
      quoteNumber: found.quoteNumber,
      name,
      title: title || null,
      method,
      image: method === 'dibujo' ? signatureImage(body?.image) : null,
    })
    return NextResponse.json({ ok: true, id: res.id })
  } catch (err) {
    if (err instanceof FirmaError) return NextResponse.json({ error: err.message }, { status: err.status })
    if (err instanceof CertError) return NextResponse.json({ error: err.message }, { status: 409 })
    console.error('[contratos/firma]', err)
    return NextResponse.json({ error: 'No se pudo firmar el contrato.' }, { status: 500 })
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  let ctx
  try {
    ctx = await requireRole('owner')
  } catch (err) {
    return toErrorResponse(err)
  }
  const { id } = await params
  const { error } = await supabaseAdmin()
    .from('ops_contract_signatures')
    .update({ status: 'anulada' })
    .eq('contract_id', id)
    .eq('account_id', ctx.accountId)
    .eq('status', 'pendiente')
  if (error) {
    console.error('[contratos/firma] void', error)
    return NextResponse.json({ error: 'No se pudo anular el enlace.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
