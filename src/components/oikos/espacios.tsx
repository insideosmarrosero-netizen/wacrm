"use client";

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { fieldClass } from "@/components/operaciones/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Space } from "@/lib/oikos/casa";
import { createClient } from "@/lib/supabase/client";
import { Field, FormDialog, Pill, State, numOrNull, orNull, save, useHouseRole, type useSpaces } from "./shared";

function SpaceDialog({ space, onClose, onSaved }: { space: Space | null; onClose: () => void; onSaved: () => void }) {
  const { accountId } = useHouseRole();
  const [f, setF] = useState({
    name: space?.name ?? "",
    kind: space?.kind ?? ("espacio" as Space["kind"]),
    floor: space?.floor?.toString() ?? "",
    capacity: space?.capacity?.toString() ?? "",
    shared: space?.shared ?? false,
    contribution: space?.contribution ?? "",
    active: space?.active ?? true,
  });
  const submit = async () => {
    const row = { ...f, name: f.name.trim(), floor: numOrNull(f.floor), capacity: numOrNull(f.capacity), contribution: orNull(f.contribution) };
    const table = createClient().from("oik_spaces");
    const write = space ? table.update(row).eq("id", space.id).select("id") : table.insert({ ...row, account_id: accountId });
    if (await save(write, "Espacio guardado")) {
      onSaved();
      onClose();
    }
  };
  return (
    <FormDialog open onClose={onClose} title={space ? "Editar espacio" : "Nuevo espacio"} onSubmit={submit} canSubmit={!!f.name.trim()}>
      <Field id="sp-name" label="Nombre" wide>
        <Input id="sp-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </Field>
      <Field id="sp-kind" label="Uso">
        <select id="sp-kind" className={fieldClass} value={f.kind} disabled={!!space} onChange={(e) => setF({ ...f, kind: e.target.value as Space["kind"] })}>
          <option value="espacio">Actividades</option>
          <option value="habitacion">Hospedaje</option>
        </select>
      </Field>
      <Field id="sp-floor" label="Piso">
        <Input id="sp-floor" type="number" step="1" value={f.floor} onChange={(e) => setF({ ...f, floor: e.target.value })} />
      </Field>
      <Field id="sp-cap" label="Capacidad (personas)">
        <Input id="sp-cap" type="number" min="1" step="1" value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} />
      </Field>
      <Field id="sp-contrib" label="Aporte sugerido" wide>
        <Textarea id="sp-contrib" rows={2} value={f.contribution} onChange={(e) => setF({ ...f, contribution: e.target.value })} />
      </Field>
      {f.kind === "espacio" && (
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={f.shared} onChange={(e) => setF({ ...f, shared: e.target.checked })} />
          Admite varias actividades a la misma hora
        </label>
      )}
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
        Disponible para reservar
      </label>
    </FormDialog>
  );
}

export function EspaciosPanel({ spaces: { data, error, reload } }: { spaces: ReturnType<typeof useSpaces> }) {
  const { isLeader } = useHouseRole();
  const [editing, setEditing] = useState<{ space: Space | null } | null>(null);
  return (
    <div className="space-y-4">
      {isLeader && (
        <Button variant="outline" onClick={() => setEditing({ space: null })}>
          <Plus className="mr-1.5 h-4 w-4" />
          Agregar espacio
        </Button>
      )}
      <State error={error} loading={!data} empty={data?.length === 0 && "Todavía no hay espacios. Agrega el primero para recibir reservas."}>
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {data?.map((s) => (
            <li key={s.id} className="flex items-start gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{s.name}</p>
                <p className="text-xs text-muted-foreground">
                  {[s.kind === "habitacion" ? "Hospedaje" : "Actividades", s.floor != null && `Piso ${s.floor}`, s.capacity && `${s.capacity} personas`, s.shared && "Uso compartido"]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {s.contribution && <p className="mt-1 text-sm text-muted-foreground">{s.contribution}</p>}
              </div>
              {!s.active && <Pill tone="muted">No disponible</Pill>}
              {isLeader && (
                <Button size="icon" variant="ghost" aria-label={`Editar ${s.name}`} onClick={() => setEditing({ space: s })}>
                  <Pencil className="h-4 w-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      </State>
      {editing && <SpaceDialog space={editing.space} onClose={() => setEditing(null)} onSaved={reload} />}
    </div>
  );
}
