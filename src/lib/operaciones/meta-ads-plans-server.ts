import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkReady, createCampaign, fillCampaign, findAd, removeCampaign } from './meta-ads-create'
import { graphCampaigns } from './meta-ads-graph'
import {
  MEDIA_BUCKET,
  PLAN_COLUMNS,
  STALE_SEND_MS,
  ecuadorToday,
  isOwnImagePath,
  planName,
  sendProblem,
  type Plan,
  type PlanInput,
} from './meta-ads-plan'

/**
 * Database side of Meta Ads plans. Only the server writes meta_ads_plans, so
 * every caller must have checked the admin role; each query is scoped to the
 * caller's account because the service role skips RLS.
 */

type Failure = { ok: false; error: string; status: number }

const MAX_IMAGE_BYTES = 5 * 1024 * 1024

const table = () => supabaseAdmin().from('meta_ads_plans')

function dbFailure(where: string, message: string): Failure {
  console.error(`[meta-ads] plan ${where} failed`, message)
  return { ok: false, status: 500, error: 'No se pudo guardar en el CRM. Intenta de nuevo.' }
}

export async function savePlan(req: { accountId: string; userId: string; plan: PlanInput; id?: string }): Promise<{ ok: true; id: string } | Failure> {
  const row = { ...req.plan, name: planName(req.plan) }
  if (!req.id) {
    const { data, error } = await table()
      .insert({ ...row, account_id: req.accountId, created_by: req.userId })
      .select('id')
      .single()
    return error ? dbFailure('insert', error.message) : { ok: true, id: data.id as string }
  }
  const { data, error } = await table()
    .update({ ...row, updated_at: new Date().toISOString() })
    .eq('id', req.id)
    .eq('account_id', req.accountId)
    .in('status', ['draft', 'error'])
    .select('id')
  if (error) return dbFailure('update', error.message)
  return data.length ? { ok: true, id: req.id } : { ok: false, status: 409, error: 'Esta campaña ya se envió a Meta y no se puede editar aquí.' }
}

/** Drafts can always go; a sent plan only once its campaign is no longer in Meta. */
export async function deletePlan(accountId: string, id: string): Promise<{ ok: true } | Failure> {
  const { data: plan, error } = await table().select('status, meta_campaign_id').eq('id', id).eq('account_id', accountId).maybeSingle()
  if (error) return dbFailure('read', error.message)
  if (!plan) return { ok: false, status: 404, error: 'Campaña no encontrada.' }
  if (plan.status === 'sending') return { ok: false, status: 409, error: 'La campaña se está enviando a Meta.' }
  if (plan.meta_campaign_id) {
    const list = await graphCampaigns()
    if (!list.ok) return list
    if (list.campaigns.some((c) => c.id === plan.meta_campaign_id)) {
      return { ok: false, status: 409, error: 'La campaña sigue en Meta. Páusala en Administrar.' }
    }
  }
  const { error: delError } = await table().delete().eq('id', id).eq('account_id', accountId).eq('status', plan.status)
  return delError ? dbFailure('delete', delError.message) : { ok: true }
}

/**
 * Sends a plan to Meta, paused. The status change to `sending` claims the
 * row, so two clicks cannot create two campaigns. If a step fails, the
 * unfinished campaign is removed from Meta and the plan can be sent again.
 */
export async function sendPlan(req: { accountId: string; userId: string; id: string }): Promise<{ ok: true; name: string } | Failure> {
  const claimed = await claim(req.accountId, req.id)
  if (!claimed.ok) return claimed
  const plan = claimed.plan

  const finish = async (patch: Record<string, unknown>) => {
    const { error } = await table()
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', plan.id)
      .eq('account_id', req.accountId)
    if (error) console.error('[meta-ads] plan status update failed', plan.id, error.message)
    return !error
  }
  const fail = async (error: string, status = 502, patch: Record<string, unknown> = {}): Promise<Failure> => {
    await finish({ status: 'error', error, ...patch })
    return { ok: false, error, status }
  }
  const succeed = async (campaignId: string, ids: Record<string, string>) => {
    await finish({ status: 'sent', error: null, ...ids })
    await log(req.accountId, req.userId, campaignId, plan.name)
    return { ok: true as const, name: plan.name }
  }

  try {
    const today = ecuadorToday()
    const problem = sendProblem(plan, today)
    if (problem) return await fail(problem, 400)
    const image = await readImage(plan.image_path, req.accountId)
    if (!image.ok) return await fail(image.error, image.status)
    const ready = await checkReady()
    if (!ready.ok) return await fail(ready.error, ready.status)
    const { config } = ready

    // Left over from a send that was cut off or could not be cleaned up.
    if (plan.meta_campaign_id) {
      const left = await findAd(config, plan.meta_campaign_id)
      if (left.ok && left.adId) return await succeed(plan.meta_campaign_id, { meta_ad_id: left.adId })
      if (left.ok) {
        const removed = await removeCampaign(config, plan.meta_campaign_id)
        if (!removed.ok) return await fail(`No se pudo quitar de Meta el intento anterior. ${removed.error}`, removed.status)
      } else {
        // Unreadable usually means it was deleted in Meta; the list settles it.
        const list = await graphCampaigns()
        if (!list.ok) return await fail(list.error, list.status)
        if (list.campaigns.some((c) => c.id === plan.meta_campaign_id)) return await fail(left.error, left.status)
      }
      await finish({ meta_campaign_id: null })
    }

    const campaign = await createCampaign(config, plan)
    if (!campaign.ok) {
      const warn = campaign.uncertain ? ' Antes de reintentar, revisa en Administrar que no haya quedado una campaña repetida.' : ''
      return await fail(campaign.error + warn, campaign.status)
    }
    const saved = await finish({ meta_campaign_id: campaign.id })
    const filled = saved
      ? await fillCampaign(config, plan, campaign.id, image.bytes, today)
      : ({ ok: false, status: 500, error: 'No se pudo guardar en el CRM. Intenta de nuevo.' } as const)
    if (filled.ok) return await succeed(campaign.id, filled.ids)

    const removed = await removeCampaign(config, campaign.id)
    return removed.ok
      ? await fail(filled.error, filled.status, { meta_campaign_id: null })
      : await fail(`${filled.error} Quedó en Meta una campaña sin terminar, en pausa.`, filled.status, { meta_campaign_id: campaign.id })
  } catch (err) {
    console.error('[meta-ads] send failed', plan.id, err)
    return fail('Algo falló al enviar la campaña. Intenta de nuevo.', 500)
  }
}

async function claim(accountId: string, id: string): Promise<{ ok: true; plan: Plan } | Failure> {
  const now = new Date()
  const take = () =>
    table().update({ status: 'sending', error: null, updated_at: now.toISOString() }).eq('id', id).eq('account_id', accountId)
  const first = await take().in('status', ['draft', 'error']).select(PLAN_COLUMNS)
  if (first.error) return dbFailure('claim', first.error.message)
  if (first.data.length) return { ok: true, plan: first.data[0] as unknown as Plan }
  const stale = await take()
    .eq('status', 'sending')
    .lt('updated_at', new Date(now.getTime() - STALE_SEND_MS).toISOString())
    .select(PLAN_COLUMNS)
  if (stale.error) return dbFailure('claim', stale.error.message)
  if (stale.data.length) return { ok: true, plan: stale.data[0] as unknown as Plan }
  const { data } = await table().select('status').eq('id', id).eq('account_id', accountId).maybeSingle()
  if (!data) return { ok: false, status: 404, error: 'Campaña no encontrada.' }
  return { ok: false, status: 409, error: data.status === 'sent' ? 'Esta campaña ya está en Meta.' : 'La campaña ya se está enviando a Meta.' }
}

async function readImage(path: string | null, accountId: string): Promise<{ ok: true; bytes: Uint8Array } | Failure> {
  if (!isOwnImagePath(path, accountId)) return { ok: false, status: 400, error: 'Falta la imagen del anuncio.' }
  const { data, error } = await supabaseAdmin().storage.from(MEDIA_BUCKET).download(path)
  if (error || !data) return { ok: false, status: 502, error: 'No se pudo leer la imagen del anuncio. Vuelve a elegirla.' }
  const bytes = new Uint8Array(await data.arrayBuffer())
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8
  if (!isJpeg || bytes.length > MAX_IMAGE_BYTES) return { ok: false, status: 400, error: 'La imagen no es válida. Vuelve a elegirla.' }
  return { ok: true, bytes }
}

async function log(accountId: string, userId: string, campaignId: string, name: string) {
  const { error } = await supabaseAdmin()
    .from('meta_ads_log')
    .insert({ account_id: accountId, campaign_id: campaignId, campaign_name: name, action: 'Crear en pausa', source: 'manual', user_id: userId, ok: true })
  if (error) console.error('[meta-ads] log insert failed', error.message)
}
