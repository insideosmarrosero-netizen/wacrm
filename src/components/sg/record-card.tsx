"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { errorText } from "@/lib/fv/client";
import type { Option } from "@/lib/fv/constants";
import { Field } from "@/components/fv/ui";
import { RecordForm, RecordView, toForm, toPatch, type FieldDef, type FormValues } from "@/components/sg/form";

/** Ejecuta una acción con toast de éxito/error y recarga. */
export function useRun(reload: () => Promise<void> | void) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      await reload();
      return true;
    } catch (e) {
      toast.error(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

export function Pill({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "ok" | "warn" | "danger" | "primary" }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap",
        tone === "muted" && "border-border bg-muted text-foreground",
        tone === "ok" && "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        tone === "warn" && "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
        tone === "danger" && "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
        tone === "primary" && "border-primary/40 bg-primary/10 text-primary",
      )}
    >
      {children}
    </span>
  );
}

/**
 * Tarjeta plegable de un registro: vista de lectura, edición con
 * justificación y un espacio para acciones de estado y evidencias.
 */
export function RecordCard({
  title,
  meta,
  badge,
  fields,
  record,
  editable,
  onSave,
  people,
  nameOf,
  children,
  defaultOpen = false,
}: {
  title: ReactNode;
  meta?: ReactNode;
  badge?: ReactNode;
  fields: FieldDef[];
  record: Record<string, unknown>;
  editable: boolean;
  onSave: (patch: Record<string, unknown>, reason: string) => Promise<boolean>;
  people?: Option[];
  nameOf: (id: string | null) => string;
  children?: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<FormValues>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const start = () => {
    setValues(toForm(record, fields));
    setReason("");
    setEditing(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const patch = toPatch(values, fields, toForm(record, fields));
    if (!Object.keys(patch).length) {
      setEditing(false);
      return;
    }
    setBusy(true);
    const ok = await onSave(patch, reason);
    setBusy(false);
    if (ok) setEditing(false);
  };

  return (
    <div className="rounded-xl border border-border bg-card">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-start gap-2 px-4 py-3 text-left">
        {open ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">{title}</span>
            {badge}
          </div>
          {meta && <div className="mt-0.5 text-[11px] text-muted-foreground">{meta}</div>}
        </div>
      </button>
      {open && (
        <div className="space-y-4 border-t border-border px-4 py-4">
          {editing ? (
            <form onSubmit={save} className="space-y-4">
              <RecordForm fields={fields} values={values} onChange={setValues} people={people} />
              <Field label="Justificación del cambio" required hint="Queda en el historial con tu usuario, fecha, hora y valor anterior.">
                <Input required className="h-9" value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>Cancelar</Button>
                <Button type="submit" size="sm" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Guardar</Button>
              </div>
            </form>
          ) : (
            <>
              <RecordView fields={fields} record={record} nameOf={nameOf} />
              {editable && (
                <div className="flex justify-end">
                  <Button size="sm" variant="outline" onClick={start}>Editar</Button>
                </div>
              )}
            </>
          )}
          {children}
        </div>
      )}
    </div>
  );
}

/** Formulario de alta en un panel. */
export function NewRecordPanel({
  label,
  fields,
  people,
  onCreate,
  initial,
}: {
  label: string;
  fields: FieldDef[];
  people?: Option[];
  onCreate: (payload: Record<string, unknown>) => Promise<boolean>;
  initial?: FormValues;
}) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<FormValues>(() => ({ ...toForm(null, fields), ...initial }));
  const [busy, setBusy] = useState(false);
  if (!open) {
    return <Button size="sm" onClick={() => setOpen(true)}>{label}</Button>;
  }
  return (
    <form
      className="w-full space-y-4 rounded-xl border border-primary/30 bg-primary/5 p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await onCreate(toPatch(values, fields));
        setBusy(false);
        if (ok) {
          setOpen(false);
          setValues({ ...toForm(null, fields), ...initial });
        }
      }}
    >
      <p className="text-sm font-medium">{label}</p>
      <RecordForm fields={fields} values={values} onChange={setValues} people={people} />
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
        <Button type="submit" size="sm" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Guardar</Button>
      </div>
    </form>
  );
}

/** Pequeño formulario en línea para un cambio de estado con nota obligatoria. */
export function StatusAction({
  label,
  placeholder,
  extra,
  variant = "outline",
  onConfirm,
}: {
  label: string;
  placeholder: string;
  extra?: ReactNode;
  variant?: "outline" | "default" | "destructive";
  onConfirm: (note: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open) return <Button size="sm" variant={variant} onClick={() => setOpen(true)}>{label}</Button>;
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2 rounded-lg border border-border p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await onConfirm(note);
        setBusy(false);
        if (ok) {
          setOpen(false);
          setNote("");
        }
      }}
    >
      {extra}
      <Input required autoFocus className="h-9 min-w-56 flex-1" placeholder={placeholder} value={note} onChange={(e) => setNote(e.target.value)} />
      <Button type="submit" size="sm" variant={variant === "destructive" ? "destructive" : "default"} disabled={busy}>
        {busy && <Loader2 className="animate-spin" />} {label}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
    </form>
  );
}
