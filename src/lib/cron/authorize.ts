import { timingSafeEqual } from 'node:crypto'
import { findActiveKeyByHash, touchLastUsed } from '@/lib/api-keys/store'
import { hashApiKey, looksLikeApiKey } from '@/lib/api-keys/keys'
import { hasScope } from '@/lib/api-keys/scopes'

/**
 * Authorize a call to one of the scheduled-job endpoints
 * (`/api/automations/cron`, `/api/flows/cron`).
 *
 * Accepts either:
 *  - the shared `AUTOMATION_CRON_SECRET` in the `x-cron-secret` header, or
 *  - a public-API key with the `cron:run` scope in `Authorization: Bearer …`.
 *
 * The API-key path lets an operator schedule the pinger (e.g. pg_cron +
 * pg_net in Supabase) without having to read the deployment's env vars.
 * The jobs themselves only drain work that is already due, so the scope
 * grants nothing beyond "run the scheduler now".
 */
export async function authorizeCron(request: Request): Promise<boolean> {
  const expected = process.env.AUTOMATION_CRON_SECRET
  const supplied = request.headers.get('x-cron-secret')
  if (expected && supplied) {
    const a = Buffer.from(supplied)
    const b = Buffer.from(expected)
    if (a.length === b.length && timingSafeEqual(a, b)) return true
  }

  const header = request.headers.get('authorization')
  if (!header) return false
  const presented = header.replace(/^\s*bearer\s+/i, '').trim()
  if (!presented || !looksLikeApiKey(presented)) return false
  const row = await findActiveKeyByHash(hashApiKey(presented))
  if (!row || !hasScope(row.scopes, 'cron:run')) return false
  touchLastUsed(row.id)
  return true
}
