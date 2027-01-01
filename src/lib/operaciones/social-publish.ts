import { graph, graphVersion, type GraphFailure } from "./meta-ads-graph"
import type { Format } from "./social-posts"

/**
 * Publishes on a Facebook Page and the Instagram account linked to it
 * (server only). Uses META_ADS_ACCESS_TOKEN and META_ADS_PAGE_ID; the Page
 * token and the Instagram id are read from the Page itself.
 */

export type SocialTarget = { token: string; page: string; instagram: string | null }

const UPLOAD_TIMEOUT_MS = 120_000

export async function socialTarget(): Promise<{ ok: true; target: SocialTarget } | GraphFailure> {
  const token = process.env.META_ADS_ACCESS_TOKEN?.trim()
  const page = process.env.META_ADS_PAGE_ID?.trim() ?? ""
  if (!token || !/^[0-9]{5,25}$/.test(page)) {
    return {
      ok: false,
      status: 503,
      code: "not_configured",
      error: "Falta conectar la página de Facebook: configura META_ADS_PAGE_ID y META_ADS_ACCESS_TOKEN en el servidor.",
    }
  }
  const r = await graph(token, page, { fields: "access_token,instagram_business_account" }, "GET", "page")
  if (!r.ok) return r
  if (typeof r.body.access_token !== "string") {
    return { ok: false, status: 502, error: "El token no puede publicar en la página: revisa el acceso del usuario del sistema." }
  }
  const ig = (r.body.instagram_business_account as { id?: unknown } | undefined)?.id
  return { ok: true, target: { token: r.body.access_token, page, instagram: typeof ig === "string" ? ig : null } }
}

export const NO_INSTAGRAM = "La página de Facebook no tiene conectada una cuenta profesional de Instagram."

type Created = { ok: true; id: string } | GraphFailure

function idOf(r: Awaited<ReturnType<typeof graph>>, key = "id"): Created {
  if (!r.ok) return r
  const id = r.body[key] ?? r.body.id
  return typeof id === "string" ? { ok: true, id } : { ok: false, status: 502, error: "Meta no devolvió el identificador.", uncertain: true }
}

/**
 * Links cannot be tapped in an Instagram caption, so people type them: this
 * drops the protocol and the utm_ labels, which Facebook does keep.
 */
export function instagramCaption(caption: string): string {
  return caption.replace(/https?:\/\/(\S+?)\/?\?utm_\S+/g, "$1")
}

/** Meta's "AI info" label, declared when the container or the reel is created. A carousel takes it only on the group. */
const aiLabel = (ai: boolean): Record<string, string> => (ai ? { is_ai_generated: "true" } : {})

/** Step 1 on Instagram: Meta downloads the file. Nothing is visible yet. */
export async function createContainer(t: SocialTarget, ig: string, post: { format: Format; caption: string; mediaUrls: string[]; coverUrl: string | null; ai: boolean }): Promise<Created> {
  if (post.format === "carousel") return createCarousel(t, ig, instagramCaption(post.caption), post.mediaUrls, post.ai)
  const [mediaUrl] = post.mediaUrls
  const media: Record<string, string> =
    post.format === "reel"
      ? { media_type: "REELS", video_url: mediaUrl, share_to_feed: "true", ...(post.coverUrl ? { cover_url: post.coverUrl } : {}) }
      : { image_url: mediaUrl, ...(post.format === "story" ? { media_type: "STORIES" } : {}) }
  return idOf(await graph(t.token, `${ig}/media`, { ...media, ...aiLabel(post.ai), ...(post.caption ? { caption: instagramCaption(post.caption) } : {}) }, "POST", "page"))
}

/** One container per slide, then the one that groups them. Cut short, it starts over with new ones: none is visible. */
async function createCarousel(t: SocialTarget, ig: string, caption: string, mediaUrls: string[], ai: boolean): Promise<Created> {
  const children: string[] = []
  for (const url of mediaUrls) {
    const c = idOf(await graph(t.token, `${ig}/media`, { image_url: url, is_carousel_item: "true" }, "POST", "page"))
    if (!c.ok) return c
    children.push(c.id)
  }
  for (const id of children) {
    const s = await containerStatus(t, id)
    if (!s.ok) return s
    if (s.status === "ERROR" || s.status === "EXPIRED") return { ok: false, status: 502, error: "no pudo procesar una de las imágenes del carrusel." }
    if (s.status !== "FINISHED") return { ok: false, status: 504, error: "tardó demasiado en procesar las imágenes.", uncertain: true }
  }
  return idOf(await graph(t.token, `${ig}/media`, { media_type: "CAROUSEL", children: children.join(","), ...aiLabel(ai), ...(caption ? { caption } : {}) }, "POST", "page"))
}

export type ContainerStatus = "IN_PROGRESS" | "FINISHED" | "PUBLISHED" | "ERROR" | "EXPIRED"

export async function containerStatus(t: SocialTarget, container: string): Promise<{ ok: true; status: ContainerStatus } | GraphFailure> {
  const r = await graph(t.token, container, { fields: "status_code" }, "GET", "page")
  return r.ok ? { ok: true, status: String(r.body.status_code) as ContainerStatus } : r
}

/** Step 2 on Instagram: makes it public. */
export async function publishContainer(t: SocialTarget, ig: string, container: string): Promise<Created> {
  return idOf(await graph(t.token, `${ig}/media_publish`, { creation_id: container }, "POST", "page"))
}

/** Facebook photo in the Page's feed: public as soon as Meta answers. */
export async function publishPagePhoto(t: SocialTarget, caption: string, mediaUrl: string): Promise<Created> {
  return idOf(await graph(t.token, `${t.page}/photos`, { url: mediaUrl, caption, published: "true" }, "POST", "page"), "post_id")
}

/** Photos take the label only by editing the post once it is out, from this version of the API on. */
const LABEL_VERSION = "v27.0"

export async function labelPagePost(t: SocialTarget, postId: string): Promise<{ ok: true } | GraphFailure> {
  const newer = parseFloat(graphVersion().slice(1)) > parseFloat(LABEL_VERSION.slice(1))
  const r = await graph(t.token, postId, aiLabel(true), "POST", "page", newer ? graphVersion() : LABEL_VERSION)
  if (!r.ok) return r
  return r.body.success === true ? { ok: true } : { ok: false, status: 502, error: "Facebook no confirmó la etiqueta." }
}

/** Uploads the slides of a carousel. Nothing is visible yet. */
export async function preparePagePhotos(t: SocialTarget, mediaUrls: string[]): Promise<{ ok: true; ids: string[] } | GraphFailure> {
  const ids: string[] = []
  for (const url of mediaUrls) {
    const p = idOf(await graph(t.token, `${t.page}/photos`, { url, published: "false" }, "POST", "page"))
    if (!p.ok) return p
    ids.push(p.id)
  }
  return { ok: true, ids }
}

/** Makes the uploaded slides public as one post with several photos. */
export async function publishPagePhotos(t: SocialTarget, caption: string, ids: string[]): Promise<Created> {
  const attached = Object.fromEntries(ids.map((id, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: id })]))
  return idOf(await graph(t.token, `${t.page}/feed`, { message: caption, ...attached }, "POST", "page"))
}

/** Uploads what a Facebook story or reel needs. Nothing is visible yet. */
export async function prepareFacebook(t: SocialTarget, format: "story" | "reel", mediaUrl: string, readFile: () => Promise<Uint8Array | null>): Promise<Created> {
  if (format === "story") {
    return idOf(await graph(t.token, `${t.page}/photos`, { url: mediaUrl, published: "false" }, "POST", "page"))
  }
  const start = idOf(await graph(t.token, `${t.page}/video_reels`, { upload_phase: "start" }, "POST", "page"), "video_id")
  if (!start.ok) return start
  const file = await readFile()
  if (!file) return { ok: false, status: 502, error: "No se pudo leer el video." }
  try {
    const res = await fetch(`https://rupload.facebook.com/video-upload/${graphVersion()}/${start.id}`, {
      method: "POST",
      headers: { Authorization: `OAuth ${t.token}`, offset: "0", file_size: String(file.length), "Content-Type": "application/octet-stream" },
      body: file as BodyInit,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      cache: "no-store",
    })
    const body = (await res.json().catch(() => null)) as { success?: boolean } | null
    if (res.ok && body?.success) return start
    console.warn("[social] reel upload", res.status)
    return { ok: false, status: 502, error: "Facebook no aceptó el video." }
  } catch (err) {
    console.error("[social] reel upload failed", err)
    return { ok: false, status: 502, error: "No se pudo subir el video a Facebook.", uncertain: true }
  }
}

/** Makes a prepared story or reel public. */
export async function finishFacebook(t: SocialTarget, format: "story" | "reel", id: string, caption: string, ai: boolean): Promise<Created> {
  const r =
    format === "story"
      ? await graph(t.token, `${t.page}/photo_stories`, { photo_id: id }, "POST", "page")
      : await graph(t.token, `${t.page}/video_reels`, { video_id: id, upload_phase: "finish", video_state: "PUBLISHED", description: caption, ...aiLabel(ai) }, "POST", "page")
  if (!r.ok) return r
  if (r.body.success !== true && !r.body.post_id) return { ok: false, status: 502, error: "Facebook no confirmó la publicación.", uncertain: true }
  return { ok: true, id: typeof r.body.post_id === "string" ? r.body.post_id : id }
}

/** Cover of a reel already out. Facebook takes it as a file on the video, not when the reel is created. */
export async function setReelCover(t: SocialTarget, videoId: string, image: Blob): Promise<{ ok: true } | GraphFailure> {
  const form = new FormData()
  form.set("is_preferred", "true")
  form.set("source", image, "portada.jpg")
  const r = await graph(t.token, `${videoId}/thumbnails`, form, "POST", "cover")
  if (!r.ok) return r
  return r.body.success === true ? { ok: true } : { ok: false, status: 502, error: "Facebook no confirmó la portada." }
}
