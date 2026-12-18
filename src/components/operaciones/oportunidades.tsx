"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ErrorNote, fmtDate, memberName, useMembers } from "./shared";

interface Pipeline {
  id: string;
  name: string;
}
interface Stage {
  id: string;
  pipeline_id: string;
  name: string;
  position: number;
  color: string;
}
interface Deal {
  id: string;
  pipeline_id: string;
  stage_id: string;
  title: string;
  value: number;
  currency: string | null;
  status: "open" | "won" | "lost";
  expected_close_date: string | null;
  assigned_to: string | null;
}

const usd = (n: number) => n.toLocaleString("es-EC", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function OportunidadesTab() {
  const members = useMembers();
  const [pipelines, setPipelines] = useState<Pipeline[] | null>(null);
  const [stages, setStages] = useState<Stage[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [p, s, d] = await Promise.all([
      supabase.from("pipelines").select("id, name").order("name"),
      supabase.from("pipeline_stages").select("id, pipeline_id, name, position, color").order("position"),
      supabase
        .from("deals")
        .select("id, pipeline_id, stage_id, title, value, currency, status, expected_close_date, assigned_to")
        .order("expected_close_date", { ascending: true, nullsFirst: false })
        .limit(1000),
    ]);
    const err = p.error || s.error || d.error;
    if (err) {
      setError(err.message);
      return;
    }
    setError(null);
    setPipelines((p.data ?? []) as Pipeline[]);
    setStages((s.data ?? []) as Stage[]);
    setDeals(((d.data ?? []) as Deal[]).map((x) => ({ ...x, value: Number(x.value) || 0 })));
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load / dialog reset on open
    load();
  }, [load]);

  // Lines first (the "EBIA · …" pipelines), any other pipeline after.
  const ordered = useMemo(
    () => [...(pipelines ?? [])].sort((a, b) => Number(!a.name.startsWith("EBIA")) - Number(!b.name.startsWith("EBIA"))),
    [pipelines],
  );
  const open = deals.filter((d) => d.status === "open");
  const total = open.reduce((s, d) => s + d.value, 0);

  if (error) return <ErrorNote text={`No se pudieron cargar las oportunidades: ${error}`} />;
  if (pipelines == null) return <p className="py-12 text-center text-sm text-muted-foreground">Cargando oportunidades…</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {open.length} oportunidades abiertas{total ? ` · ${usd(total)} en juego` : ""}. Se crean y mueven en los embudos de cada línea.
        </p>
        <Link href="/pipelines" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
          Abrir embudos
          <ArrowUpRight className="h-4 w-4" />
        </Link>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {ordered.map((p) => {
          const ps = stages.filter((s) => s.pipeline_id === p.id);
          const pd = deals.filter((d) => d.pipeline_id === p.id);
          const po = pd.filter((d) => d.status === "open");
          const won = pd.filter((d) => d.status === "won").length;
          const lost = pd.filter((d) => d.status === "lost").length;
          return (
            <section key={p.id} className="rounded-xl border border-border bg-card p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-foreground">{p.name.replace(/^EBIA · /, "")}</h3>
                <span className="text-xs text-muted-foreground">
                  {po.length} abiertas · {won} ganadas · {lost} perdidas
                </span>
              </div>
              <div className="mt-3 flex gap-1" aria-label="Oportunidades abiertas por etapa">
                {ps.map((s) => {
                  const n = po.filter((d) => d.stage_id === s.id).length;
                  return (
                    <div key={s.id} className="min-w-0 flex-1">
                      <div className="h-1.5 rounded-full" style={{ backgroundColor: n ? s.color : "var(--muted)" }} />
                      <p className="mt-1 truncate text-[11px] text-muted-foreground" title={s.name}>
                        {s.name}
                      </p>
                      <p className="text-sm font-semibold tabular-nums text-foreground">{n}</p>
                    </div>
                  );
                })}
              </div>
              {po.length > 0 && (
                <ul className="mt-3 divide-y divide-border border-t border-border">
                  {po.slice(0, 6).map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                      <span className="min-w-0 truncate text-foreground">{d.title}</span>
                      <span className="shrink-0 text-muted-foreground">
                        {[ps.find((s) => s.id === d.stage_id)?.name, d.value ? usd(d.value) : null, d.expected_close_date ? fmtDate(d.expected_close_date) : null, memberName(members, d.assigned_to)]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
