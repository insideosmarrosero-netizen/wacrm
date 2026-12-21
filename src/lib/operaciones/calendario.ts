/** Pure helpers for the Agenda calendar (day / week / month views). */

export type CalView = "dia" | "semana" | "mes";

export type CalKind = "evento" | "tarea" | "renovacion" | "cotizacion";

export interface CalItem {
  id: string;
  kind: CalKind;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  detail?: string;
  href?: string;
  external?: boolean;
  meet?: string;
  calendar?: string;
  done?: boolean;
}

export const KIND_LABEL: Record<CalKind, string> = {
  evento: "Eventos de Google Calendar",
  tarea: "Tareas",
  renovacion: "Renovaciones",
  cotizacion: "Cotizaciones por vencer",
};

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** Monday-based week start. */
export function startOfWeek(d: Date): Date {
  const s = startOfDay(d);
  return addDays(s, -((s.getDay() + 6) % 7));
}

export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Local date from YYYY-MM-DD (no UTC shift). */
export function fromYmd(s: string): Date {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Days shown by a view: [first, last] inclusive, plus the list of days. */
export function visibleDays(view: CalView, anchor: Date): Date[] {
  if (view === "dia") return [startOfDay(anchor)];
  if (view === "semana") {
    const s = startOfWeek(anchor);
    return Array.from({ length: 7 }, (_, i) => addDays(s, i));
  }
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const s = startOfWeek(first);
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  const weeks = Math.ceil((((last.getTime() - s.getTime()) / 86_400_000) + 1) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(s, i));
}

export function shift(view: CalView, anchor: Date, dir: -1 | 1): Date {
  if (view === "dia") return addDays(anchor, dir);
  if (view === "semana") return addDays(anchor, 7 * dir);
  return new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

export function viewTitle(view: CalView, anchor: Date): string {
  if (view === "mes") return `${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`;
  if (view === "dia") return `${DAYS[anchor.getDay()]} ${anchor.getDate()} de ${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`;
  const days = visibleDays("semana", anchor);
  const a = days[0];
  const b = days[6];
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()} – ${b.getDate()} de ${MONTHS[a.getMonth()]} ${a.getFullYear()}`
    : `${a.getDate()} ${MONTHS[a.getMonth()].slice(0, 3)} – ${b.getDate()} ${MONTHS[b.getMonth()].slice(0, 3)} ${b.getFullYear()}`;
}

/** Items touching a given day. */
export function itemsOn(items: CalItem[], day: Date): CalItem[] {
  const s = startOfDay(day).getTime();
  const e = addDays(day, 1).getTime();
  return items
    .filter((i) => i.start.getTime() < e && (i.end.getTime() > s || (i.allDay && sameDay(i.start, day))))
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.getTime() - b.start.getTime());
}

export interface Placed {
  item: CalItem;
  /** Minutes from the top of the visible range. */
  top: number;
  height: number;
  col: number;
  cols: number;
}

/**
 * Lays out the timed items of one day between `fromHour` and `toHour`:
 * overlapping items share the width in columns, like Google Calendar.
 */
export function layoutDay(items: CalItem[], day: Date, fromHour: number, toHour: number, minMinutes = 20): Placed[] {
  const base = startOfDay(day).getTime() + fromHour * 3_600_000;
  const limit = (toHour - fromHour) * 60;
  const timed = itemsOn(items, day)
    .filter((i) => !i.allDay)
    .map((item) => {
      const top = Math.max(0, (item.start.getTime() - base) / 60_000);
      const rawBottom = (item.end.getTime() - base) / 60_000;
      return { item, top, rawBottom, bottom: Math.min(limit, Math.max(rawBottom, top + minMinutes)) };
    })
    .filter((p) => p.top < limit && p.rawBottom > 0)
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom);

  const out: Placed[] = [];
  let cluster: { p: (typeof timed)[number]; col: number }[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const cols = cluster.reduce((m, c) => Math.max(m, c.col + 1), 0);
    for (const c of cluster) out.push({ item: c.p.item, top: c.p.top, height: c.p.bottom - c.p.top, col: c.col, cols });
    cluster = [];
  };
  for (const p of timed) {
    if (cluster.length && p.top >= clusterEnd) flush();
    const used = new Set(cluster.filter((c) => c.p.bottom > p.top).map((c) => c.col));
    let col = 0;
    while (used.has(col)) col++;
    cluster.push({ p, col });
    clusterEnd = Math.max(clusterEnd, p.bottom);
  }
  if (cluster.length) flush();
  return out;
}

/** Value for an <input type="datetime-local"> in local time: YYYY-MM-DDTHH:mm. */
export const toLocalInput = (d: Date) =>
  `${ymd(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/**
 * Time clicked in a day column of the hour grid: `offsetMin` minutes below
 * `fromHour`, rounded down to `step` minutes and kept inside the day.
 */
export function slotAt(day: Date, offsetMin: number, fromHour: number, step = 30): Date {
  const total = fromHour * 60 + Math.floor(Math.max(0, offsetMin) / step) * step;
  const minutes = Math.min(total, 24 * 60 - step);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minutes / 60), minutes % 60);
}

/** Default due time for a new task on `day`: next full hour if it is today, else 09:00. */
export function defaultDue(day: Date, now: Date): Date {
  if (sameDay(day, now) && now.getHours() < 23) {
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), now.getHours() + 1, 0);
  }
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0);
}
