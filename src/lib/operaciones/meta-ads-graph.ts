/**
 * Meta's Marketing API for one ad account (server only). The token stays in
 * the server environment and is sent in the Authorization header, never in
 * a URL. It needs ads_read to list and ads_management to pause/activate.
 * Creating campaigns is in meta-ads-create.
 */

/** `uncertain`: Meta may have applied the request even though no answer arrived. */
export type GraphFailure = { ok: false; error: string; status: number; code?: "not_configured"; uncertain?: true }
export type GraphCampaign = { id: string; name: string; effective_status: string }

const TIMEOUT_MS = 20_000
const PAGE_SIZE = 100
const MAX_PAGES = 5

const TOKEN_ERRORS = new Set([102, 190])
const PERMISSION_ERRORS = new Set([3, 10])
const RATE_ERRORS = new Set([4, 17, 32, 613])

export type GraphBody = Record<string, unknown> & { error?: { code?: number; message?: string; fbtrace_id?: string; error_user_msg?: string } }

export function graphConfig(): { token: string; account: string } | GraphFailure {
  const token = process.env.META_ADS_ACCESS_TOKEN?.trim()
  const id = process.env.META_ADS_ACCOUNT_ID?.trim().replace(/^act_/, "")
  if (!token || !id) {
    return {
      ok: false,
      status: 503,
      code: "not_configured",
      error: "Falta conectar la cuenta publicitaria: configura META_ADS_ACCOUNT_ID y META_ADS_ACCESS_TOKEN en el servidor.",
    }
  }
  if (!/^[0-9]{5,25}$/.test(id)) {
    return { ok: false, status: 503, code: "not_configured", error: "META_ADS_ACCOUNT_ID no es válido: debe ser solo el número de la cuenta." }
  }
  return { token, account: `act_${id}` }
}

/** What the token was being used for, to name the permissions it lacks. */
export type GraphUse = "ads" | "page" | "cover"

const MISSING_PERMISSION: Record<GraphUse, string> = {
  ads: "El token no tiene permiso sobre esta cuenta publicitaria (ads_read y ads_management).",
  page: "El token no tiene permiso para publicar en la página o en su Instagram (pages_manage_posts, pages_read_engagement, instagram_basic e instagram_content_publish).",
  cover: "Al token le faltan los permisos para la portada (pages_manage_engagement y pages_read_user_content).",
}

function explain(httpStatus: number, code: number | undefined, detail?: string, use: GraphUse = "ads"): { error: string; status: number } {
  if (code !== undefined && TOKEN_ERRORS.has(code)) {
    return { status: 502, error: "Meta rechazó el token: venció o fue revocado. Genera uno nuevo." }
  }
  if (code !== undefined && (PERMISSION_ERRORS.has(code) || (code >= 200 && code < 300))) {
    return { status: 502, error: MISSING_PERMISSION[use] }
  }
  if (httpStatus === 429 || (code !== undefined && (RATE_ERRORS.has(code) || (code >= 80000 && code < 80015)))) {
    return { status: 429, error: "Meta limitó las consultas por ahora. Intenta de nuevo en unos minutos." }
  }
  const why = detail?.trim().slice(0, 300)
  return { status: 502, error: `Meta no aceptó la solicitud${code === undefined ? "" : ` (código ${code})`}${why ? `: ${why}` : "."}` }
}

export function graphVersion(): string {
  return process.env.META_ADS_API_VERSION?.trim() || "v26.0"
}

export async function graph(
  token: string,
  path: string,
  /** FormData only for POST, when a file travels with it. */
  params: Record<string, string> | FormData,
  method: "GET" | "POST" | "DELETE" = "GET",
  use: GraphUse = "ads",
  version = graphVersion(),
): Promise<{ ok: true; body: GraphBody } | GraphFailure> {
  const form = params instanceof FormData
  const qs = new URLSearchParams(form ? undefined : params)
  const base = `https://graph.facebook.com/${version}/${path}`
  try {
    const res = await fetch(method === "GET" && qs.size ? `${base}?${qs}` : base, {
      method,
      headers: { Authorization: `Bearer ${token}` },
      ...(method === "POST" ? { body: form ? params : qs } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    })
    const body = (await res.json().catch(() => null)) as GraphBody | null
    if (!res.ok || !body || body.error) {
      console.warn("[meta-ads] Graph", res.status, body?.error?.code, body?.error?.message, body?.error?.fbtrace_id)
      return { ok: false, ...explain(res.status, body?.error?.code, body?.error?.error_user_msg, use) }
    }
    return { ok: true, body }
  } catch (err) {
    if ((err as Error)?.name === "TimeoutError") return { ok: false, status: 504, error: "Meta tardó demasiado en responder.", uncertain: true }
    console.error("[meta-ads] Graph fetch failed", err)
    return { ok: false, status: 502, error: "No se pudo contactar a Meta.", uncertain: true }
  }
}

export async function graphCampaigns(): Promise<{ ok: true; campaigns: GraphCampaign[] } | GraphFailure> {
  const cfg = graphConfig()
  if ("ok" in cfg) return cfg
  const campaigns: GraphCampaign[] = []
  let after: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await graph(cfg.token, `${cfg.account}/campaigns`, {
      fields: "id,name,effective_status",
      limit: String(PAGE_SIZE),
      ...(after ? { after } : {}),
    })
    if (!r.ok) return r
    for (const c of Array.isArray(r.body.data) ? (r.body.data as Record<string, unknown>[]) : []) {
      if (c.id) campaigns.push({ id: String(c.id), name: String(c.name ?? ""), effective_status: String(c.effective_status ?? "") })
    }
    const paging = r.body.paging as { next?: string; cursors?: { after?: string } } | undefined
    after = paging?.next ? paging.cursors?.after : undefined
    if (!after) break
  }
  return { ok: true, campaigns }
}

/** Account totals of the last 30 days; null when there was no activity. */
export async function graphKpis(): Promise<{ ok: true; kpis: Record<string, unknown> | null } | GraphFailure> {
  const cfg = graphConfig()
  if ("ok" in cfg) return cfg
  const r = await graph(cfg.token, `${cfg.account}/insights`, {
    fields: "account_name,spend,impressions,reach,clicks",
    date_preset: "last_30d",
  })
  if (!r.ok) return r
  const rows = Array.isArray(r.body.data) ? (r.body.data as Record<string, unknown>[]) : []
  return { ok: true, kpis: rows[0] ?? null }
}

/** The caller must have checked that the campaign belongs to the account. */
export async function graphSetStatus(campaignId: string, status: "ACTIVE" | "PAUSED"): Promise<{ ok: true } | GraphFailure> {
  const cfg = graphConfig()
  if ("ok" in cfg) return cfg
  const r = await graph(cfg.token, campaignId, { status }, "POST")
  if (!r.ok) return r
  return r.body.success === true ? { ok: true } : { ok: false, status: 502, error: "Meta no confirmó el cambio." }
}
