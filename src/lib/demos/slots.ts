/**
 * Pure helpers for ASTRA PACS demo booking (EBIA). No I/O here: the
 * server side (./server.ts) feeds in busy intervals and bookings.
 *
 * Ecuador has no daylight saving: America/Guayaquil is always UTC-5, so
 * local times are converted with a fixed offset.
 */

export const DEMO_TZ = "America/Guayaquil";
const OFFSET_MS = 5 * 3_600_000; // UTC-5
export const DEMO_MINUTES = 30;

/** Start times offered, Monday to Friday, Ecuador time (same turns as the old Make flow). */
export const DEMO_TIMES = ["10:00", "10:30", "11:00", "11:30", "14:00", "14:30", "15:00", "15:30"] as const;

/** Earliest a slot can be booked: this long from now. */
export const MIN_LEAD_MS = 3 * 3_600_000;

export interface Interval {
  start: Date;
  end: Date;
}

/** Ecuador wall-clock parts of an instant. */
export function ecParts(d: Date) {
  const l = new Date(d.getTime() - OFFSET_MS);
  return {
    y: l.getUTCFullYear(),
    m: l.getUTCMonth() + 1,
    d: l.getUTCDate(),
    dow: l.getUTCDay(), // 0 = domingo
    hh: l.getUTCHours(),
    mm: l.getUTCMinutes(),
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "YYYY-MM-DD HH:mm" in Ecuador time: the code the agent copies back. */
export function slotCode(d: Date): string {
  const p = ecParts(d);
  return `${p.y}-${pad(p.m)}-${pad(p.d)} ${pad(p.hh)}:${pad(p.mm)}`;
}

/** Parses "YYYY-MM-DD HH:mm" (or with "T", optional seconds/offset ignored) as Ecuador time. */
export function parseSlotCode(s: unknown): Date | null {
  if (typeof s !== "string") return null;
  const m = s.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  const [y, mo, d, hh, mm] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59) return null;
  const t = Date.UTC(y, mo - 1, d, hh, mm) + OFFSET_MS;
  const out = new Date(t);
  // Reject impossible dates such as 2026-02-31.
  return ecParts(out).d === d ? out : null;
}

/** Every bookable slot start from `now` for `businessDays` working days (today included if it still has slots). */
export function candidateSlots(now: Date, businessDays: number): Date[] {
  const out: Date[] = [];
  const today = ecParts(now);
  let day = Date.UTC(today.y, today.m - 1, today.d);
  let counted = 0;
  for (let guard = 0; counted < businessDays && guard < 60; guard++, day += 86_400_000) {
    const dow = new Date(day).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    let any = false;
    for (const t of DEMO_TIMES) {
      const [hh, mm] = t.split(":").map(Number);
      const start = new Date(day + hh * 3_600_000 + mm * 60_000 + OFFSET_MS);
      if (start.getTime() - now.getTime() < MIN_LEAD_MS) continue;
      out.push(start);
      any = true;
    }
    if (any) counted++;
  }
  return out;
}

/**
 * True for an all-day item sent as timestamps: it starts and ends at
 * midnight in Ecuador and lasts whole days. Such items (reminders,
 * project milestones) do not block demo slots.
 */
export function isAllDayRange(start: Date, end: Date): boolean {
  const a = ecParts(start);
  const b = ecParts(end);
  const span = end.getTime() - start.getTime();
  return a.hh === 0 && a.mm === 0 && b.hh === 0 && b.mm === 0 && span > 0 && span % 86_400_000 === 0;
}

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

/** Slots from `candidates` that do not overlap any busy interval. */
export function freeSlots(candidates: Date[], busy: Interval[]): Date[] {
  return candidates.filter((start) => {
    const slot = { start, end: new Date(start.getTime() + DEMO_MINUTES * 60_000) };
    return !busy.some((b) => overlaps(slot, b));
  });
}

/** True when `start` is one of the official slot times (weekday, listed time, 30 min grid). */
export function isOfficialSlot(start: Date): boolean {
  const p = ecParts(start);
  if (p.dow === 0 || p.dow === 6) return false;
  return (DEMO_TIMES as readonly string[]).includes(`${pad(p.hh)}:${pad(p.mm)}`) && start.getUTCSeconds() === 0;
}

const DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "martes 23 de diciembre" */
export function humanDate(d: Date): string {
  const p = ecParts(d);
  return `${DAYS[p.dow]} ${p.d} de ${MONTHS[p.m - 1]}`;
}

/** "10:30" */
export function humanTime(d: Date): string {
  const p = ecParts(d);
  return `${pad(p.hh)}:${pad(p.mm)}`;
}

/** Slots grouped by day for the agent's prompt, at most `perDay` per day and `maxDays` days. */
export function slotsForPrompt(slots: Date[], perDay = 4, maxDays = 5): string[] {
  const byDay = new Map<string, Date[]>();
  for (const s of slots) {
    const k = slotCode(s).slice(0, 10);
    const list = byDay.get(k) ?? [];
    list.push(s);
    byDay.set(k, list);
  }
  const lines: string[] = [];
  for (const [, list] of [...byDay.entries()].slice(0, maxDays)) {
    // Spread the picks over morning and afternoon instead of the first N.
    const pick = list.length <= perDay ? list : spread(list, perDay);
    lines.push(`${humanDate(pick[0])}: ${pick.map((s) => `${humanTime(s)} [${slotCode(s)}]`).join(", ")}`);
  }
  return lines;
}

function spread<T>(list: T[], n: number): T[] {
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(list[Math.round((i * (list.length - 1)) / (n - 1))]);
  return [...new Set(out)];
}

// ---------------------------------------------------------------- agent

export const BOOKING_SENTINEL = "[[AGENDAR_DEMO";

export interface BookingRequest {
  inicio: string;
  correo: string;
  nombre: string;
  institucion: string;
}

const BOOKING_RE = /\[\[AGENDAR_DEMO\s*(\{[\s\S]*?\})\s*\]\]/;

export const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/;

/**
 * Pulls a booking request out of the agent's raw reply. Returns the
 * reply with the marker removed plus the parsed request, or `invalid`
 * when a marker was present but unusable (the caller then must not send
 * the agent's text as-is: it may claim a booking that did not happen).
 */
export function parseBooking(raw: string): { text: string; booking: BookingRequest | null; invalid: boolean } {
  const m = raw.match(BOOKING_RE);
  if (!m) {
    const stray = raw.includes(BOOKING_SENTINEL);
    return { text: stray ? raw.split(BOOKING_SENTINEL)[0].trim() : raw, booking: null, invalid: stray };
  }
  const text = raw.replace(m[0], "").trim();
  try {
    const o = JSON.parse(m[1]) as Record<string, unknown>;
    const b: BookingRequest = {
      inicio: String(o.inicio ?? "").trim(),
      correo: String(o.correo ?? "").trim().toLowerCase(),
      nombre: String(o.nombre ?? "").trim().slice(0, 120),
      institucion: String(o.institucion ?? "").trim().slice(0, 160),
    };
    if (!parseSlotCode(b.inicio) || !EMAIL_RE.test(b.correo) || !b.nombre || !b.institucion) {
      return { text, booking: null, invalid: true };
    }
    return { text, booking: b, invalid: false };
  } catch {
    return { text, booking: null, invalid: true };
  }
}

const INTEREST_RE = /\b(demo|demos|demostraci|astra|pacs|reuni[oó]n|agendar|agenda|cita|presentaci[oó]n|videollamada|meet|zoom|horario|disponibilidad)/i;

/** Whether the recent conversation is about seeing a demo (decides if availability is looked up). */
export function wantsDemo(messages: { role: string; content: string }[]): boolean {
  return messages.slice(-8).some((m) => INTEREST_RE.test(m.content));
}

/** Instructions + free slots appended to the agent's system prompt. */
export function demoPromptSection(slotLines: string[]): string {
  const base =
    "Demostraciones virtuales de ASTRA PACS: puedes agendarlas tú mismo. Duran 30 minutos por Google Meet, " +
    "con Osmar Rosero (técnico) y Deborah Casanova (comercial). Horario de Ecuador.";
  if (slotLines.length === 0) {
    return `${base}\nAhora no hay horarios libres en los próximos días: ofrece que un asesor le escriba para coordinar y no prometas una fecha.`;
  }
  return [
    base,
    "Horarios libres (usa SOLO estos; el código entre corchetes es para ti, no se lo muestres al cliente):",
    ...slotLines.map((l) => `- ${l}`),
    "Para agendar necesitas, dichos por el cliente en esta conversación: el horario que eligió de la lista, su nombre, su institución y su correo electrónico. Pide lo que falte, de a poco y con amabilidad.",
    'Solo cuando el cliente ya confirmó un horario de la lista y tienes los cuatro datos, responde con una frase corta y añade al final, exactamente en este formato: [[AGENDAR_DEMO {"inicio":"YYYY-MM-DD HH:mm","correo":"...","nombre":"...","institucion":"..."}]] usando el código del horario elegido. El sistema confirma la cita y envía al cliente el enlace de Meet y el correo de confirmación; no inventes enlaces ni digas que ya está agendada antes de ese paso.',
    "Si el cliente quiere cambiar o cancelar una demo ya agendada, no uses el marcador: pasa la conversación a un asesor.",
  ].join("\n");
}
