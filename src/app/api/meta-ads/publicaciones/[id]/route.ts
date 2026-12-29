import { NextResponse } from 'next/server'
import { isPlanId } from '@/lib/operaciones/meta-ads-plan'
import { planRequest } from '@/lib/operaciones/meta-ads-plans-guard'
import { parsePost } from '@/lib/operaciones/social-posts'
import { deletePost, savePost } from '@/lib/operaciones/social-posts-server'

type Params = { params: Promise<{ id: string }> }
const notFound = () => NextResponse.json({ error: 'Publicación no encontrada.' }, { status: 404 })

/** PUT /api/meta-ads/publicaciones/:id: edits a post that has not gone out. */
export async function PUT(request: Request, { params }: Params) {
  const ctx = await planRequest('social-posts', 30)
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!isPlanId(id)) return notFound()
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const parsed = parsePost(body, ctx.accountId)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const r = await savePost({ ...ctx, post: parsed.post, schedule: body?.programar === true, id })
  return r.ok ? NextResponse.json({ id: r.id }) : NextResponse.json({ error: r.error }, { status: r.status })
}

/** DELETE /api/meta-ads/publicaciones/:id: takes it off the calendar; never deletes anything in Meta. */
export async function DELETE(_request: Request, { params }: Params) {
  const ctx = await planRequest('social-posts', 30)
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!isPlanId(id)) return notFound()
  const r = await deletePost(ctx.accountId, id)
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status })
}
