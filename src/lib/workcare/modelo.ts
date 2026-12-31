/**
 * Rules of the Workcare journey (Salud Digna), without database or network:
 * when each step is due, who may be written to and what an inbound message
 * means. The engine that uses them is motor.ts; the texts, mensajes.ts.
 */
export type Mode = "apagado" | "prueba" | "activo";
export type PermissionKind = "informe" | "informacion";
export type PermissionSource = "sitio" | "whatsapp" | "enlace" | "equipo";

export interface PermissionRow {
  kind: PermissionKind;
  granted: boolean;
  source: PermissionSource;
  created_at: string;
}

/**
 * The last word wins, with one exception: anyone can type any address on the
 * website, so a check done there does not undo an opt-out. The person can
 * undo it by WhatsApp, or the team can.
 */
export function isAllowed(rows: PermissionRow[], kind: PermissionKind): boolean {
  let allowed = false;
  let optedOut = false;
  for (const r of [...rows].filter((x) => x.kind === kind).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) {
    if (r.granted && optedOut && r.source === "sitio") continue;
    allowed = r.granted;
    optedOut = !r.granted;
  }
  return allowed;
}

/** Tag of whoever opted out: broadcasts leave it out on their own. */
export const NO_CONTACT_TAG = "No contactar";

/** For the team: "todo" is no messages and no calls; "publicidad", no commercial messages. */
export function optOutState(rows: PermissionRow[]): { scope: "todo" | "publicidad"; at: string } | null {
  const refused = (kind: PermissionKind) => {
    if (isAllowed(rows, kind)) return null;
    const last = rows.filter((r) => r.kind === kind && !r.granted).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    return last?.created_at ?? null;
  };
  const all = refused("informe");
  if (all) return { scope: "todo", at: all };
  const ads = refused("informacion");
  return ads ? { scope: "publicidad", at: ads } : null;
}

// Ecuador (mainland) has no daylight saving: always UTC-5.
const OFFSET = 5 * 3_600_000;
const local = (d: Date) => new Date(d.getTime() - OFFSET);
const isWeekend = (d: Date) => [0, 6].includes(local(d).getUTCDay());
const DAY = 86_400_000;

/** `n` business days later, at the same time. Weekends do not count; holidays do. */
export function addBusinessDays(from: Date, n: number): Date {
  let d = from;
  for (let left = n; left > 0; ) {
    d = new Date(d.getTime() + DAY);
    if (!isWeekend(d)) left--;
  }
  return d;
}

/** Messages nobody is waiting for go out Monday to Friday, 9:00 to 17:00. */
export function inOfficeHours(d: Date): boolean {
  const h = local(d).getUTCHours();
  return !isWeekend(d) && h >= 9 && h < 17;
}

/** While testing, a business day lasts one minute. */
export function isDue(from: string, days: number, mode: Mode, now: Date): boolean {
  if (mode === "prueba") return now.getTime() >= Date.parse(from) + days * 60_000;
  return inOfficeHours(now) && now >= addBusinessDays(new Date(from), days);
}

export type Intent = "baja" | "si" | "no" | "reunion" | "ahora_no" | "precio" | "inicio" | "workcare" | null;

const fold = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}@.\s]/gu, " ").replace(/\s+/g, " ").trim();

export function readIntent(message: string): Intent {
  const t = fold(message).replace(/\.+$/, "");
  // Said around with courtesies or not, an opt-out must never be missed.
  const bare = t.replace(/^((hola|buen(os|as) (dias?|tardes|noches)|por favor|quiero|quisiera|deseo|necesito|ya) )+/, "").replace(/( (por favor|gracias))+$/, "");
  if (/^(baja|stop|(dar(me|se|nos)?|denme|deme|dame) de baja|no (quiero |deseo )?(recibir|me (envien|manden|escriban|escribas|envies|mandes)) mas( (mensajes|correos|publicidad|informacion))?|no me (escriban|contacten|llamen)( mas)?)$/.test(bare)) return "baja";
  if (/^(si|si autorizo|si acepto|autorizo|acepto)$/.test(t)) return "si";
  if (/^(no|no autorizo|no acepto|no gracias)$/.test(t)) return "no";
  if (t === "quiero una reunion") return "reunion";
  if (t === "ahora no") return "ahora_no";
  if (/work\s?care/.test(t)) return "workcare";
  if (/\b(precios?|costos?|tarifas?|cuanto (cuesta|vale|cobran|sale))\b/.test(t)) return "precio";
  if (/\b(cuando (empiezan|empezamos|pueden empezar|podemos empezar|comienzan)|fecha de inicio)\b/.test(t)) return "inicio";
  return null;
}

export const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[a-z]{2,}$/i;

/** The first e-mail address inside a message. */
export function findEmail(message: string): string | null {
  const m = message.match(/[^\s@<>",;:()]+@[^\s@<>",;:()]+\.[a-z]{2,}/i)?.[0].toLowerCase();
  return m && EMAIL_RE.test(m) ? m : null;
}

export const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

/** First name, or null when a WhatsApp profile name is not one (emoji, a number). */
export function firstName(s: string | null | undefined): string | null {
  const w = (s ?? "").trim().split(/\s+/)[0] ?? "";
  return /^\p{L}[\p{L}'’-]+$/u.test(w) ? w : null;
}
