"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Ban, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import {
  errorText,
  fmtDate,
  fmtDateTime,
  fvRpc,
  useFvContext,
  type FvAttachment,
  type FvAuditEntry,
  type FvCase,
  type FvFollowup,
  type FvOfficialReport,
  type FvTask,
} from "@/lib/fv/client";
import { FvBrandGate, FvHeader, Loading, NotAuthorized, Notice, Section, StatusBadge, fieldClass } from "@/components/fv/ui";
import { CapaList } from "@/components/sg/capa";
import {
  AttachmentsSection,
  AuditSection,
  CloseSection,
  EvaluationSection,
  FollowupSection,
  OfficialReportSection,
  ReceptionSection,
  ReportabilitySection,
  TasksSection,
  ValidationSection,
} from "@/components/fv/case-sections";

interface Dup {
  id: string;
  code: string;
  status: string;
  received_at: string;
  product_name: string | null;
  event_description: string;
}

function CaseView() {
  const { id } = useParams<{ id: string }>();
  const fv = useFvContext();
  const [c, setC] = useState<FvCase | null>(null);
  const [tasks, setTasks] = useState<FvTask[]>([]);
  const [attachments, setAttachments] = useState<FvAttachment[]>([]);
  const [reports, setReports] = useState<FvOfficialReport[]>([]);
  const [followups, setFollowups] = useState<FvFollowup[]>([]);
  const [audit, setAudit] = useState<FvAuditEntry[]>([]);
  const [dups, setDups] = useState<Dup[]>([]);
  const [openCapas, setOpenCapas] = useState(0);
  const [versions, setVersions] = useState<{ version: number; reason: string | null; created_by: string | null; created_at: string }[]>([]);
  const [brLinked, setBrLinked] = useState<{ id: string; code: string; status: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<{ reason: string; duplicate_of: string } | null>(null);

  const load = useCallback(async () => {
    if (!id || !fv.isMember) return;
    const supabase = createClient();
    const [cr, tr, ar, rr, fr, lr, dr, cp, ev, br] = await Promise.all([
      supabase.from("fv_cases").select("*").eq("id", id).maybeSingle(),
      supabase.from("fv_tasks").select("*").eq("case_id", id).order("created_at"),
      supabase.from("fv_attachments").select("*").eq("case_id", id).order("created_at"),
      supabase.from("fv_official_reports").select("*").eq("case_id", id).order("sent_at"),
      supabase.from("fv_followups").select("*").eq("case_id", id).order("contact_at"),
      supabase.from("fv_audit_log").select("*").eq("case_id", id).order("id"),
      supabase.rpc("fv_possible_duplicates", { p_case: id }),
      supabase.from("sg_capas").select("id", { count: "exact", head: true }).eq("fv_case_id", id).in("status", ["abierta", "implementada"]),
      supabase.from("fv_evaluation_versions").select("version, reason, created_by, created_at").eq("case_id", id).order("version"),
      supabase.from("fv_br_evaluations").select("id, code, status").eq("case_id", id),
    ]);
    if (cr.error || !cr.data) {
      setError(cr.error?.message ?? "Caso no encontrado");
      return;
    }
    setC(cr.data as FvCase);
    setTasks((tr.data ?? []) as FvTask[]);
    setAttachments((ar.data ?? []) as FvAttachment[]);
    setReports((rr.data ?? []) as FvOfficialReport[]);
    setFollowups((fr.data ?? []) as FvFollowup[]);
    setAudit((lr.data ?? []) as FvAuditEntry[]);
    setDups((dr.data ?? []) as Dup[]);
    setOpenCapas(cp.count ?? 0);
    setVersions((ev.data ?? []) as typeof versions);
    setBrLinked((br.data ?? []) as typeof brLinked);
    setError(null);
  }, [id, fv.isMember]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (fv.loading) return <Loading />;
  if (!fv.isMember) return <div className="space-y-6"><FvHeader title="Expediente" /><NotAuthorized isAdmin={fv.isAdmin} /></div>;
  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!c) return <Loading />;

  const props = { c, fv, reload: load };
  const overdueReg = new Date(c.registered_at) > new Date(c.register_due_at);

  const voidCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voiding) return;
    try {
      await fvRpc("fv_void_case", { p_case: c.id, p_reason: voiding.reason, p_duplicate_of: voiding.duplicate_of || null });
      toast.success("Caso anulado");
      setVoiding(null);
      await load();
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  return (
    <div className="space-y-5 pb-10">
      <FvHeader
        title={c.code}
        subtitle={`${c.product_name || c.active_ingredient || ""} · recibido ${fmtDateTime(c.received_at)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={c.status} />
            <Link href="/farmacovigilancia" className={buttonVariants({ variant: "ghost", size: "sm" })}>
              <ArrowLeft /> Registro
            </Link>
            <Link href={`/farmacovigilancia/${c.id}/imprimir`} target="_blank" className={buttonVariants({ variant: "outline", size: "sm" })}>
              <Printer /> FFV-001
            </Link>
            {fv.canDecide && !["cerrado", "anulado"].includes(c.status) && reports.length === 0 && !voiding && (
              <Button size="sm" variant="destructive" onClick={() => setVoiding({ reason: "", duplicate_of: "" })}>
                <Ban /> Anular
              </Button>
            )}
          </div>
        }
      />

      {c.status === "anulado" && (
        <Notice tone="warn">
          Caso anulado el {fmtDateTime(c.voided_at)} por {fv.nameOf(c.voided_by)}: {c.voided_reason}
          {c.duplicate_of && <> · duplicado de <Link className="underline" href={`/farmacovigilancia/${c.duplicate_of}`}>otro caso</Link></>}
        </Notice>
      )}

      {voiding && (
        <form onSubmit={voidCase} className="flex flex-wrap items-end gap-2 rounded-xl border border-red-500/40 bg-red-500/5 p-4">
          <div className="min-w-64 flex-1">
            <p className="mb-1 text-xs font-medium">Motivo de la anulación (no se borra: queda en el registro)</p>
            <Input required className="h-9" value={voiding.reason} onChange={(e) => setVoiding({ ...voiding, reason: e.target.value })} />
          </div>
          <select className={`${fieldClass} w-56`} value={voiding.duplicate_of} onChange={(e) => setVoiding({ ...voiding, duplicate_of: e.target.value })}>
            <option value="">No es duplicado</option>
            {dups.map((d) => <option key={d.id} value={d.id}>Duplicado de {d.code}</option>)}
          </select>
          <Button type="submit" size="sm" variant="destructive">Confirmar anulación</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setVoiding(null)}>Cancelar</Button>
        </form>
      )}

      {dups.length > 0 && c.status !== "anulado" && (
        <Notice tone="warn">
          Posible duplicado (mismo medicamento y paciente en ±30 días):{" "}
          {dups.map((d, i) => (
            <span key={d.id}>
              {i > 0 && ", "}
              <Link className="font-medium underline" href={`/farmacovigilancia/${d.id}`}>{d.code}</Link> ({fmtDate(d.received_at)})
            </span>
          ))}
          . Revisa antes de continuar.
        </Notice>
      )}
      {c.needs_immediate_action && !["cerrado", "anulado"].includes(c.status) && (
        <Notice tone="danger">Marcado para actuación inmediata en la recepción.</Notice>
      )}
      {overdueReg && <Notice tone="warn">El registro se hizo fuera del plazo de 1 día hábil del PFV-001.</Notice>}

      <ReceptionSection {...props} />
      <ValidationSection key={`v-${c.validated_at}`} {...props} />
      <EvaluationSection {...props} />
      <ReportabilitySection key={`r-${c.decided_at}`} {...props} hasReports={reports.length > 0} />
      <OfficialReportSection {...props} reports={reports} attachments={attachments} />
      <FollowupSection {...props} followups={followups} />
      <TasksSection {...props} tasks={tasks} />
      <AttachmentsSection {...props} attachments={attachments} />
      {c.benefit_risk && c.benefit_risk !== "sin_cambio" && (
        <Notice tone="warn">
          La evaluación marcó beneficio-riesgo “{c.benefit_risk.replace("_", " ")}”.{" "}
          {brLinked.length ? (
            <>Evaluación PFV-007: {brLinked.map((b) => <Link key={b.id} className="font-medium underline" href="/farmacovigilancia/beneficio-riesgo">{b.code} ({b.status})</Link>)}</>
          ) : fv.canEdit ? (
            <Link className="font-medium underline" href={`/farmacovigilancia/beneficio-riesgo?caso=${c.id}`}>Abrir evaluación FFV-008</Link>
          ) : null}
        </Notice>
      )}
      <Section title="CAPA del caso" description="Acciones correctivas y preventivas derivadas del caso. El caso no se cierra con CAPA sin eficacia verificada.">
        <CapaList ctx={fv} system="fv" link={{ fv_case_id: c.id }} sourceType="caso" title="CAPA vinculadas" />
      </Section>
      {versions.length > 0 && (
        <Section title="Versiones de la evaluación" description="Cada versión queda guardada y no se sobrescribe (PFV-002 §7).">
          <ul className="space-y-1 text-xs">
            {versions.map((v) => (
              <li key={v.version}>v{v.version} · {fmtDateTime(v.created_at)} · {fv.nameOf(v.created_by)} — {v.reason}</li>
            ))}
          </ul>
        </Section>
      )}
      <CloseSection {...props} tasks={tasks} reports={reports} openCapas={openCapas} />
      <AuditSection audit={audit} fv={fv} />
    </div>
  );
}

export default function Page() {
  return (
    <FvBrandGate>
      <CaseView />
    </FvBrandGate>
  );
}
