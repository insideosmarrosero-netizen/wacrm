"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import {
  CONTRACT_STATUS_LABEL,
  CONTRACT_STATUS_TONE,
  KIND_LABEL,
  contractMoney,
  type Contract,
  type ContractStatus,
} from "@/lib/contratos/model";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass, fmtDate, memberName, useMembers } from "@/components/operaciones/shared";
import { TemplatesButton } from "./plantillas";
import { UploadContractButton } from "./subir";

const TONE_CLASS: Record<string, string> = {
  muted: "bg-muted text-muted-foreground",
  warn: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  info: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  ok: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  bad: "bg-red-500/15 text-red-700 dark:text-red-400",
};

export function ContractStatusBadge({ status }: { status: ContractStatus }) {
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium", TONE_CLASS[CONTRACT_STATUS_TONE[status]])}>
      {CONTRACT_STATUS_LABEL[status]}
    </span>
  );
}

const FILTERS: { id: "todos" | ContractStatus; label: string }[] = [
  { id: "todos", label: "Todos" },
  { id: "borrador", label: "Borradores" },
  { id: "pendiente_aprobacion", label: "Por aprobar" },
  { id: "aprobado", label: "Listos para firma" },
  { id: "enviado", label: "Enviados" },
  { id: "firmado", label: "Firmados" },
];

export function ContratosLista() {
  const { accountId, isOwner, canSendMessages } = useAuth();
  const members = useMembers();
  const [rows, setRows] = useState<Contract[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("todos");
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    if (!accountId) return;
    const { data, error: err } = await createClient()
      .from("ops_contracts")
      .select("id, number, kind, status, client_name, title, subtotal, currency, created_by, created_at, signed_at")
      .eq("account_id", accountId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (err) setError("No se pudieron cargar los contratos.");
    else {
      setError(null);
      setRows((data ?? []) as Contract[]);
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
        (filter === "todos" || r.status === filter) &&
        (!term || `${r.number} ${r.client_name} ${r.title ?? ""}`.toLowerCase().includes(term)),
    );
  }, [rows, filter, q]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of rows ?? []) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
          <input
            className={cn(fieldClass, "pl-8")}
            placeholder="Buscar por número o cliente"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Buscar contratos"
          />
        </div>
        {canSendMessages && <UploadContractButton />}
        {isOwner && <TemplatesButton />}
      </div>
      <p className="text-xs text-muted-foreground">
        Para crear un contrato, abre una cotización aprobada y usa «Contrato», o sube uno ya redactado en PDF.
      </p>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filtrar por estado">
        {FILTERS.map((f) => {
          const n = f.id === "todos" ? rows?.length ?? 0 : counts[f.id] ?? 0;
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
          {rows.length === 0 ? "Aún no hay contratos." : "Ningún contrato coincide con el filtro."}
        </p>
      )}
      {shown.length > 0 && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Número</th>
                <th className="px-3 py-2 font-medium">Cliente</th>
                <th className="hidden px-3 py-2 font-medium sm:table-cell">Tipo</th>
                <th className="hidden px-3 py-2 font-medium md:table-cell">Asesor</th>
                <th className="hidden px-3 py-2 font-medium sm:table-cell">Creado</th>
                <th className="px-3 py-2 text-right font-medium">Valor sin IVA</th>
                <th className="px-3 py-2 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-t hover:bg-muted/40">
                  <td className="px-3 py-2 font-medium">
                    <Link href={`/contratos/${r.id}`} className="text-primary hover:underline">
                      {r.number}
                    </Link>
                  </td>
                  <td className="px-3 py-2">
                    <div className="max-w-[260px] truncate">{r.client_name || <span className="text-muted-foreground">Sin cliente</span>}</div>
                  </td>
                  <td className="hidden px-3 py-2 sm:table-cell">{KIND_LABEL[r.kind]}</td>
                  <td className="hidden px-3 py-2 md:table-cell">{memberName(members, r.created_by)}</td>
                  <td className="hidden px-3 py-2 sm:table-cell">{fmtDate(r.created_at)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{Number(r.subtotal) > 0 ? contractMoney(r.subtotal, r.currency) : "—"}</td>
                  <td className="px-3 py-2">
                    <ContractStatusBadge status={r.status} />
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
