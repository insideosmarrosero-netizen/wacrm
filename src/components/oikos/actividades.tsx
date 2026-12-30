"use client";

import { useCallback, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Pencil, Plus, Users } from "lucide-react";
import { toast } from "sonner";
import { fieldClass } from "@/components/operaciones/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  EVENT_KINDS,
  EVENT_STATUS,
  plusDays,
  toLocalInput,
  weekStart,
  weeklyOccurrences,
  ymd,
  type EventKind,
  type HouseEvent,
  type Space,
} from "@/lib/oikos/casa";
import { createClient } from "@/lib/supabase/client";
import { Asistencia } from "./asistencia";
import { EspaciosPanel } from "./espacios";
import { Chips, Field, FormDialog, HousePage, Pill, State, hhmm, money, numOrNull, orNull, save, useHouseRole, useLoad, useSpaces, type Tone } from "./shared";

export const STATUS_TONE: Record<HouseEvent["status"], Tone> = { solicitada: "warn", aprobada: "good", cancelada: "muted" };

function blank(day: Date) {
  const start = new Date(day);
  start.setHours(19, 0, 0, 0);
  const end = new Date(start);
  end.setHours(21);
  return {
    kind: "reserva" as EventKind,
    title: "",
    space_id: "",
    starts: toLocalInput(start),
    ends: toLocalInput(end),
    responsible: "",
    contact_phone: "",
    contribution: "",
    contribution_paid: false,
    notes: "",
    repeat: "1",
    approve: true,
  };
}
type Form = ReturnType<typeof blank>;

function EventDialog({ event, day, spaces, onClose, onSaved }: { event: HouseEvent | null; day: Date; spaces: Space[]; onClose: () => void; onSaved: () => void }) {
  const { accountId, isLeader } = useHouseRole();
  const [f, setF] = useState<Form>(() =>
    event
      ? {
          kind: event.kind,
          title: event.title,
          space_id: event.space_id ?? "",
          starts: toLocalInput(new Date(event.starts_at)),
          ends: toLocalInput(new Date(event.ends_at)),
          responsible: event.responsible ?? "",
          contact_phone: event.contact_phone ?? "",
          contribution: event.contribution?.toString() ?? "",
          contribution_paid: event.contribution_paid,
          notes: event.notes ?? "",
          repeat: "1",
          approve: false,
        }
      : blank(day),
  );
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));
  const space = spaces.find((s) => s.id === f.space_id);
  const start = new Date(f.starts);
  const end = new Date(f.ends);
  const validTime = end > start;

  const submit = async () => {
    const row = {
      kind: f.kind,
      title: f.title.trim(),
      space_id: f.space_id || null,
      responsible: orNull(f.responsible),
      contact_phone: orNull(f.contact_phone),
      contribution: numOrNull(f.contribution),
      contribution_paid: f.contribution_paid,
      notes: orNull(f.notes),
    };
    const db = createClient();
    const ok = event
      ? await save(
          db.from("oik_events").update({ ...row, starts_at: start.toISOString(), ends_at: end.toISOString() }).eq("id", event.id).select("id"),
          "Actividad actualizada",
        )
      : await save(
          // One insert: if any week clashes, none is created.
          db.from("oik_events").insert(
            weeklyOccurrences(start, end, Number(f.repeat)).map((o) => ({
              ...row,
              account_id: accountId,
              status: isLeader && f.approve ? "aprobada" : "solicitada",
              starts_at: o.start.toISOString(),
              ends_at: o.end.toISOString(),
            })),
          ),
          isLeader && f.approve ? "Actividad creada" : "Solicitud creada. Un líder debe aprobarla.",
        );
    if (ok) {
      onSaved();
      onClose();
    }
  };

  const remove = async () => {
    if (!event || !window.confirm(`¿Eliminar "${event.title}"? Se borra también su asistencia y no se puede deshacer.`)) return;
    if (await save(createClient().from("oik_events").delete().eq("id", event.id).select("id"), "Actividad eliminada")) {
      onSaved();
      onClose();
    }
  };

  return (
    <FormDialog
      open
      onClose={onClose}
      title={event ? "Editar actividad" : "Nueva actividad o reserva"}
      description={!event && !isLeader ? "Queda por aprobar hasta que un líder la confirme." : undefined}
      onSubmit={submit}
      canSubmit={!!f.title.trim() && validTime}
      onDelete={event && isLeader ? remove : undefined}
    >
      <Field id="ev-title" label="Nombre" wide>
        <Input id="ev-title" value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="Ej.: Noche de adoración" />
      </Field>
      <Field id="ev-kind" label="Tipo">
        <select id="ev-kind" className={fieldClass} value={f.kind} onChange={(e) => set("kind", e.target.value as EventKind)}>
          {Object.entries(EVENT_KINDS).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field id="ev-space" label="Espacio">
        <select id="ev-space" className={fieldClass} value={f.space_id} onChange={(e) => set("space_id", e.target.value)}>
          <option value="">Sin espacio</option>
          {spaces
            .filter((s) => s.kind === "espacio" && (s.active || s.id === f.space_id))
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </select>
      </Field>
      <Field id="ev-start" label="Empieza">
        <Input
          id="ev-start"
          type="datetime-local"
          required
          value={f.starts}
          onChange={(e) => {
            const next = new Date(e.target.value);
            // Keep the duration when the start moves.
            const keep = validTime && !Number.isNaN(next.getTime()) ? toLocalInput(new Date(next.getTime() + (end.getTime() - start.getTime()))) : f.ends;
            setF((p) => ({ ...p, starts: e.target.value, ends: keep }));
          }}
        />
      </Field>
      <Field id="ev-end" label="Termina">
        <Input id="ev-end" type="datetime-local" required value={f.ends} aria-invalid={!validTime} onChange={(e) => set("ends", e.target.value)} />
      </Field>
      {!validTime && <p className="text-xs text-destructive sm:col-span-2">La hora de fin debe ser después de la de inicio.</p>}
      <Field id="ev-resp" label="Responsable">
        <Input id="ev-resp" value={f.responsible} onChange={(e) => set("responsible", e.target.value)} />
      </Field>
      <Field id="ev-phone" label="Teléfono de contacto">
        <Input id="ev-phone" type="tel" value={f.contact_phone} onChange={(e) => set("contact_phone", e.target.value)} />
      </Field>
      <Field id="ev-contrib" label="Aporte (USD)">
        <Input id="ev-contrib" type="number" min="0" step="0.01" value={f.contribution} onChange={(e) => set("contribution", e.target.value)} />
      </Field>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <input type="checkbox" checked={f.contribution_paid} onChange={(e) => set("contribution_paid", e.target.checked)} />
        Aporte recibido
      </label>
      {space?.contribution && <p className="text-xs text-muted-foreground sm:col-span-2">Aporte sugerido: {space.contribution}</p>}
      <Field id="ev-notes" label="Notas" wide>
        <Textarea id="ev-notes" rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
      </Field>
      {!event && (
        <Field id="ev-repeat" label="Repetir cada semana">
          <select id="ev-repeat" className={fieldClass} value={f.repeat} onChange={(e) => set("repeat", e.target.value)}>
            <option value="1">No repetir</option>
            {[4, 8, 12, 26].map((n) => (
              <option key={n} value={n}>
                {n} semanas
              </option>
            ))}
          </select>
        </Field>
      )}
      {!event && isLeader && (
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={f.approve} onChange={(e) => set("approve", e.target.checked)} />
          Aprobar al crear
        </label>
      )}
    </FormDialog>
  );
}

export async function setEventStatus(e: HouseEvent, status: HouseEvent["status"]) {
  return save(
    createClient().from("oik_events").update({ status }).eq("id", e.id).select("id"),
    status === "aprobada" ? "Aprobada" : "Cancelada",
  );
}

export function ActividadesPage() {
  const { canWrite, isLeader } = useHouseRole();
  const [view, setView] = useState<"semana" | "espacios">("semana");
  const [week, setWeek] = useState(() => weekStart(new Date()));
  const [kind, setKind] = useState<EventKind | "">("");
  const [editing, setEditing] = useState<{ event: HouseEvent | null; day: Date } | null>(null);
  const [attendance, setAttendance] = useState<HouseEvent | null>(null);
  const spaces = useSpaces();

  const query = useCallback(
    () =>
      createClient()
        .from("oik_events")
        .select("*, oik_attendance(count)")
        .gte("starts_at", week.toISOString())
        .lt("starts_at", plusDays(week, 7).toISOString())
        .order("starts_at"),
    [week],
  );
  const { data, error, reload } = useLoad<(HouseEvent & { oik_attendance: { count: number }[] })[]>(query);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => plusDays(week, i)), [week]);
  const spaceName = (id: string | null) => spaces.data?.find((s) => s.id === id)?.name;
  const today = ymd(new Date());
  // While another week loads, `data` still holds the previous one.
  const shown = (data ?? []).filter((e) => !kind || e.kind === kind);

  const change = async (e: HouseEvent, status: HouseEvent["status"]) => {
    if (status === "cancelada" && !window.confirm(`¿Cancelar "${e.title}"?`)) return;
    if (await setEventStatus(e, status)) reload();
  };

  return (
    <HousePage
      title="Agenda y reservas"
      subtitle="Casa de Oración, Tiempos Oikos, talleres y uso de espacios."
      action={
        canWrite && view === "semana" ? (
          <Button
            onClick={() => {
              if (!spaces.data) toast.info("Los espacios todavía se están cargando.");
              else setEditing({ event: null, day: today >= ymd(week) && today < ymd(plusDays(week, 7)) ? new Date() : week });
            }}
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Nueva
          </Button>
        ) : undefined
      }
    >
      <Chips
        label="Vista"
        value={view}
        onChange={setView}
        options={[
          { id: "semana", label: "Semana" },
          { id: "espacios", label: "Espacios y aportes" },
        ]}
      />
      {view === "espacios" ? (
        <EspaciosPanel spaces={spaces} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Semana anterior" onClick={() => setWeek(plusDays(week, -7))}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button variant="outline" onClick={() => setWeek(weekStart(new Date()))}>
              Hoy
            </Button>
            <Button variant="outline" size="icon" aria-label="Semana siguiente" onClick={() => setWeek(plusDays(week, 7))}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            <p className="text-sm font-medium" aria-live="polite">
              {week.toLocaleDateString("es-EC", { day: "numeric", month: "long" })} al{" "}
              {plusDays(week, 6).toLocaleDateString("es-EC", { day: "numeric", month: "long", year: "numeric" })}
            </p>
            <select aria-label="Filtrar por tipo" className={`${fieldClass} sm:ml-auto sm:w-52`} value={kind} onChange={(e) => setKind(e.target.value as EventKind | "")}>
              <option value="">Todos los tipos</option>
              {Object.entries(EVENT_KINDS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <State error={error} loading={!data}>
            <div className="divide-y divide-border rounded-xl border border-border bg-card">
              {days.map((d) => {
                const key = ymd(d);
                const list = shown.filter((e) => ymd(new Date(e.starts_at)) === key);
                return (
                  <section key={key} className="grid gap-2 p-4 sm:grid-cols-[8rem_1fr]">
                    <h2 className={`text-sm font-semibold ${key === today ? "text-primary" : "text-foreground"}`}>
                      <span className="capitalize">{d.toLocaleDateString("es-EC", { weekday: "long" })}</span> {d.getDate()}
                      {key === today && <span className="block text-xs font-normal">Hoy</span>}
                    </h2>
                    {list.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Libre</p>
                    ) : (
                      <ul className="space-y-3">
                        {list.map((e) => {
                          const people = Math.max(e.oik_attendance[0]?.count ?? 0, e.headcount ?? 0);
                          return (
                            <li key={e.id} className="flex flex-wrap items-start gap-x-3 gap-y-2">
                              <span className="w-24 shrink-0 text-sm tabular-nums text-muted-foreground">
                                {hhmm(e.starts_at)} a {hhmm(e.ends_at)}
                              </span>
                              <div className="min-w-48 flex-1">
                                <p className={`text-sm font-medium ${e.status === "cancelada" ? "text-muted-foreground line-through" : ""}`}>{e.title}</p>
                                <p className="text-xs text-muted-foreground">
                                  {[
                                    EVENT_KINDS[e.kind],
                                    spaceName(e.space_id),
                                    e.responsible,
                                    e.contribution ? `${money(e.contribution)} ${e.contribution_paid ? "recibido" : "pendiente"}` : null,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </p>
                              </div>
                              {e.status !== "aprobada" && <Pill tone={STATUS_TONE[e.status]}>{EVENT_STATUS[e.status]}</Pill>}
                              {canWrite && (
                                <div className="flex items-center gap-1">
                                  {isLeader && e.status !== "aprobada" && (
                                    <Button size="sm" onClick={() => change(e, "aprobada")}>
                                      Aprobar
                                    </Button>
                                  )}
                                  {e.status === "aprobada" && (
                                    <Button size="sm" variant="outline" onClick={() => setAttendance(e)}>
                                      <Users className="mr-1 h-4 w-4" />
                                      {people > 0 ? `${people} asistentes` : "Asistencia"}
                                    </Button>
                                  )}
                                  {e.status !== "cancelada" && (
                                    <Button size="sm" variant="ghost" onClick={() => change(e, "cancelada")}>
                                      Cancelar
                                    </Button>
                                  )}
                                  <Button size="icon" variant="ghost" aria-label={`Editar ${e.title}`} onClick={() => setEditing({ event: e, day: d })}>
                                    <Pencil className="h-4 w-4" />
                                  </Button>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          </State>
        </>
      )}
      {editing && spaces.data && (
        <EventDialog event={editing.event} day={editing.day} spaces={spaces.data} onClose={() => setEditing(null)} onSaved={reload} />
      )}
      {attendance && <Asistencia event={attendance} onClose={() => setAttendance(null)} onSaved={reload} />}
    </HousePage>
  );
}
