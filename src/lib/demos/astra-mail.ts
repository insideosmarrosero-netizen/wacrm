import nodemailer from "nodemailer";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { smtpConfig } from "@/lib/cotizaciones/mail";
import { astraEmail, type AstraEmailKind, type AstraEmailVars } from "./astra-emails";
import { DEMO_EMAIL_ASSETS } from "./email-assets";
import { DEMO_REPLY_TO } from "./email";
import { EMAIL_RE, humanDate, humanTime } from "./slots";

/**
 * Sending + scheduling of the ASTRA stage e-mails (./astra-emails.ts).
 *
 * Every send is claimed first in astra_email_log by a dedupe key, so a
 * retry, two cron ticks or a double click never mail twice. Automatic
 * sends only run when astra_email_settings.enabled is on, and only for
 * records newer than enabled_at (switching it on never mails the backlog).
 */

type Db = ReturnType<typeof supabaseAdmin>;

export interface AstraSettings {
  enabled: boolean;
  enabled_at: string | null;
  whatsapp_url: string | null;
  portal_url: string | null;
}

export async function loadAstraSettings(db: Db, accountId: string): Promise<AstraSettings> {
  const { data } = await db
    .from("astra_email_settings")
    .select("enabled, enabled_at, whatsapp_url, portal_url")
    .eq("account_id", accountId)
    .maybeSingle();
  return (data as AstraSettings | null) ?? { enabled: false, enabled_at: null, whatsapp_url: null, portal_url: null };
}

export const inlineAssets = () =>
  DEMO_EMAIL_ASSETS.map((a) => ({ filename: a.filename, cid: a.cid, contentType: a.contentType, content: Buffer.from(a.base64, "base64") }));

export interface SendArgs {
  accountId: string;
  kind: AstraEmailKind;
  dedupeKey: string;
  to: string;
  vars: Omit<AstraEmailVars, "replyTo">;
  contactId?: string | null;
  dealId?: string | null;
  bookingId?: string | null;
  source?: "auto" | "manual";
  sentBy?: string | null;
  /** Extra attachments (e.g. the quote PDF). */
  attachments?: { filename: string; content: Buffer; contentType: string }[];
  /** Manual re-send: replace a previous log row with the same key. */
  force?: boolean;
}

export type SendResult = { ok: true } | { ok: false; reason: "duplicate" | "invalid" | "smtp" | "error"; message: string };

export async function sendAstraEmail(args: SendArgs): Promise<SendResult> {
  const to = args.to.trim().toLowerCase();
  if (!EMAIL_RE.test(to)) return { ok: false, reason: "invalid", message: "El contacto no tiene un correo válido." };
  const cfg = smtpConfig();
  if (!cfg) return { ok: false, reason: "smtp", message: "Falta configurar el correo de salida (SMTP)." };
  const db = supabaseAdmin();

  if (args.force) {
    await db.from("astra_email_log").delete().eq("account_id", args.accountId).eq("dedupe_key", args.dedupeKey).neq("status", "enviando");
  }
  const { data: claim, error: claimErr } = await db
    .from("astra_email_log")
    .insert({
      account_id: args.accountId,
      kind: args.kind,
      dedupe_key: args.dedupeKey,
      contact_id: args.contactId ?? null,
      deal_id: args.dealId ?? null,
      demo_booking_id: args.bookingId ?? null,
      to_email: to,
      source: args.source ?? "auto",
      sent_by: args.sentBy ?? null,
    })
    .select("id")
    .single();
  if (claimErr || !claim) {
    if ((claimErr as { code?: string } | null)?.code === "23505") return { ok: false, reason: "duplicate", message: "Ese correo ya se envió." };
    console.error("[astra-mail] claim", claimErr);
    return { ok: false, reason: "error", message: "No se pudo registrar el envío." };
  }

  const { subject, html, text } = astraEmail(args.kind, { ...args.vars, replyTo: DEMO_REPLY_TO });
  try {
    const transport = nodemailer.createTransport({ host: cfg.host, port: cfg.port, secure: cfg.secure, auth: cfg.auth, connectionTimeout: 15_000, socketTimeout: 30_000 });
    await transport.sendMail({
      from: `ASTRA | EBIA <${cfg.auth.user}>`,
      to,
      bcc: cfg.auth.user,
      replyTo: DEMO_REPLY_TO,
      subject,
      text,
      html,
      attachments: [...inlineAssets(), ...(args.attachments ?? [])],
    });
    await db.from("astra_email_log").update({ status: "enviado", sent_at: new Date().toISOString() }).eq("id", claim.id);
    if (args.contactId) {
      const { data: owner } = await db.from("accounts").select("owner_user_id").eq("id", args.accountId).maybeSingle();
      const userId = args.sentBy ?? (owner?.owner_user_id as string | undefined);
      if (userId) {
        await db.from("contact_notes").insert({
          account_id: args.accountId,
          contact_id: args.contactId,
          user_id: userId,
          note_text: `✉️ Correo ASTRA enviado a ${to}: ${subject}`,
        });
      }
    }
    return { ok: true };
  } catch (err) {
    console.error("[astra-mail] send", err);
    await db
      .from("astra_email_log")
      .update({ status: "error", error: String((err as Error)?.message ?? err).slice(0, 500) })
      .eq("id", claim.id);
    return { ok: false, reason: "smtp", message: "El servidor de correo rechazó el envío." };
  }
}

const firstName = (s: string | null | undefined) => String(s ?? "").trim();

/** ASTRA PACS pipeline of the account (name contains "ASTRA"). */
export async function astraPipeline(db: Db, accountId: string): Promise<{ id: string; stages: { id: string; name: string }[] } | null> {
  const { data: p } = await db.from("pipelines").select("id").eq("account_id", accountId).ilike("name", "%ASTRA%").limit(1).maybeSingle();
  if (!p) return null;
  const { data: stages } = await db.from("pipeline_stages").select("id, name").eq("pipeline_id", p.id).order("position");
  return { id: p.id as string, stages: (stages ?? []) as { id: string; name: string }[] };
}

/** Called from /api/automations/cron every minute. Never throws. */
export async function runDueAstraEmails(now = new Date()): Promise<void> {
  try {
    const db = supabaseAdmin();
    const { data: accounts } = await db.from("astra_email_settings").select("account_id, enabled, enabled_at, whatsapp_url, portal_url").eq("enabled", true);
    for (const s of (accounts ?? []) as (AstraSettings & { account_id: string })[]) {
      if (!s.enabled_at) continue;
      await runForAccount(db, s.account_id, s, now).catch((err) => console.error("[astra-mail] account", s.account_id, err));
    }
  } catch (err) {
    console.error("[astra-mail] cron", err);
  }
}

const H = 3_600_000;

async function runForAccount(db: Db, accountId: string, s: AstraSettings, now: Date) {
  const since = s.enabled_at!;
  const cta = s.whatsapp_url || null;

  // Demo reminder: demo within the next 24 h, booked at least 2 h ago.
  const { data: soon } = await db
    .from("demo_bookings")
    .select("id, contact_id, deal_id, email, client_name, institution, starts_at, meet_url, created_at")
    .eq("account_id", accountId)
    .eq("status", "confirmada")
    .gt("starts_at", new Date(now.getTime() + H).toISOString())
    .lte("starts_at", new Date(now.getTime() + 24 * H).toISOString())
    .lte("created_at", new Date(now.getTime() - 2 * H).toISOString())
    .gte("created_at", since)
    .limit(20);
  for (const b of soon ?? []) {
    if (!b.email) continue;
    const start = new Date(b.starts_at as string);
    const fecha = humanDate(start);
    await sendAstraEmail({
      accountId,
      kind: "demo_recordatorio",
      dedupeKey: `demo_recordatorio:${b.id}`,
      to: b.email as string,
      vars: { nombre: firstName(b.client_name as string), institucion: (b.institution as string) || "", fecha: fecha.charAt(0).toUpperCase() + fecha.slice(1), hora: humanTime(start), meetUrl: b.meet_url as string | null, ctaUrl: cta },
      contactId: b.contact_id as string | null,
      dealId: b.deal_id as string | null,
      bookingId: b.id as string,
    });
  }

  // After the demo: 2 h after it ended (up to 2 days late).
  const { data: done } = await db
    .from("demo_bookings")
    .select("id, contact_id, deal_id, email, client_name, institution, ends_at")
    .eq("account_id", accountId)
    .eq("status", "confirmada")
    .lte("ends_at", new Date(now.getTime() - 2 * H).toISOString())
    .gte("ends_at", new Date(now.getTime() - 48 * H).toISOString())
    .gte("created_at", since)
    .limit(20);
  for (const b of done ?? []) {
    if (!b.email) continue;
    await sendAstraEmail({
      accountId,
      kind: "post_demo",
      dedupeKey: `post_demo:${b.id}`,
      to: b.email as string,
      vars: { nombre: firstName(b.client_name as string), institucion: (b.institution as string) || "", ctaUrl: cta },
      contactId: b.contact_id as string | null,
      dealId: b.deal_id as string | null,
      bookingId: b.id as string,
    });
  }

  // First contact: new contacts tagged "Demo ASTRA" with an e-mail and no demo yet (10 min grace).
  const { data: tag } = await db.from("tags").select("id").eq("account_id", accountId).eq("name", "Demo ASTRA").maybeSingle();
  if (tag) {
    const { data: tagged } = await db
      .from("contact_tags")
      .select("contact_id, contacts!inner(id, name, email, company, created_at, account_id)")
      .eq("tag_id", tag.id)
      .gte("contacts.created_at", since)
      .lte("contacts.created_at", new Date(now.getTime() - 10 * 60_000).toISOString())
      .limit(50);
    for (const row of (tagged ?? []) as unknown as { contact_id: string; contacts: { id: string; name: string | null; email: string | null; company: string | null } }[]) {
      const c = row.contacts;
      if (!c?.email) continue;
      const { data: hasDemo } = await db.from("demo_bookings").select("id").eq("contact_id", c.id).limit(1).maybeSingle();
      if (hasDemo) continue;
      await sendAstraEmail({
        accountId,
        kind: "primer_contacto",
        dedupeKey: `primer_contacto:${c.id}`,
        to: c.email,
        vars: { nombre: firstName(c.name), institucion: c.company || "tu centro", ctaUrl: cta },
        contactId: c.id,
      });
    }
  }

  // Implementation: ASTRA deals won (or in the "Cierre" stage) since switching on.
  const pipe = await astraPipeline(db, accountId);
  if (pipe) {
    const cierre = pipe.stages.filter((st) => /cierre|ganad|implement/i.test(st.name)).map((st) => st.id);
    let q = db
      .from("deals")
      .select("id, contact_id, title, status, stage_id, contacts(id, name, email, company)")
      .eq("account_id", accountId)
      .eq("pipeline_id", pipe.id)
      .gte("updated_at", since)
      .limit(20);
    q = cierre.length ? q.or(`status.eq.won,stage_id.in.(${cierre.join(",")})`) : q.eq("status", "won");
    const { data: won } = await q;
    for (const d of (won ?? []) as unknown as { id: string; contact_id: string | null; status: string | null; contacts: { id: string; name: string | null; email: string | null; company: string | null } | null }[]) {
      if (d.status === "lost" || !d.contacts?.email) continue;
      await sendAstraEmail({
        accountId,
        kind: "implementacion",
        dedupeKey: `implementacion:${d.id}`,
        to: d.contacts.email,
        vars: { nombre: firstName(d.contacts.name), institucion: d.contacts.company || "tu centro", ctaUrl: cta },
        contactId: d.contact_id,
        dealId: d.id,
      });
    }
  }
}
