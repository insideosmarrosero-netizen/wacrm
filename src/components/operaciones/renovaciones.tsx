"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { PHASE_LABEL, renewals, type OpsAccount } from "@/lib/operaciones/clientes";
import { cn } from "@/lib/utils";
import { ErrorNote, fmtDate } from "./shared";

export function RenovacionesTab() {
  const [accounts, setAccounts] = useState<OpsAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    createClient()
      .from("ops_accounts")
      .select("id, name, phase, city, contact_id, modules, monthly_studies, renewal_date, renewal_kind, notes, excluded, updated_at")
      .then(({ data, error: e }) => {
        if (!alive) return;
        if (e) setError(e.message);
        else setAccounts((data ?? []) as OpsAccount[]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const list = useMemo(() => renewals(accounts ?? []), [accounts]);
  const without = (accounts ?? []).filter((a) => !a.renewal_date && !a.excluded).length;

  if (error) return <ErrorNote text={`No se pudieron cargar las renovaciones: ${error}`} />;
  if (accounts == null) return <p className="py-12 text-center text-sm text-muted-foreground">Cargando renovaciones…</p>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Clientes con fecha de renovación, de la más próxima a la más lejana.
        {without ? ` ${without} cliente${without === 1 ? "" : "s"} sin fecha: agrégala en la pestaña Clientes.` : ""}
      </p>
      {list.length ? (
        <div className="divide-y divide-border rounded-xl border border-border bg-card">
          {list.map(({ account: a, days }) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{a.name}</p>
                <p className="text-xs text-muted-foreground">
                  {[a.renewal_kind, PHASE_LABEL[a.phase], a.city].filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm text-foreground">{fmtDate(a.renewal_date)}</p>
                <p
                  className={cn(
                    "text-xs",
                    days < 0 ? "text-red-600 dark:text-red-400" : days <= 30 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground",
                  )}
                >
                  {days < 0 ? `Vencida hace ${-days} días` : days === 0 ? "Vence hoy" : `En ${days} días`}
                </p>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
          Todavía ningún cliente tiene fecha de renovación.
        </p>
      )}
    </div>
  );
}
