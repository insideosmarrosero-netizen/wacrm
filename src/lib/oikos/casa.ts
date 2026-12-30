import { BRAND } from "@/lib/brand";

/**
 * Módulo de Casa Oikos: agenda, reservas, hospedaje, personas y oración.
 * Los valores coinciden con los CHECK de supabase/migrations/085_casa_oikos.sql:
 * si cambias uno, cambia el otro. Solo existe en español, como los demás
 * módulos propios de cada marca.
 */
export const OIKOS_ENABLED = BRAND.id === "oikos";

/** Página a la que se llega después de iniciar sesión. */
export const HOME_PATH = OIKOS_ENABLED ? "/casa" : "/dashboard";

export const EVENT_KINDS = {
  oracion: "Casa de Oración",
  tiempo_oikos: "Tiempo Oikos",
  taller: "Taller",
  discipulado: "Discipulado",
  reunion: "Reunión",
  reserva: "Reserva de espacio",
} as const;
export type EventKind = keyof typeof EVENT_KINDS;

export const EVENT_STATUS = {
  solicitada: "Por aprobar",
  aprobada: "Aprobada",
  cancelada: "Cancelada",
} as const;
export type EventStatus = keyof typeof EVENT_STATUS;

export const STAY_STATUS = {
  solicitada: "Por aprobar",
  aprobada: "Aprobada",
  en_casa: "En la casa",
  finalizada: "Finalizada",
  cancelada: "Cancelada",
} as const;
export type StayStatus = keyof typeof STAY_STATUS;

export const STAGES = {
  visitante: "Visitante",
  adn: "En capacitación ADN",
  voluntario: "Voluntario",
  lider: "Liderazgo",
  inactivo: "Inactivo",
} as const;
export type Stage = keyof typeof STAGES;

export const PRAYER_STATUS = {
  activa: "Activa",
  respondida: "Respondida",
  archivada: "Archivada",
} as const;
export type PrayerStatus = keyof typeof PRAYER_STATUS;

export interface Space {
  id: string;
  name: string;
  kind: "espacio" | "habitacion";
  floor: number | null;
  capacity: number | null;
  shared: boolean;
  contribution: string | null;
  active: boolean;
}

export interface HouseEvent {
  id: string;
  kind: EventKind;
  title: string;
  space_id: string | null;
  starts_at: string;
  ends_at: string;
  status: EventStatus;
  responsible: string | null;
  contact_phone: string | null;
  contribution: number | null;
  contribution_paid: boolean;
  headcount: number | null;
  notes: string | null;
}

export interface Stay {
  id: string;
  room_id: string;
  guest_name: string;
  organization: string | null;
  phone: string | null;
  party_size: number;
  arrives_on: string;
  leaves_on: string;
  status: StayStatus;
  key_out: boolean;
  contribution: number | null;
  notes: string | null;
}

export interface Person {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  stage: Stage;
  service_area: string | null;
  church: string | null;
  university: string | null;
  adn_completed_on: string | null;
  commitment_signed_on: string | null;
  notes: string | null;
}

export interface Prayer {
  id: string;
  request: string;
  requested_by: string | null;
  confidential: boolean;
  status: PrayerStatus;
  answer: string | null;
  created_by: string | null;
  created_at: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Local calendar day, YYYY-MM-DD. */
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Value for an <input type="datetime-local">. */
export const toLocalInput = (d: Date) => `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Monday 00:00 (local) of the week that holds `d`. */
export function weekStart(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
}

/** Calendar-day arithmetic: keeps the wall-clock time. */
export function plusDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

/** Start/end of an event repeated weekly, the original first. */
export function weeklyOccurrences(start: Date, end: Date, times: number): { start: Date; end: Date }[] {
  const n = Math.min(Math.max(Math.trunc(times) || 1, 1), 26);
  return Array.from({ length: n }, (_, i) => ({ start: plusDays(start, i * 7), end: plusDays(end, i * 7) }));
}

/** Nights between two YYYY-MM-DD days. */
export function nights(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Approved guests who sleep in the house on `day` (the leaving day is free). */
export function isStaying(s: Pick<Stay, "status" | "arrives_on" | "leaves_on">, day: string): boolean {
  if (s.status === "en_casa") return s.arrives_on <= day;
  return s.status === "aprobada" && s.arrives_on <= day && day < s.leaves_on;
}

/** Why a person cannot be saved with this stage, or null. */
export function stageProblem(p: Pick<Person, "stage" | "adn_completed_on">): string | null {
  return p.stage === "voluntario" && !p.adn_completed_on
    ? "Para ser voluntario primero debe completar la Capacitación ADN. Agrega la fecha."
    : null;
}

/** Turns a database error into something the team can act on. */
export function explainError(e: { code?: string; message: string }): string {
  if (e.code === "23P01") return "Ese espacio ya está ocupado en ese horario. Elige otra hora u otro espacio.";
  if (e.code === "42501") return "Tu rol no permite este cambio. Pídelo a un líder de la casa.";
  if (e.code === "23505") return "Ya existe un registro con ese nombre.";
  if (e.code === "PGRST205" || e.code === "42P01") return "Falta preparar la base de datos (migraciones 085 y 086).";
  return e.message;
}
