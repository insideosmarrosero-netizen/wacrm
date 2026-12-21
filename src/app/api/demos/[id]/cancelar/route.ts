import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { cancelDemo } from '@/lib/demos/server'

/** POST /api/demos/:id/cancelar — cancela la demo y borra su evento de Google. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const { id } = await params
  const r = await cancelDemo(ctx.accountId, id)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
  return NextResponse.json({ ok: true, aviso: r.error ?? null })
}
