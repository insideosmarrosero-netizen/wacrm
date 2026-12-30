"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/operaciones/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { OIKOS_ENABLED, explainError, type Space } from "@/lib/oikos/casa";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

/** What this member may do: agents write; leaders (admin and owner) approve and delete. */
export function useHouseRole() {
  const { accountId, canSendMessages, isAdmin, isOwner } = useAuth();
  return { accountId, canWrite: canSendMessages, isLeader: isAdmin || isOwner };
}

export function HousePage({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode }) {
  if (!OIKOS_ENABLED) {
    return <p className="py-16 text-center text-sm text-muted-foreground">Este módulo no está disponible en este CRM.</p>;
  }
  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

type Query<T> = () => PromiseLike<{ data: T | null; error: { code?: string; message: string } | null }>;

/** Loads on mount and whenever `query` changes (memoize it). Drops stale answers. */
export function useLoad<T>(query: Query<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    query().then(({ data, error }) => {
      if (!alive) return;
      setError(error ? explainError(error) : null);
      if (!error) setData(data);
    });
    return () => {
      alive = false;
    };
  }, [query, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, error, reload };
}

const spacesQuery = () => createClient().from("oik_spaces").select("*").order("floor").order("name");
export const useSpaces = () => useLoad<Space[]>(spacesQuery);

/** Runs a write and reports the outcome. Returns true when it was saved. */
export async function save(
  write: PromiseLike<{ data?: unknown; error: { code?: string; message: string } | null }>,
  done: string,
): Promise<boolean> {
  const { data, error } = await write;
  if (error) {
    toast.error(explainError(error));
    return false;
  }
  // RLS hides rows instead of failing: with .select(), no rows means nothing changed.
  if (Array.isArray(data) && data.length === 0) {
    toast.error("No se guardó: tu rol no permite este cambio.");
    return false;
  }
  toast.success(done);
  return true;
}

export function State({ error, loading, empty, children }: { error: string | null; loading: boolean; empty?: string | false; children: ReactNode }) {
  if (error) return <ErrorNote text={error} />;
  if (loading) return <p className="py-12 text-center text-sm text-muted-foreground">Cargando…</p>;
  if (empty) return <p className="rounded-xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">{empty}</p>;
  return <>{children}</>;
}

export function Field({ id, label, wide, children }: { id: string; label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn("space-y-1.5", wide && "sm:col-span-2")}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

export function FormDialog({
  open,
  onClose,
  title,
  description,
  onSubmit,
  canSubmit,
  submitLabel = "Guardar",
  onDelete,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  onSubmit: () => Promise<void>;
  canSubmit: boolean;
  submitLabel?: string;
  onDelete?: () => void;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-popover text-popover-foreground sm:max-w-lg">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await onSubmit();
            } finally {
              setBusy(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className={description ? undefined : "sr-only"}>{description ?? title}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">{children}</div>
          <DialogFooter>
            {onDelete && (
              <Button type="button" variant="ghost" className="text-destructive sm:mr-auto" onClick={onDelete}>
                Eliminar
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={busy || !canSubmit}>
              {busy ? "Guardando…" : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const TONES = {
  good: "bg-status-good/12 text-status-good",
  warn: "bg-status-warning/12 text-status-warning",
  muted: "bg-muted text-muted-foreground",
  brand: "bg-primary-soft text-primary",
} as const;
export type Tone = keyof typeof TONES;

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONES[tone])}>{children}</span>;
}

export function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            "rounded-full border px-3 py-1.5 text-xs",
            value === o.id ? "border-primary bg-primary/10 font-medium text-primary" : "border-border text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const orNull = (s: string) => s.trim() || null;
export const numOrNull = (s: string) => (s.trim() === "" ? null : Number(s));
export const money = (n: number) => n.toLocaleString("es-EC", { style: "currency", currency: "USD" });
export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit", hour12: false });
