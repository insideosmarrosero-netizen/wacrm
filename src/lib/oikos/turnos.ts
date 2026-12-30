import { ymd } from "./casa";

/** Turnos de la casa de oración (tablas oik_shifts y oik_shift_people, migración 086). */
export interface Shift {
  id: string;
  starts_at: string;
  ends_at: string;
  topic: string | null;
  needed: number;
  people: { id: string; full_name: string; phone: string | null }[];
}

export const MAX_SHIFTS = 400;

/**
 * Splits a prayer time into equal shifts, repeated over `days` consecutive
 * days. An end at or before the start means the next day (22:00 to 02:00,
 * or 00:00 to 00:00 for a whole day). A last shorter stretch becomes its own shift.
 */
export function buildShifts(day: string, from: string, to: string, minutes: number, days = 1): { start: Date; end: Date }[] {
  const [y, m, d] = day.split("-").map(Number);
  const [fh, fm] = from.split(":").map(Number);
  const [th, tm] = to.split(":").map(Number);
  const out: { start: Date; end: Date }[] = [];
  if (![y, m, d, fh, fm, th, tm].every(Number.isFinite) || !(minutes >= 15)) return out;
  const begin = fh * 60 + fm;
  let finish = th * 60 + tm;
  if (finish <= begin) finish += 1440;
  for (let i = 0; i < days; i++)
    for (let t = begin; t < finish; t += minutes)
      out.push({ start: new Date(y, m - 1, d + i, 0, t), end: new Date(y, m - 1, d + i, 0, Math.min(t + minutes, finish)) });
  return out;
}

export const missing = (s: Pick<Shift, "needed" | "people">) => Math.max(s.needed - s.people.length, 0);

const time = (iso: string) => new Date(iso).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit", hour12: false });
export const shiftHours = (s: Pick<Shift, "starts_at" | "ends_at">) => `${time(s.starts_at)} a ${time(s.ends_at)}`;

export function dayLabel(d: Date): string {
  const s = d.toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "long" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function groupByDay<T extends Pick<Shift, "starts_at">>(shifts: T[]): { label: string; shifts: T[] }[] {
  const map = new Map<string, { label: string; shifts: T[] }>();
  for (const s of shifts) {
    const d = new Date(s.starts_at);
    const key = ymd(d);
    if (!map.has(key)) map.set(key, { label: dayLabel(d), shifts: [] });
    map.get(key)!.shifts.push(s);
  }
  return [...map.values()];
}

/** What followers read next to each shift. Only first names, and only if asked. */
export function coverage(s: Shift, names: boolean): string {
  const left = missing(s);
  const who = names ? s.people.map((p) => p.full_name.trim().split(/\s+/)[0]).join(", ") : "";
  if (left === 0) return who || "Cubierto";
  const open = s.people.length === 0 ? "Disponible" : left === 1 ? "Falta 1 persona" : `Faltan ${left} personas`;
  return who ? `${who} · ${open.toLowerCase()}` : open;
}

export interface NoticeOptions {
  intro: string;
  closing: string;
  names: boolean;
  onlyOpen: boolean;
}

export const forNotice = (shifts: Shift[], onlyOpen: boolean) => (onlyOpen ? shifts.filter((s) => missing(s) > 0) : shifts);

/** Message for WhatsApp or any network; *bold* is WhatsApp's. */
export function noticeText(shifts: Shift[], o: NoticeOptions): string {
  const days = groupByDay(forNotice(shifts, o.onlyOpen)).map(
    (d) =>
      `*${d.label}*\n` + d.shifts.map((s) => `${missing(s) ? "🔹" : "✅"} ${shiftHours(s)}: ${coverage(s, o.names)}${s.topic ? ` (${s.topic})` : ""}`).join("\n"),
  );
  return [o.intro.trim(), ...days, o.closing.trim()].filter(Boolean).join("\n\n");
}

export function reminderText(fullName: string, s: Shift): string {
  const first = fullName.trim().split(/\s+/)[0];
  return `Hola, ${first}. Te recordamos tu turno de oración en Casa Oikos: ${dayLabel(new Date(s.starts_at)).toLowerCase()}, de ${shiftHours(s)}.${s.topic ? ` Motivo: ${s.topic}.` : ""} ¡Gracias por orar con nosotros!`;
}
