export type Phase = "validacion" | "onboarding" | "implementacion" | "operacion";

export const PHASES: { id: Phase; label: string }[] = [
  { id: "validacion", label: "Pendiente de validación" },
  { id: "onboarding", label: "Onboarding" },
  { id: "implementacion", label: "Implementación" },
  { id: "operacion", label: "Operación recurrente" },
];

export const PHASE_LABEL: Record<Phase, string> = Object.fromEntries(PHASES.map((p) => [p.id, p.label])) as Record<Phase, string>;

export interface OpsAccount {
  /** Billing data reused by quotes and invoices (cliente de cartera). */
  ruc?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  attention?: string | null;
  id: string;
  name: string;
  phase: Phase;
  city: string | null;
  contact_id: string | null;
  modules: string[];
  monthly_studies: number | null;
  renewal_date: string | null;
  renewal_kind: string | null;
  notes: string | null;
  excluded: boolean;
  updated_at: string;
}

export interface OpsRecord {
  id: string;
  ops_account_id: string;
  area: string;
  detail: string;
  status: "pendiente" | "confirmado" | "bloqueado";
  created_at: string;
}

export const RECORD_AREAS = [
  "Datos de la institución",
  "Estudios mensuales",
  "Equipos y modalidades",
  "Médicos remitentes",
  "Implementación",
  "Facturación",
  "Otro",
];

/** Whole days from today (local) to a YYYY-MM-DD date; negative when past. */
export function daysUntil(date: string | null, now: number = Date.now()): number | null {
  if (!date) return null;
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return null;
  const target = new Date(y, m - 1, d).getTime();
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return Math.round((target - today.getTime()) / 86_400_000);
}

export interface Renewal {
  account: OpsAccount;
  days: number;
}

/** Accounts with a renewal date, soonest first (overdue on top). */
export function renewals(accounts: OpsAccount[], now: number = Date.now()): Renewal[] {
  return accounts
    .map((a) => ({ account: a, days: daysUntil(a.renewal_date, now) }))
    .filter((r): r is Renewal => r.days !== null)
    .sort((a, b) => a.days - b.days);
}
