import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { META_ADS } from '@/lib/operaciones/meta-ads-config'
import { graphCampaigns, graphKpis } from '@/lib/operaciones/meta-ads-graph'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

/**
 * GET /api/meta-ads/datos?fuente=meta_campanas|meta_kpis
 *
 * Campaigns and 30-day totals straight from Meta, in the same shape the
 * Make sources return, so the page renders either one. CRMs that read
 * Meta through Make (EBIA) use /api/operaciones/integraciones instead.
 */
export async function GET(request: Request) {
  if (META_ADS.provider !== 'graph') return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('viewer')
  } catch (err) {
    return toErrorResponse(err)
  }
  const fuente = new URL(request.url).searchParams.get('fuente')
  if (fuente !== 'meta_campanas' && fuente !== 'meta_kpis') {
    return NextResponse.json({ error: 'Fuente desconocida.' }, { status: 400 })
  }
  const limit = checkRateLimit(`meta-ads-datos:${ctx.userId}`, { limit: 20, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  let outputs: Record<string, unknown>
  if (fuente === 'meta_campanas') {
    const r = await graphCampaigns()
    if (!r.ok) return NextResponse.json({ error: r.error, code: r.code }, { status: r.status })
    outputs = { cuenta: META_ADS.account, campanas: r.campaigns, cantidad: r.campaigns.length }
  } else {
    const r = await graphKpis()
    if (!r.ok) return NextResponse.json({ error: r.error, code: r.code }, { status: r.status })
    outputs = { cuenta: META_ADS.account, indicadores: r.kpis ? [r.kpis] : [], datos_disponibles: r.kpis !== null }
  }
  return NextResponse.json(
    { fuente, outputs, consultado: new Date().toISOString() },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}
