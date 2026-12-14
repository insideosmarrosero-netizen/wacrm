"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, Circle, Loader2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { fmtDate, fmtDateTime, fromLocalInput, fvRpc, toLocalInput, uploadFvFile, useSgContext, type FvAuditEntry } from "@/lib/fv/client";
import {
  REPORT_DECISION,
  REPORT_STATUS,
  TV_COUNTERPART,
  TV_CUSTODY_EVENT,
  TV_DESTINATION,
  TV_REPORT_CATEGORY,
  TV_REPORT_TYPE,
  TV_STATUS_LABEL,
  TV_TASK_KIND,
  FOLLOWUP_MEDIUM,
  labelOf,
} from "@/lib/fv/constants";
import { TV_ALL_EDITABLE, TV_CLASS_FIELDS, TV_INVESTIGATION_FIELDS, type TvCase } from "@/lib/fv/tv";
import { Field, FvBrandGate, FvHeader, Loading, NativeSelect, NotAuthorized, Notice, ReadValue, Section, StatusBadge, fieldClass } from "@/components/fv/ui";
import { AttachmentPanel, useAttachments } from "@/components/sg/attachments";
import { CapaList } from "@/components/sg/capa";
import { RecordForm, RecordView, toForm, toPatch, type FieldDef, type FormValues } from "@/components/sg/form";
import { NewRecordPanel, Pill, RecordCard, StatusAction, useRun } from "@/components/sg/record-card";
import { cn } from "@/lib/utils";

interface Task { id: string; kind: string; title: string; due_at: string | null; assigned_to: string | null; status: string; completion_note: string | null; completed_by: string | null; completed_at: string | null }
interface Report { id: string; report_type: string; destination: string; channel: string; sent_at: string; official_reference: string | null; status: string; notes: string | null; notified_by: string }
interface Followup { id: string; contact_at: string; medium: string; counterpart: string; info_requested: string | null; response: string | null; new_events: string | null; notes: string | null; requires_followup: boolean; next_due_at: string | null; created_by: string }
interface Custody { id: string; event: string; occurred_at: string; delivered_by: string | null; received_by: string | null; item: string; condition: string | null; seals: string | null; location: string | null; intervention: string | null; justification: string | null; created_by: string }

const ATT_KINDS = [
  { value: "evidencia", label: "Evidencia (foto, video, log)" },
  { value: "informe_tecnico", label: "Informe técnico" },
  { value: "comunicacion", label: "Comunicación" },
  { value: "reporte_oficial", label: "Reporte oficial / acuse" },
  { value: "historial_servicio", label: "Historial de servicio" },
  { value: "ftv_002", label: "FTV-002 firmado" },
  { value: "otro", label: "Otro" },
];

const FOLLOW_FIELDS: FieldDef[] = [
  { k: "contact_at", label: "Fecha y hora", type: "datetime" },
  { k: "medium", label: "Medio", type: "select", options: FOLLOWUP_MEDIUM, required: true },
  { k: "counterpart", label: "Con quién", type: "select", options: TV_COUNTERPART, required: true },
  { k: "info_requested", label: "Información solicitada", type: "textarea" },
  { k: "response", label: "Respuesta recibida", type: "textarea" },
  { k: "new_events", label: "Nuevos eventos, recurrencias o información contradictoria", type: "textarea" },
  { k: "notes", label: "Notas", type: "textarea" },
  { k: "requires_followup", label: "¿Requiere nuevo seguimiento?", type: "bool" },
  { k: "next_due_at", label: "Próximo seguimiento", type: "datetime" },
];

const CUSTODY_FIELDS: FieldDef[] = [
  { k: "event", label: "Evento", type: "select", options: TV_CUSTODY_EVENT, required: true },
  { k: "occurred_at", label: "Fecha y hora", type: "datetime", required: true },
  { k: "item", label: "Dispositivo / componente / muestra", required: true },
  { k: "delivered_by", label: "Entrega" },
  { k: "received_by", label: "Recibe" },
  { k: "condition", label: "Condición" },
  { k: "seals", label: "Sellos" },
  { k: "location", label: "Ubicación" },
  { k: "intervention", label: "Intervención realizada", type: "textarea" },
  { k: "justification", label: "Justificación (obligatoria si es reparación)", type: "textarea",
    hint: "Razón, condición previa, fotografías, registros descargados, piezas y autorización (PTV-002 §7)" },
];

const IE_FIELDS: FieldDef[] = [
  { k: "ie_event_occurred", label: "¿Ocurrió un evento, falla, deterioro, error de uso u otra situación?", type: "bool", required: true },
  { k: "ie_possible_relation", label: "¿Hay relación posible con el dispositivo?", type: "bool", required: true },
  { k: "ie_serious_potential", label: "¿Causó o pudo causar muerte, deterioro grave o amenaza pública si se repite?", type: "bool", required: true },
  { k: "ie_channel_identified", label: "¿Producto, lugar y responsabilidad permiten identificar el canal?", type: "bool", required: true },
  { k: "ie_notes", label: "Notas de la evaluación inicial", type: "textarea" },
  ...TV_CLASS_FIELDS,
];

type Ctx = ReturnType<typeof useSgContext>;

function FormSection({ step, title, description, fields, record, editable, rpc, needsReason, people, nameOf, saveLabel, reload }: {
  step?: string; title: string; description?: string; fields: FieldDef[]; record: Record<string, unknown>; editable: boolean;
  rpc: (patch: Record<string, unknown>, reason: string) => Promise<unknown>; needsReason: boolean; people?: { value: string; label: string }[];
  nameOf: (id: string | null) => string; saveLabel: string; reload: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(!needsReason);
  const [values, setValues] = useState<FormValues>(() => toForm(record, fields));
  const [reason, setReason] = useState("");
  const { busy, run } = useRun(reload);
  const showForm = editable && editing;
  return (
    <Section step={step} title={title} description={description}
      actions={editable && !editing ? <Button size="sm" variant="outline" onClick={() => { setValues(toForm(record, fields)); setEditing(true); }}>Actualizar</Button> : null}>
      {showForm ? (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          const patch = needsReason ? toPatch(values, fields, toForm(record, fields)) : { ...toPatch(values, fields), ...Object.fromEntries(fields.filter((f) => f.type === "bool" && values[f.k] === false).map((f) => [f.k, false])) };
          if (await run(() => rpc(patch, reason), "Guardado")) { if (needsReason) setEditing(false); }
        }}>
          <RecordForm fields={fields} values={values} onChange={setValues} people={people} />
          {needsReason && (
            <Field label="Justificación del cambio" required><Input className="h-9" required value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          )}
          <div className="flex justify-end gap-2">
            {needsReason && <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>Cancelar</Button>}
            <Button type="submit" size="sm" disabled={busy}>{busy && <Loader2 className="animate-spin" />} {saveLabel}</Button>
          </div>
        </form>
      ) : (
        <RecordView fields={fields} record={record} nameOf={nameOf} />
      )}
    </Section>
  );
}

function Reportability({ c, ctx, reload, hasReports }: { c: TvCase; ctx: Ctx; reload: () => Promise<void>; hasReports: boolean }) {
  const [d, setD] = useState({ report_decision: c.report_decision ?? "", report_category: c.report_category ?? "", confirmed_at: c.confirmed_at ? toLocalInput(new Date(c.confirmed_at)) : toLocalInput(),
    report_justification: c.report_justification ?? "", exemption_basis: c.exemption_basis ?? "", technical_reviewer: c.technical_reviewer ?? "" });
  const [editing, setEditing] = useState(!c.decided_at);
  const { busy, run } = useRun(reload);
  const ready = !!c.initial_evaluated_at && ["en_investigacion", "notificacion_pendiente", "no_reportable"].includes(c.status);
  const editable = ctx.canDecide && ready && !hasReports;
  const people = ctx.members.filter((m) => !m.revoked_at).map((m) => ({ value: m.user_id, label: ctx.nameOf(m.user_id) }));
  return (
    <Section step="04" title="Determinación de reportabilidad (FTV-002)"
      description="Reportable cuando el evento causó o pudo causar muerte, deterioro grave o amenaza para la salud pública. Ante duda razonable, se notifica."
      actions={editable && !editing ? <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Revisar decisión</Button> : null}>
      {!c.initial_evaluated_at ? <p className="text-sm text-muted-foreground">Disponible después de la evaluación inicial.</p> : editable && editing ? (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => fvRpc("tv_decide_reportability", { p_case: c.id, p: { ...d, confirmed_at: fromLocalInput(d.confirmed_at) } }), "Decisión registrada")) setEditing(false);
        }}>
          {c.ie_possibly_reportable && !c.investigated_at && <Notice tone="warn">La evaluación inicial indica posible reportabilidad: la investigación no debe retrasar el reporte inicial.</Notice>}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="¿Reportable?" required><NativeSelect value={d.report_decision} onChange={(v) => setD({ ...d, report_decision: v })} options={REPORT_DECISION} /></Field>
            {d.report_decision === "si" && (
              <Field label="Categoría (define el plazo)" required><NativeSelect value={d.report_category} onChange={(v) => setD({ ...d, report_category: v })} options={TV_REPORT_CATEGORY} /></Field>
            )}
            <Field label="Fecha de confirmación" required hint="Los plazos corren desde aquí">
              <input type="datetime-local" className={fieldClass} value={d.confirmed_at} onChange={(e) => setD({ ...d, confirmed_at: e.target.value })} />
            </Field>
            <Field label="Responsable técnico que revisó"><NativeSelect value={d.technical_reviewer} onChange={(v) => setD({ ...d, technical_reviewer: v })} options={people} /></Field>
          </div>
          <Field label="Justificación documentada" required><textarea className={cn(fieldClass, "h-20 py-2")} value={d.report_justification} onChange={(e) => setD({ ...d, report_justification: e.target.value })} /></Field>
          {d.report_decision === "no" && (
            <Field label="Exención aplicada y evidencia que la sustenta" hint="Obligatoria si la evaluación inicial lo marcó como posiblemente reportable">
              <textarea className={cn(fieldClass, "h-16 py-2")} value={d.exemption_basis} onChange={(e) => setD({ ...d, exemption_basis: e.target.value })} />
            </Field>
          )}
          <div className="flex justify-end gap-2">
            {c.decided_at && <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>Cancelar</Button>}
            <Button type="submit" size="sm" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Registrar decisión</Button>
          </div>
        </form>
      ) : c.decided_at ? (
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <ReadValue label="Decisión">{labelOf(REPORT_DECISION, c.report_decision)}</ReadValue>
          <ReadValue label="Categoría">{labelOf(TV_REPORT_CATEGORY, c.report_category)}</ReadValue>
          <ReadValue label="Confirmación">{fmtDateTime(c.confirmed_at)}</ReadValue>
          <ReadValue label="Fecha límite">{c.report_deadline ? fmtDateTime(c.report_deadline) : "—"}</ReadValue>
          <div className="sm:col-span-2 lg:col-span-4"><ReadValue label="Justificación">{c.report_justification}</ReadValue></div>
          {c.exemption_basis && <div className="sm:col-span-2 lg:col-span-4"><ReadValue label="Exención">{c.exemption_basis}</ReadValue></div>}
          {c.deadline_basis && <div className="sm:col-span-2 lg:col-span-4"><ReadValue label="Base del plazo">{c.deadline_basis}</ReadValue></div>}
          <ReadValue label="Decidió">{`${ctx.nameOf(c.decided_by)} · ${fmtDateTime(c.decided_at)}`}</ReadValue>
          <ReadValue label="Revisión técnica">{ctx.nameOf(c.technical_reviewer)}</ReadValue>
        </dl>
      ) : <p className="text-sm text-muted-foreground">Pendiente de decisión del Responsable o su suplente.</p>}
    </Section>
  );
}

function Reports({ c, ctx, reports, reload }: { c: TvCase; ctx: Ctx; reports: Report[]; reload: () => Promise<void> }) {
  const [r, setR] = useState({ report_type: reports.some((x) => x.report_type === "inicial") ? "seguimiento" : "inicial", destination: "CNTV", channel: "", sent_at: toLocalInput(), official_reference: "", notes: "" });
  const [file, setFile] = useState<File | null>(null);
  const { busy, run } = useRun(reload);
  if (c.report_decision !== "si" && reports.length === 0) return null;
  const canAdd = ctx.canDecide && c.report_decision === "si" && !["cerrado", "anulado"].includes(c.status);
  return (
    <Section step="05" title="Reportes oficiales a ARCSA (CNTV / UZTV)"
      description="Inicial, seguimiento y final por el formulario y canal oficiales vigentes. FTV-001/002 no sustituyen el reporte oficial.">
      {c.status === "notificacion_pendiente" && c.report_deadline && (
        <div className="mb-4"><Notice tone={new Date(c.report_deadline) < new Date() ? "danger" : "warn"}>Reporte inicial pendiente. Fecha límite: <strong>{fmtDateTime(c.report_deadline)}</strong>.</Notice></div>
      )}
      {c.final_report_due_at && !reports.some((x) => x.report_type === "final") && !c.final_report_waiver && (
        <div className="mb-4"><Notice>Reporte de seguimiento final hasta {fmtDate(c.final_report_due_at)} (salvo requerimiento o prórroga).</Notice></div>
      )}
      {reports.length > 0 && (
        <ul className="mb-4 space-y-2">
          {reports.map((x) => (
            <li key={x.id} className="rounded-lg border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><strong>{labelOf(TV_REPORT_TYPE, x.report_type)}</strong> · {x.destination} · {x.channel} · {fmtDateTime(x.sent_at)}</span>
                <Pill>{labelOf(REPORT_STATUS, x.status)}</Pill>
              </div>
              <p className="text-xs text-muted-foreground">Referencia {x.official_reference || "—"} · {ctx.nameOf(x.notified_by)}{x.notes && ` · ${x.notes}`}</p>
              {ctx.canDecide && !["cerrado", "anulado"].includes(c.status) && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {["observado", "complementacion"].filter((st) => st !== x.status).map((st) => (
                    <StatusAction key={st} label={`Marcar ${labelOf(REPORT_STATUS, st).toLowerCase()}`} placeholder="Detalle del requerimiento"
                      onConfirm={(note) => run(() => fvRpc("tv_update_report_status", { p_report: x.id, p_status: st, p_reason: note }), "Estado actualizado")} />
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <form className="space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          if (!file || !ctx.accountId) return;
          const ok = await run(async () => {
            const att = await uploadFvFile({ accountId: ctx.accountId!, file, tvCaseId: c.id, kind: "reporte_oficial", description: `Reporte ${r.report_type}` });
            await fvRpc("tv_register_report", { p_case: c.id, p: { ...r, sent_at: fromLocalInput(r.sent_at), evidence_attachment_id: att.id } });
          }, "Reporte registrado");
          if (ok) setFile(null);
        }}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Tipo" required><NativeSelect value={r.report_type} onChange={(v) => setR({ ...r, report_type: v || "inicial" })} options={TV_REPORT_TYPE} /></Field>
            <Field label="Destino" required><NativeSelect value={r.destination} onChange={(v) => setR({ ...r, destination: v })} options={TV_DESTINATION} /></Field>
            <Field label="Canal / formulario oficial" required><Input className="h-9" required value={r.channel} onChange={(e) => setR({ ...r, channel: e.target.value })} /></Field>
            <Field label="Fecha y hora de envío" required><input type="datetime-local" className={fieldClass} value={r.sent_at} onChange={(e) => setR({ ...r, sent_at: e.target.value })} /></Field>
            <Field label="Número o referencia de la autoridad"><Input className="h-9" value={r.official_reference} onChange={(e) => setR({ ...r, official_reference: e.target.value })} /></Field>
            <Field label="Evidencia de envío o recepción" required><input type="file" required className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            <Field label="Observaciones"><Input className="h-9" value={r.notes} onChange={(e) => setR({ ...r, notes: e.target.value })} /></Field>
          </div>
          <div className="flex justify-end"><Button type="submit" size="sm" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Registrar reporte</Button></div>
        </form>
      )}
    </Section>
  );
}

function Close({ c, ctx, reload }: { c: TvCase; ctx: Ctx; reload: () => Promise<void> }) {
  const [check, setCheck] = useState<Record<string, boolean | number> | null>(null);
  const [f, setF] = useState({ closure_conclusion: "", closure_residual_risk: c.residual_risk ? String(c.residual_risk) : "", closure_parties_informed: "", final_report_waiver: "" });
  const { busy, run } = useRun(reload);
  useEffect(() => {
    if (["cerrado", "anulado", "canalizado"].includes(c.status)) return;
    fvRpc<Record<string, boolean | number>>("tv_close_checklist", { p_case: c.id }).then(setCheck).catch(() => setCheck(null));
  }, [c]);
  if (c.status === "anulado") return null;
  if (c.status === "cerrado" || c.status === "canalizado") {
    return (
      <Section step="07" title={c.status === "canalizado" ? "Canalizado a calidad / servicio técnico" : "Cierre del caso"}>
        <dl className="grid gap-3 sm:grid-cols-2">
          {c.channeled_reason && <div className="sm:col-span-2"><ReadValue label="Justificación">{c.channeled_reason}</ReadValue></div>}
          {c.closure_conclusion && <div className="sm:col-span-2"><ReadValue label="Conclusión">{c.closure_conclusion}</ReadValue></div>}
          {c.closure_residual_risk && <ReadValue label="Riesgo residual">{c.closure_residual_risk}</ReadValue>}
          {c.closure_parties_informed && <ReadValue label="Partes informadas">{c.closure_parties_informed}</ReadValue>}
          {c.final_report_waiver && <div className="sm:col-span-2"><ReadValue label="Sin reporte final">{c.final_report_waiver}</ReadValue></div>}
          <ReadValue label="Cerró">{`${ctx.nameOf(c.closed_by)} · ${fmtDateTime(c.closed_at)}`}</ReadValue>
        </dl>
      </Section>
    );
  }
  const items: [string, boolean][] = check ? [
    ["Investigación documentada (FTV-002)", !!check.investigacion],
    ["Reportabilidad definida", !!check.reportabilidad],
    ["Reporte inicial con evidencia (si es reportable)", !!check.reporte_inicial],
    ["Reporte final enviado o justificado", !!check.reporte_final],
    ["Sin tareas abiertas", !!check.sin_tareas_abiertas],
    ["CAPA ejecutadas o con responsable y plazo", !!check.capa_con_seguimiento],
  ] : [];
  return (
    <Section step="07" title="Cierre del caso (PTV-002 §16)" description="Solo el Responsable o su suplente.">
      <ul className="mb-4 grid gap-1.5 sm:grid-cols-2">
        {items.map(([l, ok]) => <li key={l} className="flex items-center gap-2 text-sm">{ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Circle className="h-4 w-4 text-muted-foreground" />}<span className={cn(!ok && "text-muted-foreground")}>{l}</span></li>)}
      </ul>
      {ctx.canDecide && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => fvRpc("tv_close_case", { p_case: c.id, p: f }), "Caso cerrado"); }}>
          <Field label="Conclusión" required><textarea className={cn(fieldClass, "h-20 py-2")} value={f.closure_conclusion} onChange={(e) => setF({ ...f, closure_conclusion: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Riesgo residual" required><Input className="h-9" value={f.closure_residual_risk} onChange={(e) => setF({ ...f, closure_residual_risk: e.target.value })} /></Field>
            <Field label="Partes informadas"><Input className="h-9" value={f.closure_parties_informed} onChange={(e) => setF({ ...f, closure_parties_informed: e.target.value })} /></Field>
          </div>
          {c.report_decision === "si" && check && !check.reporte_final && (
            <Field label="Si no corresponde reporte final, justifica por qué"><Input className="h-9" value={f.final_report_waiver} onChange={(e) => setF({ ...f, final_report_waiver: e.target.value })} /></Field>
          )}
          <div className="flex justify-end"><Button type="submit" size="sm" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Cerrar caso</Button></div>
        </form>
      )}
    </Section>
  );
}

function TvCaseView() {
  const { id } = useParams<{ id: string }>();
  const ctx = useSgContext("tv");
  const [c, setC] = useState<TvCase | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [followups, setFollowups] = useState<Followup[]>([]);
  const [custody, setCustody] = useState<Custody[]>([]);
  const [audit, setAudit] = useState<FvAuditEntry[]>([]);
  const [dups, setDups] = useState<{ id: string; code: string; received_at: string }[]>([]);
  const att = useAttachments({ tvCaseId: id });
  const load = useCallback(async () => {
    if (!id || !ctx.isMember) return;
    const s = createClient();
    const [cr, tr, rr, fr, cu, lr, dr] = await Promise.all([
      s.from("tv_cases").select("*").eq("id", id).maybeSingle(),
      s.from("tv_tasks").select("*").eq("case_id", id).order("created_at"),
      s.from("tv_reports").select("*").eq("case_id", id).order("sent_at"),
      s.from("tv_followups").select("*").eq("case_id", id).order("contact_at"),
      s.from("tv_custody").select("*").eq("case_id", id).order("occurred_at"),
      s.from("fv_audit_log").select("*").eq("case_id", id).order("id"),
      s.rpc("tv_possible_duplicates", { p_case: id }),
    ]);
    setC((cr.data ?? null) as TvCase | null);
    setTasks((tr.data ?? []) as Task[]);
    setReports((rr.data ?? []) as Report[]);
    setFollowups((fr.data ?? []) as Followup[]);
    setCustody((cu.data ?? []) as Custody[]);
    setAudit((lr.data ?? []) as FvAuditEntry[]);
    setDups((dr.data ?? []) as typeof dups);
    await att.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ctx.isMember]);
  useEffect(() => {
     
    load();
  }, [load]);
  const { run } = useRun(load);

  if (ctx.loading) return <Loading />;
  if (!ctx.isMember) return <div className="space-y-6"><FvHeader system="tv" title="Expediente" /><NotAuthorized isAdmin={ctx.isAdmin} system="tv" /></div>;
  if (!c) return <Loading />;
  const closed = ["cerrado", "anulado", "canalizado"].includes(c.status);
  const people = ctx.members.filter((m) => !m.revoked_at).map((m) => ({ value: m.user_id, label: ctx.nameOf(m.user_id) }));
  const serious = ["muerte", "deterioro_grave", "amenaza_salud_publica"].includes(String(c.consequence));

  return (
    <div className="space-y-5 pb-10">
      <FvHeader system="tv" title={c.code} subtitle={`${c.device_name}${c.model ? ` · ${c.model}` : ""} · recibido ${fmtDateTime(c.received_at)}`}
        actions={<div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={c.status} labels={TV_STATUS_LABEL} />
          <Link href="/tecnovigilancia" className={buttonVariants({ variant: "ghost", size: "sm" })}><ArrowLeft /> Registro</Link>
        </div>} />

      {serious && !closed && <Notice tone="danger">Caso grave: escalado {c.escalated_at ? fmtDateTime(c.escalated_at) : "pendiente"}. No reparar ni alterar el dispositivo antes de preservar la evidencia, salvo necesidad urgente documentada.</Notice>}
      {c.status === "anulado" && <Notice tone="warn">Anulado el {fmtDateTime(c.voided_at)} por {ctx.nameOf(c.voided_by)}: {c.voided_reason}</Notice>}
      {dups.length > 0 && !closed && (
        <Notice tone="warn">Posible duplicado (misma serie, o mismo lote y modelo, ±30 días): {dups.map((d, i) => <span key={d.id}>{i > 0 && ", "}<Link className="underline" href={`/tecnovigilancia/${d.id}`}>{d.code}</Link></span>)}</Notice>
      )}

      <RecordCard defaultOpen title="01 · Recepción, dispositivo y evento (FTV-001)"
        meta={`Registrado ${fmtDateTime(c.registered_at)} por ${ctx.nameOf(c.received_by)} · plazo ${fmtDateTime(c.register_due_at)} · asignado a ${ctx.nameOf(c.assigned_to)}`}
        fields={TV_ALL_EDITABLE} record={c} editable={ctx.canEdit && !closed} nameOf={ctx.nameOf}
        onSave={(patch, reason) => run(() => fvRpc("tv_update_case", { p_case: c.id, p: patch, p_reason: reason }), "Cambios guardados")} />

      <FormSection key={`ie-${c.initial_evaluated_at}`} step="02" title="Evaluación inicial (PTV-001 §11)"
        description={`Vence ${fmtDateTime(c.initial_eval_due_at)}. No sustituye la determinación formal de reportabilidad.`}
        fields={IE_FIELDS} record={c} editable={ctx.canEdit && ["nuevo", "en_investigacion"].includes(c.status) && !c.decided_at}
        needsReason={!!c.initial_evaluated_at} nameOf={ctx.nameOf} saveLabel="Guardar evaluación inicial" reload={load}
        rpc={(patch, reason) => fvRpc("tv_save_initial_evaluation", { p_case: c.id, p: { ...patch, reason } })} />
      {c.initial_evaluated_at && (
        <Notice tone={c.ie_possibly_reportable ? "danger" : "info"}>
          {c.ie_possibly_reportable ? "Posiblemente reportable: escalado a investigación prioritaria (PTV-002)." : "La evaluación inicial no indica reportabilidad. Si es una queja sin relación con la seguridad, puede canalizarse a calidad / servicio técnico."}
        </Notice>
      )}
      {c.initial_evaluated_at && !c.ie_possibly_reportable && c.status === "en_investigacion" && !c.decided_at && ctx.canDecide && (
        <StatusAction label="Canalizar a calidad / servicio técnico" placeholder="Justificación y referencia del proceso de calidad"
          onConfirm={(note) => run(() => fvRpc("tv_channel_case", { p_case: c.id, p_reason: note }), "Caso canalizado")} />
      )}

      {c.initial_evaluated_at && c.status !== "canalizado" && (
        <FormSection key={`inv-${c.investigated_at}`} step="03" title={`Investigación y evaluación del riesgo (FTV-002)${c.investigation_version ? ` · v${c.investigation_version}` : ""}`}
          description="PTV-002 §6–§9: identificación, uso, servicio, cronología, análisis técnico, antecedentes, distribución, causalidad y riesgo."
          fields={TV_INVESTIGATION_FIELDS} record={c} editable={ctx.canEdit && !closed} needsReason={!!c.investigated_at}
          nameOf={ctx.nameOf} saveLabel="Guardar investigación" reload={load}
          rpc={(patch, reason) => fvRpc("tv_save_investigation", { p_case: c.id, p: patch, p_reason: reason || null })} />
      )}

      {c.status !== "canalizado" && <Reportability key={`r-${c.decided_at}`} c={c} ctx={ctx} reload={load} hasReports={reports.length > 0} />}
      <Reports key={`rep-${reports.length}`} c={c} ctx={ctx} reports={reports} reload={load} />

      <Section title="Custodia de evidencia (PTV-002 §7)" description="Recepción, condición, sellos, ubicación e intervenciones. Registro inmutable."
        actions={ctx.canEdit && c.status !== "anulado" ? <NewRecordPanel label="Registrar movimiento" fields={CUSTODY_FIELDS} initial={{ occurred_at: toLocalInput() }}
          onCreate={(p) => run(() => fvRpc("tv_add_custody", { p_case: c.id, p }), "Movimiento registrado")} /> : null}>
        {custody.length === 0 ? <p className="text-xs text-muted-foreground">Sin movimientos de custodia.</p> : (
          <ol className="space-y-2 text-xs">
            {custody.map((x) => (
              <li key={x.id} className="rounded-md border border-border px-3 py-2">
                <strong>{labelOf(TV_CUSTODY_EVENT, x.event)}</strong> · {fmtDateTime(x.occurred_at)} · {x.item}
                <span className="text-muted-foreground">{[x.delivered_by && `entrega ${x.delivered_by}`, x.received_by && `recibe ${x.received_by}`, x.condition, x.seals && `sellos ${x.seals}`, x.location].filter(Boolean).map((t) => ` · ${t}`).join("")}</span>
                {x.intervention && <div>Intervención: {x.intervention}</div>}
                {x.justification && <div>Justificación: {x.justification}</div>}
                <div className="text-muted-foreground">Registró {ctx.nameOf(x.created_by)}</div>
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section step="06" title="Seguimiento" description="Notificador, establecimiento, fabricante, titular y autoridad. Reevalúa cuando cambien los datos."
        actions={ctx.canEdit && !closed ? <NewRecordPanel label="Agregar seguimiento" fields={FOLLOW_FIELDS} initial={{ contact_at: toLocalInput() }}
          onCreate={(p) => run(() => fvRpc("tv_add_followup", { p_case: c.id, p }), "Seguimiento registrado")} /> : null}>
        {followups.length === 0 ? <p className="text-xs text-muted-foreground">Sin seguimientos.</p> : (
          <ol className="space-y-2 text-xs">
            {followups.map((x) => (
              <li key={x.id} className="rounded-md border border-border px-3 py-2">
                <strong>{fmtDateTime(x.contact_at)}</strong> · {labelOf(FOLLOWUP_MEDIUM, x.medium)} con {labelOf(TV_COUNTERPART, x.counterpart).toLowerCase()} · {ctx.nameOf(x.created_by)}
                {x.info_requested && <div>Solicitado: {x.info_requested}</div>}
                {x.response && <div>Respuesta: {x.response}</div>}
                {x.new_events && <div className="text-red-600">Nuevos eventos: {x.new_events}</div>}
                {x.notes && <div>{x.notes}</div>}
                {x.requires_followup && <div>Próximo: {fmtDateTime(x.next_due_at)}</div>}
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section title="Tareas" actions={ctx.canEdit && !closed ? <NewRecordPanel label="Nueva tarea" people={people}
        fields={[{ k: "title", label: "Descripción", required: true, wide: true }, { k: "kind", label: "Tipo", type: "select", options: [{ value: "investigacion", label: "Investigación" }, { value: "informacion_faltante", label: "Información faltante" }, { value: "seguimiento", label: "Seguimiento" }, { value: "otra", label: "Otra" }] }, { k: "due_at", label: "Vence", type: "datetime" }, { k: "assigned_to", label: "Responsable", type: "user" }]}
        onCreate={(p) => run(() => fvRpc("tv_add_task", { p_case: c.id, p }), "Tarea creada")} /> : null}>
        {tasks.length === 0 ? <p className="text-xs text-muted-foreground">Sin tareas.</p> : (
          <ul className="divide-y divide-border text-sm">
            {[...tasks].sort((a, b) => (a.status === "abierta" ? -1 : 1) - (b.status === "abierta" ? -1 : 1)).map((t) => {
              const overdue = t.status === "abierta" && t.due_at && new Date(t.due_at) < new Date();
              const auto = t.kind === "evaluacion_inicial" || (t.kind === "regulatoria" && c.status === "notificacion_pendiente");
              return (
                <li key={t.id} className="py-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className={cn(t.status !== "abierta" && "text-muted-foreground")}>{t.title}</p>
                      <p className="text-[11px] text-muted-foreground">{TV_TASK_KIND[t.kind] ?? t.kind} · {ctx.nameOf(t.assigned_to)}
                        {t.due_at && <span className={cn(overdue && "font-medium text-red-600")}> · vence {fmtDateTime(t.due_at)}</span>}
                        {t.completed_at && ` · ${t.status} ${fmtDateTime(t.completed_at)}: ${t.completion_note}`}</p>
                    </div>
                    {ctx.canEdit && t.status === "abierta" && !closed && !auto && (
                      <div className="flex gap-1">
                        <StatusAction label="Completar" placeholder="¿Cómo se resolvió?" onConfirm={(note) => run(() => fvRpc("tv_complete_task", { p_task: t.id, p_note: note, p_cancel: false }), "Tarea completada")} />
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title="Expediente documental">
        <AttachmentPanel accountId={ctx.accountId} target={{ tvCaseId: c.id }} kinds={ATT_KINDS} canAdd={ctx.canEdit && c.status !== "anulado"}
          items={att.items} onAdded={att.reload} nameOf={ctx.nameOf} title="Evidencias, informes y comunicaciones" />
      </Section>

      <Section title="Acciones correctivas, preventivas y de seguridad" description="PTV-002 §14. Las acciones de campo y retiros se gestionan en “Alertas, FSCA y retiros”.">
        <CapaList ctx={ctx} system="tv" link={{ tv_case_id: c.id }} sourceType="caso" title="CAPA del caso" />
      </Section>

      <Close key={`close-${c.status}-${tasks.length}-${reports.length}`} c={c} ctx={ctx} reload={load} />

      {ctx.canDecide && !closed && reports.length === 0 && (
        <StatusAction label="Anular caso" variant="destructive" placeholder="Motivo (duplicado, no corresponde al SGTV…)"
          onConfirm={(note) => run(() => fvRpc("tv_void_case", { p_case: c.id, p_reason: note, p_duplicate_of: null }), "Caso anulado")} />
      )}

      <Section title="Historial de cambios" description="Registro inmutable con autor, fecha, hora, valor anterior y justificación.">
        <ol className="space-y-1 text-xs">
          {audit.slice(-30).map((a) => (
            <li key={a.id} className="rounded border border-border px-2 py-1">
              <strong>{a.table_name.replace("tv_", "")}</strong> · {a.action === "INSERT" ? "creación" : a.action === "UPDATE" ? "modificación" : a.action}
              {a.reason && <span className="text-muted-foreground"> — {a.reason}</span>}
              <span className="float-right text-muted-foreground">{ctx.nameOf(a.actor_user_id)} · {fmtDateTime(a.created_at)}</span>
              {a.action === "UPDATE" && a.changed_fields && (
                <div className="text-muted-foreground">{a.changed_fields.filter((k) => !k.endsWith("_by") && !k.endsWith("_at")).join(", ")}</div>
              )}
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}

export default function Page() {
  return (
    <FvBrandGate>
      <TvCaseView />
    </FvBrandGate>
  );
}
