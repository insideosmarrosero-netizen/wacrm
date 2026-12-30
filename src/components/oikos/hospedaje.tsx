"use client";

import { useState } from "react";
import { KeyRound, Pencil, Plus } from "lucide-react";
import { fieldClass, fmtDate } from "@/components/operaciones/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { STAY_STATUS, isStaying, nights, plusDays, ymd, type Space, type Stay, type StayStatus } from "@/lib/oikos/casa";
import { createClient } from "@/lib/supabase/client";
import { Chips, Field, FormDialog, HousePage, Pill, State, numOrNull, orNull, save, useHouseRole, useLoad, useSpaces, type Tone } from "./shared";

const TONE: Record<StayStatus, Tone> = { solicitada: "warn", aprobada: "brand", en_casa: "good", finalizada: "muted", cancelada: "muted" };
const staysQuery = () => createClient().from("oik_stays").select("*").order("arrives_on", { ascending: false }).limit(500);

function StayDialog({ stay, rooms, onClose, onSaved }: { stay: Stay | null; rooms: Space[]; onClose: () => void; onSaved: () => void }) {
  const { accountId, isLeader } = useHouseRole();
  const [f, setF] = useState({
    room_id: stay?.room_id ?? rooms.find((r) => r.active)?.id ?? "",
    guest_name: stay?.guest_name ?? "",
    organization: stay?.organization ?? "",
    phone: stay?.phone ?? "",
    party_size: stay?.party_size.toString() ?? "1",
    arrives_on: stay?.arrives_on ?? ymd(new Date()),
    leaves_on: stay?.leaves_on ?? ymd(plusDays(new Date(), 1)),
    contribution: stay?.contribution?.toString() ?? "",
    notes: stay?.notes ?? "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const count = nights(f.arrives_on, f.leaves_on);

  const submit = async () => {
    const row = {
      room_id: f.room_id,
      guest_name: f.guest_name.trim(),
      organization: orNull(f.organization),
      phone: orNull(f.phone),
      party_size: Number(f.party_size) || 1,
      arrives_on: f.arrives_on,
      leaves_on: f.leaves_on,
      contribution: numOrNull(f.contribution),
      notes: orNull(f.notes),
    };
    const table = createClient().from("oik_stays");
    const write = stay ? table.update(row).eq("id", stay.id).select("id") : table.insert({ ...row, account_id: accountId });
    if (await save(write, stay ? "Hospedaje actualizado" : "Solicitud de hospedaje creada")) {
      onSaved();
      onClose();
    }
  };
  const remove = async () => {
    if (!stay || !window.confirm(`¿Eliminar el hospedaje de ${stay.guest_name}? No se puede deshacer.`)) return;
    if (await save(createClient().from("oik_stays").delete().eq("id", stay.id).select("id"), "Hospedaje eliminado")) {
      onSaved();
      onClose();
    }
  };

  return (
    <FormDialog
      open
      onClose={onClose}
      title={stay ? "Editar hospedaje" : "Nueva solicitud de hospedaje"}
      description={stay ? undefined : "Queda por aprobar hasta que un líder la confirme."}
      onSubmit={submit}
      canSubmit={!!f.guest_name.trim() && !!f.room_id && count > 0}
      onDelete={stay && isLeader ? remove : undefined}
    >
      <Field id="st-guest" label="Huésped" wide>
        <Input id="st-guest" value={f.guest_name} onChange={set("guest_name")} />
      </Field>
      <Field id="st-org" label="Organización o iglesia">
        <Input id="st-org" value={f.organization} onChange={set("organization")} />
      </Field>
      <Field id="st-phone" label="Teléfono">
        <Input id="st-phone" type="tel" value={f.phone} onChange={set("phone")} />
      </Field>
      <Field id="st-room" label="Habitación">
        <select id="st-room" className={fieldClass} value={f.room_id} onChange={set("room_id")}>
          {rooms
            .filter((r) => r.active || r.id === f.room_id)
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
        </select>
      </Field>
      <Field id="st-size" label="Personas">
        <Input id="st-size" type="number" min="1" step="1" value={f.party_size} onChange={set("party_size")} />
      </Field>
      <Field id="st-in" label="Llegada">
        <Input id="st-in" type="date" required value={f.arrives_on} onChange={set("arrives_on")} />
      </Field>
      <Field id="st-out" label="Salida">
        <Input id="st-out" type="date" required value={f.leaves_on} aria-invalid={!(count > 0)} onChange={set("leaves_on")} />
      </Field>
      <p className={`text-xs sm:col-span-2 ${count > 0 ? "text-muted-foreground" : "text-destructive"}`}>
        {count > 0 ? `${count} ${count === 1 ? "noche" : "noches"}` : "La salida debe ser después de la llegada."}
      </p>
      <Field id="st-contrib" label="Aporte (USD)">
        <Input id="st-contrib" type="number" min="0" step="0.01" value={f.contribution} onChange={set("contribution")} />
      </Field>
      <Field id="st-notes" label="Notas" wide>
        <Textarea id="st-notes" rows={2} value={f.notes} onChange={set("notes")} />
      </Field>
    </FormDialog>
  );
}

type View = "actuales" | "pasados";

export function HospedajePage() {
  const { canWrite, isLeader } = useHouseRole();
  const { data, error, reload } = useLoad<Stay[]>(staysQuery);
  const spaces = useSpaces();
  const [view, setView] = useState<View>("actuales");
  const [editing, setEditing] = useState<{ stay: Stay | null } | null>(null);
  const rooms = (spaces.data ?? []).filter((s) => s.kind === "habitacion");
  const today = ymd(new Date());
  const closed = (s: Stay) => s.status === "finalizada" || s.status === "cancelada";
  const list = (data ?? []).filter((s) => closed(s) === (view === "pasados"));
  if (view === "actuales") list.reverse(); // next arrivals first

  const patch = async (s: Stay, change: Partial<Stay>, done: string) => {
    if (await save(createClient().from("oik_stays").update(change).eq("id", s.id).select("id"), done)) reload();
  };

  const actions = (s: Stay) => (
    <div className="flex flex-wrap items-center gap-1">
      {isLeader && s.status === "solicitada" && (
        <Button size="sm" onClick={() => patch(s, { status: "aprobada" }, "Hospedaje aprobado")}>
          Aprobar
        </Button>
      )}
      {isLeader && s.status === "aprobada" && (
        <Button size="sm" onClick={() => patch(s, { status: "en_casa" }, "Llegada registrada")}>
          Registrar llegada
        </Button>
      )}
      {s.status === "en_casa" && (
        <Button size="sm" onClick={() => patch(s, { status: "finalizada" }, "Salida registrada")}>
          Registrar salida
        </Button>
      )}
      {(s.key_out || s.status === "aprobada" || s.status === "en_casa") && (
        <Button size="sm" variant="outline" onClick={() => patch(s, { key_out: !s.key_out }, s.key_out ? "Llave devuelta" : "Llave entregada")}>
          <KeyRound className="mr-1 h-4 w-4" />
          {s.key_out ? "Recibir llave" : "Entregar llave"}
        </Button>
      )}
      {(s.status === "solicitada" || s.status === "aprobada") && (
        <Button size="sm" variant="ghost" onClick={() => window.confirm(`¿Cancelar el hospedaje de ${s.guest_name}?`) && patch(s, { status: "cancelada" }, "Hospedaje cancelado")}>
          Cancelar
        </Button>
      )}
      <Button size="icon" variant="ghost" aria-label={`Editar hospedaje de ${s.guest_name}`} onClick={() => setEditing({ stay: s })}>
        <Pencil className="h-4 w-4" />
      </Button>
    </div>
  );

  return (
    <HousePage
      title="Hospedaje"
      subtitle="Misioneros y huéspedes por habitación."
      action={
        canWrite && rooms.length > 0 ? (
          <Button onClick={() => setEditing({ stay: null })}>
            <Plus className="mr-1.5 h-4 w-4" />
            Nueva solicitud
          </Button>
        ) : undefined
      }
    >
      <State
        error={error ?? spaces.error}
        loading={!data || !spaces.data}
        empty={rooms.length === 0 && "Primero agrega las habitaciones en Agenda y reservas, vista Espacios y aportes."}
      >
        <ul className="grid gap-3 sm:grid-cols-3">
          {rooms.map((r) => {
            const now = data?.find((s) => s.room_id === r.id && isStaying(s, today));
            return (
              <li key={r.id} className="rounded-xl border border-border bg-card p-4">
                <p className="text-sm font-medium">{r.name}</p>
                <p className={`mt-1 text-sm ${now ? "text-foreground" : "text-muted-foreground"}`}>
                  {now ? `${now.guest_name}, hasta el ${fmtDate(now.leaves_on)}` : r.active ? "Libre hoy" : "No disponible"}
                </p>
              </li>
            );
          })}
        </ul>
        <Chips
          label="Hospedajes"
          value={view}
          onChange={setView}
          options={[
            { id: "actuales", label: "Actuales y próximos" },
            { id: "pasados", label: "Finalizados y cancelados" },
          ]}
        />
        <State error={null} loading={false} empty={list.length === 0 && "No hay hospedajes en esta vista."}>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {list.map((s) => (
              <li key={s.id} className="flex flex-wrap items-start gap-3 p-4">
                <div className="min-w-56 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {s.guest_name}
                    <Pill tone={TONE[s.status]}>{STAY_STATUS[s.status]}</Pill>
                    {s.key_out && <Pill tone="warn">Tiene llave</Pill>}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {[
                      rooms.find((r) => r.id === s.room_id)?.name,
                      `${fmtDate(s.arrives_on)} al ${fmtDate(s.leaves_on)}`,
                      `${s.party_size} ${s.party_size === 1 ? "persona" : "personas"}`,
                      s.organization,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {s.notes && <p className="mt-1 text-xs whitespace-pre-wrap text-muted-foreground">{s.notes}</p>}
                </div>
                {canWrite && actions(s)}
              </li>
            ))}
          </ul>
        </State>
      </State>
      {editing && <StayDialog stay={editing.stay} rooms={rooms} onClose={() => setEditing(null)} onSaved={reload} />}
    </HousePage>
  );
}
