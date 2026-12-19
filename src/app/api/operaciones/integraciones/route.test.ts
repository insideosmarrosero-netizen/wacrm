import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }),
  },
}))

vi.mock('@/lib/operaciones/cartera', () => ({ OPS_ENABLED: true }))

vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ accountId: 'acc-1', userId: 'user-1', role: 'agent', supabase: {} }),
  toErrorResponse: () => ({ body: { error: 'error' }, status: 500 }),
}))

import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { GET } from './route'

type Res = { body: Record<string, unknown>; status: number }
const call = (qs: string) => GET(new Request(`https://crm.test/api/operaciones/integraciones?${qs}`)) as unknown as Promise<Res>

describe('GET /api/operaciones/integraciones', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    __resetRateLimitForTests()
    process.env.MAKE_API_TOKEN = 'tok'
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.MAKE_API_TOKEN
  })

  it('rejects unknown sources', async () => {
    const r = await call('fuente=scenarios')
    expect(r.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports a missing token without calling Make', async () => {
    delete process.env.MAKE_API_TOKEN
    const r = await call('fuente=drive')
    expect(r.status).toBe(503)
    expect(r.body.code).toBe('not_configured')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('runs the mapped scenario and returns its outputs', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ executionId: 'e', status: '1', outputs: { cantidad: 2 } }) })
    const r = await call('fuente=drive')
    expect(r.status).toBe(200)
    expect(r.body.outputs).toEqual({ cantidad: 2 })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://us2.make.com/api/v2/scenarios/7162085/run')
    expect(init.headers.Authorization).toBe('Token tok')
    expect(JSON.parse(init.body)).toEqual({ data: {}, responsive: true })
  })

  it('sends only allowed calendars and a bounded window for the agenda', async () => {
    expect((await call('fuente=agenda&calendario=x@y.com')).status).toBe(400)
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: '1', outputs: { eventos: [] } }) })
    await call('fuente=agenda&dias=500')
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body).data
    expect(sent.calendar_id).toBe('ebiaaustro@gmail.com')
    expect(Date.parse(sent.fin) - Date.parse(sent.inicio)).toBe(90 * 86_400_000)
  })

  it('maps Make auth failures and failed runs to 502', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ message: 'bad token' }) })
    expect((await call('fuente=drive')).status).toBe(502)
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ status: '3' }) })
    expect((await call('fuente=drive')).status).toBe(502)
  })
})
