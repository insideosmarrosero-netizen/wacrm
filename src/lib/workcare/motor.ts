import { randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveAuditUserId } from "@/lib/api/v1/contacts";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { engineSendText } from "@/lib/automations/meta-send";
import { smtpConfig } from "@/lib/cotizaciones/mail";
import type { Diagnostic } from "@/lib/operaciones/diagnosticos";
import { PROSPECT_BRAND } from "@/lib/operaciones/prospectos-marca";
import { resolveConversationByPhone } from "@/lib/whatsapp/resolve-conversation";
import { sendMessageToConversation } from "@/lib/whatsapp/send-message";
import { IMAGES } from "./imagenes";
import { MAILBOX, REPLIES, resultUrl, workcareEmail, type Email, type EmailKind } from "./mensajes";
import { digits, EMAIL_RE, findEmail, firstName, inOfficeHours, isAllowed, NO_CONTACT_TAG, isDue, readIntent, type Mode, type PermissionKind, type PermissionRow, type PermissionSource } from "./modelo";

/**
 * The automatic Workcare journey (Salud Digna, migration 086):
 *
 *   writes about Workcare → answer with the site and the check
 *   gives an e-mail       → e-mail 1 and the question for permission
 *   2 business days, no check, permission given → one invitation
 *   finishes the check    → its result, by e-mail and WhatsApp
 *   3 business days without an answer → one proposal to meet
 *   2 more                → the bell asks the team for a call; nothing else is sent
 *
 * It is born off. Every send is claimed first in workcare_messages by a
 * key, so two ticks, a retry or a crash never send twice. Nobody enters from
 * Posibles clientes: only by writing or by doing the check.
 */
type Db = SupabaseClient;
export interface Settings {
  account_id: string;
  mode: Mode;
  active_since: string | null;
  test_email: string | null;
  test_phone: string | null;
  last_tick?: string | null;
}
interface Contact {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
}
interface Lead {
  id: string;
  contact_id: string;
  source: string;
  token: string;
  started_at: string;
  stopped_at: string | null;
}

const DAY = 86_400_000;
/** The mailbox allows 100 a day; the rest is left for the team. */
const DAILY_EMAILS = 80;
const DAILY_RESULTS_PER_ADDRESS = 3;
const CONTACT = "id, name, email, phone, company";
const DIAGNOSTIC = "id, code, company, contact_name, email, phone, level, points, contact_id, prospect_id, created_at";

const crmUrl = () => (process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://crm.saluddignaecuador.com").replace(/\/+$/, "");
export const optOutUrl = (token: string) => `${crmUrl()}/baja/${token}`;

function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

/** Before migration 086 the tables do not exist: everything stays quiet. */
const isMissing = (error: { code?: string; message?: string } | null) => !!error && (error.code === "42P01" || error.code === "PGRST205");

export async function loadSettings(db: Db, accountId: string): Promise<Settings | null> {
  const { data, error } = await db.from("workcare_settings").select("*").eq("account_id", accountId).maybeSingle();
  if (isMissing(error)) return null;
  if (error) throw new Error(error.message);
  return (data as Settings | null) ?? { account_id: accountId, mode: "apagado", active_since: null, test_email: null, test_phone: null };
}

// ---- permissions ----------------------------------------------------------

type Who = { contactId?: string | null; email?: string | null; phone?: string | null };

async function permissionRows(db: Db, accountId: string, who: Who): Promise<PermissionRow[]> {
  const by: [string, string | null | undefined][] = [["contact_id", who.contactId], ["email", who.email?.trim().toLowerCase()], ["phone", digits(who.phone)]];
  const rows = new Map<string, PermissionRow & { id: string }>();
  for (const [column, value] of by) {
    if (!value) continue;
    const found = check(await db.from("workcare_permissions").select("id, kind, granted, source, created_at").eq("account_id", accountId).eq(column, value));
    for (const r of (found ?? []) as (PermissionRow & { id: string })[]) rows.set(r.id, r);
  }
  return [...rows.values()];
}

export async function mayWrite(db: Db, accountId: string, who: Who, kind: PermissionKind): Promise<boolean> {
  return isAllowed(await permissionRows(db, accountId, who), kind);
}

export async function recordPermission(
  db: Db,
  accountId: string,
  who: Who,
  kinds: PermissionKind[],
  granted: boolean,
  source: PermissionSource,
  extra: { detail?: string; at?: string; by?: string } = {},
): Promise<void> {
  check(
    await db.from("workcare_permissions").insert(
      kinds.map((kind) => ({
        account_id: accountId,
        contact_id: who.contactId ?? null,
        email: who.email?.trim().toLowerCase() || null,
        phone: digits(who.phone) || null,
        kind,
        granted,
        source,
        detail: extra.detail?.slice(0, 300) ?? null,
        recorded_by: extra.by ?? null,
        ...(extra.at ? { created_at: extra.at } : {}),
      })),
    ),
  );
}

/** Stops everything for this person: both permissions, the journey, and a tag to leave them out of broadcasts. */
export async function optOut(db: Db, accountId: string, who: Who, source: PermissionSource, extra: { detail?: string; by?: string } = {}): Promise<void> {
  await recordPermission(db, accountId, who, ["informe", "informacion"], false, source, extra);
  if (!who.contactId) return;
  await stopLead(db, accountId, who.contactId, "Pidió no recibir mensajes");
  const find = () => db.from("tags").select("id").eq("account_id", accountId).eq("name", NO_CONTACT_TAG).limit(1).maybeSingle();
  let tag = check(await find()) as { id: string } | null;
  if (!tag) {
    const userId = await resolveAuditUserId(db, accountId);
    await db.from("tags").insert({ account_id: accountId, user_id: userId, name: NO_CONTACT_TAG, color: "#ef4444" });
    tag = check(await find()) as { id: string } | null;
  }
  // Without the dispatcher of tag automations on purpose: an opt-out must not start a message.
  if (tag) await db.from("contact_tags").upsert({ contact_id: who.contactId, tag_id: tag.id }, { onConflict: "contact_id,tag_id", ignoreDuplicates: true });
}

export async function stopLead(db: Db, accountId: string, contactId: string, reason: string): Promise<void> {
  check(
    await db.from("workcare_leads").update({ stopped_at: new Date().toISOString(), stop_reason: reason }).eq("account_id", accountId).eq("contact_id", contactId).is("stopped_at", null),
  );
}

// ---- sending --------------------------------------------------------------

export async function sendEmail(to: string, mail: Email, optOutLink: string | null): Promise<void> {
  const cfg = smtpConfig();
  if (!cfg) throw new Error("Falta configurar el correo de salida.");
  if (!EMAIL_RE.test(to)) throw new Error("La dirección de correo no es válida.");
  const transport = nodemailer.createTransport({ host: cfg.host, port: cfg.port, secure: cfg.secure, auth: cfg.auth, connectionTimeout: 15_000, socketTimeout: 30_000 });
  await transport.sendMail({
    from: { name: "Workcare by Salud Digna", address: cfg.auth.user },
    to: { name: "", address: to },
    replyTo: MAILBOX,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    ...(optOutLink
      ? { headers: { "List-Unsubscribe": `<${optOutLink.replace("/baja/", "/api/baja/")}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }
      : {}),
    attachments: mail.images.map((id) => ({ cid: id, filename: IMAGES[id].filename, contentType: IMAGES[id].contentType, content: Buffer.from(IMAGES[id].base64, "base64") })),
  });
}

async function sendTemplate(db: Db, accountId: string, contact: Contact, name: string, body: string[], buttonParams?: Record<number, string>): Promise<void> {
  const row = check(await db.from("message_templates").select("status").eq("account_id", accountId).eq("name", name).eq("language", "es").maybeSingle()) as { status: string } | null;
  if (row?.status !== "APPROVED") throw new Skip(`Meta todavía no aprueba la plantilla ${name}.`);
  const { conversationId } = await resolveConversationByPhone(db, accountId, `+${digits(contact.phone)}`, contact.name);
  await sendMessageToConversation(db, accountId, { conversationId, messageType: "template", templateName: name, templateLanguage: "es", templateMessageParams: { body, ...(buttonParams ? { buttonParams } : {}) } });
}

/** Not a failure: there was a reason not to send. */
class Skip extends Error {}

type Outcome = "enviado" | "error" | "omitido" | "repetido";

async function deliver(
  db: Db,
  accountId: string,
  m: { step: string; channel: "correo" | "whatsapp" | "aviso"; about: string; contactId: string | null; recipient: string | null },
  send: () => Promise<void>,
): Promise<Outcome> {
  const { data, error } = await db
    .from("workcare_messages")
    .insert({ account_id: accountId, contact_id: m.contactId, dedupe_key: `${m.step}:${m.channel}:${m.about}`, step: m.step, channel: m.channel, recipient: m.recipient })
    .select("id")
    .single();
  if (error?.code === "23505") return "repetido";
  if (error || !data) throw new Error(error?.message ?? "claim");
  const close = async (status: Outcome, detail: string | null) => {
    const { error: e } = await db.from("workcare_messages").update({ status, detail, ...(status === "enviado" ? { sent_at: new Date().toISOString() } : {}) }).eq("id", data.id);
    if (e) console.error("[workcare] close", data.id, e.message);
  };
  try {
    await send();
  } catch (err) {
    const skipped = err instanceof Skip;
    if (!skipped) console.error(`[workcare] ${m.step} ${m.channel}`, err);
    const outcome = skipped ? "omitido" : "error";
    await close(outcome, String((err as Error)?.message ?? err).slice(0, 300));
    return outcome;
  }
  await close("enviado", null);
  return "enviado";
}

async function emailsToday(db: Db, accountId: string, now: Date, to?: string): Promise<number> {
  let q = db.from("workcare_messages").select("id", { count: "exact", head: true }).eq("account_id", accountId).eq("channel", "correo").gte("created_at", new Date(now.getTime() - DAY).toISOString());
  if (to) q = q.eq("recipient", to);
  const { count, error } = await q;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function notifyTeam(db: Db, accountId: string, contactId: string | null, title: string, body: string): Promise<void> {
  const team = check(await db.from("profiles").select("user_id").eq("account_id", accountId)) as { user_id: string }[];
  if (!team.length) return;
  check(await db.from("notifications").insert(team.map((t) => ({ account_id: accountId, user_id: t.user_id, type: "site_lead", contact_id: contactId, link: "/workcare", title, body }))));
}

/** While testing, only the two addresses of the settings take part. */
function takesPart(s: Settings, who: { email?: string | null; phone?: string | null }): boolean {
  if (s.mode === "activo") return true;
  if (s.mode === "apagado") return false;
  const email = who.email?.trim().toLowerCase();
  const phone = digits(who.phone);
  return (!!email && email === s.test_email?.trim().toLowerCase()) || (!!phone && phone === digits(s.test_phone));
}

async function ensureLead(db: Db, accountId: string, contactId: string, source: "whatsapp" | "sitio", startedAt?: string): Promise<{ lead: Lead; created: boolean }> {
  const find = async () => check(await db.from("workcare_leads").select("*").eq("account_id", accountId).eq("contact_id", contactId).maybeSingle()) as Lead | null;
  const saved = await find();
  if (saved) return { lead: saved, created: false };
  const { data, error } = await db
    .from("workcare_leads")
    .insert({ account_id: accountId, contact_id: contactId, source, token: randomBytes(24).toString("hex"), ...(startedAt ? { started_at: startedAt } : {}) })
    .select("*")
    .single();
  if (error?.code === "23505") return { lead: (await find())!, created: false };
  if (error) throw new Error(error.message);
  return { lead: data as Lead, created: true };
}

// ---- what arrives by WhatsApp ---------------------------------------------

/**
 * Called for every inbound message, before flows, automations and the AI
 * agent. True when it was answered here, so nobody else answers it too.
 * An opt-out counts even with the journey off. Never throws.
 */
export async function handleWorkcareInbound(m: { accountId: string; userId: string; contactId: string; conversationId: string; text: string }): Promise<boolean> {
  if (!PROSPECT_BRAND.company || !m.text.trim()) return false;
  try {
    const db = supabaseAdmin();
    const intent = readIntent(m.text);
    const settings = await loadSettings(db, m.accountId);
    if (!settings || (settings.mode === "apagado" && intent !== "baja")) return false;
    const contact = check(await db.from("contacts").select(CONTACT).eq("id", m.contactId).eq("account_id", m.accountId).maybeSingle()) as Contact | null;
    if (!contact) return false;
    const live = takesPart(settings, contact);
    const say = (step: keyof typeof REPLIES, about: string = m.contactId) =>
      deliver(db, m.accountId, { step, channel: "whatsapp", about, contactId: m.contactId, recipient: contact.phone }, async () => {
        await engineSendText({ accountId: m.accountId, userId: m.userId, conversationId: m.conversationId, contactId: m.contactId, text: REPLIES[step] });
      });
    // Answers to something the person may repeat: one a day at most.
    const today = `${m.contactId}:${new Date().toISOString().slice(0, 10)}`;
    const who = { contactId: m.contactId, email: contact.email, phone: contact.phone };

    if (intent === "baja") {
      await optOut(db, m.accountId, who, "whatsapp", { detail: m.text });
      if (live) await say("baja", today);
      return live;
    }
    if (!live) return false;

    const known = check(await db.from("workcare_leads").select("*").eq("account_id", m.accountId).eq("contact_id", m.contactId).maybeSingle()) as Lead | null;
    if (!known && intent !== "workcare") return false;
    const { lead, created } = known ? { lead: known, created: false } : await ensureLead(db, m.accountId, m.contactId, "whatsapp");

    const email = findEmail(m.text);
    if (email) {
      if (!contact.email) await db.from("contacts").update({ email }).eq("id", m.contactId).eq("account_id", m.accountId);
      // They ask for it here and now, so this answer needs no other permission.
      const sent = (await emailsToday(db, m.accountId, new Date())) < DAILY_EMAILS
        ? await deliver(db, m.accountId, { step: "primer_contacto", channel: "correo", about: m.contactId, contactId: m.contactId, recipient: email }, () =>
            sendEmail(email, workcareEmail("primer_contacto", { name: firstName(contact.name), company: contact.company, optOut: optOutUrl(lead.token) }), null))
        : "error";
      if (sent === "enviado") {
        await say("permiso");
        return true;
      }
      if (!created) return false;
    }
    if (created) {
      await say("primer_contacto");
      return true;
    }

    if (intent === "si" || intent === "no") {
      const asked = check(await db.from("workcare_messages").select("id").eq("account_id", m.accountId).eq("dedupe_key", `permiso:whatsapp:${m.contactId}`).eq("status", "enviado").maybeSingle());
      const answered = (await permissionRows(db, m.accountId, who)).some((r) => r.kind === "informacion" && r.source === "whatsapp");
      if (!asked || answered) return false;
      await recordPermission(db, m.accountId, who, ["informacion"], intent === "si", "whatsapp", { detail: m.text });
      await say(intent);
      return true;
    }
    if (intent === "reunion") {
      await notifyTeam(db, m.accountId, m.contactId, `Quiere una reunión: ${contact.company || contact.name || contact.phone}`, "Tocó «Quiero una reunión» en WhatsApp. Escríbele para acordar el día y la hora.");
      await say("reunion", today);
      return true;
    }
    if (intent === "ahora_no") {
      await stopLead(db, m.accountId, m.contactId, "Respondió «Ahora no»");
      await say("ahora_no", today);
      return true;
    }
    if (intent === "precio" || intent === "inicio") {
      // With a person already in the conversation, the person answers.
      const conv = check(await db.from("conversations").select("assigned_agent_id").eq("id", m.conversationId).eq("account_id", m.accountId).maybeSingle()) as { assigned_agent_id: string | null } | null;
      if (conv?.assigned_agent_id) return false;
      return (await say(intent)) === "enviado";
    }
    return false;
  } catch (err) {
    console.error("[workcare] inbound", err);
    return false;
  }
}

// ---- what the clock moves ---------------------------------------------------

/** Every minute from /api/automations/cron, and right after a check arrives. Never throws. */
export async function runWorkcare(now = new Date(), opts: { tick?: boolean } = {}): Promise<void> {
  if (!PROSPECT_BRAND.company) return;
  try {
    const db = supabaseAdmin();
    const { data, error } = await db.from("workcare_settings").select("*");
    if (isMissing(error)) return;
    if (error) throw new Error(error.message);
    for (const s of (data ?? []) as Settings[]) {
      if (opts.tick) await db.from("workcare_settings").update({ last_tick: now.toISOString() }).eq("account_id", s.account_id);
      if (s.mode === "apagado" || !s.active_since) continue;
      await runAccount(db, s, now).catch((err) => console.error("[workcare] account", s.account_id, err));
    }
  } catch (err) {
    console.error("[workcare] run", err);
  }
}

type SavedCheck = Pick<Diagnostic, "id" | "code" | "company" | "contact_name" | "email" | "phone" | "level" | "points" | "created_at"> & { contact_id: string | null; prospect_id: string | null };

async function sentKeys(db: Db, accountId: string, contactIds: string[]): Promise<Map<string, { status: string; created_at: string }>> {
  const keys = new Map<string, { status: string; created_at: string }>();
  for (let i = 0; i < contactIds.length; i += 50) {
    const rows = check(await db.from("workcare_messages").select("dedupe_key, status, created_at").eq("account_id", accountId).in("contact_id", contactIds.slice(i, i + 50)));
    for (const r of (rows ?? []) as { dedupe_key: string; status: string; created_at: string }[]) keys.set(r.dedupe_key, r);
  }
  return keys;
}

async function runAccount(db: Db, s: Settings, now: Date): Promise<void> {
  const accountId = s.account_id;
  // Nobody is written to about something from more than three weeks ago.
  const since = new Date(Math.max(Date.parse(s.active_since!), now.getTime() - 21 * DAY)).toISOString();

  const checks = ((check(await db.from("company_diagnostics").select(DIAGNOSTIC).eq("account_id", accountId).gte("created_at", since).order("created_at", { ascending: false }).limit(300)) ?? []) as unknown as SavedCheck[]).filter(
    (d) => d.contact_id && takesPart(s, d),
  );
  // Oldest first, so the last check decides.
  for (const d of [...checks].reverse()) {
    const { lead } = await ensureLead(db, accountId, d.contact_id!, "sitio", d.created_at);
    // A new check from someone whose journey had ended starts it again; an opt-out still rules.
    const at = Date.parse(d.created_at);
    const ended = lead.stopped_at ? at > Date.parse(lead.stopped_at) : Date.parse(lead.started_at) < Date.parse(since);
    if (ended && (await mayWrite(db, accountId, { contactId: d.contact_id, email: d.email, phone: d.phone }, "informe")))
      check(await db.from("workcare_leads").update({ started_at: d.created_at, stopped_at: null, stop_reason: null }).eq("id", lead.id));
  }

  const leads = (check(await db.from("workcare_leads").select("*").eq("account_id", accountId).is("stopped_at", null).gte("started_at", since).order("started_at", { ascending: false }).limit(300)) ?? []) as Lead[];
  const byContact = new Map(leads.map((l) => [l.contact_id, l]));
  const keys = await sentKeys(db, accountId, leads.map((l) => l.contact_id));
  let room = DAILY_EMAILS - (await emailsToday(db, accountId, now));

  const mail = async (step: EmailKind, about: string, contactId: string, to: string, vars: Parameters<typeof workcareEmail>[1], optOutLink: string | null) => {
    if (room <= 0) return "error" as Outcome;
    const r = await deliver(db, accountId, { step, channel: "correo", about, contactId, recipient: to }, () => sendEmail(to, workcareEmail(step, vars), optOutLink));
    if (r !== "repetido") room--;
    return r;
  };

  // 1. The result, as soon as the check arrives.
  for (const d of [...checks].reverse()) {
    const lead = byContact.get(d.contact_id!);
    const byMail = `resultado:correo:${d.id}`;
    const byWhatsapp = `resultado:whatsapp:${d.id}`;
    if (!lead || (keys.has(byMail) && keys.has(byWhatsapp))) continue;
    const who = { contactId: d.contact_id, email: d.email, phone: d.phone };
    if (!(await mayWrite(db, accountId, who, "informe"))) continue;
    const name = firstName(d.contact_name);
    if (!keys.has(byMail) && room > 0) {
      // Anyone can type any address on the website: never flood one.
      const many = (await emailsToday(db, accountId, now, d.email)) >= DAILY_RESULTS_PER_ADDRESS;
      if (many) continue;
      await mail("resultado", d.id, d.contact_id!, d.email, { name, company: d.company, optOut: optOutUrl(lead.token), check: d }, null);
    }
    if (!keys.has(byWhatsapp)) {
      const contact = { id: d.contact_id!, name: d.contact_name, email: d.email, phone: d.phone, company: d.company };
      await deliver(db, accountId, { step: "resultado", channel: "whatsapp", about: d.id, contactId: d.contact_id, recipient: d.phone }, () =>
        sendTemplate(db, accountId, contact, "workcare_diagnostico_resultado", [name ?? "buen día", d.company], { 0: d.code }));
    }
  }

  // The rest is not awaited by anybody: business hours only.
  if (s.mode === "activo" && !inOfficeHours(now)) return;
  const latest = new Map<string, SavedCheck>();
  for (const d of checks) if (!latest.has(d.contact_id!)) latest.set(d.contact_id!, d);
  const ids = leads.map((l) => l.contact_id);
  const contacts = new Map<string, Contact>();
  const lastWrote = new Map<string, number>();
  const done = new Set<string>();
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    for (const c of (check(await db.from("contacts").select(CONTACT).eq("account_id", accountId).in("id", part)) ?? []) as Contact[]) contacts.set(c.id, c);
    for (const c of (check(await db.from("conversations").select("contact_id, last_inbound_at").eq("account_id", accountId).in("contact_id", part)) ?? []) as { contact_id: string; last_inbound_at: string | null }[])
      if (c.last_inbound_at) lastWrote.set(c.contact_id, Math.max(lastWrote.get(c.contact_id) ?? 0, Date.parse(c.last_inbound_at)));
    // Any check at all, also one from before the journey was switched on.
    for (const d of (check(await db.from("company_diagnostics").select("contact_id").eq("account_id", accountId).in("contact_id", part)) ?? []) as { contact_id: string }[]) done.add(d.contact_id);
  }
  const prospectIds = [...latest.values()].map((d) => d.prospect_id).filter((x): x is string => !!x);
  const closed = new Set<string>();
  for (let i = 0; i < prospectIds.length; i += 50) {
    const rows = check(await db.from("prospects").select("id, status").eq("account_id", accountId).in("id", prospectIds.slice(i, i + 50))) ?? [];
    for (const r of rows as { id: string; status: string }[]) if (r.status === "descartado" || r.status === "convertido") closed.add(r.id);
  }

  for (const lead of leads) {
    const contact = contacts.get(lead.contact_id);
    if (!contact || !takesPart(s, contact)) continue;
    const id = lead.contact_id;
    const name = firstName(contact.name);
    const out = optOutUrl(lead.token);
    const d = latest.get(id);

    // 2. One invitation, if they wrote and did not do the check.
    if (!d) {
      if (done.has(id) || keys.has(`invitacion:correo:${id}`) || keys.has(`invitacion:whatsapp:${id}`) || !isDue(lead.started_at, 2, s.mode, now)) continue;
      if (!(await mayWrite(db, accountId, { contactId: id, email: contact.email, phone: contact.phone }, "informacion"))) continue;
      const byMail = contact.email ? await mail("invitacion", id, id, contact.email, { name, company: contact.company, optOut: out }, out) : null;
      if (contact.email && room <= 0) continue;
      if (!contact.email || byMail === "error") {
        await deliver(db, accountId, { step: "invitacion", channel: "whatsapp", about: id, contactId: id, recipient: contact.phone }, () =>
          sendTemplate(db, accountId, contact, "workcare_diagnostico_invitacion", [name ?? "buen día", contact.company || "tu empresa"]));
      }
      continue;
    }

    // 3. One proposal to meet, if they got the result and said nothing.
    const result = [keys.get(`resultado:correo:${d.id}`), keys.get(`resultado:whatsapp:${d.id}`)].find((k) => k?.status === "enviado");
    if (!result || (d.prospect_id && closed.has(d.prospect_id)) || (lastWrote.get(id) ?? 0) > Date.parse(result.created_at)) continue;
    const who = { contactId: id, email: d.email, phone: d.phone };
    const proposal = [keys.get(`seguimiento:correo:${id}`), keys.get(`seguimiento:whatsapp:${id}`)];
    if (!proposal.some(Boolean)) {
      if (!isDue(result.created_at, 3, s.mode, now) || room <= 0 || !(await mayWrite(db, accountId, who, "informe"))) continue;
      const person = firstName(d.contact_name);
      const byMail = await mail("seguimiento", id, id, d.email, { name: person, company: d.company, optOut: out, check: d }, out);
      if (byMail === "error") {
        await deliver(db, accountId, { step: "seguimiento", channel: "whatsapp", about: id, contactId: id, recipient: d.phone }, () =>
          sendTemplate(db, accountId, { ...contact, phone: d.phone }, "workcare_diagnostico_seguimiento", [person ?? "buen día", d.company], { 2: d.code }));
      }
      continue;
    }

    // 4. The team is asked for one call. Nothing else goes out.
    const sent = proposal.find((k) => k?.status === "enviado");
    if (!sent || keys.has(`llamada:aviso:${id}`) || !isDue(sent.created_at, 2, s.mode, now) || !(await mayWrite(db, accountId, who, "informe"))) continue;
    await deliver(db, accountId, { step: "llamada", channel: "aviso", about: id, contactId: id, recipient: null }, () =>
      notifyTeam(db, accountId, id, `Llamar a ${d.company}`, `${d.contact_name}, ${d.phone}. Hizo el diagnóstico y no respondió. El recorrido termina con esta llamada. Resultado: ${resultUrl(d.code)}`));
  }
}
