import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }),
  },
}))
vi.mock('@/lib/operaciones/cartera', () => ({ OPS_ENABLED: true }))

const auth = { role: 'agent', userId: 'user-1' }
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ accountId: 'acc-1', userId: auth.userId, role: auth.role, supabase: {} }),
  toErrorResponse: () => ({ body: { error: 'error' }, status: 500 }),
}))

const QID = '11111111-1111-4111-8111-111111111111'
const state = {
  quote: null as Record<string, unknown> | null,
  items: [] as unknown[],
  claimed: true,
  updates: [] as Record<string, unknown>[],
}
vi.mock('@/lib/cotizaciones/server', () => ({
  loadQuote: async () => (state.quote ? { quote: state.quote, items: state.items } : null),
}))

const sendMail = vi.fn()
vi.mock('@/lib/cotizaciones/mail', () => ({
  smtpConfig: () => (process.env.SMTP_PASS ? {} : null),
  sendQuoteEmail: (...a: unknown[]) => sendMail(...a),
  whatsappNotice: () => 'aviso',
}))
vi.mock('@/lib/cotizaciones/pdf', () => ({ buildQuotePdf: async () => new Uint8Array([1]) }))
vi.mock('@/lib/cotizaciones/assets', () => ({ loadQuoteAssets: async () => ({}) }))
const sendText = vi.fn()
vi.mock('@/lib/automations/meta-send', () => ({
  engineSendText: (...a: unknown[]) => sendText(...a),
  engineSendTemplate: vi.fn(),
}))

// Chainable fake of the service-role client.
vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      let payload: Record<string, unknown> | null = null
      const chain: Record<string, unknown> = {
        update: (p: Record<string, unknown>) => {
          payload = p
          state.updates.push(p)
          return chain
        },
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () =>
          table === 'conversations'
            ? { data: { id: 'conv-1', last_inbound_at: new Date().toISOString() } }
            : { data: table === 'profiles' ? { email: 'asesor@ebiaus.com' } : null },
        then: (res: (v: unknown) => void) =>
          res(payload && 'sent_at' in payload && !('status' in payload) && payload.sent_at
            ? { data: state.claimed ? [{ id: QID }] : [], error: null }
            : { data: null, error: null }),
      }
      return chain
    },
  }),
}))

import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { POST } from './route'

type Res = { body: Record<string, unknown>; status: number }
const call = (body: unknown) =>
  POST(new Request(`https://crm.test/api/cotizaciones/${QID}/enviar`, { method: 'POST', body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: QID }),
  }) as unknown as Promise<Res>

describe('POST /api/cotizaciones/:id/enviar', () => {
  beforeEach(() => {
    __resetRateLimitForTests()
    process.env.SMTP_PASS = 'x'
    auth.role = 'agent'
    auth.userId = 'user-1'
    state.quote = { id: QID, number: 'COT-2026-0001', status: 'aprobada', created_by: 'user-1', contact_id: 'c-1' }
    state.items = [{ id: 'i' }]
    state.claimed = true
    state.updates = []
    sendMail.mockReset().mockResolvedValue({ messageId: 'm' })
    sendText.mockReset().mockResolvedValue({ whatsapp_message_id: 'w' })
  })

  it('needs SMTP configured', async () => {
    delete process.env.SMTP_PASS
    expect((await call({ to: 'a@b.co' })).status).toBe(503)
  })

  it('validates recipients', async () => {
    expect((await call({ to: 'nope' })).status).toBe(400)
    expect((await call({ to: 'a@b.co', cc: ['bad'] })).status).toBe(400)
    expect(sendMail).not.toHaveBeenCalled()
  })

  it('sends only approved quotes, and only by the author or the owner', async () => {
    state.quote!.status = 'pendiente_aprobacion'
    expect((await call({ to: 'a@b.co' })).status).toBe(409)
    state.quote!.status = 'aprobada'
    auth.userId = 'user-2'
    expect((await call({ to: 'a@b.co' })).status).toBe(403)
    auth.role = 'owner'
    expect((await call({ to: 'a@b.co' })).status).toBe(200)
  })

  it('refuses a second concurrent send', async () => {
    state.claimed = false
    expect((await call({ to: 'a@b.co' })).status).toBe(409)
    expect(sendMail).not.toHaveBeenCalled()
  })

  it('mails, marks enviada and notifies on WhatsApp inside the window', async () => {
    const r = await call({ to: 'a@b.co', cc: ['c@d.co'] })
    expect(r.status).toBe(200)
    expect(r.body.whatsapp).toBe('enviado')
    expect(sendMail.mock.calls[0][0]).toMatchObject({ to: 'a@b.co', cc: ['c@d.co'], replyTo: 'asesor@ebiaus.com' })
    expect(state.updates.some((u) => u.status === 'enviada' && u.sent_to === 'a@b.co, c@d.co')).toBe(true)
    expect(sendText).toHaveBeenCalledOnce()
  })

  it('releases the claim when the mail server fails', async () => {
    sendMail.mockRejectedValue(new Error('535 auth'))
    const r = await call({ to: 'a@b.co' })
    expect(r.status).toBe(502)
    expect(state.updates.at(-1)).toEqual({ sent_at: null })
    expect(state.updates.some((u) => u.status === 'enviada')).toBe(false)
  })
})
