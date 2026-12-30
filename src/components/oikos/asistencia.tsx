"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { explainError, type HouseEvent } from "@/lib/oikos/casa";
import { createClient } from "@/lib/supabase/client";
import { Field, FormDialog, State, numOrNull, save, useHouseRole, useLoad } from "./shared";

interface Row {
  id: string;
  full_name: string;
  oik_attendance: { event_id: string }[];
}

/** Marks who came. The total covers people who are not in the list. */
export function Asistencia({ event, onClose, onSaved }: { event: HouseEvent; onClose: () => void; onSaved: () => void }) {
  const { accountId } = useHouseRole();
  const [search, setSearch] = useState("");
  const [total, setTotal] = useState(event.headcount?.toString() ?? "");
  const [changes, setChanges] = useState<Record<string, boolean>>({});
  const query = useCallback(
    () =>
      createClient()
        .from("oik_people")
        .select("id, full_name, oik_attendance(event_id)")
        .eq("oik_attendance.event_id", event.id)
        .neq("stage", "inactivo")
        .order("full_name"),
    [event.id],
  );
  const { data, error } = useLoad<Row[]>(query);
  const came = (r: Row) => changes[r.id] ?? r.oik_attendance.length > 0;
  const list = (data ?? []).filter((r) => r.full_name.toLowerCase().includes(search.trim().toLowerCase()));

  const submit = async () => {
    const db = createClient();
    const was = new Set((data ?? []).filter((r) => r.oik_attendance.length > 0).map((r) => r.id));
    const add = Object.keys(changes).filter((id) => changes[id] && !was.has(id));
    const drop = Object.keys(changes).filter((id) => !changes[id] && was.has(id));
    if (add.length) {
      const { error } = await db
        .from("oik_attendance")
        .upsert(add.map((person_id) => ({ account_id: accountId, event_id: event.id, person_id })), { ignoreDuplicates: true });
      if (error) return void toast.error(explainError(error));
    }
    if (drop.length) {
      const { error } = await db.from("oik_attendance").delete().eq("event_id", event.id).in("person_id", drop);
      if (error) return void toast.error(explainError(error));
    }
    if (await save(db.from("oik_events").update({ headcount: numOrNull(total) }).eq("id", event.id).select("id"), "Asistencia guardada")) {
      onSaved();
      onClose();
    }
  };

  return (
    <FormDialog open onClose={onClose} title="Asistencia" description={event.title} onSubmit={submit} canSubmit={!!data}>
      <Field id="as-total" label="Total de asistentes">
        <Input id="as-total" type="number" min="0" step="1" value={total} onChange={(e) => setTotal(e.target.value)} />
      </Field>
      <Field id="as-search" label="Buscar persona">
        <Input id="as-search" value={search} onChange={(e) => setSearch(e.target.value)} />
      </Field>
      <div className="max-h-72 overflow-y-auto sm:col-span-2">
        <State error={error} loading={!data} empty={list.length === 0 && "No hay personas con ese nombre."}>
          <ul>
            {list.map((r) => (
              <li key={r.id}>
                <label className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm hover:bg-muted">
                  <input type="checkbox" checked={came(r)} onChange={(e) => setChanges((c) => ({ ...c, [r.id]: e.target.checked }))} />
                  {r.full_name}
                </label>
              </li>
            ))}
          </ul>
        </State>
      </div>
    </FormDialog>
  );
}
