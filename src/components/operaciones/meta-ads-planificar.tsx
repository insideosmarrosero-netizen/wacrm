"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { hasMinRole } from "@/lib/auth/roles";
import {
  PLAN_COLUMNS,
  PLAN_STATE_LABEL,
  STALE_SEND_MS,
  addMonths,
  daysInMonth,
  ecuadorToday,
  fmtUsd,
  monthBar,
  monthName,
  planDays,
  planState,
  shortDate,
  type Plan,
  type PlanState,
} from "@/lib/operaciones/meta-ads-plan";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { PlanForm } from "./meta-ads-plan-form";
import { ErrorNote } from "./shared";

const BAR: Record<PlanState, string> = {
  active: "border border-primary bg-primary",
  paused: "border border-primary bg-[#bfe9ab] dark:bg-primary/40",
  live: "border border-primary bg-[#bfe9ab] dark:bg-primary/40",
  ended: "border border-muted-foreground/40 bg-muted-foreground/30",
  sending: "animate-pulse border border-primary bg-primary/20",
  draft: "border-2 border-dashed border-muted-foreground bg-card",
  error: "border-2 border-dashed border-red-600 bg-card",
  gone: "border-2 border-dashed border-muted-foreground/60 bg-card",
};

const EDITABLE = new Set<PlanState>(["draft", "error"]);

/** Plan view: the month's campaigns on a calendar, and the form that creates them. */
export function MetaAdsPlanner() {
  const { accountId, accountRole } = useAuth();
  const canManage = !!accountRole && hasMinRole(accountRole, "admin");
  const today = ecuadorToday();
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [live, setLive] = useState<Map<string, string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Plans whose send was cut off: the server lets them be sent again. */
  const [stale, setStale] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Plan | "new" | null>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const { data, error: dbError } = await createClient()
      .from("meta_ads_plans")
      .select(PLAN_COLUMNS)
      .eq("account_id", accountId)
      .order("starts_on")
      .order("created_at");
    setError(dbError ? `No se pudo leer el plan: ${dbError.message}` : null);
    const rows = (data ?? []) as unknown as Plan[];
    setPlans(rows);
    setStale(new Set(rows.filter((p) => p.status === "sending" && Date.now() - Date.parse(p.updated_at) > STALE_SEND_MS).map((p) => p.id)));
    if (!rows.some((p) => p.status === "sent")) return;
    const res = await fetch("/api/meta-ads/datos?fuente=meta_campanas", { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? await res.json().catch(() => null) : null;
    const list = body?.outputs?.campanas as { id: string; effective_status: string }[] | undefined;
    setLive(Array.isArray(list) ? new Map(list.map((c) => [c.id, c.effective_status])) : null);
  }, [accountId]);

  useEffect(() => {
    const start = async () => {
      await load();
    };
    start();
  }, [load]);

  const remove = async (p: Plan) => {
    if (!window.confirm(`¿Quitar "${p.name}" del plan?`)) return;
    const res = await fetch(`/api/meta-ads/planes/${p.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      toast.error(body?.error || "No se pudo quitar la campaña.");
    }
    load();
  };

  const retry = async (p: Plan) => {
    setStale((old) => new Set([...old].filter((id) => id !== p.id)));
    const res = await fetch(`/api/meta-ads/planes/${p.id}/enviar`, { method: "POST" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (res?.ok) setNotice(`${p.name} ya está en Meta, en pausa.`);
    else toast.error(body?.error || "No se pudo enviar la campaña.");
    load();
  };

  if (editing) {
    return (
      <PlanForm
        plan={editing === "new" ? null : editing}
        today={today}
        backLabel={`Plan de ${monthName(month, today)}`}
        onBack={() => {
          setEditing(null);
          load();
        }}
        onDone={(saved, message) => {
          setEditing(null);
          setNotice(message);
          setMonth(saved.starts_on.slice(0, 7));
          load();
        }}
      />
    );
  }

  const rows = (plans ?? []).flatMap((p) => {
    const bar = monthBar(p, month);
    return bar ? [{ p, bar, state: planState(p, live, today), total: p.daily_budget_cents * planDays(p.starts_on, p.ends_on) }] : [];
  });
  const counted = rows.filter((r) => r.state !== "gone");
  const total = counted.reduce((sum, r) => sum + r.total, 0);
  const days = daysInMonth(month);
  const weeks = [1, 8, 15, 22, 29].filter((d) => d <= days);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <h2 className="text-2xl font-bold text-foreground">Plan de {monthName(month, today)}</h2>
            <Button variant="ghost" size="icon" className="h-11 w-9" aria-label="Mes anterior" onClick={() => setMonth(addMonths(month, -1))}>
              <ChevronLeft className="h-5 w-5" />
            </Button>
            <Button variant="ghost" size="icon" className="h-11 w-9" aria-label="Mes siguiente" onClick={() => setMonth(addMonths(month, 1))}>
              <ChevronRight className="h-5 w-5" />
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            {plans ? `${counted.length} ${counted.length === 1 ? "campaña" : "campañas"} · ${fmtUsd(total)} previstos` : "Cargando…"}
          </p>
        </div>
        {canManage && (
          <Button
            className="h-11 px-4"
            onClick={() => {
              setNotice(null);
              setEditing("new");
            }}
          >
            <Plus className="h-4 w-4" /> Nueva campaña
          </Button>
        )}
      </div>

      {notice && (
        <div role="status" className="rounded-xl bg-primary-soft p-3 text-sm font-medium text-foreground">
          {notice}
        </div>
      )}
      {error && <ErrorNote text={error} />}

      <section aria-label="Calendario de campañas" className="rounded-xl border border-border bg-card px-4 pb-2 pt-4">
        <div className="grid sm:grid-cols-[220px_minmax(0,1fr)] sm:gap-x-4">
          <div className="hidden sm:block" />
          <div className="relative h-5 text-xs text-muted-foreground" aria-hidden="true">
            {weeks.map((d) => (
              <span key={d} className="absolute border-l border-border pl-1.5" style={{ left: `${((d - 1) / days) * 100}%` }}>
                {d}
              </span>
            ))}
          </div>
        </div>
        {plans && !rows.length && (
          <p className="py-10 text-center text-sm text-muted-foreground">No hay campañas en {monthName(month, today)}.</p>
        )}
        <ul className="divide-y divide-border">
          {rows.map(({ p, bar, state, total: planned }) => (
            <li key={p.id} className="grid gap-2 py-3.5 sm:grid-cols-[220px_minmax(0,1fr)] sm:items-center sm:gap-x-4">
              <div className="flex min-w-0 items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-foreground">{p.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {shortDate(p.starts_on)} al {shortDate(p.ends_on)}
                  </p>
                </div>
                {canManage && EDITABLE.has(state) && (
                  <Button
                    variant="outline"
                    className="h-9"
                    aria-label={`Abrir ${p.name}`}
                    onClick={() => {
                      setNotice(null);
                      setEditing(p);
                    }}
                  >
                    Abrir
                  </Button>
                )}
                {canManage && stale.has(p.id) && (
                  <Button variant="outline" className="h-9" aria-label={`Reintentar ${p.name}`} onClick={() => retry(p)}>
                    Reintentar
                  </Button>
                )}
                {canManage && (EDITABLE.has(state) || state === "gone") && (
                  <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Quitar ${p.name} del plan`} onClick={() => remove(p)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
              <div className="min-w-0">
                <div className="relative h-8 overflow-hidden rounded-lg bg-muted">
                  {weeks.slice(1).map((d) => (
                    <span key={d} className="absolute inset-y-0 w-px bg-border" style={{ left: `${((d - 1) / days) * 100}%` }} />
                  ))}
                  <span className={cn("absolute inset-y-1 rounded-md", BAR[state])} style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />
                </div>
                <div className="mt-1.5 flex justify-between gap-3 text-sm">
                  <span className={cn("font-semibold", state === "error" ? "text-red-700 dark:text-red-400" : "text-foreground")}>{PLAN_STATE_LABEL[state]}</span>
                  <span className="tabular-nums text-foreground">
                    {fmtUsd(p.daily_budget_cents)} al día · {fmtUsd(planned)}
                  </span>
                </div>
                {state === "error" && p.error && <p className="mt-1 text-sm text-red-700 dark:text-red-400">{p.error}</p>}
              </div>
            </li>
          ))}
        </ul>
        <p className="border-t border-border py-3 text-sm text-muted-foreground">
          Un borrador vive solo en el CRM. En pausa ya está en Meta, pero no gasta hasta que la actives en Administrar.
        </p>
      </section>
    </div>
  );
}
