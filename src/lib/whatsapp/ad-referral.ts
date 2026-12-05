// ============================================================
// Click-to-WhatsApp ad attribution — pure, no I/O.
//
// When a customer opens a chat by tapping a Meta ad (Facebook or
// Instagram "Send message" / Click-to-WhatsApp), Meta attaches a
// `referral` object to that first inbound message. It is the ONLY place
// the ad source is ever reported: it is not repeated on later messages
// and cannot be fetched afterwards. So the webhook captures it once,
// stores it in `ad_referrals` (migration 061), tags the contact and
// forwards it on the `message.received` outbound webhook.
//
// Payload reference (Meta Cloud API, inbound `messages[].referral`):
//   source_url, source_id, source_type ('ad' | 'post'), headline, body,
//   media_type ('image' | 'video'), image_url, video_url, thumbnail_url,
//   ctwa_clid  — the click id used for Conversions API attribution.
// ============================================================

/** Raw `referral` object as Meta sends it. Every field is optional. */
export interface MetaReferralPayload {
  source_url?: unknown
  source_id?: unknown
  source_type?: unknown
  headline?: unknown
  body?: unknown
  media_type?: unknown
  image_url?: unknown
  video_url?: unknown
  thumbnail_url?: unknown
  ctwa_clid?: unknown
}

/** Normalized referral, ready to insert into `ad_referrals`. */
export interface AdReferral {
  source_type: string | null
  source_id: string | null
  source_url: string | null
  headline: string | null
  body: string | null
  media_type: string | null
  media_url: string | null
  ctwa_clid: string | null
}

/** Tag every ad-sourced contact gets, so the team can filter and broadcast. */
export const ADS_TAG = 'Meta Ads'
/** Prefix for the per-ad tag ("Anuncio: <headline>"). */
export const AD_TAG_PREFIX = 'Anuncio: '
const MAX_AD_TAG_LENGTH = 60
const MAX_TEXT_LENGTH = 2000

function cleanString(value: unknown, max = MAX_TEXT_LENGTH): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed
}

/**
 * Normalize Meta's `referral` object. Returns null when there is nothing
 * that identifies a source (no id, url or click id) — a stray empty
 * object must not create an attribution row or tag the contact.
 */
export function parseAdReferral(raw: unknown): AdReferral | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as MetaReferralPayload

  const referral: AdReferral = {
    source_type: cleanString(r.source_type, 32),
    source_id: cleanString(r.source_id, 128),
    source_url: cleanString(r.source_url),
    headline: cleanString(r.headline, 500),
    body: cleanString(r.body),
    media_type: cleanString(r.media_type, 32),
    media_url:
      cleanString(r.image_url) ??
      cleanString(r.video_url) ??
      cleanString(r.thumbnail_url),
    ctwa_clid: cleanString(r.ctwa_clid, 512),
  }

  if (!referral.source_id && !referral.source_url && !referral.ctwa_clid) {
    return null
  }
  return referral
}

/**
 * Tag names to add to the contact: the generic ads tag plus one per ad,
 * named after the ad headline (what the team recognizes in Ads Manager),
 * falling back to the ad id. Post referrals (an organic post, not an ad)
 * get only a per-source tag under the same prefix.
 */
export function adTagNames(referral: AdReferral): string[] {
  const label = referral.headline ?? referral.source_id
  const names: string[] = []
  if (referral.source_type !== 'post') names.push(ADS_TAG)
  if (label) {
    const full = `${AD_TAG_PREFIX}${label}`
    names.push(
      full.length > MAX_AD_TAG_LENGTH
        ? `${full.slice(0, MAX_AD_TAG_LENGTH - 1).trimEnd()}…`
        : full
    )
  }
  return names
}

/** Shape forwarded on the `message.received` outbound webhook. */
export function referralWebhookPayload(referral: AdReferral) {
  return {
    source_type: referral.source_type,
    source_id: referral.source_id,
    source_url: referral.source_url,
    headline: referral.headline,
    ctwa_clid: referral.ctwa_clid,
  }
}
