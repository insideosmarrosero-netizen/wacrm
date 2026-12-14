"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Download, Plus } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { errorText, fmtDate, fmtDateTime, fvRpc, useFvContext, type FvCase } from "@/lib/fv/client";
import { EVENT_TYPES, SERIOUSNESS, STATUS_LABEL, labelOf } from "@/lib/fv/constants";
import { FvBrandGate, FvHeader, Loading, NotAuthorized, StatusBadge, fieldClass } from "@/components/fv/ui";
import { cn } from "@/lib/utils";

type Indicators = Record<string, number | null>;

function pct(n: number | null | undefined, d: number | null | undefined) {
  if (!d) return "—";
  return `${Math.round(((n ?? 0) / d) * 100)} %`;
}

function Kpi({ label, value, hint, alert }: { label: string; value: string | number; hint?: string; alert?: boolean }) {
  return (
    <div className={cn("rounded-xl border bg-card p-4", alert ? "border-red-500/40" : "border-border")}>
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums", alert ? "text-red-600 dark:text-red-400" : "text-foreground")}>
        {value}
      </p>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function csvEscape(v: unknown) {
  const s = v == null ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function RegistroMaestro() {
  const fv = useFvContext();
  const [cases, setCases] = useState<FvCase[] | null>(null);
  const [ind, setInd] = useState<Indicators | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");

  const load = useCallback(async () => {
    if (!fv.accountId || !fv.isMember) return;
    try {
      const { data, error: err } = await createClient()
        .from("fv_cases")
        .select("*")
        .eq("account_id", fv.accountId)
        .order("code_year", { ascending: false })
        .order("code_seq", { ascending: false });
      if (err) throw new Error(err.message);
      setCases((data ?? []) as FvCase[]);
      setInd(await fvRpc<Indicators>("fv_indicators", { p_account: fv.accountId }));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [fv.accountId, fv.isMember]);

  useEffect(() => {
     
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (cases ?? []).filter((c) => {
      if (status && c.status !== status) return false;
      if (!term) return true;
      return [c.code, c.product_name, c.active_ingredient, c.lot_number, c.reporter_name, c.event_description]
        .some((v) => v?.toLowerCase().includes(term));
    });
  }, [cases, q, status]);

  const exportCsv = () => {
    const header = ["Código", "Estado", "Recepción", "Registro", "Canal", "Producto", "Principio activo", "Lote",
      "Tipo de evento", "Gravedad", "Reportable", "Fecha límite ARCSA", "Responsable", "Cierre"];
    const rows = filtered.map((c) => [c.code, STATUS_LABEL[c.status], fmtDateTime(c.received_at),
      fmtDateTime(c.registered_at), c.channel, c.product_name, c.active_ingredient, c.lot_number,
      labelOf(EVENT_TYPES, c.event_type), labelOf(SERIOUSNESS, c.seriousness), c.report_decision ?? "",
      fmtDateTime(c.report_deadline), fv.nameOf(c.assigned_to), fmtDateTime(c.closed_at)]);
    const csv = "﻿" + [header, ...rows].map((r) => r.map(csvEscape).join(";")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `RFV-001_Registro_Maestro_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (fv.loading) return <Loading />;

  return (
    <div className="space-y-6">
      <FvHeader
        title="Registro maestro de casos"
        subtitle="RFV-001 · Todas las sospechas de eventos adversos recibidas, con su código único FV-AAAA-####."
        actions={
          <div className="flex gap-2">
            {fv.isMember && (
              <Button variant="outline" size="sm" onClick={exportCsv} disabled={!filtered.length}>
                <Download /> Exportar
              </Button>
            )}
            <Link href="/farmacovigilancia/nuevo" className={buttonVariants({ size: "sm" })}>
              <Plus /> Nuevo caso
            </Link>
          </div>
        }
      />

      {!fv.isMember ? (
        <NotAuthorized isAdmin={fv.isAdmin} />
      ) : error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : cases === null ? (
        <Loading />
      ) : (
        <>
          {ind && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Kpi label="Casos abiertos" value={ind.abiertos ?? 0} hint={`${ind.total ?? 0} registrados · ${ind.cerrados ?? 0} cerrados`} />
              <Kpi
                label="Notificaciones a ARCSA pendientes"
                value={ind.notificacion_pendiente ?? 0}
                hint={ind.notificacion_vencida ? `${ind.notificacion_vencida} vencida(s)` : "Ninguna vencida"}
                alert={!!ind.notificacion_vencida}
              />
              <Kpi label="Registrados en plazo (meta ≥ 95 %)" value={pct(ind.registrados_en_plazo, ind.total)} hint="Registro dentro de 1 día hábil (PFV-001)" />
              <Kpi label="Notificados en plazo" value={pct(ind.notificados_en_plazo, ind.notificados)} hint={`${ind.notificados ?? 0} caso(s) notificado(s)`} />
              <Kpi label="Pendientes de información" value={ind.pendiente_informacion ?? 0} />
              <Kpi label="Tareas vencidas" value={ind.tareas_vencidas ?? 0} alert={!!ind.tareas_vencidas} />
              <Kpi label="CAPA abiertas" value={ind.capa_abiertas ?? 0} />
              <Kpi label="Días promedio al cierre" value={ind.dias_promedio_cierre ?? "—"} />
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Input
              placeholder="Buscar por código, producto, lote, notificador…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="h-9 max-w-sm"
            />
            <select className={cn(fieldClass, "w-auto")} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Todos los estados</option>
              {Object.entries(STATUS_LABEL).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/30 p-10 text-center text-sm text-muted-foreground">
              {cases.length === 0 ? "Aún no hay casos registrados." : "Ningún caso coincide con el filtro."}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-[11px] tracking-wide text-muted-foreground uppercase">
                  <tr>
                    <th className="px-3 py-2">Código</th>
                    <th className="px-3 py-2">Estado</th>
                    <th className="px-3 py-2">Recepción</th>
                    <th className="px-3 py-2">Producto</th>
                    <th className="px-3 py-2">Evento</th>
                    <th className="px-3 py-2">Gravedad</th>
                    <th className="px-3 py-2">Límite ARCSA</th>
                    <th className="px-3 py-2">Responsable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filtered.map((c) => {
                    const overdue = c.status === "notificacion_pendiente" && c.report_deadline && new Date(c.report_deadline) < new Date();
                    return (
                      <tr key={c.id} className="hover:bg-muted/40">
                        <td className="px-3 py-2 font-mono text-xs">
                          <Link href={`/farmacovigilancia/${c.id}`} className="font-medium text-primary hover:underline">
                            {c.code}
                          </Link>
                        </td>
                        <td className="px-3 py-2"><StatusBadge status={c.status} /></td>
                        <td className="px-3 py-2 whitespace-nowrap">{fmtDate(c.received_at)}</td>
                        <td className="px-3 py-2">
                          <div className="font-medium">{c.product_name || c.active_ingredient}</div>
                          {c.lot_number && <div className="text-[11px] text-muted-foreground">Lote {c.lot_number}</div>}
                        </td>
                        <td className="max-w-xs px-3 py-2">
                          <div className="truncate">{c.event_description}</div>
                          <div className="text-[11px] text-muted-foreground">{labelOf(EVENT_TYPES, c.event_type)}</div>
                        </td>
                        <td className="px-3 py-2">{labelOf(SERIOUSNESS, c.seriousness ?? (c.initial_severity === "por_determinar" ? null : c.initial_severity))}</td>
                        <td className={cn("px-3 py-2 whitespace-nowrap", overdue && "font-medium text-red-600 dark:text-red-400")}>
                          {overdue && <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />}
                          {c.report_decision === "si" ? fmtDate(c.report_deadline) : "—"}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{fv.nameOf(c.assigned_to)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <FvBrandGate>
      <RegistroMaestro />
    </FvBrandGate>
  );
}
