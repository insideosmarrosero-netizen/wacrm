"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { fmtDate, fmtDateTime, fvRpc, useSgContext } from "@/lib/fv/client";
import { DOC_STATUS, DOC_TYPE, labelOf, type SgSystem } from "@/lib/fv/constants";
import { FvHeader, Loading, NativeSelect, NotAuthorized, Notice, Section } from "@/components/fv/ui";
import { AttachmentPanel, useAttachments } from "@/components/sg/attachments";
import { NewRecordPanel, Pill, RecordCard, StatusAction, useRun } from "@/components/sg/record-card";
import type { FieldDef } from "@/components/sg/form";

interface Doc {
  id: string;
  system: SgSystem;
  code: string;
  title: string;
  doc_type: string;
  version: string;
  status: string;
  is_reconstruction: boolean;
  effective_date: string | null;
  obsoleted_at: string | null;
  notes: string | null;
}

interface Dist {
  id: string;
  document_id: string;
  user_id: string | null;
  person_name: string;
  delivered_at: string;
  acknowledged_at: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
}

const NEW_FIELDS: FieldDef[] = [
  { k: "code", label: "Código", required: true },
  { k: "version", label: "Versión", required: true },
  { k: "title", label: "Título", required: true, wide: true },
  { k: "doc_type", label: "Tipo", type: "select", options: DOC_TYPE, required: true },
  { k: "is_reconstruction", label: "¿Reconstrucción no firmada?", type: "bool" },
  { k: "effective_date", label: "Fecha de vigencia", type: "date" },
  { k: "notes", label: "Notas", type: "textarea" },
];
const EDIT_FIELDS = NEW_FIELDS.filter((f) => f.k !== "code" && f.k !== "version");
const KINDS = [
  { value: "documento_controlado", label: "Documento controlado (PDF firmado)" },
  { value: "otro", label: "Otro" },
];
const DIST_FIELDS: FieldDef[] = [
  { k: "user_id", label: "Colaborador", type: "user" },
  { k: "person_name", label: "…o nombre" },
  { k: "acknowledged_at", label: "Acuse de recibo", type: "datetime" },
];

type Ctx = ReturnType<typeof useSgContext>;
const TONE: Record<string, "ok" | "warn" | "muted" | "primary"> = { vigente: "ok", por_cargar: "warn", borrador: "primary", obsoleto: "muted" };

function DocCard({ d, ctx, dist, reload }: { d: Doc; ctx: Ctx; dist: Dist[]; reload: () => Promise<void> }) {
  const att = useAttachments({ refType: "document", refId: d.id });
  const { run } = useRun(async () => { await reload(); await att.reload(); });
  const people = ctx.people.map((p) => ({ value: p.user_id, label: p.full_name?.trim() || p.email }));
  const editable = ctx.canDecide && ["por_cargar", "borrador"].includes(d.status);
  return (
    <RecordCard
      title={<><span className="font-mono text-xs">{d.code}</span> v{d.version} · {d.title}</>}
      badge={<><Pill tone={TONE[d.status]}>{labelOf(DOC_STATUS, d.status)}</Pill>{d.is_reconstruction && <Pill tone="warn">Reconstrucción</Pill>}</>}
      meta={`${labelOf(DOC_TYPE, d.doc_type)} · vigente desde ${fmtDate(d.effective_date)}${d.obsoleted_at ? ` · obsoleto ${fmtDate(d.obsoleted_at)}` : ""} · ${dist.filter((x) => !x.revoked_at).length} entrega(s) activa(s)`}
      fields={EDIT_FIELDS}
      record={d as unknown as Record<string, unknown>}
      editable={editable}
      nameOf={ctx.nameOf}
      onSave={(patch, reason) => run(() => fvRpc("sg_save_document", { p_account: ctx.accountId, p_system: d.system, p: { ...patch, id: d.id, reason } }), "Documento actualizado")}
    >
      {d.is_reconstruction && <Notice tone="warn">Reconstrucción de trabajo: compárala con la copia firmada antes de declararla vigente.</Notice>}
      <AttachmentPanel accountId={ctx.accountId} target={{ refType: "document", refId: d.id }} kinds={KINDS}
        canAdd={ctx.canDecide && d.status !== "obsoleto"} items={att.items} onAdded={att.reload} nameOf={ctx.nameOf} title="Archivo del documento" />
      {d.status === "vigente" && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">Distribución y accesos (EV-FV-007 / FTV-004)</p>
            {ctx.canDecide && <NewRecordPanel label="Registrar entrega" fields={DIST_FIELDS} people={people}
              onCreate={(p) => run(() => fvRpc("sg_add_distribution", { p_document: d.id, p }), "Entrega registrada")} />}
          </div>
          {dist.length === 0 ? <p className="text-xs text-muted-foreground">Sin entregas registradas.</p> : (
            <ul className="divide-y divide-border text-xs">
              {dist.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span className={x.revoked_at ? "text-muted-foreground line-through" : ""}>
                    {x.person_name} · entregado {fmtDateTime(x.delivered_at)}{x.acknowledged_at && ` · acuse ${fmtDateTime(x.acknowledged_at)}`}
                  </span>
                  {x.revoked_at ? <span className="text-muted-foreground">retirado {fmtDate(x.revoked_at)}: {x.revoke_reason}</span>
                    : ctx.canDecide && <StatusAction label="Retirar acceso" placeholder="Motivo"
                        onConfirm={(note) => run(() => fvRpc("sg_revoke_distribution", { p_id: x.id, p_reason: note }), "Acceso retirado")} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {ctx.canDecide && d.status !== "obsoleto" && (
        <div className="flex flex-wrap gap-2">
          {d.status !== "vigente" && (
            <StatusAction label="Declarar vigente" placeholder="Aprobación (quién y cuándo firmó)"
              onConfirm={(note) => run(() => fvRpc("sg_set_document_status", { p_id: d.id, p_status: "vigente", p_reason: note }), "Documento vigente")} />
          )}
          <StatusAction label="Pasar a obsoleto" variant="destructive" placeholder="Motivo"
            onConfirm={(note) => run(() => fvRpc("sg_set_document_status", { p_id: d.id, p_status: "obsoleto", p_reason: note }), "Documento obsoleto")} />
        </div>
      )}
    </RecordCard>
  );
}

export function DocumentsModule({ system }: { system: SgSystem }) {
  const ctx = useSgContext(system);
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [dist, setDist] = useState<Dist[]>([]);
  const [filter, setFilter] = useState("");
  const [seeding, setSeeding] = useState(false);
  const load = useCallback(async () => {
    if (!ctx.accountId || !ctx.isMember) return;
    const supabase = createClient();
    const [d, x] = await Promise.all([
      supabase.from("sg_documents").select("*").eq("account_id", ctx.accountId).eq("system", system).order("code").order("version"),
      supabase.from("sg_document_distribution").select("*").eq("account_id", ctx.accountId).eq("system", system).order("delivered_at"),
    ]);
    setDocs((d.data ?? []) as Doc[]);
    setDist((x.data ?? []) as Dist[]);
  }, [ctx.accountId, ctx.isMember, system]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  const { run } = useRun(load);
  const shown = useMemo(() => (docs ?? []).filter((d) => !filter || d.status === filter), [docs, filter]);

  if (ctx.loading) return <Loading />;
  return (
    <div className="space-y-6 pb-10">
      <FvHeader system={system} title="Control documental"
        subtitle="Listado maestro, versiones vigentes y obsoletas, distribución y retiro de accesos. Nada se borra."
        actions={ctx.canDecide ? <NewRecordPanel label="Nueva versión / documento" fields={NEW_FIELDS} initial={{ version: "1.0" }}
          onCreate={(p) => run(() => fvRpc("sg_save_document", { p_account: ctx.accountId, p_system: system, p }), "Documento registrado")} /> : null} />
      {!ctx.isMember ? <NotAuthorized isAdmin={ctx.isAdmin} system={system} /> : docs === null ? <Loading /> : (
        <>
          {docs.length === 0 && ctx.canDecide && (
            <div className="rounded-xl border border-dashed border-border p-6 text-center">
              <p className="text-sm text-muted-foreground">Carga el listado maestro con los códigos del {system === "fv" ? "SGFV" : "SGTV"}. Cada documento queda “por cargar” hasta que adjuntes el archivo firmado.</p>
              <Button className="mt-3" disabled={seeding} onClick={async () => { setSeeding(true); await run(() => fvRpc("sg_seed_documents", { p_account: ctx.accountId, p_system: system }), "Listado cargado"); setSeeding(false); }}>
                {seeding && <Loader2 className="animate-spin" />} Cargar listado maestro
              </Button>
            </div>
          )}
          <div className="w-56"><NativeSelect value={filter} onChange={setFilter} options={DOC_STATUS} placeholder="Todos los estados" /></div>
          <Section title={`Listado maestro (${shown.length})`} description="Una nueva versión vigente pasa automáticamente a obsoleta la anterior del mismo código.">
            <div className="space-y-2">
              {shown.map((d) => <DocCard key={`${d.id}-${d.status}`} d={d} ctx={ctx} dist={dist.filter((x) => x.document_id === d.id)} reload={load} />)}
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
