"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, FileText, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { errorText, fmtDateTime, fvRpc, openFvFile, uploadFvFile, useFvContext, type FvAttachment } from "@/lib/fv/client";
import { COMPLIANCE_STATUS, CRITERION_LABEL, labelOf } from "@/lib/fv/constants";
import { FvBrandGate, FvHeader, Loading, NativeSelect, Notice } from "@/components/fv/ui";
import { cn } from "@/lib/utils";

interface Item {
  id: string;
  item_code: string;
  section: string;
  question: string;
  criterion: string;
  related_docs: string | null;
  status: string;
  notes: string | null;
  sort: number;
  updated_by: string | null;
  updated_at: string;
}

const STATUS_TONE: Record<string, string> = {
  completo: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  pendiente: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  no_disponible: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
  no_aplica: "border-border bg-muted text-muted-foreground",
};

const CRIT_TONE: Record<string, string> = {
  critico: "bg-red-600 text-white",
  mayor: "bg-amber-500 text-white",
  menor: "bg-muted text-foreground",
  informativo: "bg-muted text-muted-foreground",
};

function ItemRow({ item, files, canEdit, accountId, systemHint, onSaved, nameOf }: {
  item: Item;
  files: FvAttachment[];
  canEdit: boolean;
  accountId: string;
  systemHint?: string;
  onSaved: () => Promise<void>;
  nameOf: (id: string | null) => string;
}) {
  const [status, setStatus] = useState(item.status);
  const [notes, setNotes] = useState(item.notes ?? "");
  const [busy, setBusy] = useState(false);
  const dirty = status !== item.status || notes !== (item.notes ?? "");

  const save = async () => {
    setBusy(true);
    try {
      await fvRpc("fv_set_compliance", { p_item: item.id, p_status: status, p_notes: notes });
      toast.success(`${item.item_code} actualizado`);
      await onSaved();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      await uploadFvFile({ accountId, file, complianceItemId: item.id, kind: "cumplimiento" });
      toast.success("Evidencia adjunta");
      await onSaved();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">{item.item_code}</span>
            <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase", CRIT_TONE[item.criterion])}>
              {CRITERION_LABEL[item.criterion]}
            </span>
            <span className={cn("rounded-full border px-2 py-0.5 text-[11px]", STATUS_TONE[item.status])}>
              {labelOf(COMPLIANCE_STATUS, item.status)}
            </span>
          </div>
          <p className="mt-1 text-sm text-foreground">{item.question}</p>
          {item.related_docs && <p className="text-[11px] text-muted-foreground">Documentos: {item.related_docs}</p>}
          {systemHint && <p className="mt-0.5 text-[11px] text-primary">En el sistema: {systemHint}</p>}
          {files.length > 0 && (
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {files.map((f) => (
                <li key={f.id}>
                  <button type="button" onClick={() => openFvFile(f.storage_path).catch((e) => toast.error(errorText(e)))}
                    className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[11px] text-primary hover:bg-muted">
                    <FileText className="h-3 w-3" /> {f.file_name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {item.updated_by && <p className="mt-1 text-[10px] text-muted-foreground">Actualizado por {nameOf(item.updated_by)} · {fmtDateTime(item.updated_at)}</p>}
        </div>
        {canEdit && (
          <div className="flex w-full flex-col gap-1.5 sm:w-80">
            <div className="flex gap-1.5">
              <div className="flex-1"><NativeSelect value={status} onChange={(v) => setStatus(v || "pendiente")} options={COMPLIANCE_STATUS} /></div>
              <label className={cn("inline-flex h-9 cursor-pointer items-center gap-1 rounded-lg border border-border px-2 text-xs hover:bg-muted", busy && "pointer-events-none opacity-50")}>
                <Upload className="h-3.5 w-3.5" /> Evidencia
                <input type="file" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
              </label>
            </div>
            <Input className="h-8 text-xs" placeholder="Notas / referencia del documento" value={notes} onChange={(e) => setNotes(e.target.value)} />
            {dirty && (
              <Button size="xs" onClick={save} disabled={busy}>{busy && <Loader2 className="animate-spin" />} Guardar</Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function Cumplimiento() {
  const fv = useFvContext();
  const [items, setItems] = useState<Item[] | null>(null);
  const [files, setFiles] = useState<FvAttachment[]>([]);
  const [auditCount, setAuditCount] = useState(0);
  const [seeding, setSeeding] = useState(false);
  const [filter, setFilter] = useState("");

  const canView = fv.isMember || fv.isAdmin;
  const canEdit = fv.canDecide;

  const load = useCallback(async () => {
    if (!fv.accountId || !canView) return;
    const supabase = createClient();
    const [i, f, a] = await Promise.all([
      supabase.from("fv_compliance_items").select("*").eq("account_id", fv.accountId).order("sort"),
      supabase.from("fv_attachments").select("*").eq("account_id", fv.accountId).not("compliance_item_id", "is", null).order("created_at"),
      supabase.from("fv_audit_log").select("id", { count: "exact", head: true }).eq("account_id", fv.accountId),
    ]);
    setItems((i.data ?? []) as Item[]);
    setFiles((f.data ?? []) as FvAttachment[]);
    setAuditCount(a.count ?? 0);
  }, [fv.accountId, canView]);

  useEffect(() => {
     
    load();
  }, [load]);

  const seed = async () => {
    if (!fv.accountId) return;
    setSeeding(true);
    try {
      const n = await fvRpc<number>("fv_seed_compliance", { p_account: fv.accountId });
      toast.success(`${n} ítems cargados`);
      await load();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setSeeding(false);
    }
  };

  const active = fv.members.filter((m) => !m.revoked_at);
  const hints: Record<string, string> = {
    "1.2": active.some((m) => m.fv_role === "rfv") ? `RFV designado: ${fv.nameOf(active.find((m) => m.fv_role === "rfv")!.user_id)}` : "sin RFV designado",
    "1.4": active.some((m) => m.fv_role === "suplente") ? `Suplente designado: ${fv.nameOf(active.find((m) => m.fv_role === "suplente")!.user_id)}` : "sin suplente designado",
    "4.1.1": `${active.length} persona(s) con acceso al SGFV; lista con fechas de asignación y retiro en “Organización y accesos”`,
    "4.2": `audit log con ${auditCount} registro(s) de autor, fecha, hora y valor anterior`,
    "4.2.1": `audit log con ${auditCount} registro(s)`,
    "5.1": "Registro Maestro RFV-001 con código único FV-AAAA-####",
    "6.3": "acceso a casos y evidencias restringido a personal designado (RLS + bucket privado)",
    "S-05": "accesos digitales con fecha de asignación y retiro en “Organización y accesos”",
  };

  const grouped = useMemo(() => {
    const g = new Map<string, Item[]>();
    for (const it of items ?? []) {
      if (filter === "critico" && it.criterion !== "critico") continue;
      if (filter === "abiertos" && ["completo", "no_aplica"].includes(it.status)) continue;
      g.set(it.section, [...(g.get(it.section) ?? []), it]);
    }
    return [...g.entries()];
  }, [items, filter]);

  const stats = useMemo(() => {
    const all = items ?? [];
    const crit = all.filter((i) => i.criterion === "critico");
    return {
      total: all.length,
      done: all.filter((i) => i.status === "completo" || i.status === "no_aplica").length,
      crit: crit.length,
      critDone: crit.filter((i) => i.status === "completo" || i.status === "no_aplica").length,
      missing: all.filter((i) => i.status === "no_disponible").length,
    };
  }, [items]);

  const exportCsv = () => {
    const rows = (items ?? []).map((i) => [i.item_code, i.section, i.question, CRITERION_LABEL[i.criterion], labelOf(COMPLIANCE_STATUS, i.status),
      i.related_docs ?? "", i.notes ?? "", files.filter((f) => f.compliance_item_id === i.id).map((f) => f.file_name).join(" | ")]);
    const csv = "﻿" + [["Ítem", "Sección", "Requisito", "Criterio", "Estado", "Documentos", "Notas", "Evidencias"], ...rows]
      .map((r) => r.map((v) => (/[",;\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(";")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `Checklist_BPFV_ARCSA_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (fv.loading) return <Loading />;

  return (
    <div className="space-y-6 pb-10">
      <FvHeader
        title="Cumplimiento / Reinspección"
        subtitle="Guía de verificación de Buenas Prácticas de Farmacovigilancia de ARCSA (GE-B.5.1.3-FCV-01-01) y subsanaciones solicitadas."
        actions={items?.length ? <Button size="sm" variant="outline" onClick={exportCsv}><Download /> Exportar checklist</Button> : null}
      />
      {!canView ? (
        <Notice tone="warn">Solo el personal del SGFV o un administrador pueden ver esta lista.</Notice>
      ) : items === null ? (
        <Loading />
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <p className="text-sm text-muted-foreground">Carga los 57 ítems de la guía de verificación de ARCSA y las 9 subsanaciones solicitadas para empezar a adjuntar evidencia.</p>
          <Button className="mt-4" onClick={seed} disabled={seeding || !(fv.canDecide || fv.isAdmin)}>
            {seeding && <Loader2 className="animate-spin" />} Cargar guía de verificación
          </Button>
        </div>
      ) : (
        <>
          <Notice>
            Un ítem solo puede marcarse “Completo” con evidencia real adjunta, y “No disponible” o “No aplica” con una explicación.
            La lista nunca se completa con evidencia generada por el sistema: las notas “En el sistema” son referencias para el inspector.
          </Notice>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-[11px] text-muted-foreground">Avance general</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{stats.done}/{stats.total}</p>
            </div>
            <div className={cn("rounded-xl border bg-card p-4", stats.critDone < stats.crit ? "border-red-500/40" : "border-emerald-500/40")}>
              <p className="text-[11px] text-muted-foreground">Ítems críticos resueltos</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{stats.critDone}/{stats.crit}</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-[11px] text-muted-foreground">No disponibles</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{stats.missing}</p>
            </div>
          </div>
          <div className="flex gap-1">
            {[["", "Todos"], ["abiertos", "Pendientes"], ["critico", "Solo críticos"]].map(([v, l]) => (
              <Button key={v} size="sm" variant={filter === v ? "secondary" : "ghost"} onClick={() => setFilter(v)}>{l}</Button>
            ))}
          </div>
          {grouped.map(([section, list]) => (
            <section key={section} className="rounded-xl border border-border bg-card px-5 py-3">
              <h2 className="pt-2 text-sm font-semibold">{section}</h2>
              <ul className="divide-y divide-border">
                {list.map((it) => (
                  <ItemRow
                    key={`${it.id}-${it.updated_at}`}
                    item={it}
                    files={files.filter((f) => f.compliance_item_id === it.id)}
                    canEdit={canEdit}
                    accountId={fv.accountId!}
                    systemHint={hints[it.item_code]}
                    onSaved={load}
                    nameOf={fv.nameOf}
                  />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <FvBrandGate>
      <Cumplimiento />
    </FvBrandGate>
  );
}
