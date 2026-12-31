import type { SupabaseClient } from "@supabase/supabase-js";
import { smtpConfig } from "@/lib/cotizaciones/mail";
import { LEVELS } from "@/lib/operaciones/diagnosticos";
import { CHECK, TEMPLATES } from "./mensajes";
import { digits, isAllowed, optOutState, type Mode, type PermissionKind, type PermissionRow, type PermissionSource } from "./modelo";
import { loadSettings } from "./motor";

/** What the Workcare page shows. */
export interface PanelLead {
  contactId: string;
  name: string;
  company: string;
  phone: string | null;
  email: string | null;
  source: "whatsapp" | "sitio";
  startedAt: string;
  stopped: string | null;
  level: string | null;
  checkedAt: string | null;
  /** Finished the check, still in the journey and has not written since. */
  waiting: boolean;
  informe: boolean;
  informacion: boolean;
  optOut: "todo" | "publicidad" | null;
}
export interface PanelMessage {
  id: string;
  contactId: string | null;
  company: string;
  step: string;
  channel: string;
  recipient: string | null;
  status: "enviando" | "enviado" | "error" | "omitido";
  detail: string | null;
  at: string;
}
export interface PanelPermission {
  id: string;
  who: string;
  kind: PermissionKind;
  granted: boolean;
  source: PermissionSource;
  detail: string | null;
  at: string;
}
export interface Panel {
  mode: Mode;
  activeSince: string | null;
  testEmail: string;
  testPhone: string;
  ready: { smtp: boolean; clock: boolean; lastTick: string | null };
  templates: { name: string; status: string | null }[];
  leads: PanelLead[];
  messages: PanelMessage[];
  permissions: PanelPermission[];
}

const CLOCK = 5 * 60_000;
export const clockSeen = (lastTick: string | null | undefined, now = Date.now()) => !!lastTick && now - Date.parse(lastTick) < CLOCK;

/** The check must be public before anybody is sent to it. */
export async function checkIsPublic(): Promise<boolean> {
  try {
    return (await fetch(CHECK, { cache: "no-store", signal: AbortSignal.timeout(8_000) })).ok;
  } catch {
    return false;
  }
}

type Db = SupabaseClient;
async function rows<T>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

/** Null before migration 086. */
export async function loadPanel(db: Db, accountId: string): Promise<Panel | null> {
  const s = await loadSettings(db, accountId);
  if (!s) return null;
  type L = { contact_id: string; source: "whatsapp" | "sitio"; started_at: string; stopped_at: string | null; stop_reason: string | null };
  type M = { id: string; contact_id: string | null; step: string; channel: string; recipient: string | null; status: PanelMessage["status"]; detail: string | null; created_at: string };
  type P = PermissionRow & { id: string; contact_id: string | null; email: string | null; phone: string | null; detail: string | null };
  const [leads, messages, permissions, templates] = await Promise.all([
    rows<L>(db.from("workcare_leads").select("*").eq("account_id", accountId).order("started_at", { ascending: false }).limit(200)),
    rows<M>(db.from("workcare_messages").select("*").eq("account_id", accountId).order("created_at", { ascending: false }).limit(200)),
    rows<P>(db.from("workcare_permissions").select("*").eq("account_id", accountId).order("created_at", { ascending: false }).limit(1000)),
    rows<{ name: string; status: string }>(db.from("message_templates").select("name, status").eq("account_id", accountId).in("name", TEMPLATES.map((t) => t.name))),
  ]);

  type C = { id: string; name: string | null; company: string | null; email: string | null; phone: string | null };
  type D = { contact_id: string; company: string; level: keyof typeof LEVELS; created_at: string };
  const contacts = new Map<string, C>();
  const checks = new Map<string, D>();
  const wrote = new Map<string, number>();
  const ids = [...new Set([...leads.map((l) => l.contact_id), ...messages.flatMap((m) => m.contact_id ?? []), ...permissions.slice(0, 200).flatMap((p) => p.contact_id ?? [])])];
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    const [c, d, v] = await Promise.all([
      rows<C>(db.from("contacts").select("id, name, company, email, phone").eq("account_id", accountId).in("id", part)),
      rows<D>(db.from("company_diagnostics").select("contact_id, company, level, created_at").eq("account_id", accountId).in("contact_id", part).order("created_at", { ascending: true })),
      rows<{ contact_id: string; last_inbound_at: string | null }>(db.from("conversations").select("contact_id, last_inbound_at").eq("account_id", accountId).in("contact_id", part)),
    ]);
    for (const x of c) contacts.set(x.id, x);
    for (const x of d) checks.set(x.contact_id, x);
    for (const x of v) if (x.last_inbound_at) wrote.set(x.contact_id, Math.max(wrote.get(x.contact_id) ?? 0, Date.parse(x.last_inbound_at)));
  }
  const label = (id: string | null) => (id && (checks.get(id)?.company || contacts.get(id)?.company || contacts.get(id)?.name || contacts.get(id)?.phone)) || "";

  return {
    mode: s.mode,
    activeSince: s.active_since,
    testEmail: s.test_email ?? "",
    testPhone: s.test_phone ?? "",
    ready: { smtp: !!smtpConfig(), clock: clockSeen(s.last_tick), lastTick: s.last_tick ?? null },
    templates: TEMPLATES.map((t) => ({ name: t.name, status: templates.find((r) => r.name === t.name)?.status ?? null })),
    leads: leads.map((l) => {
      const c = contacts.get(l.contact_id);
      const d = checks.get(l.contact_id);
      const phone = digits(c?.phone);
      const email = c?.email?.toLowerCase();
      const mine = permissions.filter((p) => p.contact_id === l.contact_id || (!!email && p.email === email) || (!!phone && p.phone === phone));
      const optOut = optOutState(mine)?.scope ?? null;
      return {
        contactId: l.contact_id,
        name: c?.name ?? "",
        company: label(l.contact_id),
        phone: c?.phone ?? null,
        email: c?.email ?? null,
        source: l.source,
        startedAt: l.started_at,
        stopped: l.stopped_at ? (l.stop_reason ?? "Detenido") : null,
        level: d ? LEVELS[d.level] : null,
        checkedAt: d?.created_at ?? null,
        waiting: !!d && !l.stopped_at && optOut !== "todo" && (wrote.get(l.contact_id) ?? 0) <= Date.parse(d.created_at),
        informe: isAllowed(mine, "informe"),
        informacion: isAllowed(mine, "informacion"),
        optOut,
      };
    }),
    messages: messages.map((m) => ({ id: m.id, contactId: m.contact_id, company: label(m.contact_id), step: m.step, channel: m.channel, recipient: m.recipient, status: m.status, detail: m.detail, at: m.created_at })),
    permissions: permissions.slice(0, 200).map((p) => ({ id: p.id, who: label(p.contact_id) || p.email || p.phone || "", kind: p.kind, granted: p.granted, source: p.source, detail: p.detail, at: p.created_at })),
  };
}
