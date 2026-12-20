/**
 * Meta Ads (EBIA): helpers shared by the page and the server for pausing,
 * activating and scheduling campaigns of the "EBIA Publicidad" ad account.
 * The changes themselves run through a Make scenario (see meta-ads-server).
 */

export type CampaignAction = "ACTIVE" | "PAUSED";
export type ScheduleKind = "once" | "weekly";

export const ACTION_LABEL: Record<CampaignAction, string> = { ACTIVE: "Activar", PAUSED: "Pausar" };

/** ISO weekdays, Monday first. */
export const WEEKDAYS = [
  { n: 1, short: "L", label: "lunes" },
  { n: 2, short: "M", label: "martes" },
  { n: 3, short: "X", label: "miércoles" },
  { n: 4, short: "J", label: "jueves" },
  { n: 5, short: "V", label: "viernes" },
  { n: 6, short: "S", label: "sábados" },
  { n: 7, short: "D", label: "domingos" },
] as const;

const CAMPAIGN_ID_RE = /^[0-9]{6,25}$/;
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T([01][0-9]|2[0-3]):([0-5][0-9])$/;

export function isCampaignId(v: unknown): v is string {
  return typeof v === "string" && CAMPAIGN_ID_RE.test(v);
}

export function isCampaignAction(v: unknown): v is CampaignAction {
  return v === "ACTIVE" || v === "PAUSED";
}

/** "2026-12-24T19:00" read as Ecuador time (UTC-5, no DST) → ISO instant. */
export function ecuadorLocalToIso(local: string): string | null {
  const m = LOCAL_DATETIME_RE.exec(local);
  if (!m) return null;
  const t = Date.parse(`${local}:00-05:00`);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** ISO instant → "24/12/2026 19:00" in Ecuador time. */
export function fmtEcuador(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  return new Intl.DateTimeFormat("es-EC", {
    timeZone: "America/Guayaquil",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(t));
}

export interface ScheduleInput {
  campaign_id: string;
  campaign_name: string | null;
  action: CampaignAction;
  kind: ScheduleKind;
  run_at: string | null;
  time_of_day: string | null;
  weekdays: number[];
}

/**
 * Validates the schedule form. `local` is the datetime-local value for a
 * one-time schedule (Ecuador time). Returns the row to insert or an error.
 */
export function buildSchedule(
  form: {
    campaign_id: string;
    campaign_name?: string | null;
    action: string;
    kind: string;
    local?: string;
    time?: string;
    weekdays?: number[];
  },
  now: Date,
): ScheduleInput | { error: string } {
  if (!isCampaignId(form.campaign_id)) return { error: "Elige una campaña." };
  if (!isCampaignAction(form.action)) return { error: "Elige si se pausa o se activa." };
  const base = {
    campaign_id: form.campaign_id,
    campaign_name: form.campaign_name?.trim().slice(0, 200) || null,
    action: form.action,
  };
  if (form.kind === "once") {
    const iso = form.local ? ecuadorLocalToIso(form.local) : null;
    if (!iso) return { error: "Indica fecha y hora." };
    if (Date.parse(iso) <= now.getTime()) return { error: "La fecha programada ya pasó." };
    if (Date.parse(iso) > now.getTime() + 366 * 86_400_000) return { error: "Programa como máximo un año adelante." };
    return { ...base, kind: "once", run_at: iso, time_of_day: null, weekdays: [] };
  }
  if (form.kind === "weekly") {
    if (!form.time || !TIME_RE.test(form.time)) return { error: "Indica la hora." };
    const days = [...new Set((form.weekdays ?? []).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort();
    if (!days.length) return { error: "Elige al menos un día." };
    return { ...base, kind: "weekly", run_at: null, time_of_day: form.time, weekdays: days };
  }
  return { error: "Tipo de programación no válido." };
}

/** "Pausar el 24/12/2026 19:00" · "Activar lunes a viernes a las 08:00". */
export function describeSchedule(s: {
  action: string;
  kind: string;
  run_at: string | null;
  time_of_day: string | null;
  weekdays: number[] | null;
}): string {
  const verb = isCampaignAction(s.action) ? ACTION_LABEL[s.action] : s.action;
  if (s.kind === "once") return `${verb} el ${fmtEcuador(s.run_at)}`;
  return `${verb} ${describeDays(s.weekdays ?? [])} a las ${s.time_of_day ?? "—"}`;
}

export function describeDays(days: number[]): string {
  const set = [...new Set(days)].sort();
  const key = set.join(",");
  if (key === "1,2,3,4,5,6,7") return "todos los días";
  if (key === "1,2,3,4,5") return "de lunes a viernes";
  if (key === "1,2,3,4,5,6") return "de lunes a sábado";
  if (key === "6,7") return "sábados y domingos";
  const names = set.map((d) => WEEKDAYS.find((w) => w.n === d)?.label ?? String(d));
  if (names.length === 1) return `los ${names[0]}`;
  return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}
