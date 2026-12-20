import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { isCampaignAction, isCampaignId } from '@/lib/operaciones/meta-ads'
import { changeCampaignStatus } from '@/lib/operaciones/meta-ads-server'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

/**
 * POST /api/meta-ads/campanas/:id/estado   body: { estado: "ACTIVE" | "PAUSED" }
 * Pauses or activates one campaign of EBIA Publicidad through Make.
 * Admins and the owner only; every attempt is written to meta_ads_log.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('admin')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`meta-ads-estado:${ctx.userId}`, { limit: 10, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const { id } = await params
  if (!isCampaignId(id)) return NextResponse.json({ error: 'Campaña no encontrada.' }, { status: 404 })
  const body = (await request.json().catch(() => null)) as { estado?: unknown } | null
  if (!isCampaignAction(body?.estado)) {
    return NextResponse.json({ error: 'Estado no válido: usa ACTIVE o PAUSED.' }, { status: 400 })
  }

  const result = await changeCampaignStatus({
    accountId: ctx.accountId,
    campaignId: id,
    action: body.estado,
    source: 'manual',
    userId: ctx.userId,
  })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ ok: true, campaign_id: id, estado: body.estado, nombre: result.campaignName })
}
