"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Plus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { errorText, fmtDate, fvRpc, useSgContext } from "@/lib/fv/client";
import { TV_CONSEQUENCE, TV_STATUS_LABEL, labelOf } from "@/lib/fv/constants";
import type { TvCase } from "@/lib/fv/tv";
import { FvBrandGate, FvHeader, Loading, NotAuthorized, StatusBadge, fieldClass } from "@/components/fv/ui";
import { cn } from "@/lib/utils";

type Indicators = Record<string, number | null>;

const pct = (n: number | null | undefined, d: number | null | undefined) => (d ? `${Math.round(((n ?? 0) / d) * 100)} %` : "—");

function Kpi({ label, value, hint, alert }: { label: string; value: string | number; hint?: string; alert?: boolean }) {
  return (
    <div className={cn("rounded-xl border bg-card p-4", alert ? "border-red-500/40" : "border-border")}>
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums", alert && "text-red-600 dark:text-red-400")}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Registro() {
  const ctx = useSgContext("tv");
  const [cases, setCases] = useState<TvCase[] | null>(null);
  const [ind, setInd] = useState<Indicators | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");

  const load = useCallback(async () => {
    if (!ctx.accountId || !ctx.isMember) return;
    try {
      const { data, error: err } = await createClient().from("tv_cases").select("*").eq("account_id", ctx.accountId).order("registered_at", { ascending: false });
      if (err) throw new Error(err.message);
      setCases((data ?? []) as TvCase[]);
      setInd(await fvRpc<Indicators>("tv_indicators", { p_account: ctx.accountId }));
    } catch (e) {
      setError(errorText(e));
    }
  }, [ctx.accountId, ctx.isMember]);
  useEffect(() => {
     
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (cases ?? []).filter((c) => (!status || c.status === status) &&
      (!term || [c.code, c.device_name, c.model, c.serial_number, c.lot_number, c.event_description].some((v) => v?.toLowerCase().includes(term))));
  }, [cases, q, status]);

  if (ctx.loading) return <Loading />;
  return (
    <div className="space-y-6">
      <FvHeader system="tv" title="Registro maestro de casos"
        subtitle="RTV-001 · Eventos adversos, incidentes, mal funcionamiento y quejas técnicas de dispositivos médicos."
        actions={<Link href="/tecnovigilancia/nuevo" className={buttonVariants({ size: "sm" })}><Plus /> Nuevo reporte</Link>} />
      {!ctx.isMember ? <NotAuthorized isAdmin={ctx.isAdmin} system="tv" /> : error ? <p className="text-sm text-destructive">{error}</p> : cases === null ? <Loading /> : (
        <>
          {ind && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Kpi label="Casos abiertos" value={ind.abiertos ?? 0} hint={`${ind.total ?? 0} registrados`} />
              <Kpi label="Notificaciones pendientes" value={ind.notificacion_pendiente ?? 0}
                hint={ind.notificacion_vencida ? `${ind.notificacion_vencida} vencida(s)` : "Ninguna vencida"} alert={!!ind.notificacion_vencida} />
              <Kpi label="Registrados en 1 día hábil (meta ≥ 95 %)" value={pct(ind.registrados_en_plazo, ind.total)} />
              <Kpi label="Graves escalados de inmediato (meta 100 %)" value={pct(ind.graves_escalados, ind.graves)} hint={`${ind.graves ?? 0} grave(s)`} />
              <Kpi label="Notificados en plazo (meta 100 %)" value={pct(ind.notificados_en_plazo, ind.notificados)} />
              <Kpi label="Con decisión de reportabilidad" value={pct(ind.con_decision, ind.total)} />
              <Kpi label="Tareas vencidas" value={ind.tareas_vencidas ?? 0} alert={!!ind.tareas_vencidas} />
              <Kpi label="Alertas / CAPA abiertas" value={`${ind.alertas_abiertas ?? 0} / ${ind.capas_abiertas ?? 0}`} />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Input placeholder="Buscar por código, equipo, modelo, serie, lote…" value={q} onChange={(e) => setQ(e.target.value)} className="h-9 max-w-sm" />
            <select className={cn(fieldClass, "w-auto")} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Todos los estados</option>
              {Object.entries(TV_STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
              {cases.length === 0 ? "Aún no hay casos registrados." : "Ningún caso coincide con el filtro."}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-[11px] tracking-wide text-muted-foreground uppercase">
                  <tr><th className="px-3 py-2">Código</th><th className="px-3 py-2">Estado</th><th className="px-3 py-2">Recepción</th><th className="px-3 py-2">Dispositivo</th><th className="px-3 py-2">Evento</th><th className="px-3 py-2">Consecuencia</th><th className="px-3 py-2">Límite ARCSA</th><th className="px-3 py-2">Responsable</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filtered.map((c) => {
                    const overdue = c.status === "notificacion_pendiente" && c.report_deadline && new Date(c.report_deadline) < new Date();
                    return (
                      <tr key={c.id} className="hover:bg-muted/40">
                        <td className="px-3 py-2 font-mono text-xs"><Link href={`/tecnovigilancia/${c.id}`} className="font-medium text-primary hover:underline">{c.code}</Link></td>
                        <td className="px-3 py-2"><StatusBadge status={c.status} labels={TV_STATUS_LABEL} /></td>
                        <td className="px-3 py-2 whitespace-nowrap">{fmtDate(c.received_at)}</td>
                        <td className="px-3 py-2"><div className="font-medium">{c.device_name}</div><div className="text-[11px] text-muted-foreground">{[c.model, c.serial_number && `S/N ${c.serial_number}`, c.lot_number && `Lote ${c.lot_number}`].filter(Boolean).join(" · ")}</div></td>
                        <td className="max-w-xs px-3 py-2"><div className="truncate">{c.event_description}</div></td>
                        <td className="px-3 py-2">{labelOf(TV_CONSEQUENCE, c.consequence)}</td>
                        <td className={cn("px-3 py-2 whitespace-nowrap", overdue && "font-medium text-red-600")}>
                          {overdue && <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />}{c.report_decision === "si" ? fmtDate(c.report_deadline) : "—"}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{ctx.nameOf(c.assigned_to)}</td>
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
      <Registro />
    </FvBrandGate>
  );
}
