"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import type { SgSystem } from "@/lib/fv/constants";

export type FvRole = "rfv" | "suplente" | "tecnico" | "consulta";

export interface FvCase {
  id: string;
  account_id: string;
  code: string;
  status: string;
  received_at: string;
  registered_at: string;
  register_due_at: string;
  channel: string;
  channel_detail: string | null;
  received_by: string | null;
  reporter_name: string | null;
  reporter_profession: string | null;
  reporter_institution: string | null;
  reporter_contact: string | null;
  reporter_relation: string | null;
  patient_initials: string | null;
  patient_age: string | null;
  patient_sex: string | null;
  product_name: string | null;
  active_ingredient: string | null;
  concentration: string | null;
  presentation: string | null;
  lot_number: string | null;
  expiry_date: string | null;
  sanitary_registration: string | null;
  event_description: string;
  event_onset_date: string | null;
  event_current_status: string | null;
  event_evolution: string | null;
  event_type: string | null;
  initial_severity: string;
  patient_status: string | null;
  needs_immediate_action: boolean;
  initial_classification_notes: string | null;
  assigned_to: string | null;
  assigned_at: string | null;
  receipt_confirmed_at: string | null;
  v_patient: boolean | null;
  v_reporter: boolean | null;
  v_product: boolean | null;
  v_event: boolean | null;
  missing_info: string | null;
  validated_by: string | null;
  validated_at: string | null;
  seriousness: string | null;
  severity: string | null;
  seriousness_criteria: string[] | null;
  outcome: string | null;
  expectedness: string | null;
  causality: string | null;
  causality_method: string | null;
  causality_justification: string | null;
  concomitant_meds: string | null;
  relevant_history: string | null;
  chronology: string | null;
  meddra_pt: string | null;
  meddra_llt: string | null;
  meddra_version: string | null;
  drug_coding_system: string | null;
  drug_code: string | null;
  benefit_risk: string | null;
  evaluation_conclusion: string | null;
  evaluated_by: string | null;
  evaluated_at: string | null;
  evaluation_version: number;
  is_valid: boolean | null;
  report_decision: string | null;
  report_justification: string | null;
  report_deadline: string | null;
  deadline_basis: string | null;
  planned_channel: string | null;
  decided_by: string | null;
  decided_at: string | null;
  final_conclusion: string | null;
  final_outcome: string | null;
  final_classification: string | null;
  final_reportability: string | null;
  final_benefit_risk: string | null;
  signal_detected: boolean | null;
  capa_status: string | null;
  capa_reference: string | null;
  closed_by: string | null;
  closed_at: string | null;
  voided_reason: string | null;
  duplicate_of: string | null;
  voided_by: string | null;
  voided_at: string | null;
  created_at: string;
  indication: string | null;
  dose: string | null;
  route: string | null;
  therapy_start: string | null;
  therapy_end: string | null;
  dechallenge: string | null;
  rechallenge: string | null;
  alternative_causes: string | null;
  external_info: string | null;
}

export interface FvTask {
  id: string;
  case_id: string;
  kind: string;
  title: string;
  due_at: string | null;
  assigned_to: string | null;
  status: string;
  completion_note: string | null;
  completed_by: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface FvAttachment {
  id: string;
  system: SgSystem;
  case_id: string | null;
  compliance_item_id: string | null;
  tv_case_id: string | null;
  ref_type: string | null;
  ref_id: string | null;
  kind: string;
  storage_path: string;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  description: string | null;
  uploaded_by: string | null;
  created_at: string;
}

export interface FvOfficialReport {
  id: string;
  case_id: string;
  channel: string;
  report_type: string;
  sent_at: string;
  official_code: string | null;
  status: string;
  notes: string | null;
  evidence_attachment_id: string;
  sent_document_attachment_id: string | null;
  notified_by: string;
  created_at: string;
}

export interface FvFollowup {
  id: string;
  contact_at: string;
  medium: string;
  counterpart: string;
  is_contact_attempt: boolean;
  contact_successful: boolean | null;
  info_requested: string | null;
  response: string | null;
  outcome_update: string | null;
  evaluation_change: string | null;
  notes: string | null;
  requires_followup: boolean;
  next_due_at: string | null;
  created_by: string;
  created_at: string;
}

export interface FvAuditEntry {
  id: number;
  table_name: string;
  action: string;
  changed_fields: string[] | null;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  actor_user_id: string | null;
  reason: string | null;
  created_at: string;
}

export interface FvMember {
  id: string;
  system: SgSystem;
  user_id: string;
  fv_role: FvRole;
  notes: string | null;
  designated_at: string;
  designated_by: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  revoke_reason: string | null;
}

export const FV_BUCKET = "fv-evidencias";

/** Llama una función RPC del módulo y devuelve sus datos o lanza el mensaje de la base. */
export async function fvRpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await createClient().rpc(fn, args);
  if (error) throw new Error(error.message || "No se pudo completar la operación");
  return data as T;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Sube un archivo al bucket privado y lo registra como adjunto del registro indicado. */
export async function uploadFvFile(opts: {
  accountId: string;
  file: File;
  caseId?: string;
  complianceItemId?: string;
  tvCaseId?: string;
  refType?: string;
  refId?: string;
  kind: string;
  description?: string;
}): Promise<FvAttachment> {
  const supabase = createClient();
  const safeName = opts.file.name.normalize("NFD").replace(/[^\w.\-]+/g, "_").slice(-120);
  const folder = opts.caseId
    ? `casos/${opts.caseId}`
    : opts.tvCaseId
      ? `tv/${opts.tvCaseId}`
      : opts.complianceItemId
        ? `cumplimiento/${opts.complianceItemId}`
        : `${opts.refType}/${opts.refId}`;
  const path = `${opts.accountId}/${folder}/${Date.now()}-${safeName}`;
  const { error } = await supabase.storage.from(FV_BUCKET).upload(path, opts.file, {
    upsert: false,
    contentType: opts.file.type || undefined,
  });
  if (error) throw new Error(`No se pudo subir el archivo: ${error.message}`);
  return fvRpc<FvAttachment>("fv_add_attachment", {
    p: {
      case_id: opts.caseId ?? null,
      compliance_item_id: opts.complianceItemId ?? null,
      tv_case_id: opts.tvCaseId ?? null,
      ref_type: opts.refType ?? null,
      ref_id: opts.refId ?? null,
      kind: opts.kind,
      storage_path: path,
      file_name: opts.file.name,
      mime_type: opts.file.type || null,
      size_bytes: opts.file.size,
      description: opts.description ?? null,
    },
  });
}

export async function openFvFile(path: string) {
  const { data, error } = await createClient().storage.from(FV_BUCKET).createSignedUrl(path, 120);
  if (error || !data) throw new Error("No se pudo abrir el archivo");
  window.open(data.signedUrl, "_blank", "noopener");
}

/**
 * Contexto del módulo para el usuario actual: cuenta, roles del SGFV y
 * nombres de las personas de la cuenta (para mostrar autores).
 */
export function useFvContext() {
  return useSgContext("fv");
}

/** Contexto de un sistema (FV o TV): roles del usuario actual en ese sistema. */
export function useSgContext(system: SgSystem) {
  const { accountId, user, canManageMembers, accountRole } = useAuth();
  const [members, setMembers] = useState<FvMember[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [people, setPeople] = useState<{ user_id: string; full_name: string | null; email: string }[]>([]);

  const reload = useCallback(async () => {
    if (!accountId) return;
    const supabase = createClient();
    const [m, p] = await Promise.all([
      supabase.from("fv_members").select("*").eq("account_id", accountId).order("designated_at", { ascending: false }),
      supabase.from("profiles").select("user_id, full_name, email").eq("account_id", accountId),
    ]);
    setMembers((m.data ?? []) as FvMember[]);
    const rows = (p.data ?? []) as { user_id: string; full_name: string | null; email: string }[];
    setPeople(rows);
    setNames(Object.fromEntries(rows.map((r) => [r.user_id, r.full_name?.trim() || r.email])));
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reload();
  }, [reload]);

  const myRole =
    members?.find((m) => m.user_id === user?.id && !m.revoked_at && (m.system ?? "fv") === system)?.fv_role ?? null;
  const has = (...roles: FvRole[]) => !!myRole && roles.includes(myRole);

  return {
    accountId,
    userId: user?.id ?? null,
    accountRole,
    isAdmin: canManageMembers,
    loading: members === null,
    system,
    allMembers: members ?? [],
    members: (members ?? []).filter((m) => (m.system ?? "fv") === system),
    people,
    names,
    myRole,
    isMember: !!myRole,
    canEdit: has("rfv", "suplente", "tecnico"),
    canDecide: has("rfv", "suplente"),
    nameOf: (id: string | null | undefined) => (id ? names[id] ?? "Usuario" : "—"),
    reload,
  };
}

export function fmtDateTime(v: string | null | undefined): string {
  if (!v) return "—";
  return new Date(v).toLocaleString("es-EC", {
    timeZone: "America/Guayaquil",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function fmtDate(v: string | null | undefined): string {
  if (!v) return "—";
  // Fechas sin hora (YYYY-MM-DD) se muestran tal cual, sin corrimiento de zona.
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split("-");
    return `${d}/${m}/${y}`;
  }
  return new Date(v).toLocaleDateString("es-EC", { timeZone: "America/Guayaquil" });
}

/** Valor para <input type="datetime-local"> en hora de Ecuador. */
export function toLocalInput(d: Date = new Date()): string {
  const ec = new Date(d.getTime() - 5 * 60 * 60 * 1000);
  return ec.toISOString().slice(0, 16);
}

/** Convierte el valor de un datetime-local (hora de Ecuador) a ISO. */
export function fromLocalInput(v: string): string | null {
  if (!v) return null;
  return new Date(`${v}:00-05:00`).toISOString();
}
