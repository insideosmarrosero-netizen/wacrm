import {
  CITIES,
  addDays,
  planName,
  type Objective,
  type PlanInput,
} from "./meta-ads-plan"
import { graph, graphConfig, type GraphFailure } from "./meta-ads-graph"

/**
 * Creates one campaign in Meta from a plan (server only): campaign, ad set,
 * image, creative and ad. The campaign is created PAUSED, which is what
 * keeps it from spending. The ad set and the ad inside are ACTIVE so that
 * activating the campaign in the CRM is enough to run it.
 *
 * Besides the account and token it needs META_ADS_PAGE_ID, and a token with
 * pages_read_engagement and pages_manage_ads on that Page.
 */

const WEBSITE = "https://saluddignaecuador.com"
/** Workcare ads land on its free assessment; the labels show there and in the CRM where the company came from. */
const WORKCARE_LINK = `${WEBSITE}/empresas/diagnostico/?utm_source=meta&utm_medium=anuncio&utm_campaign=wc-anuncios`
const WHATSAPP_LINK = "https://api.whatsapp.com/send"

const GOALS: Record<Objective, { objective: string; optimization: string; destination?: string }> = {
  whatsapp: { objective: "OUTCOME_ENGAGEMENT", optimization: "CONVERSATIONS", destination: "WHATSAPP" },
  web: { objective: "OUTCOME_TRAFFIC", optimization: "LINK_CLICKS", destination: "WEBSITE" },
  awareness: { objective: "OUTCOME_AWARENESS", optimization: "REACH" },
}

export type CreatedIds = {
  meta_campaign_id: string
  meta_adset_id: string
  meta_creative_id: string
  meta_ad_id: string
}

type Config = { token: string; account: string; page: string; instagram?: string }

function createConfig(): Config | GraphFailure {
  const cfg = graphConfig()
  if ("ok" in cfg) return cfg
  const page = process.env.META_ADS_PAGE_ID?.trim() ?? ""
  if (!/^[0-9]{5,25}$/.test(page)) {
    return {
      ok: false,
      status: 503,
      code: "not_configured",
      error: "Falta conectar la página de Facebook: configura META_ADS_PAGE_ID en el servidor.",
    }
  }
  const instagram = process.env.META_ADS_INSTAGRAM_USER_ID?.trim()
  return { ...cfg, page, ...(instagram ? { instagram } : {}) }
}

export function campaignParams(plan: PlanInput): Record<string, string> {
  return {
    name: planName(plan),
    objective: GOALS[plan.objective].objective,
    status: "PAUSED",
    special_ad_categories: "[]",
    is_adset_budget_sharing_enabled: "false",
    ...(plan.total_cap_cents ? { spend_cap: String(plan.total_cap_cents) } : {}),
  }
}

export function adSetParams(plan: PlanInput, campaignId: string, page: string, today: string): Record<string, string> {
  const goal = GOALS[plan.objective]
  return {
    name: planName(plan),
    campaign_id: campaignId,
    status: "ACTIVE",
    daily_budget: String(plan.daily_budget_cents),
    billing_event: "IMPRESSIONS",
    optimization_goal: goal.optimization,
    bid_strategy: "LOWEST_COST_WITHOUT_CAP",
    ...(goal.destination ? { destination_type: goal.destination } : {}),
    ...(plan.objective === "web" ? {} : { promoted_object: JSON.stringify({ page_id: page }) }),
    targeting: JSON.stringify({
      geo_locations: {
        custom_locations: CITIES[plan.city].map((c) => ({ ...c, radius: plan.radius_km, distance_unit: "kilometer" })),
      },
      age_min: plan.age_min,
      age_max: plan.age_max,
      publisher_platforms: ["facebook", "instagram"],
      // 0 keeps the ages above as limits; with 1 Meta treats them as hints.
      targeting_automation: { advantage_audience: 0 },
    }),
    // A plan that starts today starts now: midnight is already in the past.
    ...(plan.starts_on > today ? { start_time: `${plan.starts_on}T00:00:00-0500` } : {}),
    end_time: `${addDays(plan.ends_on, 1)}T00:00:00-0500`,
  }
}

export function creativeParams(plan: PlanInput, imageHash: string, page: string, instagram?: string): Record<string, string> {
  const whatsapp = plan.objective === "whatsapp"
  const link = whatsapp ? WHATSAPP_LINK : plan.service === "workcare" ? WORKCARE_LINK : WEBSITE
  return {
    name: planName(plan),
    object_story_spec: JSON.stringify({
      page_id: page,
      ...(instagram ? { instagram_user_id: instagram } : {}),
      link_data: {
        link,
        message: plan.body,
        name: plan.headline,
        image_hash: imageHash,
        call_to_action: whatsapp
          ? { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP" } }
          : { type: "LEARN_MORE", value: { link } },
      },
    }),
  }
}

/** Everything that can be checked before anything is created in Meta. */
export async function checkReady(): Promise<{ ok: true; config: Config } | GraphFailure> {
  const config = createConfig()
  if ("ok" in config) return config
  const r = await graph(config.token, config.account, { fields: "currency" })
  if (!r.ok) return r
  // Budgets are written in US dollars; another currency would spend a different amount.
  if (r.body.currency !== "USD") {
    return { ok: false, status: 409, error: `La cuenta publicitaria no está en dólares (${String(r.body.currency ?? "sin moneda")}). No se envió nada.` }
  }
  return { ok: true, config }
}

async function create(config: Config, edge: string, params: Record<string, string>): Promise<{ ok: true; id: string } | GraphFailure> {
  const r = await graph(config.token, `${config.account}/${edge}`, params, "POST")
  if (!r.ok) return r
  return typeof r.body.id === "string" ? { ok: true, id: r.body.id } : { ok: false, status: 502, error: "Meta no devolvió el identificador.", uncertain: true }
}

export function createCampaign(config: Config, plan: PlanInput) {
  return create(config, "campaigns", campaignParams(plan))
}

/** Fills an existing campaign: ad set, image, creative and ad. */
export async function fillCampaign(
  config: Config,
  plan: PlanInput,
  campaignId: string,
  image: Uint8Array,
  today: string,
): Promise<{ ok: true; ids: CreatedIds } | GraphFailure> {
  const adset = await create(config, "adsets", adSetParams(plan, campaignId, config.page, today))
  if (!adset.ok) return adset

  const upload = await graph(config.token, `${config.account}/adimages`, { bytes: Buffer.from(image).toString("base64") }, "POST")
  if (!upload.ok) return upload
  const images = Object.values((upload.body.images ?? {}) as Record<string, { hash?: unknown }>)
  const hash = images[0]?.hash
  if (typeof hash !== "string") return { ok: false, status: 502, error: "Meta no aceptó la imagen." }

  const creative = await create(config, "adcreatives", creativeParams(plan, hash, config.page, config.instagram))
  if (!creative.ok) return creative

  const ad = await create(config, "ads", {
    name: planName(plan),
    adset_id: adset.id,
    creative: JSON.stringify({ creative_id: creative.id }),
    status: "ACTIVE",
  })
  if (!ad.ok) return ad
  return {
    ok: true,
    ids: { meta_campaign_id: campaignId, meta_adset_id: adset.id, meta_creative_id: creative.id, meta_ad_id: ad.id },
  }
}

/** The ad inside a campaign left by an interrupted send, or null when it never got one. */
export async function findAd(config: Config, campaignId: string): Promise<{ ok: true; adId: string | null } | GraphFailure> {
  const r = await graph(config.token, `${campaignId}/ads`, { fields: "id", limit: "1" })
  if (!r.ok) return r
  const first = Array.isArray(r.body.data) ? (r.body.data[0] as { id?: unknown } | undefined) : undefined
  return { ok: true, adId: typeof first?.id === "string" ? first.id : null }
}

/** Removes an unfinished campaign this CRM created moments before. */
export async function removeCampaign(config: Config, campaignId: string): Promise<{ ok: true } | GraphFailure> {
  const r = await graph(config.token, campaignId, {}, "DELETE")
  if (!r.ok) return r
  return r.body.success === true ? { ok: true } : { ok: false, status: 502, error: "Meta no confirmó el borrado." }
}
