import { NextResponse } from 'next/server'
import { isPlanId, parsePlan } from '@/lib/operaciones/meta-ads-plan'
import { planRequest } from '@/lib/operaciones/meta-ads-plans-guard'
import { deletePlan, savePlan } from '@/lib/operaciones/meta-ads-plans-server'

type Params = { params: Promise<{ id: string }> }
const notFound = () => NextResponse.json({ error: 'Campaña no encontrada.' }, { status: 404 })

/** PUT /api/meta-ads/planes/:id: edits a draft, or a plan Meta did not accept. */
export async function PUT(request: Request, { params }: Params) {
  const ctx = await planRequest('meta-ads-planes', 30)
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!isPlanId(id)) return notFound()
  const parsed = parsePlan(await request.json().catch(() => null), ctx.accountId)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const r = await savePlan({ ...ctx, plan: parsed.plan, id })
  return r.ok ? NextResponse.json({ id: r.id }) : NextResponse.json({ error: r.error }, { status: r.status })
}

/** DELETE /api/meta-ads/planes/:id: removes a draft from the CRM. Never deletes anything in Meta. */
export async function DELETE(_request: Request, { params }: Params) {
  const ctx = await planRequest('meta-ads-planes', 30)
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!isPlanId(id)) return notFound()
  const r = await deletePlan(ctx.accountId, id)
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status })
}
