"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fmtDate, fvRpc, useFvContext } from "@/lib/fv/client";
import { COMMERCIAL_STATUS, PSUR_STATUS, labelOf } from "@/lib/fv/constants";
import { Field, FvBrandGate, FvHeader, Loading, NotAuthorized, Notice, Section, fieldClass } from "@/components/fv/ui";
import { AttachmentPanel, useAttachments } from "@/components/sg/attachments";
import { NewRecordPanel, Pill, RecordCard, StatusAction, useRun } from "@/components/sg/record-card";
import type { FieldDef } from "@/components/sg/form";
import { Input } from "@/components/ui/input";

interface Product {
  id: string;
  product_name: string;
  active_ingredient: string | null;
  sanitary_registration: string | null;
  manufacturer: string | null;
  authorization_date: string | null;
  international_birth_date: string | null;
  commercial_status: string;
  commercialization_start: string | null;
  notes: string | null;
  active: boolean;
}

interface Psur {
  id: string;
  product_id: string;
  report_kind: string;
  period_start: string | null;
  period_end: string | null;
  due_date: string | null;
  status: string;
  version: number;
  elaborated_by: string | null;
  reviewed_by: string | null;
  approved_by: string | null;
  submitted_at: string | null;
  submission_reference: string | null;
  not_applicable_reason: string | null;
  review_on_change: string | null;
  notes: string | null;
}

const PRODUCT_FIELDS: FieldDef[] = [
  { k: "product_name", label: "Producto", required: true },
  { k: "active_ingredient", label: "Principio activo" },
  { k: "sanitary_registration", label: "Registro sanitario" },
  { k: "manufacturer", label: "Fabricante" },
  { k: "authorization_date", label: "Fecha de autorización", type: "date" },
  { k: "international_birth_date", label: "Fecha internacional de referencia", type: "date" },
  { k: "commercial_status", label: "Situación", type: "select", options: COMMERCIAL_STATUS },
  { k: "commercialization_start", label: "Inicio de comercialización", type: "date" },
  { k: "notes", label: "Notas", type: "textarea" },
];

const PSUR_FIELDS: FieldDef[] = [
  { k: "report_kind", label: "Tipo", type: "select", options: [{ value: "PSUR", label: "PSUR" }, { value: "PBRER", label: "PBRER" }] },
  { k: "period_start", label: "Período desde", type: "date" },
  { k: "period_end", label: "Período hasta", type: "date" },
  { k: "due_date", label: "Fecha esperada de presentación", type: "date", required: true },
  { k: "version", label: "Versión", type: "number" },
  { k: "elaborated_by", label: "Elaboró" },
  { k: "reviewed_by", label: "Revisó" },
  { k: "approved_by", label: "Aprobó" },
  { k: "review_on_change", label: "Revisar nuevamente cuando…", hint: "Ej.: inicie la importación" },
  { k: "notes", label: "Notas", type: "textarea" },
];

const KINDS = [
  { value: "evidencia_presentacion", label: "Evidencia de presentación a ARCSA" },
  { value: "acta_no_aplica", label: "ACT-FV-003 firmada (no aplica)" },
  { value: "informe", label: "Informe PSUR/PBRER" },
  { value: "soporte", label: "Soporte de la justificación" },
  { value: "otro", label: "Otro" },
];

type Ctx = ReturnType<typeof useFvContext>;

function PsurCard({ r, ctx, reload }: { r: Psur; ctx: Ctx; reload: () => Promise<void> }) {
  const att = useAttachments({ refType: "psur", refId: r.id });
  const { run } = useRun(async () => { await reload(); await att.reload(); });
  const [subAt, setSubAt] = useState("");
  const [subRef, setSubRef] = useState("");
  const closed = ["presentado", "no_aplica"].includes(r.status);
  const overdue = !closed && r.due_date && new Date(`${r.due_date}T23:59:00-05:00`) < new Date();
  const next: Record<string, string> = { planificado: "en_elaboracion", en_elaboracion: "en_revision", en_revision: "aprobado" };
  return (
    <RecordCard
      title={`${r.report_kind} v${r.version} · ${fmtDate(r.period_start)} – ${fmtDate(r.period_end)}`}
      badge={<><Pill tone={closed ? "ok" : "primary"}>{labelOf(PSUR_STATUS, r.status)}</Pill>{overdue && <Pill tone="danger">Vencido</Pill>}</>}
      meta={`Presentar hasta ${fmtDate(r.due_date)}${r.submitted_at ? ` · presentado ${fmtDate(r.submitted_at)}` : ""}`}
      fields={PSUR_FIELDS}
      record={r as unknown as Record<string, unknown>}
      editable={ctx.canEdit && !closed}
      nameOf={ctx.nameOf}
      onSave={(patch, reason) => run(() => fvRpc("fv_save_psur", { p_account: ctx.accountId, p: { ...patch, id: r.id, reason } }), "Informe actualizado")}
    >
      {r.not_applicable_reason && <Notice>No aplica: {r.not_applicable_reason}</Notice>}
      <AttachmentPanel accountId={ctx.accountId} target={{ refType: "psur", refId: r.id }} kinds={KINDS}
        canAdd={ctx.canEdit && !closed} items={att.items} onAdded={att.reload} nameOf={ctx.nameOf} />
      {!closed && (
        <div className="flex flex-wrap gap-2">
          {next[r.status] && ctx.canEdit && (next[r.status] !== "aprobado" || ctx.canDecide) && (
            <StatusAction label={`Pasar a: ${labelOf(PSUR_STATUS, next[r.status])}`} placeholder="Nota"
              onConfirm={(note) => run(() => fvRpc("fv_set_psur_status", { p_id: r.id, p: { status: next[r.status], reason: note } }), "Estado actualizado")} />
          )}
          {r.status === "aprobado" && ctx.canDecide && (
            <StatusAction label="Registrar presentación" placeholder="Nota de presentación"
              extra={<>
                <Field label="Fecha"><input type="date" required className={fieldClass} value={subAt} onChange={(e) => setSubAt(e.target.value)} /></Field>
                <Field label="Referencia ARCSA"><Input className="h-9" value={subRef} onChange={(e) => setSubRef(e.target.value)} /></Field>
              </>}
              onConfirm={(note) => run(() => fvRpc("fv_set_psur_status", { p_id: r.id, p: { status: "presentado", submitted_at: subAt, submission_reference: subRef, reason: note } }), "Presentación registrada")} />
          )}
          {ctx.canDecide && (
            <StatusAction label="Marcar No aplica" variant="destructive" placeholder="Justificación (situación regulatoria/comercial)"
              onConfirm={(note) => run(() => fvRpc("fv_set_psur_status", { p_id: r.id, p: { status: "no_aplica", not_applicable_reason: note, reason: note } }), "Marcado como No aplica")} />
          )}
        </div>
      )}
    </RecordCard>
  );
}

function PsurPage() {
  const ctx = useFvContext();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [reports, setReports] = useState<Psur[]>([]);
  const load = useCallback(async () => {
    if (!ctx.accountId || !ctx.isMember) return;
    const supabase = createClient();
    const [p, r] = await Promise.all([
      supabase.from("fv_products").select("*").eq("account_id", ctx.accountId).order("product_name"),
      supabase.from("fv_psur").select("*").eq("account_id", ctx.accountId).order("due_date"),
    ]);
    setProducts((p.data ?? []) as Product[]);
    setReports((r.data ?? []) as Psur[]);
  }, [ctx.accountId, ctx.isMember]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  const { run } = useRun(load);

  if (ctx.loading) return <Loading />;
  return (
    <div className="space-y-6 pb-10">
      <FvHeader title="PSUR / PBRER" subtitle="PFV-006 · Calendario por producto, elaboración, aprobación, presentación o ACT-FV-003."
        actions={ctx.canEdit ? <NewRecordPanel label="Agregar producto" fields={PRODUCT_FIELDS} initial={{ commercial_status: "registrado" }}
          onCreate={(p) => run(() => fvRpc("fv_save_product", { p_account: ctx.accountId, p }), "Producto registrado")} /> : null} />
      {!ctx.isMember ? <NotAuthorized isAdmin={ctx.isAdmin} /> : products === null ? <Loading /> : (
        <>
          <Notice tone="warn">
            PFV-006 es una reconstrucción de trabajo. “No aplica” solo se acepta con ACT-FV-003 firmada adjunta; la estructura del informe la define
            el instructivo ARCSA vigente (por defecto, informes semestrales durante los tres primeros años de comercialización).
          </Notice>
          {products.length === 0 ? <p className="text-sm text-muted-foreground">Registra los medicamentos de los que EBIA es titular para armar el calendario.</p> : products.map((p) => {
            const list = reports.filter((r) => r.product_id === p.id);
            return (
              <Section key={p.id} title={p.product_name}
                description={`${p.active_ingredient ?? ""} · RS ${p.sanitary_registration ?? "—"} · ${labelOf(COMMERCIAL_STATUS, p.commercial_status)}${p.commercialization_start ? ` desde ${fmtDate(p.commercialization_start)}` : ""}`}
                actions={ctx.canEdit ? <NewRecordPanel label="Agregar período" fields={PSUR_FIELDS} initial={{ report_kind: "PSUR", version: "1" }}
                  onCreate={(x) => run(() => fvRpc("fv_save_psur", { p_account: ctx.accountId, p: { ...x, product_id: p.id } }), "Período agregado")} /> : null}>
                {list.length === 0 ? <p className="text-xs text-muted-foreground">Sin períodos registrados.</p>
                  : <div className="space-y-2">{list.map((r) => <PsurCard key={`${r.id}-${r.status}`} r={r} ctx={ctx} reload={load} />)}</div>}
              </Section>
            );
          })}
        </>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <FvBrandGate>
      <PsurPage />
    </FvBrandGate>
  );
}
