import { NextResponse } from 'next/server'
import { planRequest } from '@/lib/operaciones/meta-ads-plans-guard'
import { parsePost } from '@/lib/operaciones/social-posts'
import { savePost } from '@/lib/operaciones/social-posts-server'

/** POST /api/meta-ads/publicaciones: new post. `programar: true` schedules it; otherwise it is a draft. */
export async function POST(request: Request) {
  const ctx = await planRequest('social-posts', 30)
  if (ctx instanceof Response) return ctx
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const parsed = parsePost(body, ctx.accountId)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const r = await savePost({ ...ctx, post: parsed.post, schedule: body?.programar === true })
  return r.ok ? NextResponse.json({ id: r.id }, { status: 201 }) : NextResponse.json({ error: r.error }, { status: r.status })
}
