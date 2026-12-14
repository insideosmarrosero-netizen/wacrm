"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fmtDate, fvRpc, useSgContext } from "@/lib/fv/client";
import { AUDIT_STATUS, FINDING_CLASS, FINDING_STATUS, labelOf, type SgSystem } from "@/lib/fv/constants";
import { FvHeader, Loading, NotAuthorized, Notice, Section } from "@/components/fv/ui";
import { AttachmentPanel, useAttachments } from "@/components/sg/attachments";
import { CapaList } from "@/components/sg/capa";
import { NewRecordPanel, Pill, RecordCard, StatusAction, useRun } from "@/components/sg/record-card";
import type { FieldDef } from "@/components/sg/form";

interface Audit {
  id: string;
  system: SgSystem;
  code: string;
  objective: string;
  scope: string | null;
  criteria: string | null;
  auditor_name: string | null;
  planned_date: string | null;
  executed_date: string | null;
  method: string | null;
  sample: string | null;
  participants: string | null;
  documents_reviewed: string | null;
  conclusion: string | null;
  report_date: string | null;
  followup_date: string | null;
  status: string;
}

interface Finding {
  id: string;
  audit_id: string;
  classification: string;
  requirement: string;
  evidence: string;
  plan_due_at: string | null;
  status: string;
  closure_note: string | null;
  closed_by: string | null;
  closed_at: string | null;
}

const AUDIT_FIELDS: FieldDef[] = [
  { k: "objective", label: "Objetivo", type: "textarea", required: true },
  { k: "scope", label: "Alcance (procesos, período, productos, casos)", type: "textarea" },
  { k: "criteria", label: "Criterios (normativa, procedimientos, checklist ARCSA)", type: "textarea" },
  { k: "auditor_name", label: "Auditor", hint: "Competente e independiente en lo posible" },
  { k: "planned_date", label: "Fecha planificada", type: "date" },
  { k: "executed_date", label: "Fecha de ejecución", type: "date" },
  { k: "method", label: "Método", hint: "Entrevistas, revisión documental, muestreo, trazabilidad" },
  { k: "sample", label: "Muestra", type: "textarea" },
  { k: "participants", label: "Participantes" },
  { k: "documents_reviewed", label: "Documentos revisados", type: "textarea" },
  { k: "conclusion", label: "Conclusión", type: "textarea" },
  { k: "report_date", label: "Fecha del informe", type: "date" },
  { k: "followup_date", label: "Fecha de seguimiento", type: "date" },
];

const FINDING_FIELDS: FieldDef[] = [
  { k: "classification", label: "Clasificación", type: "select", options: FINDING_CLASS, required: true },
  { k: "requirement", label: "Requisito incumplido / referencia", required: true },
  { k: "evidence", label: "Evidencia objetiva", type: "textarea", required: true },
];

const AUDIT_KINDS = [
  { value: "informe_auditoria", label: "Informe de auditoría" },
  { value: "checklist", label: "Lista de verificación" },
  { value: "plan_auditoria", label: "Plan / programa de auditoría" },
  { value: "acta_direccion", label: "Acta de revisión por la dirección" },
  { value: "otro", label: "Otro" },
];

type Ctx = ReturnType<typeof useSgContext>;

function FindingRow({ f, ctx, system, reload }: { f: Finding; ctx: Ctx; system: SgSystem; reload: () => Promise<void> }) {
  const { run } = useRun(reload);
  const isNc = f.classification.startsWith("nc_");
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Pill tone={f.classification === "nc_critica" ? "danger" : isNc ? "warn" : "muted"}>{labelOf(FINDING_CLASS, f.classification)}</Pill>
        <Pill tone={f.status === "cerrado" ? "ok" : "muted"}>{labelOf(FINDING_STATUS, f.status)}</Pill>
        <span className="font-medium">{f.requirement}</span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{f.evidence}</p>
      {f.plan_due_at && f.status !== "cerrado" && <p className="text-[11px] text-muted-foreground">Plan de acción hasta {fmtDate(f.plan_due_at)}</p>}
      {f.closure_note && <p className="mt-1 text-[11px]">Cerrado por {ctx.nameOf(f.closed_by)} · {fmtDate(f.closed_at)}: {f.closure_note}</p>}
      {f.status !== "cerrado" && (
        <div className="mt-3 space-y-3">
          {isNc && <CapaList ctx={ctx} system={system} link={{ finding_id: f.id }} sourceType="hallazgo" title="CAPA del hallazgo" />}
          {ctx.canDecide && (
            <StatusAction label="Cerrar hallazgo" placeholder={isNc ? "Verificación de la CAPA y cierre" : "Tratamiento dado"}
              onConfirm={(note) => run(() => fvRpc("sg_close_finding", { p_id: f.id, p_note: note }), "Hallazgo cerrado")} />
          )}
        </div>
      )}
    </div>
  );
}

function AuditCard({ a, ctx, findings, reload }: { a: Audit; ctx: Ctx; findings: Finding[]; reload: () => Promise<void> }) {
  const att = useAttachments({ refType: "audit", refId: a.id });
  const { run } = useRun(async () => { await reload(); await att.reload(); });
  const open = !["cerrada", "cancelada"].includes(a.status);
  return (
    <RecordCard
      title={<><span className="font-mono text-xs">{a.code}</span> · {a.objective.slice(0, 90)}</>}
      badge={<Pill tone={a.status === "cerrada" ? "ok" : a.status === "cancelada" ? "muted" : "primary"}>{labelOf(AUDIT_STATUS, a.status)}</Pill>}
      meta={`Planificada ${fmtDate(a.planned_date)} · auditor ${a.auditor_name ?? "—"} · ${findings.length} hallazgo(s)`}
      fields={AUDIT_FIELDS}
      record={a as unknown as Record<string, unknown>}
      editable={ctx.canEdit && open}
      nameOf={ctx.nameOf}
      onSave={(patch, reason) => run(() => fvRpc("sg_save_audit", { p_account: ctx.accountId, p_system: a.system, p: { ...patch, id: a.id, reason } }), "Auditoría actualizada")}
    >
      <AttachmentPanel accountId={ctx.accountId} target={{ refType: "audit", refId: a.id }} kinds={AUDIT_KINDS}
        canAdd={ctx.canEdit && open} items={att.items} onAdded={att.reload} nameOf={ctx.nameOf} />
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-muted-foreground">Hallazgos</p>
          {ctx.canEdit && open && (
            <NewRecordPanel label="Registrar hallazgo" fields={FINDING_FIELDS}
              onCreate={(p) => run(() => fvRpc("sg_add_finding", { p_audit: a.id, p }), "Hallazgo registrado")} />
          )}
        </div>
        {findings.length === 0 ? <p className="text-xs text-muted-foreground">Sin hallazgos.</p>
          : findings.map((f) => <FindingRow key={`${f.id}-${f.status}`} f={f} ctx={ctx} system={a.system} reload={reload} />)}
      </div>
      {open && ctx.canDecide && (
        <div className="flex flex-wrap gap-2">
          {a.status === "planificada" && (
            <StatusAction label="Iniciar ejecución" placeholder="Nota de apertura"
              onConfirm={(note) => run(() => fvRpc("sg_set_audit_status", { p_id: a.id, p_status: "en_ejecucion", p_reason: note }), "Auditoría en ejecución")} />
          )}
          {a.status === "en_ejecucion" && (
            <StatusAction label="Emitir informe" placeholder="Resumen del informe"
              onConfirm={(note) => run(() => fvRpc("sg_set_audit_status", { p_id: a.id, p_status: "informe_emitido", p_reason: note }), "Informe emitido")} />
          )}
          {a.status === "informe_emitido" && (
            <StatusAction label="Cerrar auditoría" placeholder="Verificación del cierre"
              onConfirm={(note) => run(() => fvRpc("sg_set_audit_status", { p_id: a.id, p_status: "cerrada", p_reason: note }), "Auditoría cerrada")} />
          )}
          <StatusAction label="Cancelar" variant="destructive" placeholder="Motivo"
            onConfirm={(note) => run(() => fvRpc("sg_set_audit_status", { p_id: a.id, p_status: "cancelada", p_reason: note }), "Auditoría cancelada")} />
        </div>
      )}
    </RecordCard>
  );
}

export function AuditsModule({ system }: { system: SgSystem }) {
  const ctx = useSgContext(system);
  const [audits, setAudits] = useState<Audit[] | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const load = useCallback(async () => {
    if (!ctx.accountId || !ctx.isMember) return;
    const supabase = createClient();
    const [a, f] = await Promise.all([
      supabase.from("sg_audits").select("*").eq("account_id", ctx.accountId).eq("system", system).order("created_at", { ascending: false }),
      supabase.from("sg_findings").select("*").eq("account_id", ctx.accountId).eq("system", system).order("created_at"),
    ]);
    setAudits((a.data ?? []) as Audit[]);
    setFindings((f.data ?? []) as Finding[]);
  }, [ctx.accountId, ctx.isMember, system]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  const { run } = useRun(load);

  if (ctx.loading) return <Loading />;
  const doc = system === "fv" ? "PFV-008" : "PTV-004";
  return (
    <div className="space-y-6 pb-10">
      <FvHeader system={system} title="Auditorías internas y CAPA"
        subtitle={`${doc} · Plan → lista de verificación → hallazgos → CAPA → eficacia → cierre.`}
        actions={ctx.canEdit ? <NewRecordPanel label="Planificar auditoría" fields={AUDIT_FIELDS}
          onCreate={(p) => run(() => fvRpc("sg_save_audit", { p_account: ctx.accountId, p_system: system, p }), "Auditoría registrada")} /> : null} />
      {!ctx.isMember ? <NotAuthorized isAdmin={ctx.isAdmin} system={system} /> : audits === null ? <Loading /> : (
        <>
          {system === "fv" && <Notice tone="warn">PFV-008 es una reconstrucción de trabajo: valida las reglas contra la copia firmada cuando la recuperes.</Notice>}
          {system === "tv" && <Notice>PTV-004 §12: plan de acción inmediato para hallazgos críticos, 10 días hábiles para mayores y 20 para menores (se calculan solos).</Notice>}
          <Section title="Auditorías">
            {audits.length === 0 ? <p className="text-sm text-muted-foreground">Aún no hay auditorías.</p> : (
              <div className="space-y-2">
                {audits.map((a) => <AuditCard key={`${a.id}-${a.status}`} a={a} ctx={ctx} findings={findings.filter((f) => f.audit_id === a.id)} reload={load} />)}
              </div>
            )}
          </Section>
          <Section title="Todas las CAPA del sistema" description="Incluye las nacidas de casos, alertas y beneficio-riesgo.">
            <CapaList ctx={ctx} system={system} />
          </Section>
        </>
      )}
    </div>
  );
}
