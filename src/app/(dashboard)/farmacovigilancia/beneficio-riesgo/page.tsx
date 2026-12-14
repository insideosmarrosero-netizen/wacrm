"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fmtDate, fmtDateTime, fvRpc, useFvContext } from "@/lib/fv/client";
import { BR_CLASSIFICATION, BR_ORIGIN, BR_STATUS, labelOf } from "@/lib/fv/constants";
import { Field, FvBrandGate, FvHeader, Loading, NotAuthorized, Notice, Section, fieldClass } from "@/components/fv/ui";
import { AttachmentPanel, useAttachments } from "@/components/sg/attachments";
import { CapaList } from "@/components/sg/capa";
import { NewRecordPanel, Pill, RecordCard, StatusAction, useRun } from "@/components/sg/record-card";
import type { FieldDef } from "@/components/sg/form";
import { Input } from "@/components/ui/input";

interface Br {
  id: string;
  code: string;
  product_id: string | null;
  product_text: string | null;
  case_id: string | null;
  origin: string;
  reason: string;
  classification: string | null;
  conclusion: string | null;
  communication_required: boolean;
  communication_channel: string | null;
  communicated_at: string | null;
  communication_reference: string | null;
  status: string;
  evaluated_by: string | null;
  evaluated_at: string | null;
  closed_by: string | null;
  closed_at: string | null;
  closure_note: string | null;
  created_at: string;
  [k: string]: unknown;
}

const FIELDS: FieldDef[] = [
  { k: "origin", label: "Origen", type: "select", options: BR_ORIGIN, required: true },
  { k: "product_text", label: "Producto" },
  { k: "reason", label: "Motivo", type: "textarea", required: true },
  { k: "source", label: "Fuente" },
  { k: "risk_identified", label: "Riesgo identificado", type: "textarea" },
  { k: "evidence_summary", label: "Evidencia", type: "textarea" },
  { k: "frequency_severity", label: "Frecuencia / gravedad (si se conoce)" },
  { k: "expected_benefit", label: "Beneficio esperado", type: "textarea" },
  { k: "affected_population", label: "Población afectada" },
  { k: "existing_measures", label: "Medidas existentes", type: "textarea" },
  { k: "potential_impact", label: "Impacto potencial", type: "textarea" },
  { k: "classification", label: "Clasificación interna", type: "select", options: BR_CLASSIFICATION },
  { k: "conclusion", label: "Conclusión", type: "textarea" },
  { k: "communication_required", label: "¿Requiere comunicación a ARCSA?", type: "bool" },
  { k: "actions", label: "Acciones / medidas", type: "textarea" },
];

const KINDS = [
  { value: "ffv_008", label: "FFV-008 firmado" },
  { value: "evidencia_comunicacion", label: "Evidencia de comunicación a ARCSA" },
  { value: "evidencia", label: "Evidencia" },
  { value: "otro", label: "Otro" },
];

type Ctx = ReturnType<typeof useFvContext>;

function BrCard({ b, ctx, reload, defaultOpen }: { b: Br; ctx: Ctx; reload: () => Promise<void>; defaultOpen: boolean }) {
  const att = useAttachments({ refType: "br", refId: b.id });
  const { run } = useRun(async () => { await reload(); await att.reload(); });
  const [channel, setChannel] = useState("");
  const [at, setAt] = useState("");
  const open = b.status !== "cerrada";
  const urgent = b.classification === "comunicacion_inmediata" || b.classification === "cambio_relevante";
  return (
    <RecordCard
      defaultOpen={defaultOpen}
      title={<><span className="font-mono text-xs">{b.code}</span> · {b.reason.slice(0, 90)}</>}
      badge={<><Pill tone={b.status === "cerrada" ? "ok" : urgent ? "danger" : "primary"}>{labelOf(BR_STATUS, b.status)}</Pill>
        {b.classification && <Pill tone={urgent ? "danger" : "muted"}>{labelOf(BR_CLASSIFICATION, b.classification)}</Pill>}</>}
      meta={<>{labelOf(BR_ORIGIN, b.origin)} · {fmtDate(b.created_at)}{b.case_id && <> · <Link className="underline" href={`/farmacovigilancia/${b.case_id}`}>caso vinculado</Link></>}</>}
      fields={FIELDS}
      record={b}
      editable={ctx.canEdit && open}
      nameOf={ctx.nameOf}
      onSave={(patch, reason) => run(() => fvRpc("fv_save_br", { p_account: ctx.accountId, p: { ...patch, id: b.id, reason } }), "Evaluación actualizada")}
    >
      {urgent && open && <Notice tone="danger">Cambio relevante: escalar de inmediato al Responsable FV y comunicar a ARCSA por el mecanismo vigente (PFV-007 §6).</Notice>}
      {b.communicated_at && <p className="text-xs">Comunicado a ARCSA por {b.communication_channel} el {fmtDateTime(b.communicated_at)}{b.communication_reference && ` · ref. ${b.communication_reference}`}</p>}
      {b.closure_note && <p className="text-xs">Cerrada por {ctx.nameOf(b.closed_by)} · {fmtDate(b.closed_at)}: {b.closure_note}</p>}
      <AttachmentPanel accountId={ctx.accountId} target={{ refType: "br", refId: b.id }} kinds={KINDS}
        canAdd={ctx.canEdit && open} items={att.items} onAdded={att.reload} nameOf={ctx.nameOf} />
      <CapaList ctx={ctx} system="fv" link={{ br_id: b.id }} sourceType="beneficio_riesgo" title="Medidas de minimización / CAPA" />
      {open && ctx.canDecide && (
        <div className="flex flex-wrap gap-2">
          {b.communication_required && !b.communicated_at && b.status !== "abierta" && (
            <StatusAction label="Registrar comunicación a ARCSA" placeholder="Referencia / número de trámite"
              extra={<>
                <Field label="Canal"><Input required className="h-9" value={channel} onChange={(e) => setChannel(e.target.value)} /></Field>
                <Field label="Fecha y hora"><input type="datetime-local" required className={fieldClass} value={at} onChange={(e) => setAt(e.target.value)} /></Field>
              </>}
              onConfirm={(note) => run(() => fvRpc("fv_register_br_communication", { p_id: b.id, p: { communication_channel: channel, communicated_at: new Date(`${at}:00-05:00`).toISOString(), communication_reference: note } }), "Comunicación registrada")} />
          )}
          {b.status !== "abierta" && (
            <StatusAction label="Cerrar evaluación" placeholder="Verificación de las medidas implementadas"
              onConfirm={(note) => run(() => fvRpc("fv_close_br", { p_id: b.id, p_note: note }), "Evaluación cerrada")} />
          )}
        </div>
      )}
    </RecordCard>
  );
}

function BrPage() {
  const ctx = useFvContext();
  const params = useSearchParams();
  const fromCase = params.get("caso");
  const [items, setItems] = useState<Br[] | null>(null);
  const load = useCallback(async () => {
    if (!ctx.accountId || !ctx.isMember) return;
    const { data } = await createClient().from("fv_br_evaluations").select("*").eq("account_id", ctx.accountId).order("created_at", { ascending: false });
    setItems((data ?? []) as Br[]);
  }, [ctx.accountId, ctx.isMember]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  const { run } = useRun(load);

  if (ctx.loading) return <Loading />;
  return (
    <div className="space-y-6 pb-10">
      <FvHeader title="Beneficio-riesgo" subtitle="PFV-007 · FFV-008: evaluación, clasificación, comunicación a ARCSA y medidas."
        actions={ctx.canEdit ? <NewRecordPanel label="Nueva evaluación (FFV-008)" fields={FIELDS}
          initial={fromCase ? { origin: "caso_individual" } : undefined}
          onCreate={(p) => run(() => fvRpc("fv_save_br", { p_account: ctx.accountId, p: { ...p, ...(fromCase ? { case_id: fromCase } : {}) } }), "Evaluación registrada")} /> : null} />
      {!ctx.isMember ? <NotAuthorized isAdmin={ctx.isAdmin} /> : items === null ? <Loading /> : (
        <>
          <Notice tone="warn">PFV-007 es una reconstrucción de trabajo. Una evaluación permanece abierta hasta concluir el análisis, ejecutar acciones y comunicar cuando aplique.</Notice>
          {fromCase && <Notice>Creando la evaluación desde un caso: quedará vinculada y cerrará la tarea de beneficio-riesgo del caso.</Notice>}
          <Section title="Evaluaciones">
            {items.length === 0 ? <p className="text-sm text-muted-foreground">Sin evaluaciones.</p> : (
              <div className="space-y-2">{items.map((b) => <BrCard key={`${b.id}-${b.status}`} b={b} ctx={ctx} reload={load} defaultOpen={items.length === 1} />)}</div>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <FvBrandGate>
      <Suspense fallback={<Loading />}>
        <BrPage />
      </Suspense>
    </FvBrandGate>
  );
}
