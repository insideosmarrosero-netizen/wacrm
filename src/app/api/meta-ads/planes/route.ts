import { NextResponse } from 'next/server'
import { parsePlan } from '@/lib/operaciones/meta-ads-plan'
import { planRequest } from '@/lib/operaciones/meta-ads-plans-guard'
import { savePlan } from '@/lib/operaciones/meta-ads-plans-server'

/** POST /api/meta-ads/planes: saves a new campaign draft. Nothing reaches Meta. */
export async function POST(request: Request) {
  const ctx = await planRequest('meta-ads-planes', 30)
  if (ctx instanceof Response) return ctx
  const parsed = parsePlan(await request.json().catch(() => null), ctx.accountId)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const r = await savePlan({ ...ctx, plan: parsed.plan })
  return r.ok ? NextResponse.json({ id: r.id }, { status: 201 }) : NextResponse.json({ error: r.error }, { status: r.status })
}
