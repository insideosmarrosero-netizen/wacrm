import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import {
  SOURCES,
  agendaRange,
  agendaWindow,
  isCalendarId,
  isSourceKey,
  type SourceKey,
} from '@/lib/operaciones/integraciones'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

/**
 * GET /api/operaciones/integraciones?fuente=<key>[&calendario=<id>&(dias=<n> | desde=YYYY-MM-DD&hasta=YYYY-MM-DD)]
 *
 * Runs one of the read-only Make scenarios listed in SOURCES and returns
 * its declared outputs. Members of the account only, EBIA deployment only.
 * MAKE_API_TOKEN (scopes: scenarios:read, scenarios:run) stays server-side.
 */

const MAKE_API_BASE = (process.env.MAKE_API_BASE || 'https://us2.make.com/api/v2').replace(/\/+$/, '')
const TIMEOUT_MS = 40_000

function inputsFor(fuente: SourceKey, url: URL): Record<string, string> | { error: string } {
  if (fuente !== 'agenda') return {}
  const calendario = url.searchParams.get('calendario') || 'ebiaaustro@gmail.com'
  if (!isCalendarId(calendario)) return { error: 'Calendario no permitido.' }
  if (url.searchParams.has('desde') || url.searchParams.has('hasta')) {
    const range = agendaRange(url.searchParams.get('desde'), url.searchParams.get('hasta'), new Date())
    if (!range) return { error: 'Rango de fechas no válido (máximo 62 días).' }
    return { calendar_id: calendario, ...range }
  }
  const dias = Math.min(90, Math.max(1, Number(url.searchParams.get('dias')) || 14))
  return { calendar_id: calendario, ...agendaWindow(new Date(), dias) }
}

export async function GET(request: Request) {
  if (!OPS_ENABLED) {
    return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  }
  let ctx
  try {
    ctx = await requireRole('viewer')
  } catch (err) {
    return toErrorResponse(err)
  }

  const url = new URL(request.url)
  const fuente = url.searchParams.get('fuente')
  if (!isSourceKey(fuente)) {
    return NextResponse.json({ error: 'Fuente desconocida.' }, { status: 400 })
  }

  // Each call spends Make operations: 20 per user per minute is plenty
  // for a page that loads a source on demand.
  const limit = checkRateLimit(`ops-integraciones:${ctx.userId}`, { limit: 20, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const token = process.env.MAKE_API_TOKEN
  if (!token) {
    return NextResponse.json(
      { error: 'Falta configurar MAKE_API_TOKEN en el servidor.', code: 'not_configured' },
      { status: 503 },
    )
  }

  const data = inputsFor(fuente, url)
  if ('error' in data) {
    return NextResponse.json({ error: data.error }, { status: 400 })
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`${MAKE_API_BASE}/scenarios/${SOURCES[fuente].scenarioId}/run`, {
      method: 'POST',
      headers: { Authorization: `Token ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data, responsive: true }),
      signal: controller.signal,
      cache: 'no-store',
    })
    const body = (await res.json().catch(() => null)) as
      | { outputs?: Record<string, unknown>; status?: string | number; message?: string; detail?: string }
      | null
    if (!res.ok) {
      console.warn('[operaciones/integraciones] Make', res.status, body?.message ?? body?.detail)
      const status = res.status === 401 || res.status === 403 ? 502 : res.status === 429 ? 429 : 502
      return NextResponse.json(
        { error: res.status === 401 || res.status === 403 ? 'Make rechazó la clave de API.' : 'Make no respondió correctamente.' },
        { status },
      )
    }
    if (String(body?.status ?? '1') === '3') {
      return NextResponse.json({ error: 'El escenario de Make terminó con error.' }, { status: 502 })
    }
    return NextResponse.json(
      { fuente, outputs: body?.outputs ?? null, consultado: new Date().toISOString() },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return NextResponse.json({ error: 'Make tardó demasiado en responder.' }, { status: 504 })
    }
    console.error('[operaciones/integraciones] fetch failed', err)
    return NextResponse.json({ error: 'No se pudo contactar a Make.' }, { status: 502 })
  } finally {
    clearTimeout(timer)
  }
}
