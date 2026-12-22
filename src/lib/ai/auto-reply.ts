import { supabaseAdmin } from './admin-client'
import { loadAiConfig } from './config'
import { buildConversationContext } from './context'
import { retrieveKnowledge } from './knowledge'
import { generateReply } from './generate'
import { buildSystemPrompt } from './defaults'
import { buildHandoffSummary, type HandoffReason } from './handoff'
import { logAiUsage } from './usage'
import { latestUserMessage } from './query'
import type { AiConfig, ChatMessage } from './types'
import {
  engineSendText,
  loadAccountMetaCredentials,
} from '@/lib/flows/meta-send'
import { sendTypingIndicator } from '@/lib/whatsapp/meta-api'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { availableSlots, bookDemo, bookingReplyText } from '@/lib/demos/server'
import { loadDignaosSection } from '@/lib/dignaos/live-data'
import { demoPromptSection, parseBooking, slotsForPrompt, wantsDemo } from '@/lib/demos/slots'

interface DispatchArgs {
  /** Tenancy key — drives config, contact, and whatsapp_config lookups. */
  accountId: string
  conversationId: string
  contactId: string
  /** The account's WhatsApp config owner, used for the outbound send's
   *  audit columns (mirrors how the flow runner passes it through). */
  configOwnerUserId: string
  /** Meta's wamid of the customer message we're replying to. When set,
   *  a typing indicator (which also marks it read) is shown while the
   *  reply is generated. Optional so older callers keep working. */
  inboundMessageId?: string
  /** The inbound is a photo, voice note, video or file. The model only
   *  reads text, so these go straight to a human instead of the LLM. */
  inboundIsMedia?: boolean
}

/**
 * AI auto-reply for a freshly-arrived inbound message.
 *
 * Invoked from the WhatsApp webhook's `after()` block, only when no
 * deterministic flow consumed the message (flows win). Mirrors the flow
 * runner's contract: it owns its try/catch and NEVER throws — a failing
 * or slow LLM call must not affect the webhook's 200 to Meta.
 *
 * Eligibility gates (any → silent no-op):
 *   - AI off / auto-reply disabled for the account
 *   - a human agent is assigned (they own the thread)
 *   - auto-reply was disabled for this conversation (prior handoff)
 *   - there's nothing to reply to
 *
 * Handed to a human without calling the LLM:
 *   - the per-conversation reply cap is reached
 *   - the inbound is media the model can't read
 *
 * The 24h WhatsApp session window is inherently open here — we're
 * reacting to a customer message that just landed — so no separate
 * window check is needed.
 */
export async function dispatchInboundToAiReply(
  args: DispatchArgs,
): Promise<void> {
  const {
    accountId,
    conversationId,
    contactId,
    configOwnerUserId,
    inboundMessageId,
    inboundIsMedia,
  } = args

  try {
    const db = supabaseAdmin()

    const config = await loadAiConfig(db, accountId)
    if (!config || !config.autoReplyEnabled) return

    // Deterministic, user-configured responders win over the LLM — the
    // caller already excludes messages a Flow consumed. Message-level
    // automations (`new_message_received` / `keyword_match`) are
    // dispatched independently for this same inbound and may send their
    // own reply, so if the account has any active one we stand down to
    // avoid double-texting the customer. (Relationship triggers like
    // `first_inbound_message` don't count — they're not per-message
    // auto-responders.)
    const { data: autoResponders } = await db
      .from('automations')
      .select('id')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .in('trigger_type', ['new_message_received', 'keyword_match'])
      .limit(1)
    if (autoResponders && autoResponders.length > 0) return

    const { data: conv, error: convErr } = await db
      .from('conversations')
      .select('assigned_agent_id, ai_autoreply_disabled, ai_reply_count')
      .eq('id', conversationId)
      .maybeSingle()
    if (convErr || !conv) return
    if (conv.assigned_agent_id) return // a human owns this thread
    if (conv.ai_autoreply_disabled) return // handed off / turned off here

    const messages = await buildConversationContext(db, conversationId)

    // Going quiet here would leave the customer waiting with nobody told,
    // so both cases hand off. The cap read is a cheap early-out; the
    // authoritative check is the atomic claim below (this read can race a
    // concurrent inbound).
    const capReached = conv.ai_reply_count >= config.autoReplyMaxPerConversation
    if (inboundIsMedia || capReached) {
      await handOffToHuman(db, args, config, {
        messages,
        replyCount: conv.ai_reply_count ?? 0,
        reason: inboundIsMedia ? 'media' : 'cap',
      })
      return
    }

    if (messages.length === 0) return

    // Account-wide throttle on the shared BYO key. The per-conversation
    // cap bounds one thread; this bounds a burst across many threads (a
    // marketing blast landing 200 replies at once) so we never run the
    // owner's key past the provider's rate limit. Over the limit → skip
    // the auto-reply; the inbound still sits in the inbox for a human.
    const acctLimit = checkRateLimit(
      `ai-autoreply:${accountId}`,
      RATE_LIMITS.aiAutoReplyAccount,
    )
    if (!acctLimit.success) {
      console.warn(
        `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
      )
      return
    }

    // Every gate has passed — we're committed to attempting a reply, so
    // show the customer "typing…" (and mark their message read) while the
    // retrieval + LLM round trips run. Meta clears the indicator after
    // 25 s or when our reply lands, whichever is first, so there's
    // nothing to undo on the handoff / no-text path. Strictly
    // best-effort: a failed indicator must never cost us the reply.
    if (inboundMessageId) {
      await showTypingIndicator(db, accountId, inboundMessageId)
    }

    // Ground the reply in the account's knowledge base (best-effort).
    const knowledge = await retrieveKnowledge(
      db,
      accountId,
      config,
      latestUserMessage(messages),
    )

    // EBIA: when the thread is about an ASTRA PACS demo, give the agent
    // the free slots so it can book one itself (see src/lib/demos).
    const demoSection = OPS_ENABLED && wantsDemo(messages)
      ? await loadDemoSection(accountId)
      : null

    // Salud Digna: current services and free times, read from DignaOS.
    const dignaosSection = await loadDignaosSection(messages)

    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt,
      mode: 'auto_reply',
      knowledge,
      extra: [demoSection, dignaosSection].filter((s): s is string => s !== null),
    })

    const { text: rawText, handoff, usage } = await generateReply({
      config,
      systemPrompt,
      messages,
    })

    // Record token spend on the account's BYO key. Fire-and-forget so it
    // never adds latency to the customer-facing send: `logAiUsage`
    // swallows its own errors, so the floating promise can't reject.
    // Logged regardless of handoff — the provider call happened either
    // way.
    void logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'auto_reply',
      provider: config.provider,
      model: config.model,
      usage,
    })

    // A booking marker is only honoured when the slots were offered.
    const parsed = demoSection
      ? parseBooking(rawText)
      : { text: rawText.split('[[AGENDAR_DEMO')[0].trim(), booking: null, invalid: false }
    let text = parsed.text
    if (parsed.invalid) {
      text =
        'Para dejar agendada tu demo necesito que me confirmes el horario que elegiste, tu nombre, tu institución y tu correo electrónico.'
    }

    if (handoff || (!text && !parsed.booking)) {
      // The model can't (or shouldn't) answer.
      await handOffToHuman(db, args, config, {
        messages,
        replyCount: conv.ai_reply_count ?? 0,
        reason: 'model',
      })
      return
    }

    if (
      inboundMessageId &&
      (await hasNewerInbound(db, conversationId, inboundMessageId))
    ) {
      return
    }

    // Atomically claim a reply slot: the cap check + increment happen in
    // one UPDATE, so concurrent inbounds can never overshoot the cap. If
    // another inbound just took the last slot, `claimed` is false and we
    // skip the send. (We consume a slot slightly before the send lands —
    // fail-safe: under-reply rather than over-reply.)
    const { data: claimed, error: claimErr } = await db.rpc(
      'claim_ai_reply_slot',
      {
        conversation_id: conversationId,
        max_replies: config.autoReplyMaxPerConversation,
      },
    )
    if (claimErr) {
      // A real error here (vs. losing the cap race) is almost always a
      // deploy issue — e.g. `claim_ai_reply_slot` not EXECUTE-able by the
      // service role, or the migration not applied. Log it loudly: a
      // silent return makes "auto-reply never fires" undiagnosable.
      console.error('[ai auto-reply] claim_ai_reply_slot failed:', claimErr)
      return
    }
    if (claimed !== true) return

    let handoffAfterSend = false
    if (parsed.booking) {
      const { data: contactRow } = await db
        .from('contacts')
        .select('phone')
        .eq('id', contactId)
        .maybeSingle()
      const result = await bookDemo({
        accountId,
        actorUserId: configOwnerUserId,
        contactId,
        conversationId,
        request: parsed.booking,
        phone: (contactRow?.phone as string | undefined) ?? null,
        source: 'ia',
      })
      text = bookingReplyText(result, parsed.booking)
      handoffAfterSend = !result.ok && (result.reason === 'calendar_error' || result.reason === 'error')
    }

    await engineSendText({
      accountId,
      userId: configOwnerUserId,
      conversationId,
      contactId,
      text,
      aiGenerated: true,
    })

    if (handoffAfterSend) {
      // The booking failed on our side: a human finishes it.
      await db
        .from('conversations')
        .update({
          ai_autoreply_disabled: true,
          ai_handoff_summary: '🤖 El agente IA no pudo confirmar una demo de ASTRA PACS (error de agenda). Coordinar la demo con el cliente.',
        })
        .eq('id', conversationId)
      if (config.handoffAgentId) {
        await db
          .from('conversations')
          .update({ assigned_agent_id: config.handoffAgentId })
          .eq('id', conversationId)
          .is('assigned_agent_id', null)
      }
    }
  } catch (err) {
    console.error('[ai auto-reply] dispatch failed:', err)
  }
}

/**
 * Stop auto-replying on this thread and give it to a human: pause the bot
 * (sticky until re-enabled), leave a short internal note, and assign the
 * configured handoff agent. With none configured it goes to the least busy
 * agent when AI_HANDOFF_TEAM=true, else to the shared queue, where nobody is
 * notified. Assigning fires `on_conversation_assigned`, which notifies them.
 */
async function handOffToHuman(
  db: ReturnType<typeof supabaseAdmin>,
  args: DispatchArgs,
  config: AiConfig,
  summaryArgs: { messages: ChatMessage[]; replyCount: number; reason: HandoffReason },
): Promise<void> {
  const { accountId, conversationId, contactId, configOwnerUserId } = args

  // Only the run that flips the flag continues: an album arrives as several
  // simultaneous messages and must not send the notice once per photo.
  const { data: paused, error } = await db
    .from('conversations')
    .update({
      ai_autoreply_disabled: true,
      ai_handoff_summary: buildHandoffSummary(summaryArgs),
    })
    .eq('id', conversationId)
    .eq('ai_autoreply_disabled', false)
    .select('id')
  if (error) {
    console.error('[ai auto-reply] handoff update failed:', error)
    return
  }
  if (!paused || paused.length === 0) return

  // Never stomp an existing human assignment.
  const assignee =
    config.handoffAgentId ??
    (process.env.AI_HANDOFF_TEAM === 'true' ? await leastBusyAgent(db, accountId) : null)
  if (assignee) {
    await db
      .from('conversations')
      .update({ assigned_agent_id: assignee })
      .eq('id', conversationId)
      .is('assigned_agent_id', null)
  }

  // Optional customer-facing notice so the handoff isn't silent. Opt-in per
  // deployment via AI_HANDOFF_MESSAGE. Best-effort: a failed send must not
  // undo the handoff.
  const handoffNotice = process.env.AI_HANDOFF_MESSAGE?.trim()
  if (!handoffNotice) return
  try {
    await engineSendText({
      accountId,
      userId: configOwnerUserId,
      conversationId,
      contactId,
      text: handoffNotice,
      aiGenerated: true,
    })
  } catch (err) {
    console.warn('[ai auto-reply] handoff notice failed:', err)
  }
}

/** The member with role `agent` who has the fewest open conversations, or
 *  null when there is none (the thread then stays in the shared queue). */
async function leastBusyAgent(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
): Promise<string | null> {
  const { data: agents, error } = await db
    .from('profiles')
    .select('user_id')
    .eq('account_id', accountId)
    .eq('account_role', 'agent')
    .order('user_id')
  if (error) console.error('[ai auto-reply] could not list agents:', error)
  if (!agents || agents.length === 0) return null

  const load = new Map<string, number>(agents.map((a) => [a.user_id as string, 0]))
  const { data: open } = await db
    .from('conversations')
    .select('assigned_agent_id')
    .eq('account_id', accountId)
    .neq('status', 'closed')
    .in('assigned_agent_id', [...load.keys()])
  for (const c of open ?? []) {
    const id = c.assigned_agent_id as string
    load.set(id, (load.get(id) ?? 0) + 1)
  }
  return [...load].reduce((a, b) => (b[1] < a[1] ? b : a))[0]
}

/** Demo booking instructions + free slots, or null when the agenda can't be read. */
async function loadDemoSection(accountId: string): Promise<string | null> {
  try {
    const slots = await availableSlots(accountId)
    return demoPromptSection(slotsForPrompt(slots))
  } catch (err) {
    console.warn('[ai auto-reply] demo availability unavailable (continuing without it):', err)
    return null
  }
}

async function hasNewerInbound(
  db: ReturnType<typeof supabaseAdmin>,
  conversationId: string,
  inboundMessageId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from('messages')
    .select('message_id')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
  if (error || !data || data.length === 0) return false
  return data[0].message_id !== inboundMessageId
}

/**
 * Best-effort "typing…" for the inbound we're about to answer. Swallows
 * every failure (no WhatsApp config, bad token, Meta 4xx) with a warning
 * — the indicator is cosmetic, the reply is not.
 */
async function showTypingIndicator(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  inboundMessageId: string,
): Promise<void> {
  try {
    const { phoneNumberId, accessToken } = await loadAccountMetaCredentials(
      db,
      accountId,
    )
    await sendTypingIndicator({
      phoneNumberId,
      accessToken,
      messageId: inboundMessageId,
    })
  } catch (err) {
    console.warn('[ai auto-reply] typing indicator failed (continuing):', err)
  }
}
