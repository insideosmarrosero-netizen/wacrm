import { supabaseAdmin } from '@/lib/automations/admin-client'
import { isOwnImagePath } from './meta-ads-plan'
import type { GraphFailure } from './meta-ads-graph'
import { SOCIAL_BUCKET, isVideoPath, missingFile, postFiles, scheduleProblem, type Post, type PostInput } from './social-posts'
import {
  NO_INSTAGRAM,
  containerStatus,
  createContainer,
  finishFacebook,
  labelPagePost,
  prepareFacebook,
  preparePagePhotos,
  publishContainer,
  publishPagePhoto,
  publishPagePhotos,
  setReelCover,
  socialTarget,
  type SocialTarget,
} from './social-publish'

/**
 * Database side of the Instagram and Facebook posts. Only the server writes
 * social_posts, so every caller must have checked the admin role; each query
 * is scoped to the caller's account because the service role skips RLS.
 */

type Failure = { ok: false; error: string; status: number }
type Row = Post & {
  account_id: string
  started_at: string | null
  ig_container_id: string | null
  fb_attempted: boolean
  fb_ai_labeled: boolean
  fb_cover_set: boolean
}

/** Keeps trying this long when Meta is busy or still processing a video. */
const GIVE_UP_MS = 30 * 60_000
/** Facebook may refuse a cover while it still processes the reel; after this the reel keeps a frame of its own. */
const COVER_GIVE_UP_MS = 5 * 60_000
/** After an outage, a post this late no longer goes out by itself. */
const TOO_LATE_MS = 2 * 3_600_000
const PER_TICK = 10
const POLLS = 5
const POLL_MS = 3_000

const table = () => supabaseAdmin().from('social_posts')
const now = () => new Date().toISOString()

function dbFailure(where: string, message: string): Failure {
  console.error(`[social] ${where} failed`, message)
  return { ok: false, status: 500, error: 'No se pudo guardar en el CRM. Intenta de nuevo.' }
}

/** Saves as a draft, or schedules. Scheduling checks first that Meta is connected. */
export async function savePost(req: {
  accountId: string
  userId: string
  post: PostInput
  schedule: boolean
  id?: string
}): Promise<{ ok: true; id: string } | Failure> {
  if (req.schedule) {
    const problem = scheduleProblem(req.post, new Date())
    if (problem) return { ok: false, status: 400, error: problem }
    if (!postFiles(req.post).length) return { ok: false, status: 400, error: missingFile(req.post.format) }
    const connected = await socialTarget()
    if (!connected.ok) return connected
    if (req.post.to_instagram && !connected.target.instagram) return { ok: false, status: 409, error: NO_INSTAGRAM }
  }
  const row = {
    ...req.post,
    status: req.schedule ? 'scheduled' : 'draft',
    started_at: null,
    locked_until: null,
    ig_container_id: null,
    ig_error: null,
    fb_attempted: false,
    fb_error: null,
    fb_cover_error: null,
    updated_at: now(),
  }
  if (!req.id) {
    const { data, error } = await table().insert({ ...row, account_id: req.accountId, created_by: req.userId }).select('id').single()
    return error ? dbFailure('insert', error.message) : { ok: true, id: data.id as string }
  }
  const { data, error } = await table()
    .update(row)
    .eq('id', req.id)
    .eq('account_id', req.accountId)
    .in('status', ['draft', 'scheduled', 'error'])
    .is('ig_media_id', null)
    .is('fb_post_id', null)
    .select('id')
  if (error) return dbFailure('update', error.message)
  return data.length ? { ok: true, id: req.id } : { ok: false, status: 409, error: 'Esta publicación ya salió o está saliendo, y no se puede cambiar.' }
}

/** Takes a post off the calendar. What is already on Instagram or Facebook stays there. */
export async function deletePost(accountId: string, id: string): Promise<{ ok: true } | Failure> {
  const { data, error } = await table()
    .delete()
    .eq('id', id)
    .eq('account_id', accountId)
    .in('status', ['draft', 'scheduled', 'error'])
    .select('id')
  if (error) return dbFailure('delete', error.message)
  return data.length ? { ok: true } : { ok: false, status: 409, error: 'Esta publicación ya salió o está saliendo.' }
}

/** Sends again, right away, only to the places where it did not go out. */
export async function retryPost(accountId: string, id: string): Promise<{ ok: true } | Failure> {
  const { data, error } = await table()
    .update({
      status: 'scheduled',
      publish_at: now(),
      // ig_container_id stays: if that attempt did go through, Instagram says so and nothing is repeated.
      started_at: null,
      locked_until: null,
      ig_error: null,
      fb_attempted: false,
      fb_error: null,
      updated_at: now(),
    })
    .eq('id', id)
    .eq('account_id', accountId)
    .eq('status', 'error')
    .select('id')
  if (error) return dbFailure('retry', error.message)
  return data.length ? { ok: true } : { ok: false, status: 409, error: 'Esta publicación no tiene nada pendiente.' }
}

/** Publishes every due post. Called each minute from /api/automations/cron. */
export async function runDueSocialPosts(): Promise<{ claimed: number }> {
  let claimed = 0
  // A post still being processed is freed for the next tick, so it must not be taken twice in this one.
  const waiting: string[] = []
  while (claimed < PER_TICK) {
    const { data, error } = await supabaseAdmin().rpc('social_posts_claim_due')
    if (error) {
      // Before the migration is applied the function does not exist: stay quiet.
      if (!/social_posts_claim_due/.test(error.message)) console.error('[social] claim failed', error.message)
      break
    }
    const row = ((data ?? []) as Row[])[0]
    if (!row) break
    claimed++
    try {
      if (!(await advance(row))) waiting.push(row.id)
    } catch (err) {
      // The claim expires by itself and a later tick picks the post up again.
      console.error('[social] publish failed', row.id, err)
    }
  }
  if (waiting.length) {
    const { error } = await table().update({ locked_until: now() }).in('id', waiting).eq('status', 'publishing')
    if (error) console.error('[social] release failed', error.message)
  }
  return { claimed }
}

/** Moves one post forward. Returns false when it has to continue on a later tick. */
async function advance(row: Row): Promise<boolean> {
  const save = async (patch: Partial<Row>) => {
    Object.assign(row, patch)
    const { error } = await table().update({ ...patch, updated_at: now() }).eq('id', row.id)
    // Stop here: going on without this record could publish the same post twice.
    if (error) throw new Error(`status update: ${error.message}`)
  }
  const wantsIg = row.to_instagram && !row.ig_media_id
  const wantsFb = row.to_facebook && (!row.fb_post_id || needsLabel(row) || needsCover(row))
  const failBoth = (error: string) => save({ status: 'error', ...(wantsIg ? { ig_error: error } : {}), ...(wantsFb ? { fb_error: error } : {}) })

  const started = Date.parse(row.started_at ?? now())
  if (started - Date.parse(row.publish_at) > TOO_LATE_MS) {
    await failBoth('no salió porque el CRM no estuvo disponible a esa hora.')
    return true
  }
  const giveUp = Date.now() - started > GIVE_UP_MS
  const paths = postFiles(row)
  if (!paths.length || ![...paths, ...(row.cover_path ? [row.cover_path] : [])].every((p) => isOwnImagePath(p, row.account_id))) {
    await failBoth('falta el archivo. Vuelve a elegirlo.')
    return true
  }

  const connected = await socialTarget()
  if (!connected.ok) {
    if (isTransient(connected) && !giveUp) return false
    await failBoth(connected.error)
    return true
  }
  const { target } = connected
  const bucket = supabaseAdmin().storage.from(SOCIAL_BUCKET)
  const mediaUrls = paths.map((p) => bucket.getPublicUrl(p).data.publicUrl)

  // Facebook first: it never has to wait for a later tick.
  const fbDone = !wantsFb || !!row.fb_error || (await facebook(row, target, mediaUrls, paths[0], giveUp, save))
  const igDone = !wantsIg || !!row.ig_error || (await instagram(row, target, mediaUrls, giveUp, save))
  if (!fbDone || !igDone) return false
  await save({ status: row.ig_error || row.fb_error ? 'error' : 'published' })
  return true
}

/** A photo post that is out on Facebook still has to get its AI label; a reel takes it when it is created. */
const needsLabel = (row: Row) => row.ai_generated && !row.fb_ai_labeled && (row.format === 'post' || row.format === 'carousel')

/** The video id of a reel is what Facebook gives back as its post, so the cover goes on it once it is out. */
const needsCover = (row: Row) => row.format === 'reel' && !!row.cover_path && !row.fb_cover_set && !row.fb_cover_error

type Save = (patch: Partial<Row>) => Promise<void>

/** Safe to repeat later: Meta was busy or did not answer. */
const isTransient = (f: GraphFailure) => f.uncertain === true || f.status === 429

async function instagram(row: Row, t: SocialTarget, mediaUrls: string[], giveUp: boolean, save: Save): Promise<boolean> {
  const fail = async (error: string, container = row.ig_container_id) => {
    await save({ ig_error: error, ig_container_id: container })
    return true
  }
  const later = async (f: GraphFailure) => (isTransient(f) && !giveUp ? false : fail(f.error))
  if (!t.instagram) return fail(NO_INSTAGRAM)

  if (!row.ig_container_id) {
    const coverUrl = row.cover_path && supabaseAdmin().storage.from(SOCIAL_BUCKET).getPublicUrl(row.cover_path).data.publicUrl
    const c = await createContainer(t, t.instagram, { format: row.format, caption: row.caption, mediaUrls, coverUrl, ai: row.ai_generated })
    if (!c.ok) return later(c)
    await save({ ig_container_id: c.id })
  }
  const container = row.ig_container_id!
  for (let i = 0; i < POLLS; i++) {
    const s = await containerStatus(t, container)
    if (!s.ok) return later(s)
    // Already public: an earlier attempt went through although its answer was lost.
    if (s.status === 'PUBLISHED') {
      await save({ ig_media_id: container })
      return true
    }
    if (s.status === 'ERROR') return fail('no pudo procesar el archivo. Prueba con otro.', null)
    if (s.status === 'EXPIRED') return fail('el archivo caducó antes de publicarse. Vuelve a intentarlo.', null)
    if (s.status === 'FINISHED') {
      const p = await publishContainer(t, t.instagram, container)
      if (!p.ok) return later(p)
      await save({ ig_media_id: p.id })
      return true
    }
    await new Promise((r) => setTimeout(r, POLL_MS))
  }
  return giveUp ? fail('tardó demasiado en procesar el archivo.', null) : false
}

async function facebook(row: Row, t: SocialTarget, mediaUrls: string[], path: string, giveUp: boolean, save: Save): Promise<boolean> {
  const unsure = 'no confirmó si salió. Revisa la página antes de reintentar.'
  const fail = async (error: string) => {
    await save({ fb_error: error })
    return true
  }
  // Unlike publishing, labelling twice does no harm, so it is simply tried again.
  const label = async (postId: string) => {
    if (!needsLabel(row)) return true
    const l = await labelPagePost(t, postId)
    if (!l.ok) return isTransient(l) && !giveUp ? false : fail(`salió sin la etiqueta de IA. ${l.error}`)
    await save({ fb_ai_labeled: true })
    return true
  }
  // A reel without its cover is still a good reel, so this never counts as a failure of the post.
  const cover = async (videoId: string) => {
    if (!needsCover(row)) return true
    const { data } = await supabaseAdmin().storage.from(SOCIAL_BUCKET).download(row.cover_path!)
    const c = data ? await setReelCover(t, videoId, data) : { ok: false as const, error: 'No se pudo leer la imagen.' }
    if (!c.ok && Date.now() - Date.parse(row.started_at ?? now()) < COVER_GIVE_UP_MS) return false
    await save(c.ok ? { fb_cover_set: true } : { fb_cover_error: c.error })
    return true
  }
  const finish = async (id: string) => (await label(id)) && (await cover(id))
  if (row.fb_post_id) return finish(row.fb_post_id)
  // Cut off while publishing: Facebook cannot be asked, so a person decides.
  if (row.fb_attempted) return fail(unsure)

  // Uploads what the format needs, and leaves ready the one call that makes it public.
  let publish = () => publishPagePhoto(t, row.caption, mediaUrls[0])
  if (row.format === 'carousel') {
    const p = await preparePagePhotos(t, mediaUrls)
    if (!p.ok) return isTransient(p) && !giveUp ? false : fail(p.error)
    publish = () => publishPagePhotos(t, row.caption, p.ids)
  } else if (row.format !== 'post') {
    const { format } = row
    const p = await prepareFacebook(t, format, mediaUrls[0], async () => {
      const { data } = await supabaseAdmin().storage.from(SOCIAL_BUCKET).download(path)
      return data && isVideoPath(path) ? new Uint8Array(await data.arrayBuffer()) : null
    })
    if (!p.ok) return isTransient(p) && !giveUp ? false : fail(p.error)
    publish = () => finishFacebook(t, format, p.id, row.caption, row.ai_generated)
  }
  await save({ fb_attempted: true })
  const r = await publish()
  if (r.ok) {
    await save({ fb_post_id: r.id })
    return finish(r.id)
  }
  if (r.uncertain) return fail(unsure)
  if (r.status === 429 && !giveUp) {
    await save({ fb_attempted: false })
    return false
  }
  return fail(r.error)
}
