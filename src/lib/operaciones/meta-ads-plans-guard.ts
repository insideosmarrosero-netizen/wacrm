import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { META_ADS } from './meta-ads-config'

/** Shared gate of the plan routes: this brand creates campaigns, the caller is admin or owner, and is not hammering. */
export async function planRequest(bucket: string, limit: number): Promise<{ accountId: string; userId: string } | Response> {
  if (META_ADS.provider !== 'graph') return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  try {
    const ctx = await requireRole('admin')
    const rate = checkRateLimit(`${bucket}:${ctx.userId}`, { limit, windowMs: 60_000 })
    if (!rate.success) return rateLimitResponse(rate)
    return { accountId: ctx.accountId, userId: ctx.userId }
  } catch (err) {
    return toErrorResponse(err)
  }
}
