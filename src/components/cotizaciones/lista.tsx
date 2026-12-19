"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FilePlus2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import {
  DEFAULT_SETTINGS,
  STATUS_LABEL,
  STATUS_TONE,
  addDays,
  money,
  type Quote,
  type QuoteSettings,
  type QuoteStatus,
} from "@/lib/cotizaciones/model";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass, fmtDate, memberName, useMembers } from "@/components/operaciones/shared";

const TONE_CLASS: Record<string, string> = {
  muted: "bg-muted text-muted-foreground",
  warn: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  info: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  ok: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  bad: "bg-red-500/15 text-red-700 dark:text-red-400",
};

export function StatusBadge({ status }: { status: QuoteStatus }) {
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium", TONE_CLASS[STATUS_TONE[status]])}>
      {STATUS_LABEL[status]}
    </span>
  );
}

const FILTERS: { id: "todas" | QuoteStatus; label: string }[] = [
  { id: "todas", label: "Todas" },
  { id: "borrador", label: "Borradores" },
  { id: "pendiente_aprobacion", label: "Por aprobar" },
  { id: "aprobada", label: "Aprobadas" },
  { id: "enviada", label: "Enviadas" },
  { id: "aceptada", label: "Aceptadas" },
  { id: "rechazada", label: "Rechazadas" },
];

export async function loadSettings(accountId: string): Promise<QuoteSettings> {
  const { data } = await createClient().from("ops_quote_settings").select("*").eq("account_id", accountId).maybeSingle();
  return { ...DEFAULT_SETTINGS, ...((data as Partial<QuoteSettings> | null) ?? {}) };
}

export function CotizacionesLista() {
  const { accountId, canSendMessages } = useAuth();
  const router = useRouter();
  const members = useMembers();
  const [rows, setRows] = useState<Quote[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("todas");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const { data, error: err } = await createClient()
      .from("ops_quotes")
      .select("*")
      .eq("account_id", accountId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (err) setError("No se pudieron cargar las cotizaciones.");
    else {
      setError(null);
      setRows((data ?? []) as Quote[]);
    }
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load
    load();
  }, [load]);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (rows ?? []).filter(
      (r) =>
        (filter === "todas" || r.status === filter) &&
        (!term || `${r.number} ${r.client_name} ${r.title ?? ""}`.toLowerCase().includes(term)),
    );
  }, [rows, filter, q]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of rows ?? []) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);

  const create = async () => {
    if (!accountId) return;
    setCreating(true);
    const s = await loadSettings(accountId);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Guayaquil" });
    const { data, error: err } = await createClient()
      .from("ops_quotes")
      .insert({
        account_id: accountId,
        issue_date: today,
        valid_until: addDays(today, s.validity_days),
        iva_rate: s.iva_rate,
        payment_terms: s.payment_terms,
        delivery_terms: s.delivery_terms,
        warranty_terms: s.warranty_terms,
        import_note: s.import_note,
      })
      .select("id")
      .single();
    setCreating(false);
    if (err || !data) {
      toast.error("No se pudo crear la cotización.");
      return;
    }
    router.push(`/cotizaciones/${data.id}`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
          <input
            className={cn(fieldClass, "pl-8")}
            placeholder="Buscar por número, cliente o asunto"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Buscar cotizaciones"
          />
        </div>
        {canSendMessages && (
          <Button onClick={create} disabled={creating}>
            <FilePlus2 className="size-4" aria-hidden />
            {creating ? "Creando…" : "Nueva cotización"}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filtrar por estado">
        {FILTERS.map((f) => {
          const n = f.id === "todas" ? rows?.length ?? 0 : counts[f.id] ?? 0;
          return (
            <button
              key={f.id}
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs transition-colors",
                filter === f.id ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted",
              )}
            >
              {f.label} <span className="opacity-70">{n}</span>
            </button>
          );
        })}
      </div>

      {error && <ErrorNote text={error} />}
      {rows === null && !error && <p className="py-10 text-center text-sm text-muted-foreground">Cargando…</p>}
      {rows !== null && shown.length === 0 && (
        <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          {rows.length === 0 ? "Aún no hay cotizaciones. Crea la primera con «Nueva cotización»." : "Ninguna cotización coincide con el filtro."}
        </p>
      )}
      {shown.length > 0 && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Número</th>
                <th className="px-3 py-2 font-medium">Cliente</th>
                <th className="hidden px-3 py-2 font-medium md:table-cell">Asesor</th>
                <th className="hidden px-3 py-2 font-medium sm:table-cell">Fecha</th>
                <th className="px-3 py-2 text-right font-medium">Total</th>
                <th className="px-3 py-2 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-t hover:bg-muted/40">
                  <td className="px-3 py-2 font-medium">
                    <Link href={`/cotizaciones/${r.id}`} className="text-primary hover:underline">
                      {r.number}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    <div className="max-w-[260px] truncate">{r.client_name || <span className="text-muted-foreground">Sin cliente</span>}</div>
                    {r.title && <div className="max-w-[260px] truncate text-xs text-muted-foreground">{r.title}</div>}
                  </td>
                  <td className="hidden px-3 py-2 md:table-cell">{memberName(members, r.created_by)}</td>
                  <td className="hidden px-3 py-2 sm:table-cell">{fmtDate(r.issue_date)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(r.total, r.currency)}</td>
                  <td className="px-3 py-2">
                    <StatusBadge status={r.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
