import { NextResponse, after } from 'next/server'
import { isPlanId } from '@/lib/operaciones/meta-ads-plan'
import { planRequest } from '@/lib/operaciones/meta-ads-plans-guard'
import { retryPost, runDueSocialPosts } from '@/lib/operaciones/social-posts-server'

/** POST /api/meta-ads/publicaciones/:id/reintentar: publishes now where it failed. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await planRequest('social-retry', 5)
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!isPlanId(id)) return NextResponse.json({ error: 'Publicación no encontrada.' }, { status: 404 })
  const r = await retryPost(ctx.accountId, id)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  after(() => runDueSocialPosts())
  return NextResponse.json({ ok: true })
}
