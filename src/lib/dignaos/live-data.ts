import { humanDate, humanTime } from '@/lib/demos/slots'
import type { ChatMessage } from '@/lib/ai/types'

/**
 * Live services and free appointment times from DignaOS for the AI agent
 * (Salud Digna), so opening hours never have to be copied into its
 * instructions. Uses the same public API as the website: it returns
 * services and free times only, never patient data or prices.
 *
 * Off unless DIGNAOS_API_URL is set.
 */

type Group = 'consulta' | 'eco' | 'rx' | 'dental'

interface Catalog {
  grupos: {
    id: string
    nombre: string
    detalle: string
    conOrden: boolean
    items: { codigo: string; nombre: string; ayunoHoras?: number }[]
  }[]
}

interface Availability {
  enLinea: boolean
  dias: { dia: string; horas: string[] }[]
}

const TIMEOUT_MS = 6000
const RECENT_MESSAGES = 6
const MAX_DAYS = 5
const MAX_TIMES_PER_DAY = 6

const GROUP_WORDS: Record<Group, RegExp> = {
  eco: /\b(ecos?|ecografias?|ecosonogramas?|ultrasonidos?|doppler)\b/,
  rx: /\b(rx|rayos? x|radiografias?|placas?)\b/,
  dental: /\b(dental(es)?|odontolog\w*|panoramicas?|cefalicas?|periapical(es)?)\b/,
  consulta: /\b(consultas?|doctor(a|es)?|medic[oa]s? general(es)?|especialistas?|especialidad(es)?)\b/,
}

const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** What the customer is asking times for, from their latest message that names a service. */
export function requestedServices(
  messages: ChatMessage[],
  catalog: Catalog,
): { group: Group; code?: string; name: string }[] {
  const specialties = (catalog.grupos.find((g) => g.id === 'consulta')?.items ?? []).map((i) => ({
    ...i,
    // "Consulta de pediatría" → "pediat", which also matches "pediatra".
    stem: normalize(i.nombre).split(' ').pop()!.slice(0, 6),
  }))
  const recent = messages.filter((m) => m.role === 'user').slice(-RECENT_MESSAGES).reverse()
  for (const { content } of recent) {
    const text = normalize(content)
    const found: { group: Group; code?: string; name: string }[] = []
    const specialty = specialties.find((s) => new RegExp(`\\b${s.stem}`).test(text))
    for (const g of catalog.grupos) {
      const words = GROUP_WORDS[g.id as Group]
      if (!words) continue
      if (g.id === 'consulta' && specialty) {
        found.push({ group: 'consulta', code: specialty.codigo, name: specialty.nombre })
      } else if (words.test(text)) {
        found.push({ group: g.id as Group, name: g.nombre })
      }
    }
    if (found.length > 0) return found
  }
  return []
}

function pickSpread<T>(list: T[], n: number): T[] {
  if (list.length <= n) return list
  return Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))])
}

export function availabilityLines(a: Availability): string[] {
  return a.dias
    .filter((d) => d.horas.length > 0)
    .slice(0, MAX_DAYS)
    .map((d) => {
      const times = d.horas.map((h) => new Date(h))
      return `${humanDate(times[0])}: ${pickSpread(times, MAX_TIMES_PER_DAY).map(humanTime).join(', ')}`
    })
}

async function getJson<T>(base: string, path: string): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`DignaOS ${path.split('?')[0]} → HTTP ${res.status}`)
  return (await res.json()) as T
}

/**
 * Prompt section with the current services and, when the customer asks
 * about one, its free times. Null when DignaOS is not configured. Never
 * throws: on failure the agent is told not to state any time.
 */
export async function loadDignaosSection(messages: ChatMessage[]): Promise<string | null> {
  const base = process.env.DIGNAOS_API_URL?.trim().replace(/\/$/, '')
  if (!base) return null

  const title = 'DATOS ACTUALES DE DIGNAOS (consultados ahora; valen más que cualquier horario escrito arriba)'
  let catalog: Catalog
  try {
    catalog = await getJson<Catalog>(base, '/api/catalogo')
  } catch (err) {
    console.warn('[dignaos] catalog unavailable:', err)
    return `${title}\nNo se pudieron consultar. No afirmes horarios, disponibilidad ni preparación; si te los piden, pasa a una persona.`
  }

  const services = catalog.grupos.map(
    (g) => `- ${g.nombre}: ${g.detalle} ${g.conOrden ? 'Necesita orden médica.' : 'No necesita orden médica.'}`,
  )
  const fasting = catalog.grupos
    .flatMap((g) => g.items)
    .filter((i) => i.ayunoHoras)
    .map((i) => `${i.nombre} ${i.ayunoHoras} h`)

  const times = await Promise.all(
    requestedServices(messages, catalog).map(async ({ group, code, name }) => {
      const query = new URLSearchParams({ grupo: group, ...(code ? { codigos: code } : {}) })
      try {
        const a = await getJson<Availability>(base, `/api/turnos?${query}`)
        const lines = availabilityLines(a)
        if (lines.length === 0) return `${name}: sin horas publicadas. Pasa a una persona.`
        return `${name}, horas libres (hora de Ecuador):\n${lines.map((l) => `- ${l}`).join('\n')}`
      } catch (err) {
        console.warn('[dignaos] availability unavailable:', err)
        return `${name}: no se pudo consultar la agenda. No afirmes horas; pasa a una persona.`
      }
    }),
  )

  return [
    title,
    `Servicios:\n${services.join('\n')}`,
    ...(fasting.length > 0 ? [`Ayuno: ${fasting.join('; ')}. Para otros exámenes no indiques preparación.`] : []),
    ...times,
    'Puedes informar estas horas libres, pero son referenciales: no reservan nada y pueden ocuparse. No digas que una cita quedó agendada. Si la persona elige una hora o quiere agendar, pasa a una persona. Si pregunta por horas y no sabes de qué servicio, pregúntaselo. No deduzcas el horario de atención del centro a partir de las horas libres.',
  ].join('\n\n')
}
