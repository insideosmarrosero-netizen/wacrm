"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CheckCircle2, Circle, FileText, Loader2, Paperclip, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  errorText,
  fmtDate,
  fmtDateTime,
  fromLocalInput,
  fvRpc,
  openFvFile,
  toLocalInput,
  uploadFvFile,
  type FvAttachment,
  type FvAuditEntry,
  type FvCase,
  type FvFollowup,
  type FvOfficialReport,
  type FvTask,
  type useFvContext,
} from "@/lib/fv/client";
import {
  ATTACHMENT_KINDS,
  BENEFIT_RISK,
  CAPA,
  CHALLENGE,
  CAUSALITY,
  CHANNELS,
  DRUG_CODING,
  EVENT_TYPES,
  EXPECTEDNESS,
  FINAL_BENEFIT_RISK,
  FOLLOWUP_COUNTERPART,
  FOLLOWUP_MEDIUM,
  INITIAL_SEVERITY,
  OFFICIAL_CHANNELS,
  OUTCOMES,
  REPORT_DECISION,
  REPORT_STATUS,
  REPORT_TYPES,
  SERIOUSNESS,
  SERIOUSNESS_CRITERIA,
  SEVERITY,
  SEX,
  STATUS_LABEL,
  TASK_KIND,
  labelOf,
  type Option,
} from "@/lib/fv/constants";
import { Field, Grid, NativeSelect, Notice, ReadValue, Section, YesNo, fieldClass } from "@/components/fv/ui";

export type Fv = ReturnType<typeof useFvContext>;

interface SectionProps {
  c: FvCase;
  fv: Fv;
  reload: () => Promise<void>;
}

const CLOSED = ["cerrado", "anulado"];

function useAction(reload: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      await reload();
      return true;
    } catch (e) {
      toast.error(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function SaveButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <Button type="submit" size="sm" disabled={busy}>
      {busy && <Loader2 className="animate-spin" />}
      {children}
    </Button>
  );
}

function bool(v: boolean | null | undefined) {
  return v == null ? "—" : v ? "Sí" : "No";
}

function Stamp({ who, when, fv, label = "Registrado por" }: { who: string | null; when: string | null; fv: Fv; label?: string }) {
  if (!when) return null;
  return (
    <p className="mt-4 text-[11px] text-muted-foreground">
      {label} {fv.nameOf(who)} · {fmtDateTime(when)}
    </p>
  );
}

// ------------------------------------------------------------
// Datos de recepción (lectura + edición con justificación)
// ------------------------------------------------------------
type FieldDef = { k: keyof FvCase; label: string; type?: "text" | "date" | "datetime" | "textarea" | "select"; options?: Option[] };

const RECEPTION_FIELDS: FieldDef[] = [
  { k: "received_at", label: "Fecha y hora de recepción", type: "datetime" },
  { k: "channel", label: "Canal", type: "select", options: CHANNELS },
  { k: "channel_detail", label: "Detalle del canal" },
  { k: "reporter_name", label: "Notificador" },
  { k: "reporter_profession", label: "Profesión" },
  { k: "reporter_institution", label: "Institución" },
  { k: "reporter_contact", label: "Contacto" },
  { k: "reporter_relation", label: "Relación con el paciente" },
  { k: "patient_initials", label: "Paciente (iniciales/código)" },
  { k: "patient_age", label: "Edad" },
  { k: "patient_sex", label: "Sexo", type: "select", options: SEX },
  { k: "patient_status", label: "Estado del paciente" },
  { k: "product_name", label: "Nombre comercial" },
  { k: "active_ingredient", label: "Principio activo" },
  { k: "concentration", label: "Concentración" },
  { k: "presentation", label: "Presentación" },
  { k: "lot_number", label: "Lote" },
  { k: "expiry_date", label: "Vencimiento", type: "date" },
  { k: "sanitary_registration", label: "Registro sanitario" },
  { k: "event_description", label: "Descripción del evento", type: "textarea" },
  { k: "event_onset_date", label: "Inicio del evento", type: "date" },
  { k: "event_current_status", label: "Estado actual del evento" },
  { k: "event_evolution", label: "Evolución conocida" },
  { k: "event_type", label: "Tipo de evento", type: "select", options: EVENT_TYPES },
  { k: "initial_severity", label: "Gravedad preliminar", type: "select", options: INITIAL_SEVERITY },
  { k: "initial_classification_notes", label: "Notas de clasificación", type: "textarea" },
];

function displayValue(d: FieldDef, v: unknown): string {
  if (v == null || v === "") return "—";
  if (d.type === "select" && d.options) return labelOf(d.options, String(v));
  if (d.type === "datetime") return fmtDateTime(String(v));
  if (d.type === "date") return fmtDate(String(v));
  return String(v);
}

export function ReceptionSection({ c, fv, reload }: SectionProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const { busy, run } = useAction(reload);

  const startEdit = () => {
    const d: Record<string, string> = {};
    for (const f of RECEPTION_FIELDS) {
      const v = c[f.k];
      d[f.k] = v == null ? "" : f.type === "datetime" ? toLocalInput(new Date(String(v))) : String(v);
    }
    setDraft(d);
    setReason("");
    setEditing(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const patch: Record<string, unknown> = {};
    for (const f of RECEPTION_FIELDS) {
      const original = c[f.k];
      const before = original == null ? "" : f.type === "datetime" ? toLocalInput(new Date(String(original))) : String(original);
      if (draft[f.k] !== before) patch[f.k] = f.type === "datetime" ? fromLocalInput(draft[f.k]) : draft[f.k];
    }
    if (!Object.keys(patch).length) {
      setEditing(false);
      return;
    }
    if (await run(() => fvRpc("fv_update_case", { p_case: c.id, p: patch, p_reason: reason }), "Cambios guardados")) {
      setEditing(false);
    }
  };

  const canEdit = fv.canEdit && !CLOSED.includes(c.status);

  return (
    <Section
      step="01"
      title="Recepción y registro (FFV-001)"
      description={`Registrado ${fmtDateTime(c.registered_at)} por ${fv.nameOf(c.received_by)} · plazo de registro ${fmtDateTime(c.register_due_at)}`}
      actions={canEdit && !editing ? <Button size="sm" variant="outline" onClick={startEdit}>Corregir datos</Button> : null}
    >
      {editing ? (
        <form onSubmit={save} className="space-y-4">
          <Grid>
            {RECEPTION_FIELDS.map((f) => (
              <Field key={f.k} label={f.label} className={f.type === "textarea" ? "sm:col-span-2 lg:col-span-3" : undefined}>
                {f.type === "select" ? (
                  <NativeSelect value={draft[f.k]} onChange={(v) => setDraft((p) => ({ ...p, [f.k]: v }))} options={f.options ?? []} />
                ) : f.type === "textarea" ? (
                  <Textarea rows={3} value={draft[f.k]} onChange={(e) => setDraft((p) => ({ ...p, [f.k]: e.target.value }))} />
                ) : (
                  <input
                    className={fieldClass}
                    type={f.type === "date" ? "date" : f.type === "datetime" ? "datetime-local" : "text"}
                    value={draft[f.k]}
                    onChange={(e) => setDraft((p) => ({ ...p, [f.k]: e.target.value }))}
                  />
                )}
              </Field>
            ))}
          </Grid>
          <Field label="Justificación del cambio" required hint="Queda en el historial con tu usuario, fecha, hora y valor anterior.">
            <Input required value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>Cancelar</Button>
            <SaveButton busy={busy}>Guardar cambios</SaveButton>
          </div>
        </form>
      ) : (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          {RECEPTION_FIELDS.map((f) => (
            <div key={f.k} className={f.type === "textarea" ? "sm:col-span-2 lg:col-span-4" : undefined}>
              <ReadValue label={f.label}>{displayValue(f, c[f.k])}</ReadValue>
            </div>
          ))}
          <ReadValue label="¿Actuación inmediata?">{bool(c.needs_immediate_action)}</ReadValue>
          <ReadValue label="Asignado a">{fv.nameOf(c.assigned_to)}</ReadValue>
          <ReadValue label="Recepción confirmada">{c.receipt_confirmed_at ? fmtDateTime(c.receipt_confirmed_at) : "—"}</ReadValue>
        </dl>
      )}
    </Section>
  );
}

// ------------------------------------------------------------
// 02 · Validación mínima
// ------------------------------------------------------------
export function ValidationSection({ c, fv, reload }: SectionProps) {
  const editable = fv.canEdit && ["nuevo", "pendiente_informacion", "en_evaluacion"].includes(c.status);
  const [v, setV] = useState({
    v_patient: c.v_patient, v_reporter: c.v_reporter, v_product: c.v_product, v_event: c.v_event,
    missing_info: c.missing_info ?? "", due_at: "",
  });
  const { busy, run } = useAction(reload);
  const allYes = v.v_patient && v.v_reporter && v.v_product && v.v_event;

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    run(() => fvRpc("fv_save_validation", {
      p_case: c.id,
      p: { ...v, due_at: v.due_at ? new Date(`${v.due_at}T23:59:00-05:00`).toISOString() : "" },
    }), "Validación registrada");
  };

  const items: [keyof typeof v, string][] = [
    ["v_patient", "Paciente identificable"],
    ["v_reporter", "Notificador identificable"],
    ["v_product", "Producto sospechoso identificado"],
    ["v_event", "Evento descrito"],
  ];

  return (
    <Section step="02" title="Validación mínima" description="Si falta un dato mínimo, el caso queda “Pendiente de información” y se crea la tarea de seguimiento.">
      {editable ? (
        <form onSubmit={save} className="space-y-4">
          <Grid cols={4}>
            {items.map(([k, label]) => (
              <Field key={k} label={label} required>
                <YesNo value={v[k] as boolean | null} onChange={(val) => setV((p) => ({ ...p, [k]: val }))} />
              </Field>
            ))}
          </Grid>
          {allYes === false && (
            <Grid cols={2}>
              <Field label="Información faltante" required>
                <Textarea rows={2} value={v.missing_info} onChange={(e) => setV((p) => ({ ...p, missing_info: e.target.value }))} />
              </Field>
              <Field label="Fecha límite para obtenerla" hint="Opcional; aparece en tareas vencidas">
                <input type="date" className={fieldClass} value={v.due_at} onChange={(e) => setV((p) => ({ ...p, due_at: e.target.value }))} />
              </Field>
            </Grid>
          )}
          <div className="flex justify-end"><SaveButton busy={busy}>Guardar validación</SaveButton></div>
        </form>
      ) : (
        <dl className="grid gap-3 sm:grid-cols-4">
          {items.map(([k, label]) => <ReadValue key={k} label={label}>{bool(c[k as keyof FvCase] as boolean | null)}</ReadValue>)}
          <div className="sm:col-span-4"><ReadValue label="Información faltante">{c.missing_info}</ReadValue></div>
        </dl>
      )}
      <Stamp who={c.validated_by} when={c.validated_at} fv={fv} label="Validado por" />
    </Section>
  );
}

// ------------------------------------------------------------
// 03 · Evaluación (PFV-002)
// ------------------------------------------------------------
const EVAL_KEYS = [
  "event_type", "seriousness", "severity", "outcome", "expectedness", "causality", "causality_method",
  "causality_justification", "concomitant_meds", "relevant_history", "chronology", "meddra_pt", "meddra_llt",
  "meddra_version", "drug_coding_system", "drug_code", "benefit_risk", "evaluation_conclusion",
  "indication", "dose", "route", "therapy_start", "therapy_end", "dechallenge", "rechallenge",
  "alternative_causes", "external_info",
] as const;

export function EvaluationSection({ c, fv, reload }: SectionProps) {
  const ready = !["nuevo", "pendiente_informacion"].includes(c.status);
  const editable = fv.canEdit && ready && !CLOSED.includes(c.status);
  const [editing, setEditing] = useState(false);
  const initial = useMemo(() => {
    const o: Record<string, string> = {};
    for (const k of EVAL_KEYS) o[k] = (c[k] as string | null) ?? "";
    return o;
  }, [c]);
  const [e, setE] = useState<Record<string, string>>(initial);
  const [criteria, setCriteria] = useState<string[]>(c.seriousness_criteria ?? []);
  const [reason, setReason] = useState("");
  const { busy, run } = useAction(reload);
  const first = !c.evaluated_at;
  const showForm = editable && (first || editing);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setE(initial);
    setCriteria(c.seriousness_criteria ?? []);
  }, [initial, c.seriousness_criteria]);

  const set = (k: string) => (v: string) => setE((p) => ({ ...p, [k]: v }));
  const txt = (k: string) => ({ value: e[k], onChange: (ev: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(k)(ev.target.value) });

  const save = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const p: Record<string, unknown> = {};
    for (const k of EVAL_KEYS) p[k] = e[k];
    p.seriousness_criteria = e.seriousness === "grave" ? criteria : [];
    if (await run(() => fvRpc("fv_save_evaluation", { p_case: c.id, p, p_reason: first ? null : reason }), "Evaluación guardada")) {
      setEditing(false);
      setReason("");
    }
  };

  return (
    <Section
      step="03"
      title="Evaluación de farmacovigilancia"
      description="PFV-002 · Gravedad, desenlace, esperabilidad, causalidad y codificación MedDRA / ATC."
      muted={!ready}
      actions={editable && !first && !editing ? <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Reevaluar</Button> : null}
    >
      {!ready ? (
        <p className="text-sm text-muted-foreground">Disponible después de completar la validación mínima.</p>
      ) : showForm ? (
        <form onSubmit={save} className="space-y-4">
          {e.event_type === "falla_terapeutica" && (
            <Notice tone="warn">Toda falla terapéutica se clasifica como evento adverso grave (Instructivo BPFV de ARCSA).</Notice>
          )}
          <Grid cols={4}>
            <Field label="Tipo de evento"><NativeSelect value={e.event_type} onChange={set("event_type")} options={EVENT_TYPES} /></Field>
            <Field label="Gravedad / seriedad" required><NativeSelect value={e.seriousness} onChange={set("seriousness")} options={SERIOUSNESS} /></Field>
            <Field label="Intensidad"><NativeSelect value={e.severity} onChange={set("severity")} options={SEVERITY} /></Field>
            <Field label="Desenlace" required><NativeSelect value={e.outcome} onChange={set("outcome")} options={OUTCOMES} /></Field>
          </Grid>
          {e.seriousness === "grave" && (
            <Field label="Criterio de gravedad" required>
              <div className="flex flex-wrap gap-2">
                {SERIOUSNESS_CRITERIA.map((o) => {
                  const on = criteria.includes(o.value);
                  return (
                    <button
                      type="button"
                      key={o.value}
                      onClick={() => setCriteria((p) => (on ? p.filter((x) => x !== o.value) : [...p, o.value]))}
                      className={cn("rounded-full border px-3 py-1 text-xs", on ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-muted")}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </Field>
          )}
          <Grid cols={4}>
            <Field label="Indicación"><Input {...txt("indication")} /></Field>
            <Field label="Dosis"><Input {...txt("dose")} /></Field>
            <Field label="Vía"><Input {...txt("route")} /></Field>
            <Field label="Inicio del tratamiento"><input type="date" className={fieldClass} {...txt("therapy_start")} /></Field>
            <Field label="Fin del tratamiento"><input type="date" className={fieldClass} {...txt("therapy_end")} /></Field>
            <Field label="Retirada (dechallenge)"><NativeSelect value={e.dechallenge} onChange={set("dechallenge")} options={CHALLENGE} /></Field>
            <Field label="Reexposición (rechallenge)"><NativeSelect value={e.rechallenge} onChange={set("rechallenge")} options={CHALLENGE} /></Field>
          </Grid>
          <Grid cols={3}>
            <Field label="Esperabilidad" required><NativeSelect value={e.expectedness} onChange={set("expectedness")} options={EXPECTEDNESS} /></Field>
            <Field label="Causalidad" required><NativeSelect value={e.causality} onChange={set("causality")} options={CAUSALITY} /></Field>
            <Field label="Método de causalidad" hint="Ej.: OMS-UMC, Naranjo"><Input {...txt("causality_method")} /></Field>
          </Grid>
          <Field label="Justificación de la causalidad" required hint="Conclusión razonada con la información usada (PFV-002 §6)"><Textarea rows={2} {...txt("causality_justification")} /></Field>
          <Grid cols={2}>
            <Field label="Posibles factores alternativos"><Textarea rows={2} {...txt("alternative_causes")} /></Field>
            <Field label="Información del fabricante o literatura"><Textarea rows={2} {...txt("external_info")} /></Field>
          </Grid>
          <Grid cols={3}>
            <Field label="Medicamentos concomitantes"><Textarea rows={2} {...txt("concomitant_meds")} /></Field>
            <Field label="Antecedentes relevantes"><Textarea rows={2} {...txt("relevant_history")} /></Field>
            <Field label="Cronología"><Textarea rows={2} {...txt("chronology")} /></Field>
          </Grid>
          <Grid cols={4}>
            <Field label="MedDRA · Término preferente (PT)"><Input {...txt("meddra_pt")} /></Field>
            <Field label="MedDRA · LLT"><Input {...txt("meddra_llt")} /></Field>
            <Field label="Versión MedDRA"><Input {...txt("meddra_version")} placeholder="Ej.: 28.1" /></Field>
            <Field label="Codificación del medicamento"><NativeSelect value={e.drug_coding_system} onChange={set("drug_coding_system")} options={DRUG_CODING} /></Field>
            <Field label="Código ATC / WHODrug"><Input {...txt("drug_code")} /></Field>
            <Field label="Beneficio-riesgo" required hint="Distinto de “sin cambio” abre una evaluación PFV-007"><NativeSelect value={e.benefit_risk} onChange={set("benefit_risk")} options={BENEFIT_RISK} /></Field>
          </Grid>
          <Field label="Conclusión de la evaluación"><Textarea rows={3} {...txt("evaluation_conclusion")} /></Field>
          {!first && (
            <Field label="Justificación de la reevaluación" required>
              <Input required value={reason} onChange={(ev) => setReason(ev.target.value)} />
            </Field>
          )}
          <div className="flex justify-end gap-2">
            {!first && <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>Cancelar</Button>}
            <SaveButton busy={busy}>{first ? "Guardar evaluación" : `Guardar versión ${c.evaluation_version + 1}`}</SaveButton>
          </div>
        </form>
      ) : c.evaluated_at ? (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <ReadValue label="Tipo de evento">{labelOf(EVENT_TYPES, c.event_type)}</ReadValue>
          <ReadValue label="Gravedad">{labelOf(SERIOUSNESS, c.seriousness)}</ReadValue>
          <ReadValue label="Intensidad">{labelOf(SEVERITY, c.severity)}</ReadValue>
          <ReadValue label="Desenlace">{labelOf(OUTCOMES, c.outcome)}</ReadValue>
          <div className="sm:col-span-2 lg:col-span-4">
            <ReadValue label="Criterios de gravedad">{(c.seriousness_criteria ?? []).map((x) => labelOf(SERIOUSNESS_CRITERIA, x)).join(", ")}</ReadValue>
          </div>
          <ReadValue label="Esperabilidad">{labelOf(EXPECTEDNESS, c.expectedness)}</ReadValue>
          <ReadValue label="Causalidad">{labelOf(CAUSALITY, c.causality)}</ReadValue>
          <ReadValue label="Método">{c.causality_method}</ReadValue>
          <ReadValue label="Beneficio-riesgo">{labelOf(BENEFIT_RISK, c.benefit_risk)}</ReadValue>
          <div className="sm:col-span-2 lg:col-span-4"><ReadValue label="Justificación de causalidad">{c.causality_justification}</ReadValue></div>
          <ReadValue label="MedDRA PT">{c.meddra_pt}</ReadValue>
          <ReadValue label="MedDRA LLT">{c.meddra_llt}</ReadValue>
          <ReadValue label="Versión MedDRA">{c.meddra_version}</ReadValue>
          <ReadValue label={`Código ${labelOf(DRUG_CODING, c.drug_coding_system)}`}>{c.drug_code}</ReadValue>
          <ReadValue label="Indicación">{c.indication}</ReadValue>
          <ReadValue label="Dosis / vía">{[c.dose, c.route].filter(Boolean).join(" · ")}</ReadValue>
          <ReadValue label="Tratamiento">{c.therapy_start ? `${fmtDate(c.therapy_start)} – ${fmtDate(c.therapy_end)}` : "—"}</ReadValue>
          <ReadValue label="Retirada / reexposición">{`${labelOf(CHALLENGE, c.dechallenge)} / ${labelOf(CHALLENGE, c.rechallenge)}`}</ReadValue>
          <div className="sm:col-span-2"><ReadValue label="Factores alternativos">{c.alternative_causes}</ReadValue></div>
          <div className="sm:col-span-2"><ReadValue label="Fabricante / literatura">{c.external_info}</ReadValue></div>
          <div className="sm:col-span-2"><ReadValue label="Concomitantes">{c.concomitant_meds}</ReadValue></div>
          <div className="sm:col-span-2"><ReadValue label="Antecedentes">{c.relevant_history}</ReadValue></div>
          <div className="sm:col-span-2 lg:col-span-4"><ReadValue label="Cronología">{c.chronology}</ReadValue></div>
          <div className="sm:col-span-2 lg:col-span-4"><ReadValue label="Conclusión">{c.evaluation_conclusion}</ReadValue></div>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">Pendiente de evaluación.</p>
      )}
      {!c.meddra_pt && c.evaluated_at && (
        <div className="mt-4"><Notice tone="warn">Falta la codificación MedDRA: la guía de verificación de ARCSA la califica como crítica (ítem 5.3).</Notice></div>
      )}
      <Stamp who={c.evaluated_by} when={c.evaluated_at} fv={fv} label={`Versión ${c.evaluation_version} ·`} />
    </Section>
  );
}

// ------------------------------------------------------------
// 04 · Reportabilidad (PFV-003)
// ------------------------------------------------------------
export function ReportabilitySection({ c, fv, reload, hasReports }: SectionProps & { hasReports: boolean }) {
  const ready = !!c.evaluated_at && ["en_evaluacion", "evaluacion_completada", "notificacion_pendiente", "no_reportable"].includes(c.status);
  const editable = fv.canDecide && ready && !hasReports;
  const [d, setD] = useState({
    is_valid: c.is_valid, report_decision: c.report_decision ?? "", report_justification: c.report_justification ?? "",
    planned_channel: c.planned_channel ?? "", report_deadline: "", due_at: "",
  });
  const [editing, setEditing] = useState(!c.decided_at);
  const { busy, run } = useAction(reload);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = {
      ...d,
      report_deadline: d.report_deadline ? new Date(`${d.report_deadline}T23:59:00-05:00`).toISOString() : "",
      due_at: d.due_at ? new Date(`${d.due_at}T23:59:00-05:00`).toISOString() : "",
    };
    if (await run(() => fvRpc("fv_decide_reportability", { p_case: c.id, p }), "Decisión registrada")) setEditing(false);
  };

  return (
    <Section
      step="04"
      title="Determinación de reportabilidad"
      description="Solo el RFV o su suplente deciden. La decisión queda documentada antes de notificar."
      muted={!c.evaluated_at}
      actions={editable && !editing ? <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Revisar decisión</Button> : null}
    >
      {!c.evaluated_at ? (
        <p className="text-sm text-muted-foreground">Disponible después de documentar la evaluación.</p>
      ) : editable && editing ? (
        <form onSubmit={save} className="space-y-4">
          <Grid cols={3}>
            <Field label="¿Caso válido?" required><YesNo value={d.is_valid} onChange={(v) => setD((p) => ({ ...p, is_valid: v }))} /></Field>
            <Field label="¿Reportar a ARCSA?" required>
              <NativeSelect value={d.report_decision} onChange={(v) => setD((p) => ({ ...p, report_decision: v }))} options={REPORT_DECISION} />
            </Field>
            {d.report_decision === "si" && (
              <Field label="Canal oficial previsto" required>
                <NativeSelect value={d.planned_channel} onChange={(v) => setD((p) => ({ ...p, planned_channel: v }))} options={OFFICIAL_CHANNELS} />
              </Field>
            )}
            {d.report_decision === "consulta" && (
              <Field label="Fecha para resolver la consulta">
                <input type="date" className={fieldClass} value={d.due_at} onChange={(e) => setD((p) => ({ ...p, due_at: e.target.value }))} />
              </Field>
            )}
          </Grid>
          <Field label="Justificación (criterio documentado)" required>
            <Textarea rows={3} value={d.report_justification} onChange={(e) => setD((p) => ({ ...p, report_justification: e.target.value }))} />
          </Field>
          {d.report_decision === "si" && (
            <Field
              label="Fecha límite (opcional)"
              hint={c.seriousness === "grave"
                ? "Si la dejas vacía se calcula con el plazo para casos graves configurado (por defecto 15 días desde la recepción)."
                : "Si no hay plazo configurado para casos no graves, ingrésala según PFV-003."}
            >
              <input type="date" className={fieldClass} value={d.report_deadline} onChange={(e) => setD((p) => ({ ...p, report_deadline: e.target.value }))} />
            </Field>
          )}
          <div className="flex justify-end gap-2">
            {c.decided_at && <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>Cancelar</Button>}
            <SaveButton busy={busy}>Registrar decisión</SaveButton>
          </div>
        </form>
      ) : c.decided_at ? (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <ReadValue label="Caso válido">{bool(c.is_valid)}</ReadValue>
          <ReadValue label="Decisión">{labelOf(REPORT_DECISION, c.report_decision)}</ReadValue>
          <ReadValue label="Canal previsto">{labelOf(OFFICIAL_CHANNELS, c.planned_channel)}</ReadValue>
          <ReadValue label="Fecha límite">{c.report_deadline ? fmtDateTime(c.report_deadline) : "—"}</ReadValue>
          <div className="sm:col-span-2 lg:col-span-4"><ReadValue label="Justificación">{c.report_justification}</ReadValue></div>
          {c.deadline_basis && <div className="sm:col-span-2 lg:col-span-4"><ReadValue label="Base del plazo">{c.deadline_basis}</ReadValue></div>}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">Pendiente de decisión del RFV o su suplente.</p>
      )}
      <Stamp who={c.decided_by} when={c.decided_at} fv={fv} label="Decidido por" />
    </Section>
  );
}

// ------------------------------------------------------------
// 05 · Notificación oficial
// ------------------------------------------------------------
export function OfficialReportSection({
  c, fv, reload, reports, attachments,
}: SectionProps & { reports: FvOfficialReport[]; attachments: FvAttachment[] }) {
  const canAdd = fv.canDecide && c.report_decision === "si" && !CLOSED.includes(c.status);
  const [r, setR] = useState({ channel: c.planned_channel ?? "", report_type: reports.length ? "complementaria" : "inicial", sent_at: toLocalInput(), official_code: "", notes: "" });
  const [file, setFile] = useState<File | null>(null);
  const [sentDoc, setSentDoc] = useState<File | null>(null);
  const [statusEdit, setStatusEdit] = useState<{ id: string; status: string; reason: string } | null>(null);
  const { busy, run } = useAction(reload);
  const attById = Object.fromEntries(attachments.map((a) => [a.id, a]));

  if (c.report_decision !== "si" && reports.length === 0) return null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || !fv.accountId) {
      toast.error("Adjunta la evidencia del envío (acuse, PDF, captura o correo)");
      return;
    }
    const ok = await run(async () => {
      const att = await uploadFvFile({ accountId: fv.accountId!, file, caseId: c.id, kind: "evidencia_notificacion", description: "Acuse / confirmación" });
      const doc = sentDoc
        ? await uploadFvFile({ accountId: fv.accountId!, file: sentDoc, caseId: c.id, kind: "evidencia_notificacion", description: "Documento enviado" })
        : null;
      await fvRpc("fv_register_official_report", {
        p_case: c.id,
        p: { ...r, sent_at: fromLocalInput(r.sent_at), evidence_attachment_id: att.id, sent_document_attachment_id: doc?.id ?? null },
      });
    }, "Notificación oficial registrada");
    if (ok) {
      setFile(null);
      setSentDoc(null);
    }
  };

  const late = c.report_deadline && reports.find((x) => x.report_type === "inicial" && new Date(x.sent_at) > new Date(c.report_deadline!));

  return (
    <Section step="05" title="Registro de notificación oficial" description="El CRM registra y conserva la evidencia; la notificación se hace en Tarjeta Amarilla, ARCSA MED o E-reporting Industry.">
      {c.status === "notificacion_pendiente" && c.report_deadline && (
        <div className="mb-4">
          <Notice tone={new Date(c.report_deadline) < new Date() ? "danger" : "warn"}>
            Notificación pendiente. Fecha límite: <strong>{fmtDateTime(c.report_deadline)}</strong>. El caso no puede cerrarse sin la evidencia del envío.
          </Notice>
        </div>
      )}
      {late && <div className="mb-4"><Notice tone="danger">La notificación inicial se envió después de la fecha límite.</Notice></div>}

      {reports.length > 0 && (
        <div className="mb-5 space-y-2">
          {reports.map((rep) => (
            <div key={rep.id} className="rounded-lg border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium">{labelOf(OFFICIAL_CHANNELS, rep.channel)}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{labelOf(REPORT_TYPES, rep.report_type)} · {fmtDateTime(rep.sent_at)}</span>
                </div>
                <span className="rounded-full border border-border px-2 py-0.5 text-[11px]">{labelOf(REPORT_STATUS, rep.status)}</span>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Código oficial: {rep.official_code || "—"} · Notificó {fv.nameOf(rep.notified_by)}
                {rep.notes && ` · ${rep.notes}`}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {attById[rep.evidence_attachment_id] && (
                  <Button size="xs" variant="outline" onClick={() => openFvFile(attById[rep.evidence_attachment_id].storage_path).catch((e) => toast.error(errorText(e)))}>
                    <Paperclip /> {attById[rep.evidence_attachment_id].file_name}
                  </Button>
                )}
                {fv.canDecide && !CLOSED.includes(c.status) && statusEdit?.id !== rep.id && (
                  <Button size="xs" variant="ghost" onClick={() => setStatusEdit({ id: rep.id, status: rep.status, reason: "" })}>Cambiar estado</Button>
                )}
              </div>
              {statusEdit?.id === rep.id && (
                <form
                  className="mt-3 flex flex-wrap items-end gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (await run(() => fvRpc("fv_update_official_report_status", { p_report: rep.id, p_status: statusEdit.status, p_reason: statusEdit.reason }), "Estado actualizado")) setStatusEdit(null);
                  }}
                >
                  <div className="w-48"><NativeSelect value={statusEdit.status} onChange={(v) => setStatusEdit({ ...statusEdit, status: v })} options={REPORT_STATUS} /></div>
                  <Input required placeholder="Justificación" className="h-9 flex-1" value={statusEdit.reason} onChange={(e) => setStatusEdit({ ...statusEdit, reason: e.target.value })} />
                  <SaveButton busy={busy}>Guardar</SaveButton>
                  <Button type="button" size="sm" variant="outline" onClick={() => setStatusEdit(null)}>Cancelar</Button>
                </form>
              )}
            </div>
          ))}
        </div>
      )}

      {canAdd && (
        <form onSubmit={save} className="space-y-4">
          <Grid cols={4}>
            <Field label="Canal oficial" required><NativeSelect value={r.channel} onChange={(v) => setR((p) => ({ ...p, channel: v }))} options={OFFICIAL_CHANNELS} /></Field>
            <Field label="Tipo"><NativeSelect value={r.report_type} onChange={(v) => setR((p) => ({ ...p, report_type: v || "inicial" }))} options={REPORT_TYPES} /></Field>
            <Field label="Fecha y hora de envío" required>
              <input type="datetime-local" className={fieldClass} value={r.sent_at} onChange={(e) => setR((p) => ({ ...p, sent_at: e.target.value }))} required />
            </Field>
            <Field label="Código oficial del reporte"><Input value={r.official_code} onChange={(e) => setR((p) => ({ ...p, official_code: e.target.value }))} /></Field>
          </Grid>
          <Grid cols={2}>
            <Field label="Acuse o confirmación" required hint="Acuse, captura o correo de confirmación de ARCSA">
              <input type="file" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
            </Field>
            <Field label="Documento enviado" hint="Formulario o archivo remitido (PFV-003 §8)">
              <input type="file" onChange={(e) => setSentDoc(e.target.files?.[0] ?? null)} className="text-sm" />
            </Field>
            <Field label="Observaciones"><Input value={r.notes} onChange={(e) => setR((p) => ({ ...p, notes: e.target.value }))} /></Field>
          </Grid>
          <div className="flex justify-end"><SaveButton busy={busy}>{reports.length ? "Registrar envío adicional" : "Registrar notificación"}</SaveButton></div>
        </form>
      )}
    </Section>
  );
}

// ------------------------------------------------------------
// 06 · Seguimiento
// ------------------------------------------------------------
export function FollowupSection({ c, fv, reload, followups }: SectionProps & { followups: FvFollowup[] }) {
  const canAdd = fv.canEdit && !CLOSED.includes(c.status);
  const blank = { contact_at: toLocalInput(), medium: "", counterpart: "", is_contact_attempt: false, contact_successful: null as boolean | null,
    info_requested: "", response: "", outcome_update: "", evaluation_change: "", notes: "", requires_followup: false, next_due_at: "" };
  const [f, setF] = useState(blank);
  const [open, setOpen] = useState(false);
  const { busy, run } = useAction(reload);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = {
      ...f,
      contact_at: fromLocalInput(f.contact_at),
      next_due_at: f.next_due_at ? new Date(`${f.next_due_at}T23:59:00-05:00`).toISOString() : "",
    };
    if (await run(() => fvRpc("fv_add_followup", { p_case: c.id, p }), "Seguimiento registrado")) {
      setF(blank);
      setOpen(false);
    }
  };

  return (
    <Section
      step="06"
      title="Seguimiento"
      description="Cada entrada es inmutable. Registra también los intentos de contacto con el notificador (obligatorio en casos graves)."
      actions={canAdd && !open ? <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Agregar seguimiento</Button> : null}
    >
      {open && (
        <form onSubmit={save} className="mb-5 space-y-4 rounded-lg border border-border p-4">
          <Grid cols={4}>
            <Field label="Fecha y hora" required>
              <input type="datetime-local" className={fieldClass} value={f.contact_at} onChange={(e) => setF((p) => ({ ...p, contact_at: e.target.value }))} />
            </Field>
            <Field label="Medio" required><NativeSelect value={f.medium} onChange={(v) => setF((p) => ({ ...p, medium: v }))} options={FOLLOWUP_MEDIUM} /></Field>
            <Field label="Con quién" required><NativeSelect value={f.counterpart} onChange={(v) => setF((p) => ({ ...p, counterpart: v }))} options={FOLLOWUP_COUNTERPART} /></Field>
            <Field label="¿Intento de contacto?">
              <label className="flex h-9 items-center gap-2 text-sm">
                <input type="checkbox" checked={f.is_contact_attempt} onChange={(e) => setF((p) => ({ ...p, is_contact_attempt: e.target.checked }))} />
                Sí
                {f.is_contact_attempt && (
                  <select className={cn(fieldClass, "ml-2 w-auto")} value={f.contact_successful == null ? "" : String(f.contact_successful)}
                    onChange={(e) => setF((p) => ({ ...p, contact_successful: e.target.value === "" ? null : e.target.value === "true" }))}>
                    <option value="">¿Exitoso?</option><option value="true">Exitoso</option><option value="false">Sin respuesta</option>
                  </select>
                )}
              </label>
            </Field>
          </Grid>
          <Grid cols={2}>
            <Field label="Información solicitada"><Textarea rows={2} value={f.info_requested} onChange={(e) => setF((p) => ({ ...p, info_requested: e.target.value }))} /></Field>
            <Field label="Respuesta recibida"><Textarea rows={2} value={f.response} onChange={(e) => setF((p) => ({ ...p, response: e.target.value }))} /></Field>
            <Field label="Actualización del desenlace"><Input value={f.outcome_update} onChange={(e) => setF((p) => ({ ...p, outcome_update: e.target.value }))} /></Field>
            <Field label="Cambio de evaluación (si aplica)"><Input value={f.evaluation_change} onChange={(e) => setF((p) => ({ ...p, evaluation_change: e.target.value }))} /></Field>
          </Grid>
          <Field label="Notas"><Textarea rows={2} value={f.notes} onChange={(e) => setF((p) => ({ ...p, notes: e.target.value }))} /></Field>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.requires_followup} onChange={(e) => setF((p) => ({ ...p, requires_followup: e.target.checked }))} />
              Requiere nuevo seguimiento
              {f.requires_followup && (
                <input type="date" required className={cn(fieldClass, "ml-2 w-auto")} value={f.next_due_at} onChange={(e) => setF((p) => ({ ...p, next_due_at: e.target.value }))} />
              )}
            </label>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
              <SaveButton busy={busy}>Guardar seguimiento</SaveButton>
            </div>
          </div>
        </form>
      )}
      {followups.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin seguimientos registrados.</p>
      ) : (
        <ol className="space-y-3">
          {followups.map((x) => (
            <li key={x.id} className="rounded-lg border border-border p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  <strong className="text-foreground">{fmtDateTime(x.contact_at)}</strong> · {labelOf(FOLLOWUP_MEDIUM, x.medium)} con {labelOf(FOLLOWUP_COUNTERPART, x.counterpart).toLowerCase()}
                  {x.is_contact_attempt && ` · intento de contacto${x.contact_successful === false ? " sin respuesta" : x.contact_successful ? " exitoso" : ""}`}
                </span>
                <span>{fv.nameOf(x.created_by)}</span>
              </div>
              <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                {x.info_requested && <ReadValue label="Solicitado">{x.info_requested}</ReadValue>}
                {x.response && <ReadValue label="Respuesta">{x.response}</ReadValue>}
                {x.outcome_update && <ReadValue label="Desenlace">{x.outcome_update}</ReadValue>}
                {x.evaluation_change && <ReadValue label="Cambio de evaluación">{x.evaluation_change}</ReadValue>}
                {x.notes && <ReadValue label="Notas">{x.notes}</ReadValue>}
                {x.requires_followup && <ReadValue label="Próximo seguimiento">{fmtDate(x.next_due_at)}</ReadValue>}
              </dl>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

// ------------------------------------------------------------
// Tareas
// ------------------------------------------------------------
export function TasksSection({ c, fv, reload, tasks }: SectionProps & { tasks: FvTask[] }) {
  const [completing, setCompleting] = useState<{ id: string; note: string; cancel: boolean } | null>(null);
  const [adding, setAdding] = useState(false);
  const [nt, setNt] = useState({ title: "", kind: "otra", due_at: "", assigned_to: "" });
  const { busy, run } = useAction(reload);
  const open = tasks.filter((t) => t.status === "abierta");
  const done = tasks.filter((t) => t.status !== "abierta");
  const canWork = fv.canEdit && !CLOSED.includes(c.status);
  const memberOpts = fv.members.filter((m) => !m.revoked_at).map((m) => ({ value: m.user_id, label: fv.nameOf(m.user_id) }));

  return (
    <Section
      title="Tareas del caso"
      description="Las tareas regulatorias solo se completan registrando la notificación oficial con evidencia."
      actions={canWork && !adding ? <Button size="sm" variant="outline" onClick={() => setAdding(true)}>Nueva tarea</Button> : null}
    >
      {adding && (
        <form
          className="mb-4 grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-5"
          onSubmit={async (e) => {
            e.preventDefault();
            const p = { ...nt, due_at: nt.due_at ? new Date(`${nt.due_at}T23:59:00-05:00`).toISOString() : "" };
            if (await run(() => fvRpc("fv_add_task", { p_case: c.id, p }), "Tarea creada")) {
              setAdding(false);
              setNt({ title: "", kind: "otra", due_at: "", assigned_to: "" });
            }
          }}
        >
          <div className="sm:col-span-2"><Input required placeholder="Descripción" className="h-9" value={nt.title} onChange={(e) => setNt((p) => ({ ...p, title: e.target.value }))} /></div>
          <NativeSelect value={nt.kind} onChange={(v) => setNt((p) => ({ ...p, kind: v || "otra" }))}
            options={Object.entries(TASK_KIND).filter(([k]) => k !== "regulatoria").map(([value, label]) => ({ value, label }))} />
          <input type="date" className={fieldClass} value={nt.due_at} onChange={(e) => setNt((p) => ({ ...p, due_at: e.target.value }))} />
          <NativeSelect value={nt.assigned_to} onChange={(v) => setNt((p) => ({ ...p, assigned_to: v }))} options={memberOpts} placeholder="Responsable" />
          <div className="flex justify-end gap-2 sm:col-span-5">
            <Button type="button" size="sm" variant="outline" onClick={() => setAdding(false)}>Cancelar</Button>
            <SaveButton busy={busy}>Crear</SaveButton>
          </div>
        </form>
      )}
      {tasks.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin tareas.</p>
      ) : (
        <ul className="divide-y divide-border">
          {[...open, ...done].map((t) => {
            const overdue = t.status === "abierta" && t.due_at && new Date(t.due_at) < new Date();
            return (
              <li key={t.id} className="py-2.5 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    {t.status === "abierta" ? <Circle className="mt-0.5 h-4 w-4 text-amber-500" /> : t.status === "completada" ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600" /> : <XCircle className="mt-0.5 h-4 w-4 text-muted-foreground" />}
                    <div>
                      <p className={cn(t.status !== "abierta" && "text-muted-foreground")}>{t.title}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {TASK_KIND[t.kind] ?? t.kind} · {fv.nameOf(t.assigned_to)}
                        {t.due_at && <span className={cn(overdue && "font-medium text-red-600")}> · vence {fmtDate(t.due_at)}</span>}
                        {t.completed_at && ` · ${t.status} ${fmtDateTime(t.completed_at)} por ${fv.nameOf(t.completed_by)}: ${t.completion_note}`}
                      </p>
                    </div>
                  </div>
                  {canWork && t.status === "abierta" && !(t.kind === "regulatoria" && c.status === "notificacion_pendiente") && completing?.id !== t.id && (
                    <div className="flex gap-1">
                      <Button size="xs" variant="outline" onClick={() => setCompleting({ id: t.id, note: "", cancel: false })}>Completar</Button>
                      <Button size="xs" variant="ghost" onClick={() => setCompleting({ id: t.id, note: "", cancel: true })}>Cancelar</Button>
                    </div>
                  )}
                </div>
                {completing?.id === t.id && (
                  <form
                    className="mt-2 flex gap-2 pl-6"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (await run(() => fvRpc("fv_complete_task", { p_task: t.id, p_note: completing.note, p_cancel: completing.cancel }), completing.cancel ? "Tarea cancelada" : "Tarea completada")) setCompleting(null);
                    }}
                  >
                    <Input required autoFocus className="h-8" placeholder={completing.cancel ? "Motivo de la cancelación" : "¿Cómo se resolvió?"} value={completing.note} onChange={(e) => setCompleting({ ...completing, note: e.target.value })} />
                    <SaveButton busy={busy}>Guardar</SaveButton>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setCompleting(null)}>×</Button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

// ------------------------------------------------------------
// Expediente: adjuntos
// ------------------------------------------------------------
export function AttachmentsSection({ c, fv, reload, attachments }: SectionProps & { attachments: FvAttachment[] }) {
  const [kind, setKind] = useState("evidencia");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const { busy, run } = useAction(reload);
  const canAdd = fv.canEdit && !CLOSED.includes(c.status);

  return (
    <Section title="Expediente documental" description="Formulario, evidencias, comunicaciones, investigación y documentos regulatorios. Los archivos no se pueden borrar.">
      {attachments.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin documentos adjuntos.</p>
      ) : (
        <ul className="mb-4 divide-y divide-border">
          {attachments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <button type="button" className="flex items-center gap-2 text-left text-primary hover:underline" onClick={() => openFvFile(a.storage_path).catch((e) => toast.error(errorText(e)))}>
                <FileText className="h-4 w-4" /> {a.file_name}
              </button>
              <span className="text-[11px] text-muted-foreground">
                {labelOf(ATTACHMENT_KINDS, a.kind)}{a.description && ` · ${a.description}`} · {fv.nameOf(a.uploaded_by)} · {fmtDateTime(a.created_at)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <form
          className="grid gap-3 sm:grid-cols-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!file || !fv.accountId) return;
            const ok = await run(() => uploadFvFile({ accountId: fv.accountId!, file, caseId: c.id, kind, description }), "Documento agregado");
            if (ok) {
              setFile(null);
              setDescription("");
              (e.target as HTMLFormElement).reset();
            }
          }}
        >
          <input type="file" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm sm:col-span-1" />
          <NativeSelect value={kind} onChange={(v) => setKind(v || "evidencia")} options={ATTACHMENT_KINDS.filter((o) => o.value !== "evidencia_notificacion")} />
          <Input className="h-9" placeholder="Descripción" value={description} onChange={(e) => setDescription(e.target.value)} />
          <SaveButton busy={busy}>Adjuntar</SaveButton>
        </form>
      )}
    </Section>
  );
}

// ------------------------------------------------------------
// 07 · Cierre
// ------------------------------------------------------------
export function CloseSection({ c, fv, reload, tasks, reports, openCapas }: SectionProps & { tasks: FvTask[]; reports: FvOfficialReport[]; openCapas: number }) {
  const [f, setF] = useState({ final_conclusion: "", final_outcome: c.outcome ? labelOf(OUTCOMES, c.outcome) : "", final_classification: "",
    final_benefit_risk: "", signal_detected: false, capa_status: "", capa_reference: "" });
  const { busy, run } = useAction(reload);

  if (c.status === "anulado") return null;

  const checks: [string, boolean][] = [
    ["Evaluación completada", !!c.evaluated_at],
    ["Reportabilidad definida", c.report_decision === "si" || c.report_decision === "no"],
    ["Evidencia de notificación a ARCSA (si es reportable)", c.report_decision !== "si" || reports.length > 0],
    ["Sin tareas ni seguimientos abiertos", tasks.every((t) => t.status !== "abierta")],
    ["CAPA del caso con eficacia verificada", openCapas === 0],
  ];
  const ready = checks.every(([, ok]) => ok);

  if (c.status === "cerrado") {
    return (
      <Section step="07" title="Cierre del caso">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2 lg:col-span-4"><ReadValue label="Conclusión final">{c.final_conclusion}</ReadValue></div>
          <ReadValue label="Desenlace">{c.final_outcome}</ReadValue>
          <ReadValue label="Clasificación definitiva">{c.final_classification}</ReadValue>
          <ReadValue label="Reportabilidad final">{c.final_reportability === "reportado" ? "Reportado" : "No reportable"}</ReadValue>
          <ReadValue label="Beneficio-riesgo">{labelOf(FINAL_BENEFIT_RISK, c.final_benefit_risk)}</ReadValue>
          <ReadValue label="Señal detectada">{bool(c.signal_detected)}</ReadValue>
          <ReadValue label="CAPA">{labelOf(CAPA, c.capa_status)}{c.capa_reference && ` · ${c.capa_reference}`}</ReadValue>
        </dl>
        <Stamp who={c.closed_by} when={c.closed_at} fv={fv} label="Cerrado por" />
      </Section>
    );
  }

  return (
    <Section step="07" title="Cierre del caso" description="Solo el RFV o su suplente. El sistema bloquea el cierre si falta algún punto del checklist.">
      <ul className="mb-4 grid gap-1.5 sm:grid-cols-2">
        {checks.map(([label, ok]) => (
          <li key={label} className="flex items-center gap-2 text-sm">
            {ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Circle className="h-4 w-4 text-muted-foreground" />}
            <span className={cn(!ok && "text-muted-foreground")}>{label}</span>
          </li>
        ))}
      </ul>
      {fv.canDecide && ready && (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => fvRpc("fv_close_case", { p_case: c.id, p: f }), "Caso cerrado");
          }}
        >
          <Field label="Conclusión final" required><Textarea rows={3} value={f.final_conclusion} onChange={(e) => setF((p) => ({ ...p, final_conclusion: e.target.value }))} /></Field>
          <Grid cols={4}>
            <Field label="Desenlace" required><Input value={f.final_outcome} onChange={(e) => setF((p) => ({ ...p, final_outcome: e.target.value }))} /></Field>
            <Field label="Clasificación definitiva" required><Input value={f.final_classification} onChange={(e) => setF((p) => ({ ...p, final_classification: e.target.value }))} placeholder="Ej.: RAM grave no esperada, probable" /></Field>
            <Field label="Beneficio-riesgo final" required><NativeSelect value={f.final_benefit_risk} onChange={(v) => setF((p) => ({ ...p, final_benefit_risk: v }))} options={FINAL_BENEFIT_RISK} /></Field>
            <Field label="CAPA" required><NativeSelect value={f.capa_status} onChange={(v) => setF((p) => ({ ...p, capa_status: v }))} options={CAPA} /></Field>
          </Grid>
          {f.capa_status === "abierta" && <Notice tone="warn">No se puede cerrar con una CAPA abierta: ciérrala primero.</Notice>}
          <Grid cols={2}>
            {f.capa_status === "cerrada" && (
              <Field label="Referencia de la CAPA" required><Input value={f.capa_reference} onChange={(e) => setF((p) => ({ ...p, capa_reference: e.target.value }))} /></Field>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.signal_detected} onChange={(e) => setF((p) => ({ ...p, signal_detected: e.target.checked }))} />
              Se detectó una señal de seguridad
            </label>
          </Grid>
          <div className="flex justify-end"><SaveButton busy={busy}>Cerrar caso</SaveButton></div>
        </form>
      )}
      {!ready && <p className="text-xs text-muted-foreground">Completa los puntos pendientes para habilitar el cierre.</p>}
    </Section>
  );
}

// ------------------------------------------------------------
// Historial (audit log)
// ------------------------------------------------------------
const TABLE_LABEL: Record<string, string> = {
  fv_cases: "Caso", fv_tasks: "Tarea", fv_attachments: "Adjunto", fv_official_reports: "Notificación oficial", fv_followups: "Seguimiento",
};

function short(v: unknown): string {
  if (v == null) return "∅";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > 80 ? `${s.slice(0, 80)}…` : s;
}

export function AuditSection({ audit, fv }: { audit: FvAuditEntry[]; fv: Fv }) {
  const [open, setOpen] = useState(false);
  const shown = open ? audit : audit.slice(-8);
  return (
    <Section
      title="Historial de cambios"
      description="Registro inmutable: autor, fecha y hora, valor anterior, valor nuevo y justificación de cada cambio."
      actions={audit.length > 8 ? <Button size="sm" variant="ghost" onClick={() => setOpen(!open)}>{open ? "Ver menos" : `Ver todo (${audit.length})`}</Button> : null}
    >
      <ol className="space-y-2 text-xs">
        {shown.map((a) => (
          <li key={a.id} className="rounded-md border border-border px-3 py-2">
            <div className="flex flex-wrap justify-between gap-2">
              <span>
                <strong>{TABLE_LABEL[a.table_name] ?? a.table_name}</strong> · {a.action === "INSERT" ? "creación" : a.action === "UPDATE" ? "modificación" : a.action}
                {a.reason && <span className="text-muted-foreground"> — {a.reason}</span>}
              </span>
              <span className="text-muted-foreground">{fv.nameOf(a.actor_user_id)} · {fmtDateTime(a.created_at)}</span>
            </div>
            {a.action === "UPDATE" && a.changed_fields && (
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                {a.changed_fields.filter((k) => !k.endsWith("_by") && !k.endsWith("_at") || k === "received_at").map((k) => (
                  <li key={k}>
                    <span className="font-mono">{k}</span>: {short(a.old_data?.[k])} → <span className="text-foreground">{short(a.new_data?.[k])}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </Section>
  );
}

export { STATUS_LABEL };
