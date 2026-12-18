"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, PawPrint, RefreshCw, Stethoscope, User, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import {
  BUCKETS,
  OPS_ENABLED,
  agentLoad,
  buildCartera,
  filterCartera,
  type Bucket,
  type CarteraContact,
  type CarteraConversation,
  type CarteraRow,
} from "@/lib/operaciones/cartera";
import { cn } from "@/lib/utils";

const fieldClass =
  "h-9 min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

type RawContact = {
  id: string;
  name: string | null;
  phone: string | null;
  company: string | null;
  // PostgREST types the embedded tag as an array; at runtime it is one row.
  contact_tags?: { tags: { name: string } | { name: string }[] | null }[] | null;
};

const PAGE = 1000;

/** Reads every row of a query in pages of 1000 (PostgREST's default cap). */
async function readAll<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

function Kpi({ label, value, tone, active, onClick }: { label: string; value: number; tone?: "late" | "warn"; active?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-xl border bg-card p-4 text-left transition-colors hover:bg-muted/40",
        active ? "border-primary ring-2 ring-primary/30" : tone === "late" ? "border-red-500/40" : tone === "warn" ? "border-amber-500/40" : "border-border",
      )}
    >
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums", tone === "late" ? "text-red-600 dark:text-red-400" : tone === "warn" ? "text-amber-600 dark:text-amber-400" : "text-foreground")}>
        {value}
      </p>
    </button>
  );
}

function daysLabel(d: number | null) {
  if (d == null) return "Sin conversación";
  if (d === 0) return "Hoy";
  return d === 1 ? "1 día" : `${d} días`;
}

function LineIcon({ tags }: { tags: string[] }) {
  if (tags.some((t) => /veterin/i.test(t))) return <PawPrint className="h-4 w-4" />;
  if (tags.some((t) => /m[eé]dic/i.test(t))) return <Stethoscope className="h-4 w-4" />;
  return <User className="h-4 w-4" />;
}

function Row({ r, agentName }: { r: CarteraRow; agentName: (id: string | null) => string }) {
  const href = r.conversation ? `/inbox?c=${encodeURIComponent(r.conversation.id)}` : `/contacts`;
  const tone = r.days == null ? "" : r.days >= 60 ? "late" : r.days >= 30 ? "warn" : "";
  return (
    <Link href={href} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-b border-border px-2 py-3 hover:bg-muted/40 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <span className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <LineIcon tags={r.tags} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-foreground">{r.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {r.phone}
          {r.conversation?.last_message_text ? ` · ${r.conversation.last_message_text}` : ""}
        </span>
        {r.tags.length > 0 && (
          <span className="mt-1 flex flex-wrap gap-1">
            {r.tags.map((t) => (
              <span key={t} className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                {t}
              </span>
            ))}
          </span>
        )}
      </span>
      <span className="col-start-2 flex flex-wrap items-center gap-1.5 sm:col-start-3 sm:justify-end">
        <span
          className={cn(
            "rounded-full border px-2 py-0.5 text-[11px] whitespace-nowrap",
            tone === "late" ? "border-red-500/40 text-red-600 dark:text-red-400" : tone === "warn" ? "border-amber-500/40 text-amber-700 dark:text-amber-400" : "border-border text-muted-foreground",
          )}
        >
          {daysLabel(r.days)}
        </span>
        {r.agentId && (
          <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
            <UserCheck className="h-3 w-3" />
            {agentName(r.agentId)}
          </span>
        )}
        {r.unread && <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] text-red-600 dark:text-red-400">Sin leer</span>}
      </span>
    </Link>
  );
}

function Cartera() {
  const { accountId } = useAuth();
  const [contacts, setContacts] = useState<CarteraContact[] | null>(null);
  const [convs, setConvs] = useState<CarteraConversation[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [bucket, setBucket] = useState<Bucket | "">("");
  const [tag, setTag] = useState("");
  const [agent, setAgent] = useState("");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(50);

  const load = useCallback(async () => {
    if (!accountId) return;
    setBusy(true);
    try {
      const supabase = createClient();
      const [ct, cv, pr] = await Promise.all([
        readAll<RawContact>((a, b) =>
          supabase.from("contacts").select("id, name, phone, company, contact_tags(tags(name))").order("created_at", { ascending: false }).range(a, b),
        ),
        readAll<CarteraConversation>((a, b) =>
          supabase
            .from("conversations")
            .select("id, contact_id, status, assigned_agent_id, last_message_at, last_message_text, unread_count")
            .order("last_message_at", { ascending: false })
            .range(a, b),
        ),
        supabase.from("profiles").select("user_id, full_name, email").eq("account_id", accountId),
      ]);
      if (pr.error) throw new Error(pr.error.message);
      setContacts(
        ct.map((c) => ({
          id: c.id,
          name: c.name,
          phone: c.phone,
          company: c.company,
          tags: (c.contact_tags ?? [])
            .flatMap((x) => (Array.isArray(x.tags) ? x.tags : x.tags ? [x.tags] : []))
            .map((t) => t.name)
            .filter((n): n is string => !!n),
        })),
      );
      setConvs(cv);
      setNames(
        Object.fromEntries(
          ((pr.data ?? []) as { user_id: string; full_name: string | null; email: string }[]).map((p) => [
            p.user_id,
            p.full_name?.trim().split(/\s+/)[0] || p.email,
          ]),
        ),
      );
      setLoadedAt(Date.now());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [accountId]);

  useEffect(() => {
    load();
  }, [load]);

  const rows = useMemo(() => (contacts ? buildCartera(contacts, convs) : []), [contacts, convs]);
  const filtered = useMemo(() => filterCartera(rows, { bucket, tag, agent, q }), [rows, bucket, tag, agent, q]);
  const tags = useMemo(() => [...new Set(rows.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b, "es")), [rows]);
  const loadByAgent = useMemo(() => agentLoad(rows), [rows]);
  const count = (b: Bucket) => rows.filter((r) => r.bucket === b).length;
  const agentName = (id: string | null) => (id ? names[id] ?? "Asesor" : "");
  const pick = (b: Bucket) => {
    setBucket((cur) => (cur === b ? "" : b));
    setShown(50);
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-wide text-primary uppercase">Centro de operaciones</p>
          <h1 className="mt-1 text-2xl font-bold text-foreground">Recuperación de cartera</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Clientes según los días sin conversación, su línea y el asesor asignado. Toca un cliente para abrir su conversación.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={busy}>
          <RefreshCw className={cn("mr-1.5 h-4 w-4", busy && "animate-spin")} />
          Actualizar
        </Button>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/5 p-3 text-sm text-red-700 dark:text-red-400">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>No se pudo cargar la cartera: {error}</span>
        </div>
      )}

      {contacts == null && !error ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Cargando la cartera…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Kpi label="Contactos" value={rows.length} active={bucket === ""} onClick={() => setBucket("")} />
            <Kpi label="Activos (< 30 días)" value={count("act")} active={bucket === "act"} onClick={() => pick("act")} />
            <Kpi label="30–60 días" value={count("30")} tone="warn" active={bucket === "30"} onClick={() => pick("30")} />
            <Kpi label="60–90 días" value={count("60")} tone="late" active={bucket === "60"} onClick={() => pick("60")} />
            <Kpi label="Más de 90 días" value={count("90")} tone="late" active={bucket === "90"} onClick={() => pick("90")} />
            <Kpi label="Sin conversación" value={count("sin")} active={bucket === "sin"} onClick={() => pick("sin")} />
          </div>

          <section className="rounded-xl border border-border bg-card p-4">
            <h2 className="text-sm font-semibold text-foreground">Seguimiento por asesor</h2>
            {loadByAgent.length ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {loadByAgent.map((a) => (
                  <button
                    key={a.agentId}
                    type="button"
                    onClick={() => {
                      setAgent((cur) => (cur === a.agentId ? "" : a.agentId));
                      setShown(50);
                    }}
                    aria-pressed={agent === a.agentId}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left text-xs hover:bg-muted/40",
                      agent === a.agentId ? "border-primary ring-2 ring-primary/30" : "border-border",
                    )}
                  >
                    <span className="block text-sm font-medium text-foreground">{agentName(a.agentId)}</span>
                    <span className="text-muted-foreground">
                      {a.assigned} asignadas · {a.open} abiertas
                      {a.unread ? <span className="text-red-600 dark:text-red-400"> · {a.unread} sin leer</span> : null}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">Todavía no hay conversaciones asignadas a un asesor.</p>
            )}
          </section>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setShown(50);
              }}
              placeholder="Buscar nombre o teléfono"
              aria-label="Buscar nombre o teléfono"
              className="h-9 w-full sm:w-64"
            />
            <select className={fieldClass} value={bucket} onChange={(e) => setBucket(e.target.value as Bucket | "")} aria-label="Días sin conversación">
              {BUCKETS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.id ? b.label : "Todos los períodos"}
                </option>
              ))}
            </select>
            <select className={fieldClass} value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Etiqueta">
              <option value="">Todas las etiquetas</option>
              {tags.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select className={fieldClass} value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Asesor">
              <option value="">Todos los asesores</option>
              <option value="__none">Sin asignar</option>
              {Object.entries(names).map(([id, n]) => (
                <option key={id} value={id}>
                  {n}
                </option>
              ))}
            </select>
            <span className="ml-auto text-xs text-muted-foreground">
              {filtered.length} de {rows.length}
              {loadedAt ? ` · actualizado ${new Date(loadedAt).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" })}` : ""}
            </span>
          </div>

          <div className="rounded-xl border border-border bg-card">
            {filtered.length ? (
              filtered.slice(0, shown).map((r) => <Row key={r.contactId} r={r} agentName={agentName} />)
            ) : (
              <p className="py-12 text-center text-sm text-muted-foreground">Ningún cliente coincide con estos filtros.</p>
            )}
          </div>
          {filtered.length > shown && (
            <div className="text-center">
              <Button variant="outline" size="sm" onClick={() => setShown((s) => s + 50)}>
                Mostrar {Math.min(50, filtered.length - shown)} más
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function OperacionesPage() {
  if (!OPS_ENABLED) {
    return <p className="py-16 text-center text-sm text-muted-foreground">Este módulo no está disponible en este CRM.</p>;
  }
  return <Cartera />;
}
