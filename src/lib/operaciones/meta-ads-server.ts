import { supabaseAdmin } from '@/lib/automations/admin-client'
import { SOURCES } from '@/lib/operaciones/integraciones'
import type { CampaignAction } from '@/lib/operaciones/meta-ads'
import { META_ADS } from '@/lib/operaciones/meta-ads-config'
import { graphCampaigns, graphSetStatus } from '@/lib/operaciones/meta-ads-graph'

/**
 * Server side of Meta Ads. Salud Digna talks to Meta directly
 * (meta-ads-graph). EBIA goes through two scenarios in its Make team, which
 * use the Facebook connection that already has ads_management:
 *  - SOURCES.meta_campanas lists the campaigns of "EBIA Publicidad";
 *  - SET_STATUS_SCENARIO_ID ("Pausar o activar campaña (CRM)") changes one
 *    campaign to ACTIVE or PAUSED. Its filter refuses anything else.
 * Every change is checked against the list first, so the CRM can only touch
 * campaigns of that ad account, and is written to meta_ads_log.
 */
export const SET_STATUS_SCENARIO_ID = Number(process.env.MAKE_META_STATUS_SCENARIO_ID || 7527818)

const MAKE_API_BASE = (process.env.MAKE_API_BASE || 'https://us2.make.com/api/v2').replace(/\/+$/, '')
const TIMEOUT_MS = 40_000

type MakeResult = { ok: true; outputs: Record<string, unknown> | null } | { ok: false; error: string; status: number }

export async function runMakeScenario(scenarioId: number, data: Record<string, unknown>): Promise<MakeResult> {
  const token = process.env.MAKE_API_TOKEN
  if (!token) return { ok: false, error: 'Falta configurar MAKE_API_TOKEN en el servidor.', status: 503 }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`${MAKE_API_BASE}/scenarios/${scenarioId}/run`, {
      method: 'POST',
      headers: { Authorization: `Token ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data, responsive: true }),
      signal: controller.signal,
      cache: 'no-store',
    })
    const body = (await res.json().catch(() => null)) as
      | { outputs?: Record<string, unknown>; status?: string | number; message?: string; detail?: string }
      | null
    if (!res.ok) {
      console.warn('[meta-ads] Make', scenarioId, res.status, body?.message ?? body?.detail)
      return {
        ok: false,
        status: res.status === 429 ? 429 : 502,
        error: res.status === 401 || res.status === 403 ? 'Make rechazó la clave de API.' : 'Make no respondió correctamente.',
      }
    }
    if (String(body?.status ?? '1') === '3') {
      return { ok: false, status: 502, error: 'El escenario de Make terminó con error (revisa la conexión de Facebook).' }
    }
    return { ok: true, outputs: body?.outputs ?? null }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return { ok: false, status: 504, error: 'Make tardó demasiado en responder.' }
    console.error('[meta-ads] fetch failed', err)
    return { ok: false, status: 502, error: 'No se pudo contactar a Make.' }
  } finally {
    clearTimeout(timer)
  }
}

export type CampaignSummary = { id: string; name: string; effective_status: string }

/** Campaigns of this CRM's ad account, by id. */
export async function listCampaigns(): Promise<{ ok: true; campaigns: Map<string, CampaignSummary> } | { ok: false; error: string; status: number }> {
  if (META_ADS.provider === 'graph') {
    const g = await graphCampaigns()
    return g.ok ? { ok: true, campaigns: new Map(g.campaigns.map((c) => [c.id, c])) } : g
  }
  const r = await runMakeScenario(SOURCES.meta_campanas.scenarioId, {})
  if (!r.ok) return r
  const raw = Array.isArray(r.outputs?.campanas) ? (r.outputs!.campanas as Record<string, unknown>[]) : []
  const campaigns = new Map<string, CampaignSummary>()
  for (const c of raw) {
    const id = String(c.id ?? '')
    if (id) campaigns.set(id, { id, name: String(c.name ?? ''), effective_status: String(c.effective_status ?? '') })
  }
  return { ok: true, campaigns }
}

export interface ChangeRequest {
  accountId: string
  campaignId: string
  action: CampaignAction
  source: 'manual' | 'programado'
  userId: string | null
  scheduleId?: string | null
  campaignName?: string | null
  /** Pre-fetched list (the cron reuses one list for every due schedule). */
  campaigns?: Map<string, CampaignSummary>
}

export type ChangeResult = { ok: true; campaignName: string } | { ok: false; error: string; status: number }

/** Checks the campaign belongs to the ad account, changes it, logs the outcome. */
export async function changeCampaignStatus(req: ChangeRequest): Promise<ChangeResult> {
  let campaigns = req.campaigns
  if (!campaigns) {
    const list = await listCampaigns()
    if (!list.ok) {
      await writeLog(req, req.campaignName ?? null, false, list.error)
      return list
    }
    campaigns = list.campaigns
  }
  const found = campaigns.get(req.campaignId)
  if (!found) {
    const error = `La campaña no pertenece a la cuenta ${META_ADS.account} o ya no existe.`
    await writeLog(req, req.campaignName ?? null, false, error)
    return { ok: false, error, status: 404 }
  }
  const r = await setStatus(req.campaignId, req.action)
  const result: ChangeResult = r.ok ? { ok: true, campaignName: found.name } : r
  await writeLog(req, found.name, result.ok, result.ok ? null : result.error)
  return result
}

async function setStatus(campaignId: string, action: CampaignAction): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  if (META_ADS.provider === 'graph') return graphSetStatus(campaignId, action)
  const r = await runMakeScenario(SET_STATUS_SCENARIO_ID, { campaign_id: campaignId, estado: action })
  if (!r.ok) return r
  return r.outputs?.ok === true ? { ok: true } : { ok: false, status: 502, error: 'Meta no confirmó el cambio.' }
}

async function writeLog(req: ChangeRequest, name: string | null, ok: boolean, error: string | null) {
  const { error: dbError } = await supabaseAdmin()
    .from('meta_ads_log')
    .insert({
      account_id: req.accountId,
      campaign_id: req.campaignId,
      campaign_name: name,
      action: req.action,
      source: req.source,
      schedule_id: req.scheduleId ?? null,
      user_id: req.userId,
      ok,
      error,
    })
  if (dbError) console.error('[meta-ads] log insert failed', dbError.message)
}

type DueSchedule = {
  id: string
  account_id: string
  campaign_id: string
  campaign_name: string | null
  action: CampaignAction
  created_by: string | null
}

/**
 * Runs every due schedule. Called from /api/automations/cron (each minute).
 * meta_ads_claim_due() advances each row as it claims it, so overlapping
 * ticks never run the same schedule twice.
 */
export async function runDueMetaAdsSchedules(): Promise<{ claimed: number; ok: number }> {
  const { data, error } = await supabaseAdmin().rpc('meta_ads_claim_due', { p_limit: 20 })
  if (error) {
    // Before the migration is applied the function does not exist: stay quiet.
    if (!/meta_ads_claim_due/.test(error.message)) console.error('[meta-ads] claim failed', error.message)
    return { claimed: 0, ok: 0 }
  }
  const due = (data ?? []) as DueSchedule[]
  if (!due.length) return { claimed: 0, ok: 0 }

  const list = await listCampaigns()
  let ok = 0
  for (const s of due) {
    const req: ChangeRequest = {
      accountId: s.account_id,
      campaignId: s.campaign_id,
      action: s.action,
      source: 'programado',
      userId: s.created_by,
      scheduleId: s.id,
      campaignName: s.campaign_name,
    }
    if (!list.ok) {
      await writeLog(req, s.campaign_name, false, list.error)
      continue
    }
    const r = await changeCampaignStatus({ ...req, campaigns: list.campaigns })
    if (r.ok) ok++
  }
  return { claimed: due.length, ok }
}
