"use client";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { fmtDate, fmtDateTime, fromLocalInput, toLocalInput } from "@/lib/fv/client";
import { labelOf, type Option } from "@/lib/fv/constants";
import { Field, NativeSelect, ReadValue, YesNo, fieldClass } from "@/components/fv/ui";

/**
 * Formularios declarativos para los registros del SGFV/SGTV. Cada
 * pantalla describe sus campos y este módulo dibuja el formulario, la
 * vista de lectura y arma el patch que va a la función RPC.
 */
export type FieldType = "text" | "textarea" | "date" | "datetime" | "select" | "bool" | "number" | "user";

export interface FieldDef {
  k: string;
  label: string;
  type?: FieldType;
  options?: Option[];
  required?: boolean;
  hint?: string;
  /** Ocupa todo el ancho de la grilla. */
  wide?: boolean;
}

export type FormValues = Record<string, string | boolean | null>;

export function toForm(record: Record<string, unknown> | null | undefined, fields: FieldDef[]): FormValues {
  const out: FormValues = {};
  for (const f of fields) {
    const v = record?.[f.k];
    if (f.type === "bool") out[f.k] = v == null ? null : Boolean(v);
    else if (v == null) out[f.k] = "";
    else if (f.type === "datetime") out[f.k] = toLocalInput(new Date(String(v)));
    else out[f.k] = String(v);
  }
  return out;
}

function toValue(f: FieldDef, v: string | boolean | null): unknown {
  if (f.type === "bool") return v;
  if (f.type === "datetime") return v ? fromLocalInput(String(v)) : "";
  return v ?? "";
}

/** Patch con todos los campos llenos (alta) o solo los cambiados (edición). */
export function toPatch(values: FormValues, fields: FieldDef[], original?: FormValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = values[f.k];
    if (original) {
      if (v === original[f.k]) continue;
    } else if (v === "" || v == null) {
      continue;
    }
    out[f.k] = toValue(f, v);
  }
  return out;
}

export function RecordForm({
  fields,
  values,
  onChange,
  people,
  cols = 3,
  disabled,
}: {
  fields: FieldDef[];
  values: FormValues;
  onChange: (next: FormValues) => void;
  people?: Option[];
  cols?: 2 | 3 | 4;
  disabled?: boolean;
}) {
  const set = (k: string, v: string | boolean | null) => onChange({ ...values, [k]: v });
  return (
    <div
      className={cn(
        "grid gap-4",
        cols === 2 && "sm:grid-cols-2",
        cols === 3 && "sm:grid-cols-2 lg:grid-cols-3",
        cols === 4 && "sm:grid-cols-2 lg:grid-cols-4",
      )}
    >
      {fields.map((f) => {
        const v = values[f.k];
        const wide = f.wide || f.type === "textarea";
        return (
          <Field
            key={f.k}
            label={f.label}
            required={f.required}
            hint={f.hint}
            className={wide ? "sm:col-span-2 lg:col-span-full" : undefined}
          >
            {f.type === "select" ? (
              <NativeSelect value={String(v ?? "")} onChange={(x) => set(f.k, x)} options={f.options ?? []} disabled={disabled} />
            ) : f.type === "user" ? (
              <NativeSelect value={String(v ?? "")} onChange={(x) => set(f.k, x)} options={people ?? []} disabled={disabled} />
            ) : f.type === "bool" ? (
              <YesNo value={v as boolean | null} onChange={(x) => set(f.k, x)} disabled={disabled} />
            ) : f.type === "textarea" ? (
              <Textarea rows={2} disabled={disabled} value={String(v ?? "")} onChange={(e) => set(f.k, e.target.value)} />
            ) : f.type === "date" || f.type === "datetime" || f.type === "number" ? (
              <input
                className={fieldClass}
                disabled={disabled}
                type={f.type === "date" ? "date" : f.type === "datetime" ? "datetime-local" : "number"}
                value={String(v ?? "")}
                onChange={(e) => set(f.k, e.target.value)}
              />
            ) : (
              <Input className="h-9" disabled={disabled} value={String(v ?? "")} onChange={(e) => set(f.k, e.target.value)} />
            )}
          </Field>
        );
      })}
    </div>
  );
}

export function RecordView({
  fields,
  record,
  nameOf,
}: {
  fields: FieldDef[];
  record: Record<string, unknown>;
  nameOf?: (id: string | null) => string;
}) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
      {fields.map((f) => {
        const v = record[f.k];
        let text: string;
        if (v == null || v === "") text = "—";
        else if (f.type === "select") text = labelOf(f.options ?? [], String(v));
        else if (f.type === "bool") text = v ? "Sí" : "No";
        else if (f.type === "date") text = fmtDate(String(v));
        else if (f.type === "datetime") text = fmtDateTime(String(v));
        else if (f.type === "user") text = nameOf ? nameOf(String(v)) : String(v);
        else text = String(v);
        return (
          <div key={f.k} className={f.wide || f.type === "textarea" ? "sm:col-span-2 lg:col-span-4" : undefined}>
            <ReadValue label={f.label}>{text}</ReadValue>
          </div>
        );
      })}
    </dl>
  );
}
