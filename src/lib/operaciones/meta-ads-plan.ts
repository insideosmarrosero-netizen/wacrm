/**
 * Meta Ads plans (Salud Digna): a campaign written in the CRM, kept as a
 * draft and later sent to Meta, paused. Options, validation and calendar
 * maths shared by the form and the server; the calls to Meta live in
 * meta-ads-create.
 */

export const OBJECTIVES = {
  whatsapp: { label: "Escribir por WhatsApp", hint: "El mensaje llega a tu Bandeja.", suffix: "Mensajes", button: "Enviar mensaje" },
  web: { label: "Visitar el sitio web", hint: "Va a saluddignaecuador.com.", suffix: "Visitas", button: "Más información" },
  awareness: { label: "Conocer Salud Digna", hint: "Lo ve la mayor cantidad de gente.", suffix: "Alcance", button: "Más información" },
} as const;

export const SERVICES = {
  laboratorio: {
    name: "Laboratorio",
    label: "Laboratorio",
    headline: "Saber a tiempo es lo justo.",
    body: "Sube tu orden y te confirmamos la hora. Tus resultados llegan por correo.",
  },
  imagen: {
    name: "Imagen",
    label: "Imagen: rayos X y ecografía",
    headline: "Verte por dentro es lo justo.",
    body: "Rayos X y ecografía en Cuenca. Sube tu orden y te confirmamos la hora.",
  },
  consultas: {
    name: "Consultas",
    label: "Consultas",
    headline: "Escucharte es lo justo.",
    body: "Cuéntanos qué necesitas y te ayudamos a agendar tu consulta en Cuenca.",
  },
  workcare: {
    name: "Workcare",
    label: "Workcare: diagnóstico para empresas",
    headline: "Diagnóstico gratuito para tu empresa",
    body: "¿Qué tiene al día tu empresa en seguridad y salud, y qué conviene atender primero? Responde unas preguntas y ve tu nivel y tus tres prioridades. Es gratis y orientativo; no reemplaza una auditoría.",
  },
} as const;

/** City centres: Meta targets a radius around each point (1 to 80 km). */
const CUENCA = { latitude: -2.9006, longitude: -79.0045 };
const AZOGUES = { latitude: -2.7397, longitude: -78.8486 };
const MACHALA = { latitude: -3.2581, longitude: -79.9554 };
const LOJA = { latitude: -3.9931, longitude: -79.2042 };

export const CITIES = {
  Cuenca: [CUENCA],
  Azogues: [AZOGUES],
  Gualaceo: [{ latitude: -2.8926, longitude: -78.7786 }],
  Paute: [{ latitude: -2.7783, longitude: -78.7611 }],
  Machala: [MACHALA],
  Loja: [LOJA],
  "Cuenca, Azogues, Machala y Loja": [CUENCA, AZOGUES, MACHALA, LOJA],
};

export const RADII = [17, 25, 40] as const;
export const AGES_MIN = [18, 25, 35, 45, 55] as const;
/** Meta reads 65 as "65 or older". */
export const AGES_MAX = [34, 44, 54, 64, 65] as const;

export const HEADLINE_MAX = 80;
export const BODY_MAX = 500;
/** Guards against a typo such as 500 for 5.00. */
export const MAX_DAILY_CENTS = 20_000;
/** Meta does not accept a lower limit for a whole campaign. */
export const MIN_CAP_CENTS = 10_000;
export const VARIANT_MAX = 20;

/** Public bucket (migration 023) with account-scoped writes; ad images are stored there. */
export const MEDIA_BUCKET = "chat-media";

export type Objective = keyof typeof OBJECTIVES;
export type Service = keyof typeof SERVICES;
export type City = keyof typeof CITIES;

/** What the person writes in the form; also the editable columns of meta_ads_plans. */
export interface PlanInput {
  objective: Objective;
  service: Service;
  headline: string;
  body: string;
  /** Object path in the chat-media bucket; null = brand artwork, drawn when it is sent. */
  image_path: string | null;
  /** True when image_path is a photo the person chose. */
  custom_image: boolean;
  daily_budget_cents: number;
  /** Meta stops the campaign once it has spent this much; null = no limit besides the dates. */
  total_cap_cents: number | null;
  /** Tells apart versions of the same ad, such as "A" and "B"; usually empty. */
  variant: string;
  starts_on: string;
  ends_on: string;
  city: City;
  radius_km: number;
  age_min: number;
  age_max: number;
}

export type PlanStatus = "draft" | "sending" | "sent" | "error";

export interface Plan extends PlanInput {
  id: string;
  name: string;
  status: PlanStatus;
  meta_campaign_id: string | null;
  error: string | null;
  updated_at: string;
}

/** A send that has not finished after this long was cut off (server restart). */
export const STALE_SEND_MS = 10 * 60_000;

export const PLAN_COLUMNS =
  "id, name, status, objective, service, headline, body, image_path, custom_image, daily_budget_cents, total_cap_cents, variant, starts_on, ends_on, city, radius_km, age_min, age_max, meta_campaign_id, error, updated_at";

const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLAN_ID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const has = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === "string" && Object.hasOwn(o, k);
const day = (date: string) => Date.parse(`${date}T00:00:00Z`);

export function isPlanId(v: unknown): v is string {
  return typeof v === "string" && PLAN_ID_RE.test(v);
}

function isDate(v: unknown): v is string {
  return typeof v === "string" && DATE_RE.test(v) && Number.isFinite(day(v)) && new Date(day(v)).toISOString().startsWith(v);
}

/** Today's date in Ecuador (UTC-5, no DST). */
export function ecuadorToday(now = new Date()): string {
  return new Date(now.getTime() - 5 * 3_600_000).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return new Date(day(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Days the campaign runs, both ends included; 0 when the dates are wrong. */
export function planDays(startsOn: string, endsOn: string): number {
  if (!isDate(startsOn) || !isDate(endsOn)) return 0;
  return Math.max(0, Math.round((day(endsOn) - day(startsOn)) / DAY_MS) + 1);
}

export function planName(p: Pick<PlanInput, "service" | "objective" | "variant">): string {
  return [SERVICES[p.service].name, OBJECTIVES[p.objective].suffix, p.variant].filter(Boolean).join(" · ");
}

/** Checks a plan from the form or a request. Drafts are held to the same shape as sent plans. */
export function parsePlan(raw: unknown, accountId: string): { ok: true; plan: PlanInput } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!has(OBJECTIVES, r.objective)) return fail("Elige un objetivo.");
  const cents = r.daily_budget_cents;
  if (typeof cents !== "number" || !Number.isInteger(cents) || cents <= 0) {
    return fail("Escribe un presupuesto por día mayor que cero.");
  }
  if (cents > MAX_DAILY_CENTS) return fail(`El presupuesto por día no puede pasar de ${fmtUsd(MAX_DAILY_CENTS)}.`);
  const cap = r.total_cap_cents ?? null;
  if (cap !== null && (typeof cap !== "number" || !Number.isInteger(cap) || cap < MIN_CAP_CENTS)) {
    return fail(`El tope total debe ser de ${fmtUsd(MIN_CAP_CENTS)} o más: Meta no acepta uno menor.`);
  }
  const variant = typeof r.variant === "string" ? r.variant.trim() : "";
  if (variant.length > VARIANT_MAX) return fail(`La versión puede tener hasta ${VARIANT_MAX} caracteres.`);
  if (!isDate(r.starts_on) || !isDate(r.ends_on)) return fail("Indica cuándo empieza y cuándo termina.");
  const days = planDays(r.starts_on, r.ends_on);
  if (!days) return fail("La fecha final debe ser igual o posterior a la inicial.");
  if (days > 366) return fail("La campaña puede durar como máximo un año.");
  if (!has(CITIES, r.city) || !RADII.some((x) => x === r.radius_km)) return fail("Elige la ciudad y la distancia.");
  const min = r.age_min as number;
  const max = r.age_max as number;
  if (!AGES_MIN.some((x) => x === min) || !AGES_MAX.some((x) => x === max) || min > max) {
    return fail("Revisa las edades del público.");
  }
  if (!has(SERVICES, r.service)) return fail("Elige un servicio.");
  const headline = typeof r.headline === "string" ? r.headline.trim() : "";
  const body = typeof r.body === "string" ? r.body.trim() : "";
  if (!headline || !body) return fail("Completa el titular y el texto.");
  if (headline.length > HEADLINE_MAX) return fail(`El titular puede tener hasta ${HEADLINE_MAX} caracteres.`);
  if (body.length > BODY_MAX) return fail(`El texto puede tener hasta ${BODY_MAX} caracteres.`);
  const image_path = r.image_path ?? null;
  if (image_path !== null && !isOwnImagePath(image_path, accountId)) return fail("La imagen no es válida. Vuelve a elegirla.");
  return {
    ok: true,
    plan: {
      objective: r.objective,
      service: r.service,
      headline,
      body,
      image_path,
      custom_image: image_path !== null && r.custom_image === true,
      daily_budget_cents: cents,
      total_cap_cents: cap,
      variant,
      starts_on: r.starts_on,
      ends_on: r.ends_on,
      city: r.city,
      radius_km: r.radius_km as number,
      age_min: min,
      age_max: max,
    },
  };
}

/** Only objects this account uploaded can be sent to Meta. */
export function isOwnImagePath(path: unknown, accountId: string): path is string {
  if (typeof path !== "string" || path.length > 300) return false;
  const prefix = `account-${accountId}/`;
  return path.startsWith(prefix) && /^[\w.-]+$/.test(path.slice(prefix.length)) && !path.includes("..");
}

/** Extra rules that only matter when the campaign goes to Meta. */
export function sendProblem(p: Pick<PlanInput, "starts_on" | "ends_on">, today: string): string | null {
  if (p.starts_on < today) return "La fecha de inicio ya pasó. Elige una nueva.";
  // Meta needs more than 24 hours between start and end with a daily budget.
  if (planDays(p.starts_on, p.ends_on) < 2) return "Meta pide que la campaña dure al menos dos días.";
  return null;
}

/** "5,50" or "5.50" → 550 cents; null when it is not an amount. */
export function toCents(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export function fmtUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString("es-EC", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** "2027-01-18" → "18 ene". */
export function shortDate(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]?.slice(0, 3) ?? ""}`;
}

/** Month as "2027-01". */
export function monthName(month: string, today: string): string {
  const [y, m] = month.split("-");
  return `${MONTHS[Number(m) - 1]}${today.startsWith(y) ? "" : ` de ${y}`}`;
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Where the bar sits in the month, in percent; null when the plan is outside it. */
export function monthBar(p: Pick<PlanInput, "starts_on" | "ends_on">, month: string): { left: number; width: number } | null {
  const total = daysInMonth(month);
  const first = day(`${month}-01`);
  const from = Math.max(0, (day(p.starts_on) - first) / DAY_MS);
  const to = Math.min(total, (day(p.ends_on) - first) / DAY_MS + 1);
  if (to <= from) return null;
  return { left: (from / total) * 100, width: ((to - from) / total) * 100 };
}

/** "Laboratorio en Cuenca y 17 km alrededor, de 25 a 64 años, del 18 ene al 31 ene." */
export function describePlan(p: PlanInput): string {
  const ages = p.age_max === 65 ? `de ${p.age_min} años en adelante` : `de ${p.age_min} a ${p.age_max} años`;
  return `${SERVICES[p.service].name} en ${p.city} y ${p.radius_km} km alrededor, ${ages}, del ${shortDate(p.starts_on)} al ${shortDate(p.ends_on)}.`;
}

export type PlanState = "active" | "paused" | "ended" | "live" | "draft" | "sending" | "error" | "gone";

export const PLAN_STATE_LABEL: Record<PlanState, string> = {
  active: "Activa",
  paused: "En pausa en Meta",
  ended: "Terminada",
  live: "En Meta",
  draft: "Borrador",
  sending: "Enviando a Meta",
  error: "No se envió",
  gone: "Ya no está en Meta",
};

/**
 * What to show for a plan. `live` holds the effective_status of each campaign
 * in Meta by id, or is null while it is loading or could not be read.
 */
export function planState(p: Pick<Plan, "status" | "meta_campaign_id" | "ends_on">, live: Map<string, string> | null, today: string): PlanState {
  if (p.status !== "sent") return p.status;
  if (!live) return "live";
  const status = live.get(p.meta_campaign_id ?? "");
  if (status === undefined) return "gone";
  if (p.ends_on < today) return "ended";
  if (status === "ACTIVE") return "active";
  return status === "PAUSED" ? "paused" : "live";
}
