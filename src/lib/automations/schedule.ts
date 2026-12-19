import { supabaseAdmin } from '@/lib/automations/admin-client'
import { runAutomationsForTrigger } from '@/lib/automations/engine'

/**
 * Time-based automation triggers.
 *
 * `trigger_config.schedule` is either a 5-field cron expression
 * ("minute hour day-of-month month day-of-week", e.g. `0 9 * * 1-5`)
 * or a daily time `HH:mm`. It is evaluated in `AUTOMATION_TIMEZONE`
 * (default America/Guayaquil). Optional `trigger_config.tag_id` runs
 * the automation once per contact carrying that tag; without it the
 * automation runs once with no contact (useful for webhook steps).
 *
 * The cron endpoint calls `runDueTimeBasedAutomations` every minute.
 */

export const DEFAULT_AUTOMATION_TIMEZONE = 'America/Guayaquil'
const MAX_CONTACTS_PER_RUN = 1000

interface LocalParts {
  minute: number
  hour: number
  day: number
  month: number
  weekday: number // 0 = Sunday … 6 = Saturday
}

export function localParts(date: Date, timeZone: string): LocalParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    minute: 'numeric',
    hour: 'numeric',
    day: 'numeric',
    month: 'numeric',
    weekday: 'short',
  })
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]))
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return {
    minute: Number(parts.minute),
    hour: Number(parts.hour) % 24,
    day: Number(parts.day),
    month: Number(parts.month),
    weekday: weekdays.indexOf(parts.weekday as string),
  }
}

/** Does one cron field (`*`, `5`, `1-5`, `*\/15`, `1,15,30`, `9-17/2`) match? */
function fieldMatches(field: string, value: number, min: number, max: number): boolean {
  for (const part of field.split(',')) {
    const [rangeRaw, stepRaw] = part.split('/')
    const step = stepRaw === undefined ? 1 : Number(stepRaw)
    if (!Number.isInteger(step) || step < 1) return false
    let lo: number
    let hi: number
    if (rangeRaw === '*') {
      lo = min
      hi = max
    } else if (rangeRaw.includes('-')) {
      const [a, b] = rangeRaw.split('-').map(Number)
      lo = a
      hi = b
    } else {
      lo = Number(rangeRaw)
      hi = stepRaw === undefined ? lo : max
    }
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < min || hi > max || lo > hi) return false
    if (value >= lo && value <= hi && (value - lo) % step === 0) return true
  }
  return false
}

/** Normalize `HH:mm` to a cron expression; return cron input unchanged. Null when invalid. */
export function normalizeSchedule(schedule: string): string | null {
  const s = schedule.trim()
  const hhmm = /^(\d{1,2}):(\d{2})$/.exec(s)
  if (hhmm) {
    const h = Number(hhmm[1])
    const m = Number(hhmm[2])
    if (h > 23 || m > 59) return null
    return `${m} ${h} * * *`
  }
  const fields = s.split(/\s+/)
  if (fields.length !== 5) return null
  return fields.join(' ')
}

export function scheduleMatches(
  schedule: string,
  date: Date,
  timeZone: string = DEFAULT_AUTOMATION_TIMEZONE,
): boolean {
  const expr = normalizeSchedule(schedule)
  if (!expr) return false
  const [mi, ho, dom, mo, dow] = expr.split(' ')
  const p = localParts(date, timeZone)
  // Cron allows 7 for Sunday too.
  const dowField = dow.replace(/\b7\b/g, '0')
  const domOk = fieldMatches(dom, p.day, 1, 31)
  const dowOk = fieldMatches(dowField, p.weekday, 0, 6)
  // Standard cron: when both day fields are restricted, either may match.
  const dayOk = dom !== '*' && dow !== '*' ? domOk || dowOk : domOk && dowOk
  return (
    fieldMatches(mi, p.minute, 0, 59) &&
    fieldMatches(ho, p.hour, 0, 23) &&
    fieldMatches(mo, p.month, 1, 12) &&
    dayOk
  )
}

/**
 * Fire every active time_based automation whose schedule matches the
 * current minute. Each automation is claimed with a conditional update
 * on `last_executed_at` so overlapping cron calls in the same minute
 * cannot run it twice. Never throws.
 */
export async function runDueTimeBasedAutomations(now: Date = new Date()): Promise<number> {
  const timeZone = process.env.AUTOMATION_TIMEZONE?.trim() || DEFAULT_AUTOMATION_TIMEZONE
  let fired = 0
  try {
    const db = supabaseAdmin()
    const { data: automations, error } = await db
      .from('automations')
      .select('id, account_id, trigger_config, last_executed_at')
      .eq('trigger_type', 'time_based')
      .eq('is_active', true)
    if (error) {
      console.error('[automations/schedule] fetch failed:', error.message)
      return 0
    }

    const minuteStart = new Date(Math.floor(now.getTime() / 60000) * 60000).toISOString()
    for (const a of automations ?? []) {
      const cfg = (a.trigger_config ?? {}) as { schedule?: string; tag_id?: string }
      if (!cfg.schedule || !scheduleMatches(cfg.schedule, now, timeZone)) continue

      // Claim this minute for the automation.
      const { data: claimed } = await db
        .from('automations')
        .update({ last_executed_at: now.toISOString() })
        .eq('id', a.id)
        .or(`last_executed_at.is.null,last_executed_at.lt.${minuteStart}`)
        .select('id')
      if (!claimed || claimed.length === 0) continue

      if (cfg.tag_id) {
        const { data: rows, error: tagErr } = await db
          .from('contact_tags')
          .select('contact_id, contacts!inner(account_id)')
          .eq('tag_id', cfg.tag_id)
          .eq('contacts.account_id', a.account_id)
          .limit(MAX_CONTACTS_PER_RUN)
        if (tagErr) {
          console.error('[automations/schedule] audience fetch failed:', tagErr.message)
          continue
        }
        for (const r of rows ?? []) {
          await runAutomationsForTriggerOnly(a.id, a.account_id, r.contact_id as string)
        }
      } else {
        await runAutomationsForTriggerOnly(a.id, a.account_id, null)
      }
      fired++
    }
  } catch (err) {
    console.error('[automations/schedule] run failed:', err)
  }
  return fired
}

/**
 * `runAutomationsForTrigger` fires every active automation of a trigger
 * type, so scope the dispatch to a single automation through the context
 * (`vars.scheduled_automation_id`, checked in `triggerMatches`).
 */
function runAutomationsForTriggerOnly(automationId: string, accountId: string, contactId: string | null) {
  return runAutomationsForTrigger({
    accountId,
    triggerType: 'time_based',
    contactId,
    context: { vars: { scheduled_automation_id: automationId } },
  })
}
