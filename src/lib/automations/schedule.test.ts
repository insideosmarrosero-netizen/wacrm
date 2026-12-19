import { describe, expect, it } from 'vitest'
import { normalizeSchedule, scheduleMatches } from './schedule'

const TZ = 'America/Guayaquil' // UTC-5, no DST

// Monday 2026-12-21 09:00 in Guayaquil = 14:00 UTC.
const MON_0900 = new Date('2026-12-21T14:00:00Z')

describe('normalizeSchedule', () => {
  it('turns HH:mm into a daily cron', () => {
    expect(normalizeSchedule('09:30')).toBe('30 9 * * *')
    expect(normalizeSchedule('7:05')).toBe('5 7 * * *')
  })
  it('rejects invalid input', () => {
    expect(normalizeSchedule('25:00')).toBeNull()
    expect(normalizeSchedule('0 9 * *')).toBeNull()
    expect(normalizeSchedule('')).toBeNull()
  })
})

describe('scheduleMatches', () => {
  it('matches in the configured time zone', () => {
    expect(scheduleMatches('0 9 * * *', MON_0900, TZ)).toBe(true)
    expect(scheduleMatches('0 14 * * *', MON_0900, TZ)).toBe(false)
    expect(scheduleMatches('09:00', MON_0900, TZ)).toBe(true)
  })
  it('handles weekday ranges and Sunday as 0 or 7', () => {
    expect(scheduleMatches('0 9 * * 1-5', MON_0900, TZ)).toBe(true)
    expect(scheduleMatches('0 9 * * 6', MON_0900, TZ)).toBe(false)
    const sun = new Date('2026-12-20T14:00:00Z')
    expect(scheduleMatches('0 9 * * 0', sun, TZ)).toBe(true)
    expect(scheduleMatches('0 9 * * 7', sun, TZ)).toBe(true)
  })
  it('handles steps and lists', () => {
    expect(scheduleMatches('*/15 * * * *', new Date('2026-12-21T14:45:00Z'), TZ)).toBe(true)
    expect(scheduleMatches('*/15 * * * *', new Date('2026-12-21T14:44:00Z'), TZ)).toBe(false)
    expect(scheduleMatches('0 8,9,17 * * *', MON_0900, TZ)).toBe(true)
  })
  it('ORs day-of-month and day-of-week when both are restricted', () => {
    expect(scheduleMatches('0 9 1 * 1', MON_0900, TZ)).toBe(true)
    expect(scheduleMatches('0 9 1 * 2', MON_0900, TZ)).toBe(false)
  })
  it('rejects out-of-range fields instead of matching', () => {
    expect(scheduleMatches('60 9 * * *', MON_0900, TZ)).toBe(false)
  })
})
