import { normalizeRuc, prospectKey, type ProspectStatus } from "./prospectos";
import { parseInternationalPhone } from "@/lib/whatsapp/phone-utils";

/**
 * Free compliance check of Workcare (Salud Digna). The website service sends
 * it already scored; here it is validated and linked to a contact and to a
 * company of Posibles clientes. Table: migration 085.
 */
export const LEVELS = { empezar: "Por empezar", camino: "En camino", avanzado: "Avanzado" } as const;
export const MEETINGS = { video: "Por video", empresa: "En la empresa", sede: "En Salud Digna" } as const;
export const ANSWERS = { si: "Al día", parte: "En parte", no: "Falta", nose: "Por revisar" } as const;

export interface DiagnosticPoint {
  area: string;
  name: string;
  answer: keyof typeof ANSWERS;
  step: string;
}

/** Campaign labels (utm_*) of the link that brought the visit. */
export interface Campaign {
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
}

/** What the website sends, in database columns. */
export interface DiagnosticInput extends Campaign {
  code: string;
  company: string;
  ruc: string | null;
  contact_name: string;
  contact_role: string;
  email: string;
  phone: string;
  meeting: keyof typeof MEETINGS;
  workers: number;
  activity: string;
  score: number;
  level: keyof typeof LEVELS;
  /** Most urgent first. */
  points: DiagnosticPoint[];
  profile: Record<string, unknown>;
  answers: Record<string, unknown>;
  consent_at: string;
  marketing_at: string | null;
  policy_version: string;
}

export interface Diagnostic extends DiagnosticInput {
  id: string;
  created_at: string;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const object = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) && JSON.stringify(v).length < 4000 ? (v as Record<string, unknown>) : null);
const isKey = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === "string" && Object.hasOwn(o, k);
const instant = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

/** Short labels only. Anything else, like an email in the link, is dropped. */
export function readCampaign(v: unknown): Campaign {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const label = (x: unknown) => (typeof x === "string" && /^[a-z0-9][a-z0-9_.-]{0,59}$/.test(x) ? x : null);
  return { utm_source: label(o.utm_source), utm_medium: label(o.utm_medium), utm_campaign: label(o.utm_campaign) };
}

/** Steps counted without personal data: started, and reached the result. */
export const STEPS = ["inicio", "resultado"] as const;

/** The valid diagnostic, or the name of the first field that is wrong. */
export function readDiagnostic(v: unknown): DiagnosticInput | string {
  const o = object(v && typeof v === "object" ? { ...v, points: undefined } : null);
  if (!o) return "body";
  const code = text(o.code, 80);
  if (!/^[\w-]{22,64}$/.test(code)) return "code";
  const [company, contact_name, contact_role, activity, policy_version] = [text(o.company, 200), text(o.contact_name, 120), text(o.contact_role, 120), text(o.activity, 80), text(o.policy_version, 120)];
  if (!company) return "company";
  if (!contact_name) return "contact_name";
  if (!contact_role) return "contact_role";
  if (!activity) return "activity";
  if (!policy_version) return "policy_version";
  const ruc = normalizeRuc(text(o.ruc, 20));
  if (ruc && !/^\d{13}$/.test(ruc)) return "ruc";
  const email = text(o.email, 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "email";
  const digits = parseInternationalPhone(text(o.phone, 30));
  if (!digits) return "phone";
  if (!isKey(MEETINGS, o.meeting)) return "meeting";
  if (!isKey(LEVELS, o.level)) return "level";
  const { workers, score } = o as { workers: number; score: number };
  if (!Number.isInteger(workers) || workers < 1 || workers > 999_999) return "workers";
  if (!Number.isInteger(score) || score < 0 || score > 100) return "score";
  const raw = (v as { points?: unknown }).points;
  if (!Array.isArray(raw) || !raw.length || raw.length > 40) return "points";
  const points: DiagnosticPoint[] = [];
  for (const p of raw as Record<string, unknown>[]) {
    const [area, name, step] = [text(p?.area, 80), text(p?.name, 160), text(p?.step, 400)];
    if (!area || !name || !isKey(ANSWERS, p.answer)) return "points";
    points.push({ area, name, answer: p.answer, step });
  }
  const [profile, answers] = [object(o.profile), object(o.answers)];
  if (!profile) return "profile";
  if (!answers) return "answers";
  // Without this permission nothing is kept.
  const consent_at = instant(o.consent_at);
  if (!consent_at) return "consent_at";
  const marketing_at = o.marketing_at == null ? null : instant(o.marketing_at);
  if (o.marketing_at != null && !marketing_at) return "marketing_at";
  return { code, company, ruc, contact_name, contact_role, email, phone: `+${digits}`, meeting: o.meeting, workers, activity, score, level: o.level, points, profile, answers, consent_at, marketing_at, policy_version, ...readCampaign(o) };
}

export interface LinkedCompany {
  id: string;
  status: ProspectStatus;
  contact_person: string | null;
  email: string | null;
  whatsapp: string | null;
}

const person = (d: DiagnosticInput) => `${d.contact_name} (${d.contact_role})`;

/**
 * What changes in a company already listed. Anyone can type any RUC on the
 * website, so it only fills blanks and never touches what the team or the
 * official lists wrote. A discarded or converted company keeps its status.
 */
export function patchForCompany(d: DiagnosticInput, saved: LinkedCompany): Record<string, unknown> {
  return {
    ...(saved.contact_person ? {} : { contact_person: person(d) }),
    ...(saved.email ? {} : { email: d.email }),
    ...(saved.whatsapp ? {} : { whatsapp: d.phone }),
    ...(saved.status === "nuevo" || saved.status === "contactado" ? { status: "interesado" } : {}),
  };
}

const KIND: Record<string, string> = {
  Comercio: "Comercio",
  "Oficina o servicios": "Servicios",
  "Industria o manufactura": "Industria y manufactura",
  Construcción: "Construcción",
  "Agricultura o ganadería": "Agricultura y ganadería",
  "Transporte o logística": "Transporte y logística",
  Salud: "Salud",
  "Alimentos, hotel o turismo": "Hotelería y turismo",
  Educación: "Educación",
  Minería: "Minería",
};

export function newCompany(d: DiagnosticInput) {
  return {
    name: d.company,
    ruc: d.ruc,
    workers: d.workers,
    kind: KIND[d.activity] ?? "Otro",
    line: "Plan SST",
    contact_person: person(d),
    email: d.email,
    whatsapp: d.phone,
    phone_normalized: prospectKey({ phone: null, whatsapp: d.phone }) || null,
    source: "Diagnóstico del sitio web",
    priority: "Alta",
    status: "interesado" as const,
  };
}

export function noticeFor(d: DiagnosticInput) {
  return {
    title: `Diagnóstico de Workcare: ${d.company}`,
    body: `${LEVELS[d.level]}, ${d.score} %. ${d.workers} trabajadores. ${person(d)} prefiere la reunión ${MEETINGS[d.meeting].toLowerCase()}.`,
  };
}
