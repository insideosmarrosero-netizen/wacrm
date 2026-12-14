"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { fmtDate, fmtDateTime, fvRpc, useSgContext } from "@/lib/fv/client";
import {
  ALERT_ACTION,
  ALERT_APPLICABILITY,
  ALERT_SOURCE,
  ALERT_STATUS,
  PRIORITY,
  UNIT_STATUS,
  labelOf,
} from "@/lib/fv/constants";
import { Field, FvBrandGate, FvHeader, Loading, NativeSelect, NotAuthorized, Notice, Section, fieldClass } from "@/components/fv/ui";
import { AttachmentPanel, useAttachments } from "@/components/sg/attachments";
import { CapaList } from "@/components/sg/capa";
import { NewRecordPanel, Pill, RecordCard, StatusAction, useRun } from "@/components/sg/record-card";
import type { FieldDef } from "@/components/sg/form";

interface Alert {
  id: string;
  code: string;
  source: string;
  title: string;
  received_at: string;
  action_type: string;
  authenticity_verified: boolean | null;
  applicability: string;
  priority: string | null;
  arcsa_notification_required: boolean | null;
  arcsa_notified_at: string | null;
  arcsa_reference: string | null;
  effectiveness_result: string | null;
  closure_conclusion: string | null;
  status: string;
  closed_by: string | null;
  closed_at: string | null;
  [k: string]: unknown;
}

interface Unit {
  id: string;
  alert_id: string;
  client_name: string | null;
  location: string | null;
  model: string | null;
  lot_number: string | null;
  serial_number: string | null;
  quantity: number;
  unit_status: string;
  communicated_at: string | null;
  acknowledged_at: string | null;
  executed_at: string | null;
  note: string | null;
  [k: string]: unknown;
}

const ALERT_FIELDS: FieldDef[] = [
  { k: "source", label: "Fuente", type: "select", options: ALERT_SOURCE, required: true },
  { k: "source_reference", label: "Referencia de la fuente" },
  { k: "received_at", label: "Recibida", type: "datetime", required: true },
  { k: "title", label: "Título", required: true, wide: true },
  { k: "description", label: "Descripción", type: "textarea" },
  { k: "action_type", label: "Tipo de acción", type: "select", options: ALERT_ACTION },
  { k: "device", label: "Dispositivo" },
  { k: "manufacturer", label: "Fabricante" },
  { k: "models", label: "Modelos" },
  { k: "lots_serials", label: "Lotes / series / UDI" },
  { k: "software", label: "Software / accesorios" },
  { k: "countries", label: "Países" },
];

const EVAL_FIELDS: FieldDef[] = [
  { k: "authenticity_verified", label: "¿Autenticidad y fuente verificadas?", type: "bool", hint: "PTV-003 §7: confirmar con la fuente si es sospechosa o incompleta" },
  { k: "verification_notes", label: "Notas de verificación", type: "textarea" },
  { k: "applicability", label: "Aplicabilidad", type: "select", options: ALERT_APPLICABILITY },
  { k: "applicability_justification", label: "Justificación de aplicabilidad", type: "textarea",
    hint: "¿Relacionado con EBIA? ¿Importado, distribuido o instalado? ¿Unidades afectadas o en inventario? ¿Aplica en Ecuador?" },
  { k: "sources_consulted", label: "Fuentes consultadas", type: "textarea", hint: "Registros sanitarios, importaciones, inventario, ventas, instalaciones" },
  { k: "priority", label: "Prioridad", type: "select", options: PRIORITY },
  { k: "plan_scope", label: "Alcance (modelos, lotes, series, clientes, ubicaciones)", type: "textarea" },
  { k: "plan_immediate_measure", label: "Medida inmediata", type: "textarea", hint: "Suspensión, inmovilización, bloqueo de despacho, advertencia, inspección" },
  { k: "plan_definitive_action", label: "Acción definitiva", type: "textarea" },
  { k: "plan_communication", label: "Comunicación (ARCSA, fabricante, clientes, usuarios, interno)", type: "textarea", hint: "Usa la FSN del fabricante sin modificar su contenido técnico" },
  { k: "plan_followup", label: "Seguimiento", type: "textarea" },
  { k: "effectiveness_criteria", label: "Criterio de eficacia", type: "textarea" },
  { k: "arcsa_notification_required", label: "¿Requiere notificación a ARCSA?", type: "bool" },
];

const UNIT_FIELDS: FieldDef[] = [
  { k: "client_name", label: "Cliente" },
  { k: "location", label: "Ubicación" },
  { k: "model", label: "Modelo" },
  { k: "lot_number", label: "Lote" },
  { k: "serial_number", label: "Serie" },
  { k: "quantity", label: "Cantidad", type: "number" },
  { k: "unit_status", label: "Estado", type: "select", options: UNIT_STATUS },
  { k: "communicated_at", label: "Comunicada", type: "datetime" },
  { k: "acknowledged_at", label: "Recepción confirmada", type: "datetime" },
  { k: "note", label: "Nota (obligatoria si no se localiza)", type: "textarea" },
];

const KINDS = [
  { value: "alerta_original", label: "Alerta / comunicación original" },
  { value: "fsn", label: "FSN del fabricante" },
  { value: "evidencia_comunicacion", label: "Evidencia de comunicación a ARCSA" },
  { value: "comunicacion_clientes", label: "Comunicación a clientes" },
  { value: "orden_servicio", label: "Orden de servicio / acta" },
  { value: "conciliacion", label: "Resumen de conciliación" },
  { value: "disposicion", label: "Acta de devolución / destrucción" },
  { value: "otro", label: "Otro" },
];

type Ctx = ReturnType<typeof useSgContext>;

function Units({ a, ctx, units, reload }: { a: Alert; ctx: Ctx; units: Unit[]; reload: () => Promise<void> }) {
  const { run } = useRun(reload);
  const open = a.status === "registrada" || a.status === "en_ejecucion";
  const total = units.reduce((n, u) => n + u.quantity, 0);
  const pending = units.filter((u) => ["pendiente", "localizada", "inmovilizada"].includes(u.unit_status)).reduce((n, u) => n + u.quantity, 0);
  const contacted = units.filter((u) => u.acknowledged_at).reduce((n, u) => n + u.quantity, 0);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">
          Unidades afectadas y conciliación · {total} unidad(es) · {pending} pendiente(s) · {contacted} con recepción confirmada
        </p>
        {ctx.canEdit && open && (
          <NewRecordPanel label="Agregar unidad" fields={UNIT_FIELDS} initial={{ quantity: "1", unit_status: "pendiente" }}
            onCreate={(p) => run(() => fvRpc("tv_save_alert_unit", { p_alert: a.id, p }), "Unidad registrada")} />
        )}
      </div>
      {units.length > 0 && (
        <div className="space-y-1.5">
          {units.map((u) => (
            <RecordCard key={`${u.id}-${u.unit_status}`} title={`${u.client_name ?? "—"} · ${[u.model, u.serial_number && `S/N ${u.serial_number}`, u.lot_number && `Lote ${u.lot_number}`].filter(Boolean).join(" · ")}`}
              badge={<Pill tone={["corregida", "recuperada", "devuelta", "destruida"].includes(u.unit_status) ? "ok" : u.unit_status === "no_localizada" ? "danger" : "warn"}>{labelOf(UNIT_STATUS, u.unit_status)} × {u.quantity}</Pill>}
              meta={`${u.location ?? ""}${u.communicated_at ? ` · comunicada ${fmtDate(u.communicated_at)}` : ""}${u.executed_at ? ` · ejecutada ${fmtDate(u.executed_at)}` : ""}`}
              fields={UNIT_FIELDS} record={u} editable={ctx.canEdit && open} nameOf={ctx.nameOf}
              onSave={(patch, reason) => run(() => fvRpc("tv_save_alert_unit", { p_alert: a.id, p: { ...patch, id: u.id, reason } }), "Unidad actualizada")} />
          ))}
        </div>
      )}
    </div>
  );
}

function AlertCard({ a, ctx, units, reload }: { a: Alert; ctx: Ctx; units: Unit[]; reload: () => Promise<void> }) {
  const att = useAttachments({ refType: "alert", refId: a.id });
  const { busy, run } = useRun(async () => { await reload(); await att.reload(); });
  const [arcsaAt, setArcsaAt] = useState("");
  const [close, setClose] = useState({ effectiveness_result: "", closure_conclusion: "" });
  const open = a.status === "registrada" || a.status === "en_ejecucion";
  const fieldDefs = a.status === "registrada" ? [...ALERT_FIELDS, ...EVAL_FIELDS] : [...ALERT_FIELDS, ...EVAL_FIELDS].filter((f) => !["applicability", "authenticity_verified"].includes(f.k));
  return (
    <RecordCard
      title={<><span className="font-mono text-xs">{a.code}</span> · {a.title}</>}
      badge={<><Pill tone={a.status === "cerrada" || a.status === "no_aplica" ? "ok" : a.priority === "critica" ? "danger" : "primary"}>{labelOf(ALERT_STATUS, a.status)}</Pill>
        <Pill>{labelOf(ALERT_ACTION, a.action_type)}</Pill>{a.priority && <Pill tone={a.priority === "critica" ? "danger" : "muted"}>{labelOf(PRIORITY, a.priority)}</Pill>}</>}
      meta={`${labelOf(ALERT_SOURCE, a.source)} · recibida ${fmtDateTime(a.received_at)} · ${labelOf(ALERT_APPLICABILITY, a.applicability)}`}
      fields={fieldDefs} record={a} editable={ctx.canEdit && open} nameOf={ctx.nameOf}
      onSave={(patch, reason) => run(() => fvRpc("tv_save_alert", { p_account: ctx.accountId, p: { ...patch, id: a.id, reason } }), "Alerta actualizada")}
    >
      {a.arcsa_notified_at && <p className="text-xs">Comunicada a ARCSA el {fmtDateTime(a.arcsa_notified_at)}{a.arcsa_reference && ` · ref. ${a.arcsa_reference}`}</p>}
      {a.closure_conclusion && <p className="text-xs">Cierre ({ctx.nameOf(a.closed_by)} · {fmtDate(a.closed_at)}): {a.closure_conclusion} · Eficacia: {a.effectiveness_result}</p>}
      <AttachmentPanel accountId={ctx.accountId} target={{ refType: "alert", refId: a.id }} kinds={KINDS}
        canAdd={ctx.canEdit && open} items={att.items} onAdded={att.reload} nameOf={ctx.nameOf} />
      {a.action_type !== "informativa" && <Units a={a} ctx={ctx} units={units} reload={reload} />}
      {a.applicability === "aplica" && <CapaList ctx={ctx} system="tv" link={{ alert_id: a.id }} sourceType="alerta" title="CAPA de la alerta" />}
      {open && ctx.canDecide && (
        <div className="flex flex-wrap gap-2">
          {a.status === "registrada" && a.applicability === "no_aplica" && (
            <StatusAction label="Archivar como no aplicable" placeholder="Confirmación"
              onConfirm={() => run(() => fvRpc("tv_set_alert_status", { p_alert: a.id, p: { status: "no_aplica" } }), "Alerta archivada")} />
          )}
          {a.status === "registrada" && a.applicability === "aplica" && (
            <StatusAction label="Aprobar plan y ejecutar" placeholder="Aprobación del plan"
              onConfirm={() => run(() => fvRpc("tv_set_alert_status", { p_alert: a.id, p: { status: "en_ejecucion" } }), "Plan en ejecución")} />
          )}
          {a.arcsa_notification_required && !a.arcsa_notified_at && (
            <StatusAction label="Registrar comunicación a ARCSA" placeholder="Referencia"
              extra={<Field label="Fecha y hora"><input type="datetime-local" required className={fieldClass} value={arcsaAt} onChange={(e) => setArcsaAt(e.target.value)} /></Field>}
              onConfirm={(note) => run(() => fvRpc("tv_register_alert_arcsa", { p_alert: a.id, p: { arcsa_notified_at: new Date(`${arcsaAt}:00-05:00`).toISOString(), arcsa_reference: note } }), "Comunicación registrada")} />
          )}
        </div>
      )}
      {a.status === "en_ejecucion" && ctx.canDecide && (
        <form className="space-y-2 rounded-lg border border-border p-3" onSubmit={(e) => { e.preventDefault(); run(() => fvRpc("tv_set_alert_status", { p_alert: a.id, p: { status: "cerrada", ...close } }), "Alerta cerrada"); }}>
          <p className="text-xs font-medium">Verificación de eficacia y cierre (PTV-003 §15)</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Resultado de eficacia" required><Input className="h-9" value={close.effectiveness_result} onChange={(e) => setClose({ ...close, effectiveness_result: e.target.value })} /></Field>
            <Field label="Conclusión de cierre" required><Input className="h-9" value={close.closure_conclusion} onChange={(e) => setClose({ ...close, closure_conclusion: e.target.value })} /></Field>
          </div>
          <div className="flex justify-end"><Button type="submit" size="sm" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Cerrar alerta</Button></div>
        </form>
      )}
    </RecordCard>
  );
}

function Alertas() {
  const ctx = useSgContext("tv");
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [units, setUnits] = useState<Unit[]>([]);
  const [filter, setFilter] = useState("");
  const load = useCallback(async () => {
    if (!ctx.accountId || !ctx.isMember) return;
    const s = createClient();
    const [a, u] = await Promise.all([
      s.from("tv_alerts").select("*").eq("account_id", ctx.accountId).order("received_at", { ascending: false }),
      s.from("tv_alert_units").select("*").eq("account_id", ctx.accountId).order("created_at"),
    ]);
    setAlerts((a.data ?? []) as Alert[]);
    setUnits((u.data ?? []) as Unit[]);
  }, [ctx.accountId, ctx.isMember]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  const { run } = useRun(load);
  if (ctx.loading) return <Loading />;
  const shown = (alerts ?? []).filter((a) => !filter || a.status === filter);
  return (
    <div className="space-y-6 pb-10">
      <FvHeader system="tv" title="Alertas, FSCA y retiros" subtitle="RTV-002 · PTV-003: verificación, aplicabilidad, plan, comunicación, conciliación, eficacia y cierre."
        actions={ctx.canEdit ? <NewRecordPanel label="Registrar alerta" fields={ALERT_FIELDS} initial={{ action_type: "informativa" }}
          onCreate={(p) => run(() => fvRpc("tv_save_alert", { p_account: ctx.accountId, p }), "Alerta registrada")} /> : null} />
      {!ctx.isMember ? <NotAuthorized isAdmin={ctx.isAdmin} system="tv" /> : alerts === null ? <Loading /> : (
        <>
          <Notice>Un retiro, FSCA, corrección o inmovilización no se cierra sin conciliar todas las unidades y adjuntar el resumen de conciliación. Las no localizadas deben justificarse.</Notice>
          <div className="w-60"><NativeSelect value={filter} onChange={setFilter} options={ALERT_STATUS} placeholder="Todos los estados" /></div>
          <Section title={`Registro (${shown.length})`}>
            {shown.length === 0 ? <p className="text-sm text-muted-foreground">Sin alertas registradas.</p> : (
              <div className="space-y-2">{shown.map((a) => <AlertCard key={`${a.id}-${a.status}`} a={a} ctx={ctx} units={units.filter((u) => u.alert_id === a.id)} reload={load} />)}</div>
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
      <Alertas />
    </FvBrandGate>
  );
}
