import { BRAND } from "@/lib/brand";

/** Centro de operaciones: solo en el CRM de EBIA (NEXT_PUBLIC_BRAND=ebia). */
export const OPS_ENABLED = BRAND.id === "ebia";

export type Bucket = "act" | "30" | "60" | "90" | "sin";

export const BUCKETS: { id: Bucket | ""; label: string }[] = [
  { id: "", label: "Todos" },
  { id: "act", label: "Activos (< 30 días)" },
  { id: "30", label: "30–60 días" },
  { id: "60", label: "60–90 días" },
  { id: "90", label: "Más de 90 días" },
  { id: "sin", label: "Sin conversación" },
];

export interface CarteraContact {
  id: string;
  name: string | null;
  phone: string | null;
  company?: string | null;
  tags: string[];
}

export interface CarteraConversation {
  id: string;
  contact_id: string;
  status: string | null;
  assigned_agent_id: string | null;
  last_message_at: string | null;
  last_message_text: string | null;
  unread_count: number | null;
}

export interface CarteraRow {
  contactId: string;
  name: string;
  phone: string;
  company: string | null;
  tags: string[];
  /** Latest conversation of the contact, if any. */
  conversation: CarteraConversation | null;
  /** Whole days since the last message, or null with no conversation. */
  days: number | null;
  bucket: Bucket;
  agentId: string | null;
  unread: boolean;
}

const DAY = 86_400_000;

export function bucketFor(days: number | null): Bucket {
  if (days == null) return "sin";
  if (days < 30) return "act";
  if (days < 60) return "30";
  if (days < 90) return "60";
  return "90";
}

/**
 * One row per contact, joined to its most recent conversation. Contacts
 * imported without a conversation land in the "sin" bucket.
 */
export function buildCartera(
  contacts: CarteraContact[],
  conversations: CarteraConversation[],
  now: number = Date.now(),
): CarteraRow[] {
  const latest = new Map<string, { t: number; c: CarteraConversation }>();
  for (const c of conversations) {
    const t = c.last_message_at ? Date.parse(c.last_message_at) : 0;
    const prev = latest.get(c.contact_id);
    if (!prev || t > prev.t) latest.set(c.contact_id, { t: Number.isNaN(t) ? 0 : t, c });
  }
  return contacts.map((ct) => {
    const hit = latest.get(ct.id);
    const days = hit && hit.t ? Math.max(0, Math.floor((now - hit.t) / DAY)) : null;
    const conv = hit?.c ?? null;
    return {
      contactId: ct.id,
      name: ct.name?.trim() || ct.phone || "Sin nombre",
      phone: ct.phone ?? "",
      company: ct.company ?? null,
      tags: ct.tags,
      conversation: conv,
      days,
      bucket: bucketFor(days),
      agentId: conv?.assigned_agent_id ?? null,
      unread: (conv?.unread_count ?? 0) > 0,
    };
  });
}

export interface CarteraFilter {
  bucket?: Bucket | "";
  tag?: string;
  /** Agent user id, "__none" for unassigned, or empty for all. */
  agent?: string;
  q?: string;
}

export function filterCartera(rows: CarteraRow[], f: CarteraFilter): CarteraRow[] {
  const q = f.q?.trim().toLowerCase() ?? "";
  return rows
    .filter(
      (r) =>
        (!f.bucket || r.bucket === f.bucket) &&
        (!f.tag || r.tags.includes(f.tag)) &&
        (!f.agent || (f.agent === "__none" ? !r.agentId : r.agentId === f.agent)) &&
        (!q || r.name.toLowerCase().includes(q) || r.phone.includes(q)),
    )
    .sort((a, b) => (b.days ?? Number.MAX_SAFE_INTEGER) - (a.days ?? Number.MAX_SAFE_INTEGER));
}

export interface AgentLoad {
  agentId: string;
  assigned: number;
  unread: number;
  open: number;
}

/** Conversations per agent: assigned, open and with unread messages. */
export function agentLoad(rows: CarteraRow[]): AgentLoad[] {
  const m = new Map<string, AgentLoad>();
  for (const r of rows) {
    if (!r.agentId) continue;
    const a = m.get(r.agentId) ?? { agentId: r.agentId, assigned: 0, unread: 0, open: 0 };
    a.assigned += 1;
    if (r.unread) a.unread += 1;
    if (r.conversation?.status === "open") a.open += 1;
    m.set(r.agentId, a);
  }
  return [...m.values()].sort((a, b) => b.assigned - a.assigned);
}
