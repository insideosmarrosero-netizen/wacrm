import { NextResponse } from 'next/server'
import { isPlanId } from '@/lib/operaciones/meta-ads-plan'
import { planRequest } from '@/lib/operaciones/meta-ads-plans-guard'
import { sendPlan } from '@/lib/operaciones/meta-ads-plans-server'

/** POST /api/meta-ads/planes/:id/enviar: creates the saved campaign in Meta, paused. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await planRequest('meta-ads-enviar', 5)
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!isPlanId(id)) return NextResponse.json({ error: 'Campaña no encontrada.' }, { status: 404 })
  const r = await sendPlan({ ...ctx, id })
  return r.ok ? NextResponse.json({ ok: true, nombre: r.name }) : NextResponse.json({ error: r.error }, { status: r.status })
}
