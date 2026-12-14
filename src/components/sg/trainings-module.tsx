"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fmtDate, fvRpc, useSgContext } from "@/lib/fv/client";
import { TRAINING_KIND, TRAINING_MODALITY, TRAINING_STATUS, labelOf, type SgSystem } from "@/lib/fv/constants";
import { Field, FvHeader, Loading, NotAuthorized, Notice, Section, fieldClass } from "@/components/fv/ui";
import { AttachmentPanel, useAttachments } from "@/components/sg/attachments";
import { NewRecordPanel, Pill, RecordCard, StatusAction, useRun } from "@/components/sg/record-card";
import type { FieldDef } from "@/components/sg/form";

interface Training {
  id: string;
  system: SgSystem;
  kind: string;
  cycle_year: number;
  topic: string;
  objective: string | null;
  audience: string | null;
  modality: string | null;
  instructor: string | null;
  planned_date: string | null;
  duration_hours: number | null;
  evaluation_method: string | null;
  status: string;
  executed_date: string | null;
  effectiveness: string | null;
  notes: string | null;
}

interface Attendance {
  id: string;
  training_id: string;
  user_id: string | null;
  person_name: string;
  role_area: string | null;
  attended: boolean;
  evaluation_result: string | null;
  passed: boolean | null;
  needs_reinforcement: boolean;
  notes: string | null;
}

const TRAINING_FIELDS: FieldDef[] = [
  { k: "kind", label: "Tipo", type: "select", options: TRAINING_KIND },
  { k: "cycle_year", label: "Ciclo (año)", type: "number", required: true },
  { k: "topic", label: "Tema", required: true, wide: true },
  { k: "objective", label: "Objetivo / resultado esperado", type: "textarea" },
  { k: "audience", label: "Participantes (cargos o personas)" },
  { k: "modality", label: "Modalidad", type: "select", options: TRAINING_MODALITY },
  { k: "instructor", label: "Instructor / responsable" },
  { k: "planned_date", label: "Fecha planificada", type: "date" },
  { k: "duration_hours", label: "Duración (horas)", type: "number" },
  { k: "evaluation_method", label: "Método de evaluación", hint: "Cuestionario, caso, simulación, entrevista, observación" },
  { k: "effectiveness", label: "Evaluación de eficacia", type: "textarea" },
  { k: "notes", label: "Notas", type: "textarea" },
];

const ATT_FIELDS: FieldDef[] = [
  { k: "user_id", label: "Colaborador de la cuenta", type: "user" },
  { k: "person_name", label: "…o nombre (externo)" },
  { k: "role_area", label: "Cargo / área" },
  { k: "attended", label: "¿Asistió?", type: "bool" },
  { k: "evaluation_result", label: "Resultado de la evaluación" },
  { k: "passed", label: "¿Aprobó?", type: "bool" },
  { k: "needs_reinforcement", label: "¿Requiere refuerzo?", type: "bool" },
];

const KINDS = [
  { value: "asistencia", label: "Registro de asistencia firmado" },
  { value: "certificado", label: "Certificado" },
  { value: "material", label: "Material" },
  { value: "evaluacion", label: "Evaluación" },
  { value: "otro", label: "Otro" },
];

type Ctx = ReturnType<typeof useSgContext>;

function TrainingCard({ t, ctx, attendance, reload }: { t: Training; ctx: Ctx; attendance: Attendance[]; reload: () => Promise<void> }) {
  const att = useAttachments({ refType: "training", refId: t.id });
  const { run } = useRun(async () => { await reload(); await att.reload(); });
  const [exec, setExec] = useState("");
  const people = ctx.people.map((p) => ({ value: p.user_id, label: p.full_name?.trim() || p.email }));
  return (
    <RecordCard
      title={t.topic}
      badge={<><Pill tone={t.status === "ejecutada" ? "ok" : t.status === "cancelada" ? "muted" : "primary"}>{labelOf(TRAINING_STATUS, t.status)}</Pill><Pill>{labelOf(TRAINING_KIND, t.kind)}</Pill></>}
      meta={`${t.cycle_year} · ${t.status === "ejecutada" ? `ejecutada ${fmtDate(t.executed_date)}` : `planificada ${fmtDate(t.planned_date)}`} · ${attendance.filter((a) => a.attended).length} asistente(s)`}
      fields={TRAINING_FIELDS}
      record={t as unknown as Record<string, unknown>}
      editable={ctx.canEdit && t.status !== "cancelada"}
      nameOf={ctx.nameOf}
      onSave={(patch, reason) => run(() => fvRpc("sg_save_training", { p_account: ctx.accountId, p_system: t.system, p: { ...patch, id: t.id, reason } }), "Capacitación actualizada")}
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-muted-foreground">Asistencia y evaluación</p>
          {ctx.canEdit && t.status !== "cancelada" && (
            <NewRecordPanel label="Agregar participante" fields={ATT_FIELDS} people={people} initial={{ attended: true }}
              onCreate={(p) => run(() => fvRpc("sg_add_attendance", { p_training: t.id, p }), "Participante registrado")} />
          )}
        </div>
        {attendance.length === 0 ? <p className="text-xs text-muted-foreground">Sin participantes registrados.</p> : (
          <table className="w-full text-xs">
            <thead className="text-left text-muted-foreground"><tr><th className="py-1">Nombre</th><th>Cargo</th><th>Asistió</th><th>Evaluación</th><th>Refuerzo</th></tr></thead>
            <tbody className="divide-y divide-border">
              {attendance.map((a) => (
                <tr key={a.id}>
                  <td className="py-1">{a.person_name}</td><td>{a.role_area ?? "—"}</td><td>{a.attended ? "Sí" : "No"}</td>
                  <td>{a.evaluation_result ?? "—"}{a.passed != null && ` (${a.passed ? "aprobó" : "no aprobó"})`}</td>
                  <td>{a.needs_reinforcement ? "Sí" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <AttachmentPanel accountId={ctx.accountId} target={{ refType: "training", refId: t.id }} kinds={KINDS}
        canAdd={ctx.canEdit && t.status !== "cancelada"} items={att.items} onAdded={att.reload} nameOf={ctx.nameOf} />
      {t.status === "planificada" && ctx.canDecide && (
        <div className="flex flex-wrap gap-2">
          <StatusAction label="Marcar ejecutada" placeholder="Evaluación de eficacia (resultado)"
            extra={<Field label="Fecha de ejecución"><input type="date" required className={fieldClass} value={exec} onChange={(e) => setExec(e.target.value)} /></Field>}
            onConfirm={(note) => run(() => fvRpc("sg_set_training_status", { p_id: t.id, p: { status: "ejecutada", executed_date: exec, effectiveness: note, reason: "Capacitación ejecutada" } }), "Capacitación ejecutada")} />
          <StatusAction label="Cancelar" variant="destructive" placeholder="Motivo"
            onConfirm={(note) => run(() => fvRpc("sg_set_training_status", { p_id: t.id, p: { status: "cancelada", reason: note } }), "Capacitación cancelada")} />
        </div>
      )}
    </RecordCard>
  );
}

export function TrainingsModule({ system }: { system: SgSystem }) {
  const ctx = useSgContext(system);
  const [items, setItems] = useState<Training[] | null>(null);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [year, setYear] = useState(new Date().getFullYear());
  const load = useCallback(async () => {
    if (!ctx.accountId || !ctx.isMember) return;
    const supabase = createClient();
    const [t, a] = await Promise.all([
      supabase.from("sg_trainings").select("*").eq("account_id", ctx.accountId).eq("system", system).order("planned_date"),
      supabase.from("sg_training_attendance").select("*").eq("account_id", ctx.accountId).eq("system", system).order("created_at"),
    ]);
    setItems((t.data ?? []) as Training[]);
    setAttendance((a.data ?? []) as Attendance[]);
  }, [ctx.accountId, ctx.isMember, system]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  const { run } = useRun(load);
  const ofYear = useMemo(() => (items ?? []).filter((t) => t.cycle_year === year), [items, year]);
  const executed = ofYear.filter((t) => t.status === "ejecutada" && t.kind !== "induccion").length;
  const planned = ofYear.filter((t) => t.status !== "cancelada" && t.kind !== "induccion").length;
  const reinforcement = attendance.filter((a) => a.needs_reinforcement).length;

  if (ctx.loading) return <Loading />;
  const doc = system === "fv" ? "PFV-009" : "PTV-005";
  return (
    <div className="space-y-6 pb-10">
      <FvHeader system={system} title="Capacitación e inducción"
        subtitle={`${doc} · Cronograma, inducción, asistencia, evaluación de eficacia y refuerzos.`}
        actions={ctx.canEdit ? <NewRecordPanel label="Planificar actividad" fields={TRAINING_FIELDS} initial={{ cycle_year: String(year), kind: "capacitacion" }}
          onCreate={(p) => run(() => fvRpc("sg_save_training", { p_account: ctx.accountId, p_system: system, p }), "Actividad registrada")} /> : null} />
      {!ctx.isMember ? <NotAuthorized isAdmin={ctx.isAdmin} system={system} /> : items === null ? <Loading /> : (
        <>
          {system === "fv" && year === 2026 && (
            <Notice tone={planned >= 2 ? "info" : "warn"}>
              Subsanación ARCSA: el cronograma 2026 debe incluir al menos dos temas de Farmacovigilancia. Hay {planned} planificado(s), {executed} ejecutado(s).
            </Notice>
          )}
          {system === "tv" && <Notice>PTV-005 §8: la inducción se da antes de que el colaborador actúe solo; si no es posible el primer día, se completa dentro de 5 días hábiles.</Notice>}
          <div className="flex flex-wrap items-center gap-3">
            <select className={`${fieldClass} w-28`} value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[year - 1, year, year + 1].map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <span className="text-xs text-muted-foreground">
              {executed}/{planned} actividades ejecutadas · {ofYear.filter((t) => t.kind === "induccion").length} inducción(es) · {reinforcement} persona(s) requieren refuerzo
            </span>
          </div>
          <Section title={`Cronograma ${year}`}>
            {ofYear.length === 0 ? <p className="text-sm text-muted-foreground">Sin actividades en este ciclo.</p> : (
              <div className="space-y-2">
                {ofYear.map((t) => <TrainingCard key={`${t.id}-${t.status}`} t={t} ctx={ctx} attendance={attendance.filter((a) => a.training_id === t.id)} reload={load} />)}
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
