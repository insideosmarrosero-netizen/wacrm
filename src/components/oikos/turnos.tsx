"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Copy, Download, MessageCircle, Plus, Send, Trash2, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { fieldClass } from "@/components/operaciones/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { plusDays, weekStart, ymd } from "@/lib/oikos/casa";
import { MAX_SHIFTS, buildShifts, forNotice, groupByDay, missing, noticeText, reminderText, shiftHours, type Shift } from "@/lib/oikos/turnos";
import { waLink } from "@/lib/operaciones/prospectos";
import { createClient } from "@/lib/supabase/client";
import { Field, FormDialog, HousePage, Pill, State, orNull, save, useHouseRole, useLoad } from "./shared";
import { noticeImages } from "./turnos-imagen";

type Row = Omit<Shift, "people"> & { oik_shift_people: { oik_people: Shift["people"][number] | null }[] };
type PersonOption = Shift["people"][number];

const peopleQuery = () => createClient().from("oik_people").select("id, full_name, phone").neq("stage", "inactivo").order("full_name");

function NewShifts({ day, onClose, onSaved }: { day: string; onClose: () => void; onSaved: (day: string) => void }) {
  const { accountId } = useHouseRole();
  const [f, setF] = useState({ day, from: "06:00", to: "22:00", minutes: "60", days: "1", needed: "1", topic: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const list = buildShifts(f.day, f.from, f.to, Number(f.minutes), Number(f.days));
  const tooMany = list.length > MAX_SHIFTS;

  const submit = async () => {
    const write = createClient()
      .from("oik_shifts")
      .upsert(
        list.map((s) => ({
          account_id: accountId,
          starts_at: s.start.toISOString(),
          ends_at: s.end.toISOString(),
          needed: Number(f.needed) || 1,
          topic: orNull(f.topic),
        })),
        { onConflict: "account_id,starts_at,ends_at", ignoreDuplicates: true },
      );
    if (await save(write, "Turnos creados. Los que ya existían no cambiaron.")) {
      onSaved(f.day);
      onClose();
    }
  };

  return (
    <FormDialog open onClose={onClose} title="Crear turnos de oración" onSubmit={submit} canSubmit={list.length > 0 && !tooMany} submitLabel="Crear turnos">
      <Field id="sh-day" label="Primer día">
        <Input id="sh-day" type="date" required value={f.day} onChange={set("day")} />
      </Field>
      <Field id="sh-days" label="Días seguidos">
        <Input id="sh-days" type="number" min="1" max="31" step="1" required value={f.days} onChange={set("days")} />
      </Field>
      <Field id="sh-from" label="Desde">
        <Input id="sh-from" type="time" required value={f.from} onChange={set("from")} />
      </Field>
      <Field id="sh-to" label="Hasta">
        <Input id="sh-to" type="time" required value={f.to} onChange={set("to")} />
      </Field>
      <Field id="sh-min" label="Duración de cada turno">
        <select id="sh-min" className={fieldClass} value={f.minutes} onChange={set("minutes")}>
          <option value="30">30 minutos</option>
          <option value="60">1 hora</option>
          <option value="90">1 hora y media</option>
          <option value="120">2 horas</option>
          <option value="180">3 horas</option>
        </select>
      </Field>
      <Field id="sh-need" label="Personas por turno">
        <Input id="sh-need" type="number" min="1" max="50" step="1" required value={f.needed} onChange={set("needed")} />
      </Field>
      <Field id="sh-topic" label="Motivo de oración (opcional)" wide>
        <Input id="sh-topic" value={f.topic} onChange={set("topic")} placeholder="Ej.: Universidades de Cuenca" />
      </Field>
      <p className={`text-xs sm:col-span-2 ${tooMany ? "text-destructive" : "text-muted-foreground"}`}>
        {tooMany ? `Son ${list.length} turnos. Crea hasta ${MAX_SHIFTS} a la vez.` : `Se crearán ${list.length} ${list.length === 1 ? "turno" : "turnos"}.`}
      </p>
    </FormDialog>
  );
}

function Assign({ shift, people, onClose, onSaved }: { shift: Shift; people: PersonOption[]; onClose: () => void; onSaved: () => void }) {
  const { accountId } = useHouseRole();
  const [person, setPerson] = useState("");
  const options = people.filter((p) => !shift.people.some((x) => x.id === p.id));
  const submit = async () => {
    if (await save(createClient().from("oik_shift_people").insert({ account_id: accountId, shift_id: shift.id, person_id: person }), "Turno asignado")) {
      onSaved();
      onClose();
    }
  };
  return (
    <FormDialog open onClose={onClose} title="Asignar turno" description={shiftHours(shift)} onSubmit={submit} canSubmit={!!person} submitLabel="Asignar">
      <Field id="as-person" label="Persona" wide>
        <select id="as-person" className={fieldClass} value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">Elige a alguien</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.full_name}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">Si no aparece, agrégala primero en Personas.</p>
      </Field>
    </FormDialog>
  );
}

function Notice({ shifts, onClose }: { shifts: Shift[]; onClose: () => void }) {
  const [intro, setIntro] = useState("🙏 *Turnos de oración en Casa Oikos*\nTe invitamos a cubrir una hora de oración con nosotros.");
  const [closing, setClosing] = useState("Para tomar un turno, responde a este mensaje con el día y la hora.");
  const [names, setNames] = useState(false);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const text = noticeText(shifts, { intro, closing, names, onlyOpen });
  const count = forNotice(shifts, onlyOpen).length;

  useEffect(() => () => images.forEach((u) => URL.revokeObjectURL(u)), [images]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Mensaje copiado");
    } catch {
      toast.error("El navegador no dejó copiar. Selecciona el texto y cópialo a mano.");
    }
  };
  const draw = async () => {
    setBusy(true);
    try {
      setImages((await noticeImages(shifts, { title: "Turnos de oración", names, onlyOpen })).map((b) => URL.createObjectURL(b)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo crear la imagen.");
    }
    setBusy(false);
  };
  /** Pictures already drawn no longer match the new options. */
  const option = (apply: (v: boolean) => void) => (e: { target: { checked: boolean } }) => {
    apply(e.target.checked);
    setImages([]);
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-popover text-popover-foreground sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Avisar los turnos</DialogTitle>
          <DialogDescription>Turnos de la semana que estás viendo, desde ahora. Nada se envía hasta que tú lo compartas.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-3">
            <Field id="no-intro" label="Saludo">
              <Textarea id="no-intro" rows={3} value={intro} onChange={(e) => setIntro(e.target.value)} />
            </Field>
            <Field id="no-close" label="Cierre">
              <Textarea id="no-close" rows={2} value={closing} onChange={(e) => setClosing(e.target.value)} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={onlyOpen} onChange={option(setOnlyOpen)} />
              Solo turnos disponibles
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={names} onChange={option(setNames)} />
              <span>
                Mostrar el primer nombre de quien cubre
                <span className="block text-xs text-muted-foreground">Úsalo solo si las personas están de acuerdo.</span>
              </span>
            </label>
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Vista previa</p>
            <pre className="max-h-72 overflow-y-auto rounded-lg bg-muted p-3 font-sans text-xs whitespace-pre-wrap">{count ? text : "No hay turnos para avisar con estas opciones."}</pre>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!count} onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener")}>
            <Send className="mr-1.5 h-4 w-4" />
            Compartir en WhatsApp
          </Button>
          <Button variant="outline" disabled={!count} onClick={copy}>
            <Copy className="mr-1.5 h-4 w-4" />
            Copiar mensaje
          </Button>
          <Button variant="outline" disabled={!count || busy} onClick={draw}>
            {busy ? "Creando…" : "Crear imagen para historias"}
          </Button>
        </div>
        {images.length > 0 && (
          <ul className="flex gap-3 overflow-x-auto pb-1">
            {images.map((src, i) => (
              <li key={src} className="shrink-0 space-y-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- local blob */}
                <img src={src} alt={`Imagen ${i + 1} de los turnos`} className="h-80 rounded-lg border border-border" />
                <a href={src} download={`turnos-de-oracion-${i + 1}.png`} className="flex items-center gap-1.5 text-sm text-primary hover:underline">
                  <Download className="h-4 w-4" />
                  Descargar
                </a>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function TurnosPage() {
  const { canWrite } = useHouseRole();
  const [week, setWeek] = useState(() => weekStart(new Date()));
  const [creating, setCreating] = useState(false);
  const [assigning, setAssigning] = useState<Shift | null>(null);
  const [notice, setNotice] = useState<Shift[] | null>(null);
  const people = useLoad<PersonOption[]>(peopleQuery);
  const query = useCallback(
    () =>
      createClient()
        .from("oik_shifts")
        .select("id, starts_at, ends_at, topic, needed, oik_shift_people(oik_people(id, full_name, phone))")
        .gte("starts_at", week.toISOString())
        .lt("starts_at", plusDays(week, 7).toISOString())
        .order("starts_at")
        .overrideTypes<Row[], { merge: false }>(),
    [week],
  );
  const { data, error, reload } = useLoad<Row[]>(query);
  const shifts = useMemo<Shift[]>(
    () => (data ?? []).map(({ oik_shift_people, ...s }) => ({ ...s, people: oik_shift_people.flatMap((x) => (x.oik_people ? [x.oik_people] : [])) })),
    [data],
  );
  const open = shifts.filter((s) => missing(s) > 0).length;
  const today = ymd(new Date());

  const announce = () => {
    const now = new Date().toISOString();
    const next = shifts.filter((s) => new Date(s.ends_at).toISOString() > now);
    if (next.length) setNotice(next);
    else toast.info("Esta semana no tiene turnos por venir. Elige otra semana o crea turnos.");
  };
  const unassign = async (s: Shift, p: PersonOption) => {
    if (!window.confirm(`¿Quitar a ${p.full_name} de este turno?`)) return;
    if (await save(createClient().from("oik_shift_people").delete().eq("shift_id", s.id).eq("person_id", p.id).select("shift_id"), "Turno liberado")) reload();
  };
  const remove = async (s: Shift) => {
    if (!window.confirm(`¿Eliminar el turno de ${shiftHours(s)}? No se puede deshacer.`)) return;
    if (await save(createClient().from("oik_shifts").delete().eq("id", s.id).select("id"), "Turno eliminado")) reload();
  };

  return (
    <HousePage
      title="Turnos de oración"
      subtitle="Quién ora en cada hora, y el aviso para quienes siguen a la casa."
      action={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={announce}>
            <Send className="mr-1.5 h-4 w-4" />
            Avisar turnos
          </Button>
          {canWrite && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              Crear turnos
            </Button>
          )}
        </div>
      }
    >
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
          {week.toLocaleDateString("es-EC", { day: "numeric", month: "long" })} al {plusDays(week, 6).toLocaleDateString("es-EC", { day: "numeric", month: "long", year: "numeric" })}
        </p>
        {shifts.length > 0 && (
          <p className="text-sm text-muted-foreground sm:ml-auto">
            {shifts.length - open} de {shifts.length} turnos cubiertos
          </p>
        )}
      </div>
      <State error={error} loading={!data} empty={shifts.length === 0 && "Esta semana no tiene turnos de oración."}>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {groupByDay(shifts).map((d) => (
            <section key={d.label} className="rounded-xl border border-border bg-card p-4">
              <h2 className={`mb-2 text-sm font-semibold ${ymd(new Date(d.shifts[0].starts_at)) === today ? "text-primary" : ""}`}>{d.label}</h2>
              <ul className="divide-y divide-border">
                {d.shifts.map((s) => {
                  const left = missing(s);
                  return (
                    <li key={s.id} className="flex items-start gap-3 py-2.5">
                      <span className="w-24 shrink-0 pt-0.5 text-sm tabular-nums text-muted-foreground">{shiftHours(s)}</span>
                      <div className="min-w-0 flex-1 space-y-1">
                        {s.people.map((p) => {
                          const link = p.phone ? waLink({ whatsapp: p.phone, phone: null }) : null;
                          return (
                            <p key={p.id} className="flex items-center gap-1 text-sm font-medium">
                              {p.full_name}
                              {link && (
                                <a
                                  href={`${link}?text=${encodeURIComponent(reminderText(p.full_name, s))}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label={`Recordar el turno a ${p.full_name} por WhatsApp`}
                                  className="rounded p-1 text-primary hover:bg-muted"
                                >
                                  <MessageCircle className="h-4 w-4" />
                                </a>
                              )}
                              {canWrite && (
                                <button type="button" aria-label={`Quitar a ${p.full_name}`} onClick={() => unassign(s, p)} className="rounded p-1 text-muted-foreground hover:bg-muted">
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </p>
                          );
                        })}
                        {left > 0 && <Pill tone="brand">{s.needed === 1 ? "Disponible" : left === 1 ? "Falta 1 persona" : `Faltan ${left} personas`}</Pill>}
                        {s.topic && <p className="text-xs text-muted-foreground">{s.topic}</p>}
                      </div>
                      {canWrite && (
                        <div className="flex shrink-0">
                          <Button size="icon" variant="ghost" aria-label={`Asignar turno de ${shiftHours(s)}`} onClick={() => setAssigning(s)}>
                            <UserPlus className="h-4 w-4" />
                          </Button>
                          <Button size="icon" variant="ghost" aria-label={`Eliminar turno de ${shiftHours(s)}`} onClick={() => remove(s)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </State>
      {creating && (
        <NewShifts
          day={today >= ymd(week) ? today : ymd(week)}
          onClose={() => setCreating(false)}
          onSaved={(d) => {
            const [y, m, n] = d.split("-").map(Number);
            setWeek(weekStart(new Date(y, m - 1, n)));
            reload();
          }}
        />
      )}
      {assigning && <Assign shift={assigning} people={people.data ?? []} onClose={() => setAssigning(null)} onSaved={reload} />}
      {notice && <Notice shifts={notice} onClose={() => setNotice(null)} />}
    </HousePage>
  );
}
