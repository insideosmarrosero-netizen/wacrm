import { describe, expect, it } from 'vitest'
import {
  ADS_TAG,
  adTagNames,
  parseAdReferral,
  referralWebhookPayload,
} from './ad-referral'

const metaAd = {
  source_url: 'https://fb.me/abc123',
  source_id: '120210000000000001',
  source_type: 'ad',
  headline: 'Chequeo de diabetes $25',
  body: 'Laboratorio + consulta con especialista',
  media_type: 'image',
  image_url: 'https://scontent.example/ad.jpg',
  ctwa_clid: 'ARAkLkA8rmlFeiCktEJQ',
}

describe('parseAdReferral', () => {
  it('normalizes a click-to-WhatsApp ad referral', () => {
    expect(parseAdReferral(metaAd)).toEqual({
      source_type: 'ad',
      source_id: '120210000000000001',
      source_url: 'https://fb.me/abc123',
      headline: 'Chequeo de diabetes $25',
      body: 'Laboratorio + consulta con especialista',
      media_type: 'image',
      media_url: 'https://scontent.example/ad.jpg',
      ctwa_clid: 'ARAkLkA8rmlFeiCktEJQ',
    })
  })

  it('falls back to video then thumbnail for the media url', () => {
    expect(
      parseAdReferral({ source_id: '1', video_url: 'v', thumbnail_url: 't' })
        ?.media_url
    ).toBe('v')
    expect(
      parseAdReferral({ source_id: '1', thumbnail_url: 't' })?.media_url
    ).toBe('t')
  })

  it('returns null for missing, non-object or unidentifiable payloads', () => {
    expect(parseAdReferral(undefined)).toBeNull()
    expect(parseAdReferral('ad')).toBeNull()
    expect(parseAdReferral([])).toBeNull()
    expect(parseAdReferral({})).toBeNull()
    expect(parseAdReferral({ headline: 'only a headline' })).toBeNull()
  })

  it('ignores non-string and blank fields', () => {
    const r = parseAdReferral({ source_id: 42, ctwa_clid: '  ', source_url: 'u' })
    expect(r?.source_id).toBeNull()
    expect(r?.ctwa_clid).toBeNull()
    expect(r?.source_url).toBe('u')
  })
})

describe('adTagNames', () => {
  it('tags ads with the generic tag and one per ad headline', () => {
    expect(adTagNames(parseAdReferral(metaAd)!)).toEqual([
      ADS_TAG,
      'Anuncio: Chequeo de diabetes $25',
    ])
  })

  it('falls back to the ad id and truncates long labels', () => {
    expect(adTagNames(parseAdReferral({ source_id: '999' })!)).toEqual([
      ADS_TAG,
      'Anuncio: 999',
    ])
    const long = adTagNames(
      parseAdReferral({ source_id: '1', headline: 'x'.repeat(200) })!
    )[1]
    expect(long.length).toBeLessThanOrEqual(60)
    expect(long.endsWith('…')).toBe(true)
  })

  it('does not label organic post referrals as ads', () => {
    expect(
      adTagNames(parseAdReferral({ source_type: 'post', source_id: 'p1' })!)
    ).toEqual(['Anuncio: p1'])
  })
})

describe('referralWebhookPayload', () => {
  it('forwards only the attribution fields', () => {
    expect(referralWebhookPayload(parseAdReferral(metaAd)!)).toEqual({
      source_type: 'ad',
      source_id: '120210000000000001',
      source_url: 'https://fb.me/abc123',
      headline: 'Chequeo de diabetes $25',
      ctwa_clid: 'ARAkLkA8rmlFeiCktEJQ',
    })
  })
})
