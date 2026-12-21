import { describe, it, expect, vi, beforeEach } from 'vitest'

// EBIA demo booking inside the AI auto-reply (src/lib/demos).
const h = vi.hoisted(() => ({
  generateReply: vi.fn(),
  engineSendText: vi.fn(),
  availableSlots: vi.fn(),
  bookDemo: vi.fn(),
  messages: [] as { role: string; content: string }[],
  updates: [] as Record<string, unknown>[],
}))

vi.mock('@/lib/operaciones/cartera', () => ({ OPS_ENABLED: true }))
vi.mock('./config', () => ({
  loadAiConfig: () =>
    Promise.resolve({
      provider: 'anthropic', model: 'm', baseUrl: null, apiKey: 'k', systemPrompt: null, isActive: true,
      autoReplyEnabled: true, autoReplyMaxPerConversation: 10, handoffAgentId: null, embeddingsApiKey: null,
    }),
}))
vi.mock('./context', () => ({ buildConversationContext: () => Promise.resolve(h.messages) }))
vi.mock('./knowledge', () => ({ retrieveKnowledge: () => Promise.resolve([]) }))
vi.mock('./generate', () => ({ generateReply: h.generateReply }))
vi.mock('./usage', () => ({ logAiUsage: () => Promise.resolve() }))
vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: h.engineSendText,
  loadAccountMetaCredentials: () => Promise.resolve({ phoneNumberId: 'p', accessToken: 't' }),
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({ sendTypingIndicator: () => Promise.resolve() }))
vi.mock('@/lib/demos/server', async () => {
  const real = await vi.importActual<typeof import('@/lib/demos/server')>('@/lib/demos/server')
  return { ...real, availableSlots: h.availableSlots, bookDemo: h.bookDemo }
})
vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      const done = (data: unknown) => Promise.resolve({ data, error: null })
      Object.assign(chain, {
        select: () => chain, eq: () => chain, in: () => chain, order: () => chain,
        limit: () => done(table === 'messages' ? [{ message_id: 'w1' }] : []),
        maybeSingle: () =>
          done(table === 'contacts' ? { phone: '593990000000' } : { assigned_agent_id: null, ai_autoreply_disabled: false, ai_reply_count: 0 }),
        update: (p: Record<string, unknown>) => {
          h.updates.push(p)
          const r = Promise.resolve({ error: null })
          return { eq: () => Object.assign(r, { is: () => r }) }
        },
      })
      return chain
    },
    rpc: () => Promise.resolve({ data: true, error: null }),
  }),
}))

import { dispatchInboundToAiReply } from './auto-reply'

const ARGS = { accountId: 'a', conversationId: 'c', contactId: 'ct', configOwnerUserId: 'u', inboundMessageId: 'w1' }
const SLOT = new Date('2026-12-23T15:30:00Z') // miércoles 10:30 Ecuador

beforeEach(() => {
  vi.clearAllMocks()
  h.updates = []
  h.messages = [{ role: 'user', content: 'Quiero agendar una demo de ASTRA' }]
  h.availableSlots.mockResolvedValue([SLOT])
  h.engineSendText.mockResolvedValue({ whatsapp_message_id: 'm' })
})

describe('auto-reply · demos ASTRA', () => {
  it('offers the free slots in the prompt when the customer asks for a demo', async () => {
    h.generateReply.mockResolvedValue({ text: '¿Qué horario prefieres?', handoff: false, usage: null })
    await dispatchInboundToAiReply(ARGS)
    const prompt = h.generateReply.mock.calls[0][0].systemPrompt as string
    expect(prompt).toContain('[2026-12-23 10:30]')
    expect(prompt).toContain('AGENDAR_DEMO')
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: '¿Qué horario prefieres?' }))
  })

  it('does not look up the agenda for unrelated chats', async () => {
    h.messages = [{ role: 'user', content: 'precio del medio de contraste' }]
    h.generateReply.mockResolvedValue({ text: 'Claro', handoff: false, usage: null })
    await dispatchInboundToAiReply(ARGS)
    expect(h.availableSlots).not.toHaveBeenCalled()
  })

  it('books the demo and sends the confirmation instead of the model text', async () => {
    h.generateReply.mockResolvedValue({
      text: 'Listo [[AGENDAR_DEMO {"inicio":"2026-12-23 10:30","correo":"ana@sol.ec","nombre":"Ana","institucion":"Clínica Sol"}]]',
      handoff: false,
      usage: null,
    })
    h.bookDemo.mockResolvedValue({ ok: true, start: SLOT, emailSent: true, booking: { meet_url: 'https://meet.google.com/abc-defg-hij' } })
    await dispatchInboundToAiReply(ARGS)
    expect(h.bookDemo).toHaveBeenCalledWith(
      expect.objectContaining({ contactId: 'ct', source: 'ia', phone: '593990000000', request: expect.objectContaining({ correo: 'ana@sol.ec' }) }),
    )
    const sent = h.engineSendText.mock.calls[0][0].text as string
    expect(sent).toContain('miércoles 23 de diciembre a las 10:30')
    expect(sent).toContain('https://meet.google.com/abc-defg-hij')
    expect(sent).not.toContain('AGENDAR_DEMO')
  })

  it('hands off to a human when the calendar fails', async () => {
    h.generateReply.mockResolvedValue({
      text: '[[AGENDAR_DEMO {"inicio":"2026-12-23 10:30","correo":"ana@sol.ec","nombre":"Ana","institucion":"Clínica Sol"}]]',
      handoff: false,
      usage: null,
    })
    h.bookDemo.mockResolvedValue({ ok: false, reason: 'calendar_error', message: 'x' })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText.mock.calls[0][0].text).toMatch(/asesor/)
    expect(h.updates.some((u) => u.ai_autoreply_disabled === true)).toBe(true)
  })

  it('never sends a malformed marker to the customer', async () => {
    h.generateReply.mockResolvedValue({ text: 'Agendada [[AGENDAR_DEMO {"inicio":"mañana"}]]', handoff: false, usage: null })
    await dispatchInboundToAiReply(ARGS)
    expect(h.bookDemo).not.toHaveBeenCalled()
    expect(h.engineSendText.mock.calls[0][0].text).toMatch(/necesito que me confirmes/)
  })
})
