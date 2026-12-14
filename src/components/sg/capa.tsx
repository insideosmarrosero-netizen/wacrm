"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fmtDate, fvRpc, type useSgContext } from "@/lib/fv/client";
import { CAPA_SOURCE, CAPA_STATUS, labelOf, type SgSystem } from "@/lib/fv/constants";
import { Notice } from "@/components/fv/ui";
import { AttachmentPanel, useAttachments } from "@/components/sg/attachments";
import { NewRecordPanel, Pill, RecordCard, StatusAction, useRun } from "@/components/sg/record-card";
import type { FieldDef } from "@/components/sg/form";

type Ctx = ReturnType<typeof useSgContext>;

export interface Capa {
  id: string;
  system: SgSystem;
  code: string;
  source_type: string;
  finding_id: string | null;
  fv_case_id: string | null;
  tv_case_id: string | null;
  br_id: string | null;
  alert_id: string | null;
  description: string;
  correction: string | null;
  root_cause: string | null;
  corrective_action: string | null;
  preventive_action: string | null;
  responsible_user: string | null;
  due_date: string | null;
  effectiveness_criteria: string | null;
  implementation_note: string | null;
  implemented_at: string | null;
  effectiveness_result: string | null;
  effectiveness_verified_by: string | null;
  effectiveness_verified_at: string | null;
  status: string;
  cancel_reason: string | null;
  created_at: string;
}

export const CAPA_FIELDS: FieldDef[] = [
  { k: "description", label: "Problema / descripción", type: "textarea", required: true },
  { k: "correction", label: "Corrección inmediata", type: "textarea" },
  { k: "root_cause", label: "Causa raíz", type: "textarea", hint: "Evita atribuirlo solo a “error humano” (PTV-004 §11)" },
  { k: "corrective_action", label: "Acción correctiva", type: "textarea" },
  { k: "preventive_action", label: "Acción preventiva (si aplica)", type: "textarea" },
  { k: "responsible_user", label: "Responsable", type: "user" },
  { k: "due_date", label: "Plazo", type: "date" },
  { k: "effectiveness_criteria", label: "Criterio de eficacia", type: "textarea" },
];

const CAPA_KINDS = [
  { value: "evidencia_capa", label: "Evidencia de implementación" },
  { value: "evidencia_eficacia", label: "Evidencia de eficacia" },
  { value: "otro", label: "Otro" },
];

const TONE: Record<string, "warn" | "primary" | "ok" | "muted"> = {
  abierta: "warn",
  implementada: "primary",
  cerrada: "ok",
  cancelada: "muted",
};

function CapaCard({ capa, ctx, reload }: { capa: Capa; ctx: Ctx; reload: () => Promise<void> }) {
  const att = useAttachments({ refType: "capa", refId: capa.id });
  const { run } = useRun(async () => { await reload(); await att.reload(); });
  const people = ctx.people.map((p) => ({ value: p.user_id, label: p.full_name?.trim() || p.email }));
  const open = capa.status === "abierta" || capa.status === "implementada";
  const overdue = open && capa.due_date && new Date(`${capa.due_date}T23:59:00-05:00`) < new Date();
  return (
    <RecordCard
      title={<><span className="font-mono text-xs">{capa.code}</span> · {capa.description.slice(0, 90)}</>}
      badge={<><Pill tone={TONE[capa.status]}>{labelOf(CAPA_STATUS, capa.status)}</Pill>{overdue && <Pill tone="danger">Vencida</Pill>}</>}
      meta={`${labelOf(CAPA_SOURCE, capa.source_type)} · responsable ${ctx.nameOf(capa.responsible_user)} · plazo ${fmtDate(capa.due_date)}`}
      fields={CAPA_FIELDS}
      record={capa as unknown as Record<string, unknown>}
      editable={ctx.canEdit && open}
      people={people}
      nameOf={ctx.nameOf}
      onSave={(patch, reason) => run(() => fvRpc("sg_save_capa", { p_account: ctx.accountId, p_system: capa.system, p: { ...patch, id: capa.id, reason } }), "CAPA actualizada")}
    >
      {capa.implementation_note && <p className="text-xs"><strong>Implementación:</strong> {capa.implementation_note}</p>}
      {capa.effectiveness_result && (
        <p className="text-xs"><strong>Eficacia verificada</strong> por {ctx.nameOf(capa.effectiveness_verified_by)}: {capa.effectiveness_result}</p>
      )}
      {capa.cancel_reason && <p className="text-xs"><strong>Cancelada:</strong> {capa.cancel_reason}</p>}
      <AttachmentPanel accountId={ctx.accountId} target={{ refType: "capa", refId: capa.id }} kinds={CAPA_KINDS}
        canAdd={ctx.canEdit && open} items={att.items} onAdded={att.reload} nameOf={ctx.nameOf} />
      {open && (
        <div className="flex flex-wrap gap-2">
          {capa.status === "abierta" && ctx.canEdit && (
            <StatusAction label="Marcar implementada" placeholder="¿Qué se implementó?"
              onConfirm={(note) => run(() => fvRpc("sg_set_capa_status", { p_id: capa.id, p_status: "implementada", p_note: note }), "CAPA implementada")} />
          )}
          {capa.status === "implementada" && ctx.canDecide && (
            <StatusAction label="Verificar eficacia y cerrar" placeholder="Resultado de la verificación de eficacia"
              onConfirm={(note) => run(() => fvRpc("sg_set_capa_status", { p_id: capa.id, p_status: "cerrada", p_note: note }), "CAPA cerrada")} />
          )}
          {ctx.canDecide && (
            <StatusAction label="Cancelar" variant="destructive" placeholder="Motivo de la cancelación"
              onConfirm={(note) => run(() => fvRpc("sg_set_capa_status", { p_id: capa.id, p_status: "cancelada", p_note: note }), "CAPA cancelada")} />
          )}
        </div>
      )}
    </RecordCard>
  );
}

/**
 * CAPA del sistema, opcionalmente filtradas por el registro de origen.
 * `link` fija el vínculo al crear (p. ej. { fv_case_id }).
 */
export function CapaList({
  ctx,
  system,
  link,
  sourceType,
  title = "Acciones correctivas y preventivas (CAPA)",
}: {
  ctx: Ctx;
  system: SgSystem;
  link?: Partial<Record<"finding_id" | "fv_case_id" | "tv_case_id" | "br_id" | "alert_id", string>>;
  sourceType?: string;
  title?: string;
}) {
  const [items, setItems] = useState<Capa[] | null>(null);
  const linkKey = JSON.stringify(link ?? {});
  const load = useCallback(async () => {
    if (!ctx.accountId) return;
    let q = createClient().from("sg_capas").select("*").eq("account_id", ctx.accountId).eq("system", system);
    for (const [k, v] of Object.entries(JSON.parse(linkKey) as Record<string, string>)) q = q.eq(k, v);
    const { data } = await q.order("created_at", { ascending: false });
    setItems((data ?? []) as Capa[]);
  }, [ctx.accountId, system, linkKey]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  const { run } = useRun(load);
  const people = ctx.people.map((p) => ({ value: p.user_id, label: p.full_name?.trim() || p.email }));
  const createFields: FieldDef[] = sourceType
    ? CAPA_FIELDS
    : [{ k: "source_type", label: "Origen", type: "select", options: CAPA_SOURCE, required: true }, ...CAPA_FIELDS];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">{title}</p>
        {ctx.canEdit && (
          <NewRecordPanel
            label="Nueva CAPA"
            fields={createFields}
            people={people}
            onCreate={(p) => run(() => fvRpc("sg_save_capa", {
              p_account: ctx.accountId, p_system: system,
              p: { ...p, ...(link ?? {}), ...(sourceType ? { source_type: sourceType } : {}) },
            }), "CAPA registrada")}
          />
        )}
      </div>
      <Notice>Una CAPA se cierra solo con evidencia de implementación y evidencia de eficacia adjuntas.</Notice>
      {items === null ? null : items.length === 0 ? (
        <p className="text-xs text-muted-foreground">Sin CAPA registradas.</p>
      ) : (
        <div className="space-y-2">{items.map((c) => <CapaCard key={`${c.id}-${c.status}`} capa={c} ctx={ctx} reload={load} />)}</div>
      )}
    </div>
  );
}
