"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FilePlus2, Search, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { createBlankInvoice } from "@/lib/facturacion/client";
import {
  STATUS_LABEL,
  STATUS_TONE,
  invoiceNumber,
  money,
  type Invoice,
  type InvoiceStatus,
} from "@/lib/facturacion/model";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass, fmtDate } from "@/components/operaciones/shared";

const TONE_CLASS: Record<string, string> = {
  muted: "bg-muted text-muted-foreground",
  warn: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  info: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  ok: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  bad: "bg-red-500/15 text-red-700 dark:text-red-400",
};

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium", TONE_CLASS[STATUS_TONE[status]])}>
      {STATUS_LABEL[status]}
    </span>
  );
}

const FILTERS: { id: "todas" | InvoiceStatus; label: string }[] = [
  { id: "todas", label: "Todas" },
  { id: "borrador", label: "Borradores" },
  { id: "recibida", label: "En el SRI" },
  { id: "autorizada", label: "Autorizadas" },
  { id: "devuelta", label: "Devueltas" },
  { id: "no_autorizada", label: "No autorizadas" },
  { id: "anulada", label: "Anuladas" },
];

type Row = Pick<
  Invoice,
  | "id"
  | "status"
  | "ambiente"
  | "estab"
  | "pto_emi"
  | "secuencial"
  | "comprador_razon_social"
  | "comprador_id"
  | "fecha_emision"
  | "total"
  | "sent_at"
>;

export function FacturasLista() {
  const { accountId, canSendMessages, isOwner } = useAuth();
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [ambiente, setAmbiente] = useState<1 | 2 | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("todas");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const db = createClient();
    const [{ data, error: err }, { data: s }] = await Promise.all([
      db
        .from("fe_invoices")
        .select("id, status, ambiente, estab, pto_emi, secuencial, comprador_razon_social, comprador_id, fecha_emision, total, sent_at")
        .eq("account_id", accountId)
        .order("created_at", { ascending: false })
        .limit(500),
      db.from("fe_settings").select("ambiente").eq("account_id", accountId).maybeSingle(),
    ]);
    setAmbiente(((s?.ambiente as 1 | 2 | undefined) ?? 1));
    if (err) setError("No se pudieron cargar las facturas.");
    else {
      setError(null);
      setRows((data ?? []) as Row[]);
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
        (!term || `${invoiceNumber(r) ?? ""} ${r.comprador_razon_social} ${r.comprador_id}`.toLowerCase().includes(term)),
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
    try {
      const id = await createBlankInvoice(accountId);
      router.push(`/facturacion/${id}`);
    } catch {
      toast.error("No se pudo crear la factura.");
      setCreating(false);
    }
  };

  return (
    <div className="space-y-4">
      {ambiente === 1 && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          Estás en el <strong>ambiente de pruebas</strong> del SRI: las facturas que emitas aquí no tienen validez tributaria.
          {isOwner && (
            <>
              {" "}
              Cámbialo a producción en <Link href="/facturacion/configuracion" className="underline">Configuración</Link> cuando
              hayas probado.
            </>
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
          <input
            className={cn(fieldClass, "pl-8")}
            placeholder="Buscar por número, cliente o RUC"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Buscar facturas"
          />
        </div>
        <Link href="/facturacion/configuracion" className={buttonVariants({ variant: "outline" })}>
          <Settings2 className="size-4" aria-hidden /> Configuración
        </Link>
        {canSendMessages && (
          <Button onClick={create} disabled={creating}>
            <FilePlus2 className="size-4" aria-hidden />
            {creating ? "Creando…" : "Nueva factura"}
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
          {rows.length === 0
            ? "Aún no hay facturas. Crea una con «Nueva factura» o desde una cotización con «Facturar»."
            : "Ninguna factura coincide con el filtro."}
        </p>
      )}
      {shown.length > 0 && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Número</th>
                <th className="px-3 py-2 font-medium">Cliente</th>
                <th className="hidden px-3 py-2 font-medium sm:table-cell">Fecha</th>
                <th className="px-3 py-2 text-right font-medium">Total</th>
                <th className="px-3 py-2 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-t hover:bg-muted/40">
                  <td className="px-3 py-2 font-medium">
                    <Link href={`/facturacion/${r.id}`} className="text-primary hover:underline">
                      {invoiceNumber(r) ?? "Sin número"}
                    </Link>
                    {r.ambiente === 1 && <span className="ml-1 text-xs text-amber-600">(pruebas)</span>}
                  </td>
                  <td className="px-3 py-2">
                    <div className="max-w-[260px] truncate">
                      {r.comprador_razon_social || <span className="text-muted-foreground">Sin cliente</span>}
                    </div>
                    {r.comprador_id && <div className="text-xs text-muted-foreground">{r.comprador_id}</div>}
                  </td>
                  <td className="hidden px-3 py-2 sm:table-cell">{fmtDate(r.fecha_emision)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(r.total)}</td>
                  <td className="px-3 py-2">
                    <InvoiceStatusBadge status={r.status} />
                    {r.sent_at && <div className="text-xs text-muted-foreground">Enviada al cliente</div>}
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
