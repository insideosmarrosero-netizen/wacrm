"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarClock, History, Loader2, Pause, Play, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { hasMinRole } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/client";
import {
  ACTION_LABEL,
  WEEKDAYS,
  buildSchedule,
  describeSchedule,
  fmtEcuador,
  type CampaignAction,
} from "@/lib/operaciones/meta-ads";
import { cn } from "@/lib/utils";
import { MetaPanel, type MetaCampaign } from "./integraciones";
import { ErrorNote, fieldClass } from "./shared";

type Schedule = {
  id: string;
  campaign_id: string;
  campaign_name: string | null;
  action: CampaignAction;
  kind: "once" | "weekly";
  run_at: string | null;
  time_of_day: string | null;
  weekdays: number[];
  enabled: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
};

type LogRow = {
  id: string;
  campaign_id: string;
  campaign_name: string | null;
  action: string;
  source: "manual" | "programado";
  ok: boolean;
  error: string | null;
  created_at: string;
};

/** Meta Ads page: campaigns with pause/activate, schedules and history. */
export function MetaAdsManager() {
  const { accountId, accountRole } = useAuth();
  const canManage = !!accountRole && hasMinRole(accountRole, "admin");
  const [campaigns, setCampaigns] = useState<MetaCampaign[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [log, setLog] = useState<LogRow[]>([]);
  const [dbError, setDbError] = useState<string | null>(null);

  const loadDb = useCallback(async () => {
    if (!accountId) return;
    const db = createClient();
    const [s, l] = await Promise.all([
      db
        .from("meta_ads_schedules")
        .select("id, campaign_id, campaign_name, action, kind, run_at, time_of_day, weekdays, enabled, next_run_at, last_run_at")
        .eq("account_id", accountId)
        .order("created_at", { ascending: false }),
      db
        .from("meta_ads_log")
        .select("id, campaign_id, campaign_name, action, source, ok, error, created_at")
        .eq("account_id", accountId)
        .order("created_at", { ascending: false })
        .limit(30),
    ]);
    setDbError(s.error?.message ?? l.error?.message ?? null);
    setSchedules((s.data ?? []) as Schedule[]);
    setLog((l.data ?? []) as LogRow[]);
  }, [accountId]);

  useEffect(() => {
    loadDb();
  }, [loadDb]);

  const toggle = async (c: MetaCampaign, reload: () => void) => {
    const estado: CampaignAction = c.effective_status === "ACTIVE" ? "PAUSED" : "ACTIVE";
    const verb = estado === "PAUSED" ? "pausar" : "activar";
    if (!window.confirm(`¿Seguro que quieres ${verb} la campaña "${c.name}" en Meta?`)) return;
    setBusy(c.id);
    try {
      const res = await fetch(`/api/meta-ads/campanas/${encodeURIComponent(c.id)}/estado`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || `Error ${res.status}`);
      toast.success(estado === "PAUSED" ? "Campaña pausada." : "Campaña activada.");
      reload();
    } catch (e) {
      toast.error(`No se pudo ${verb}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
      loadDb();
    }
  };

  return (
    <div className="space-y-6">
      <MetaPanel
        full
        onCampaigns={setCampaigns}
        campaignAction={
          canManage
            ? (c, reload) =>
                c.effective_status === "ACTIVE" || c.effective_status === "PAUSED" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    disabled={busy !== null}
                    onClick={() => toggle(c, reload)}
                    aria-label={`${c.effective_status === "ACTIVE" ? "Pausar" : "Activar"} ${c.name}`}
                  >
                    {busy === c.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : c.effective_status === "ACTIVE" ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    {c.effective_status === "ACTIVE" ? "Pausar" : "Activar"}
                  </Button>
                ) : null
            : undefined
        }
      />
      {dbError && <ErrorNote text={`No se pudieron leer las programaciones: ${dbError}`} />}
      <SchedulesCard
        accountId={accountId}
        canManage={canManage}
        campaigns={campaigns}
        schedules={schedules}
        onChange={loadDb}
      />
      <HistoryCard log={log} />
    </div>
  );
}

function SchedulesCard({
  accountId,
  canManage,
  campaigns,
  schedules,
  onChange,
}: {
  accountId: string | null;
  canManage: boolean;
  campaigns: MetaCampaign[];
  schedules: Schedule[];
  onChange: () => void;
}) {
  const [campaignId, setCampaignId] = useState("");
  const [action, setAction] = useState<CampaignAction>("PAUSED");
  const [kind, setKind] = useState<"once" | "weekly">("once");
  const [local, setLocal] = useState("");
  const [time, setTime] = useState("08:00");
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameOf = (id: string, fallback: string | null) => campaigns.find((c) => c.id === id)?.name || fallback || id;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId) return;
    const row = buildSchedule(
      { campaign_id: campaignId, campaign_name: nameOf(campaignId, null), action, kind, local, time, weekdays: days },
      new Date(),
    );
    if ("error" in row) {
      setError(row.error);
      return;
    }
    setError(null);
    setSaving(true);
    const { error: dbError } = await createClient()
      .from("meta_ads_schedules")
      .insert({ ...row, account_id: accountId });
    setSaving(false);
    if (dbError) {
      setError(dbError.message);
      return;
    }
    toast.success("Programación guardada.");
    setLocal("");
    onChange();
  };

  const setEnabled = async (s: Schedule, enabled: boolean) => {
    const { error: dbError } = await createClient().from("meta_ads_schedules").update({ enabled }).eq("id", s.id);
    if (dbError) toast.error(dbError.message);
    onChange();
  };

  const remove = async (s: Schedule) => {
    if (!window.confirm(`¿Eliminar la programación "${describeSchedule(s)}"?`)) return;
    const { error: dbError } = await createClient().from("meta_ads_schedules").delete().eq("id", s.id);
    if (dbError) toast.error(dbError.message);
    onChange();
  };

  return (
    <section className="rounded-xl border border-border bg-card">
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        <CalendarClock className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold text-foreground">Programaciones</h3>
        <span className="ml-auto text-[11px] text-muted-foreground">Hora de Ecuador · se revisa cada minuto</span>
      </header>
      <div className="space-y-4 px-4 py-3">
        {canManage && (
          <form onSubmit={save} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1 text-xs text-muted-foreground lg:col-span-2">
              Campaña
              <select className={fieldClass} value={campaignId} onChange={(e) => setCampaignId(e.target.value)} required>
                <option value="">{campaigns.length ? "Elige una campaña" : "Cargando campañas…"}</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs text-muted-foreground">
              Acción
              <select className={fieldClass} value={action} onChange={(e) => setAction(e.target.value as CampaignAction)}>
                <option value="PAUSED">Pausar</option>
                <option value="ACTIVE">Activar</option>
              </select>
            </label>
            <label className="space-y-1 text-xs text-muted-foreground">
              Cuándo
              <select className={fieldClass} value={kind} onChange={(e) => setKind(e.target.value as "once" | "weekly")}>
                <option value="once">Una vez</option>
                <option value="weekly">Cada semana</option>
              </select>
            </label>
            {kind === "once" ? (
              <label className="space-y-1 text-xs text-muted-foreground lg:col-span-2">
                Fecha y hora
                <input type="datetime-local" className={fieldClass} value={local} onChange={(e) => setLocal(e.target.value)} required />
              </label>
            ) : (
              <>
                <fieldset className="space-y-1 text-xs text-muted-foreground">
                  <legend>Días</legend>
                  <div className="flex gap-1">
                    {WEEKDAYS.map((d) => {
                      const on = days.includes(d.n);
                      return (
                        <button
                          key={d.n}
                          type="button"
                          aria-pressed={on}
                          aria-label={d.label}
                          onClick={() => setDays(on ? days.filter((x) => x !== d.n) : [...days, d.n])}
                          className={cn(
                            "h-9 w-8 rounded-md border text-xs font-medium",
                            on ? "border-primary bg-primary text-primary-foreground" : "border-input text-foreground",
                          )}
                        >
                          {d.short}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
                <label className="space-y-1 text-xs text-muted-foreground">
                  Hora
                  <input type="time" className={fieldClass} value={time} onChange={(e) => setTime(e.target.value)} required />
                </label>
              </>
            )}
            <div className="flex items-end gap-2 lg:col-span-2">
              <Button type="submit" size="sm" disabled={saving || !campaignId}>
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Programar
              </Button>
              {error && <p className="text-xs text-red-600">{error}</p>}
            </div>
          </form>
        )}
        {schedules.length ? (
          <ul className="divide-y divide-border">
            {schedules.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-foreground">{nameOf(s.campaign_id, s.campaign_name)}</p>
                  <p className="text-xs text-muted-foreground">
                    {describeSchedule(s)}
                    {" · "}
                    {s.enabled ? `próxima: ${fmtEcuador(s.next_run_at)}` : s.kind === "once" && s.last_run_at ? "ejecutada" : "en pausa"}
                  </p>
                </div>
                {canManage && (
                  <div className="flex items-center gap-1">
                    {!(s.kind === "once" && s.last_run_at) && (
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setEnabled(s, !s.enabled)}>
                        {s.enabled ? "Desactivar" : "Reactivar"}
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => remove(s)} aria-label="Eliminar programación">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-4 text-center text-sm text-muted-foreground">Sin programaciones.</p>
        )}
      </div>
    </section>
  );
}

function HistoryCard({ log }: { log: LogRow[] }) {
  return (
    <section className="rounded-xl border border-border bg-card">
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        <History className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold text-foreground">Historial de cambios</h3>
      </header>
      <div className="px-4 py-3">
        {log.length ? (
          <ul className="divide-y divide-border">
            {log.map((r) => (
              <li key={r.id} className="py-2 text-sm">
                <p className="text-foreground">
                  <span className={r.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-600"}>{r.ok ? "✓" : "✗"}</span>{" "}
                  {r.action === "ACTIVE" || r.action === "PAUSED" ? ACTION_LABEL[r.action] : r.action} · {r.campaign_name || r.campaign_id}
                </p>
                <p className="text-xs text-muted-foreground">
                  {fmtEcuador(r.created_at)} · {r.source === "manual" ? "manual" : "programado"}
                  {r.error ? ` · ${r.error}` : ""}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-4 text-center text-sm text-muted-foreground">Aún no hay cambios.</p>
        )}
      </div>
    </section>
  );
}
