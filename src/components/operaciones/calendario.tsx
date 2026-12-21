"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ExternalLink, Minus, Plus, RefreshCw, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import {
  KIND_LABEL,
  addDays,
  defaultDue,
  fromYmd,
  itemsOn,
  layoutDay,
  sameDay,
  shift,
  slotAt,
  startOfDay,
  toLocalInput,
  viewTitle,
  visibleDays,
  ymd,
  type CalItem,
  type CalKind,
  type CalView,
} from "@/lib/operaciones/calendario";
import { CALENDARS, decodeEntities, htmlToText, safeUrl } from "@/lib/operaciones/integraciones";
import { TASK_TYPES } from "@/lib/operaciones/tareas";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass, useMembers } from "./shared";
import { TaskDialog } from "./tareas";

const KIND_STYLE: Record<CalKind, string> = {
  evento: "border-violet-500 bg-violet-500/12 text-violet-900 dark:text-violet-100",
  tarea: "border-amber-500 bg-amber-500/15 text-amber-900 dark:text-amber-100",
  renovacion: "border-emerald-500 bg-emerald-500/15 text-emerald-900 dark:text-emerald-100",
  cotizacion: "border-sky-500 bg-sky-500/15 text-sky-900 dark:text-sky-100",
};
const KIND_DOT: Record<CalKind, string> = {
  evento: "bg-violet-500",
  tarea: "bg-amber-500",
  renovacion: "bg-emerald-500",
  cotizacion: "bg-sky-500",
};
const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const HOURS = Array.from({ length: 25 }, (_, i) => i);
const PREF_KEY = "ebia.agenda.prefs";

interface Prefs {
  view: CalView;
  from: number;
  to: number;
  hourPx: number;
  kinds: CalKind[];
  calendars: string[];
}
const DEFAULT_PREFS: Prefs = {
  view: "semana",
  from: 7,
  to: 20,
  hourPx: 56,
  kinds: ["evento", "tarea", "renovacion", "cotizacion"],
  calendars: CALENDARS.map((c) => c.id),
};

function loadPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(PREF_KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Prefs>) };
    if (!(p.from >= 0 && p.to <= 24 && p.from < p.to)) return DEFAULT_PREFS;
    return p;
  } catch {
    return DEFAULT_PREFS;
  }
}

const hhmm = (d: Date) => d.toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit", hour12: false });
const isDateOnly = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

async function fetchEvents(calendarId: string, desde: string, hasta: string): Promise<CalItem[]> {
  const qs = new URLSearchParams({ fuente: "agenda", calendario: calendarId, desde, hasta });
  const res = await fetch(`/api/operaciones/integraciones?${qs}`, { cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `Error ${res.status}`);
  const list = Array.isArray(body?.outputs?.eventos) ? (body.outputs.eventos as Record<string, unknown>[]) : [];
  const label = CALENDARS.find((c) => c.id === calendarId)?.label;
  return list.flatMap((e) => {
    const s = String(e.inicio ?? "");
    const f = String(e.fin ?? "");
    if (!s) return [];
    const allDay = isDateOnly(s);
    const start = allDay ? fromYmd(s) : new Date(s);
    const end = allDay ? (f && isDateOnly(f) ? fromYmd(f) : addDays(start, 1)) : f ? new Date(f) : new Date(start.getTime() + 3_600_000);
    if (Number.isNaN(start.getTime())) return [];
    return [
      {
        id: `ev-${calendarId}-${String(e.id ?? s)}`,
        kind: "evento" as const,
        title: decodeEntities(String(e.titulo ?? "")) || "Sin título",
        start,
        end,
        allDay,
        detail: [e.ubicacion ? String(e.ubicacion) : "", e.descripcion ? htmlToText(String(e.descripcion)) : ""].filter(Boolean).join("\n\n"),
        href: safeUrl(e.url) ?? undefined,
        external: true,
        meet: safeUrl(e.meet) ?? undefined,
        calendar: label,
      },
    ];
  });
}

export function Calendario() {
  const { accountId } = useAuth();
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [items, setItems] = useState<CalItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [open, setOpen] = useState<CalItem | null>(null);
  const [now, setNow] = useState(() => new Date());
  const members = useMembers();
  const [newDue, setNewDue] = useState<string | null>(null);
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore per-viewer preferences after mount
    setPrefs(loadPrefs());
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const update = (patch: Partial<Prefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      try {
        window.localStorage.setItem(PREF_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable: preferences last for this visit */
      }
      return next;
    });

  const days = useMemo(() => visibleDays(prefs.view, anchor), [prefs.view, anchor]);
  const desde = ymd(days[0]);
  const hasta = ymd(days[days.length - 1]);
  const calKey = prefs.calendars.join(",");

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    const errs: string[] = [];
    const db = createClient();
    const fromIso = fromYmd(desde).toISOString();
    const toIso = addDays(fromYmd(hasta), 1).toISOString();
    const calendars = calKey ? calKey.split(",") : [];

    const [events, tasks, renewals, quotes] = await Promise.all([
      Promise.all(
        calendars.map((c) =>
          fetchEvents(c, desde, hasta).catch((e: unknown) => {
            errs.push(`Google Calendar (${CALENDARS.find((x) => x.id === c)?.label ?? c}): ${e instanceof Error ? e.message : "sin respuesta"}`);
            return [] as CalItem[];
          }),
        ),
      ).then((l) => l.flat()),
      db
        .from("ops_tasks")
        .select("id, type, title, notes, due_at, status")
        .eq("account_id", accountId)
        .gte("due_at", fromIso)
        .lt("due_at", toIso)
        .then(({ data, error }) => {
          if (error) errs.push("Tareas: no se pudieron cargar.");
          return (data ?? []).map((t): CalItem => {
            const start = new Date(t.due_at as string);
            const allDay = start.getHours() === 0 && start.getMinutes() === 0;
            const label = TASK_TYPES.find((x) => x.id === t.type)?.label ?? "Tarea";
            return {
              id: `t-${t.id}`,
              kind: "tarea",
              title: `${label}: ${t.title}`,
              start,
              end: allDay ? addDays(startOfDay(start), 1) : new Date(start.getTime() + 30 * 60_000),
              allDay,
              detail: (t.notes as string | null) ?? undefined,
              href: "/tareas",
              done: t.status === "hecha",
            };
          });
        }),
      db
        .from("ops_accounts")
        .select("id, name, renewal_date, renewal_kind")
        .eq("account_id", accountId)
        .gte("renewal_date", desde)
        .lte("renewal_date", hasta)
        .then(({ data }) =>
          (data ?? []).map((a): CalItem => {
            const start = fromYmd(a.renewal_date as string);
            return {
              id: `r-${a.id}`,
              kind: "renovacion",
              title: `Renovación: ${a.name}`,
              start,
              end: addDays(start, 1),
              allDay: true,
              detail: (a.renewal_kind as string | null) ?? undefined,
              href: "/renovaciones",
            };
          }),
        ),
      db
        .from("ops_quotes")
        .select("id, number, client_name, valid_until, status")
        .eq("account_id", accountId)
        .in("status", ["aprobada", "enviada"])
        .gte("valid_until", desde)
        .lte("valid_until", hasta)
        .then(({ data }) =>
          (data ?? []).map((q): CalItem => {
            const start = fromYmd(q.valid_until as string);
            return {
              id: `q-${q.id}`,
              kind: "cotizacion",
              title: `Vence ${q.number}: ${q.client_name || "sin cliente"}`,
              start,
              end: addDays(start, 1),
              allDay: true,
              href: `/cotizaciones/${q.id}`,
            };
          }),
        ),
    ]);
    setItems([...events, ...tasks, ...renewals, ...quotes]);
    setErrors(errs);
    setLoading(false);
  }, [accountId, desde, hasta, calKey]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load for the visible range
    load();
  }, [load]);

  const shown = useMemo(() => items.filter((i) => prefs.kinds.includes(i.kind)), [items, prefs.kinds]);
  const newTask = (due: Date) => {
    setNewDue(toLocalInput(due));
    if (!clients.length) {
      createClient()
        .from("ops_accounts")
        .select("id, name")
        .order("name")
        .then(({ data }) => setClients((data ?? []) as { id: string; name: string }[]));
    }
  };
  const goDay = (d: Date) => {
    setAnchor(startOfDay(d));
    update({ view: "dia" });
  };

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => setAnchor(startOfDay(new Date()))}>
            Hoy
          </Button>
          <Button variant="ghost" size="sm" aria-label="Anterior" onClick={() => setAnchor((a) => shift(prefs.view, a, -1))}>
            <ChevronLeft className="size-4" aria-hidden />
          </Button>
          <Button variant="ghost" size="sm" aria-label="Siguiente" onClick={() => setAnchor((a) => shift(prefs.view, a, 1))}>
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>
        <h2 className="min-w-0 flex-1 text-lg font-semibold first-letter:uppercase">{viewTitle(prefs.view, anchor)}</h2>
        <Button variant="ghost" size="sm" aria-label="Actualizar" disabled={loading} onClick={load}>
          <RefreshCw className={cn("size-4", loading && "animate-spin")} aria-hidden />
        </Button>
        <div className="inline-flex rounded-lg border p-0.5" role="tablist" aria-label="Vista">
          {(["dia", "semana", "mes"] as CalView[]).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={prefs.view === v}
              onClick={() => update({ view: v })}
              className={cn("rounded-md px-3 py-1 text-sm", prefs.view === v ? "bg-primary text-primary-foreground" : "hover:bg-muted")}
            >
              {v === "dia" ? "Día" : v === "semana" ? "Semana" : "Mes"}
            </button>
          ))}
        </div>
        <Button size="sm" onClick={() => newTask(defaultDue(anchor, new Date()))}>
          <Plus className="size-4" aria-hidden /> Nuevo pendiente
        </Button>
      </div>

      {/* Filters and time range */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(KIND_LABEL) as CalKind[]).map((k) => {
            const on = prefs.kinds.includes(k);
            return (
              <button
                key={k}
                aria-pressed={on}
                onClick={() => update({ kinds: on ? prefs.kinds.filter((x) => x !== k) : [...prefs.kinds, k] })}
                className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1", on ? "border-foreground/20 bg-muted" : "opacity-50")}
              >
                <span className={cn("size-2 rounded-full", KIND_DOT[k])} aria-hidden />
                {KIND_LABEL[k]}
              </button>
            );
          })}
        </div>
        {prefs.kinds.includes("evento") && (
          <div className="flex flex-wrap gap-2 text-muted-foreground">
            {CALENDARS.map((c) => (
              <label key={c.id} className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={prefs.calendars.includes(c.id)}
                  onChange={(e) =>
                    update({ calendars: e.target.checked ? [...prefs.calendars, c.id] : prefs.calendars.filter((x) => x !== c.id) })
                  }
                />
                {c.label}
              </label>
            ))}
          </div>
        )}
        {prefs.view !== "mes" && (
          <div className="ml-auto flex flex-wrap items-center gap-2 text-muted-foreground">
            <span>Horario</span>
            <select
              aria-label="Desde la hora"
              className={cn(fieldClass, "h-7 w-auto px-1 text-xs")}
              value={prefs.from}
              onChange={(e) => update({ from: Math.min(Number(e.target.value), prefs.to - 1) })}
            >
              {HOURS.slice(0, 24).map((h) => (
                <option key={h} value={h}>{`${String(h).padStart(2, "0")}:00`}</option>
              ))}
            </select>
            <span>a</span>
            <select
              aria-label="Hasta la hora"
              className={cn(fieldClass, "h-7 w-auto px-1 text-xs")}
              value={prefs.to}
              onChange={(e) => update({ to: Math.max(Number(e.target.value), prefs.from + 1) })}
            >
              {HOURS.slice(1).map((h) => (
                <option key={h} value={h}>{`${String(h).padStart(2, "0")}:00`}</option>
              ))}
            </select>
            <button className="rounded border px-2 py-0.5 hover:bg-muted" onClick={() => update({ from: 0, to: 24 })}>
              Día completo
            </button>
            <span className="ml-1">Zoom</span>
            <Button variant="outline" size="sm" className="h-7 w-7 p-0" aria-label="Reducir" onClick={() => update({ hourPx: Math.max(28, prefs.hourPx - 14) })}>
              <Minus className="size-3.5" aria-hidden />
            </Button>
            <Button variant="outline" size="sm" className="h-7 w-7 p-0" aria-label="Ampliar" onClick={() => update({ hourPx: Math.min(140, prefs.hourPx + 14) })}>
              <Plus className="size-3.5" aria-hidden />
            </Button>
          </div>
        )}
      </div>

      {errors.map((e) => (
        <ErrorNote key={e} text={e} />
      ))}

      {prefs.view === "mes" ? (
        <MonthGrid days={days} anchor={anchor} items={shown} now={now} onDay={goDay} onItem={setOpen} onNew={newTask} />
      ) : (
        <TimeGrid days={days} items={shown} prefs={prefs} now={now} onDay={goDay} onItem={setOpen} onNew={newTask} />
      )}

      <ItemDialog item={open} onClose={() => setOpen(null)} />
      <TaskDialog
        open={newDue !== null}
        onOpenChange={(v) => !v && setNewDue(null)}
        members={members}
        clients={clients}
        initialDue={newDue ?? ""}
        onSaved={load}
      />
    </div>
  );
}

function Chip({ item, onClick, compact }: { item: CalItem; onClick: () => void; compact?: boolean }) {
  return (
    <button
      onClick={onClick}
      title={item.title}
      className={cn(
        "block w-full truncate rounded border-l-2 px-1.5 text-left text-[11px] leading-5",
        KIND_STYLE[item.kind],
        item.done && "line-through opacity-60",
      )}
    >
      {!item.allDay && !compact && <span className="mr-1 tabular-nums opacity-80">{hhmm(item.start)}</span>}
      {item.title}
    </button>
  );
}

function MonthGrid({
  days,
  anchor,
  items,
  now,
  onDay,
  onItem,
  onNew,
}: {
  days: Date[];
  anchor: Date;
  items: CalItem[];
  now: Date;
  onDay: (d: Date) => void;
  onItem: (i: CalItem) => void;
  onNew: (due: Date) => void;
}) {
  return (
    <div className="overflow-hidden rounded-xl border">
      <div className="grid grid-cols-7 border-b bg-muted/50 text-center text-xs text-muted-foreground">
        {WEEKDAYS.map((d) => (
          <div key={d} className="py-1.5">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d) => {
          const list = itemsOn(items, d);
          const out = d.getMonth() !== anchor.getMonth();
          return (
            <div
              key={ymd(d)}
              onClick={(e) => e.target === e.currentTarget && onNew(defaultDue(d, now))}
              title="Clic en un espacio libre para crear un pendiente"
              className={cn("group relative min-h-28 cursor-cell border-b border-r p-1", out && "bg-muted/30")}
            >
              <button
                onClick={() => onNew(defaultDue(d, now))}
                className="absolute right-1 top-1 inline-flex size-6 items-center justify-center rounded-full text-muted-foreground opacity-0 hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100"
                aria-label={`Nuevo pendiente el ${d.getDate()}`}
              >
                <Plus className="size-3.5" aria-hidden />
              </button>
              <button
                onClick={() => onDay(d)}
                className={cn(
                  "mb-1 inline-flex size-6 items-center justify-center rounded-full text-xs",
                  sameDay(d, now) ? "bg-primary font-semibold text-primary-foreground" : out ? "text-muted-foreground" : "hover:bg-muted",
                )}
                aria-label={`Ver el ${d.getDate()}`}
              >
                {d.getDate()}
              </button>
              <div className="space-y-0.5">
                {list.slice(0, 3).map((i) => (
                  <Chip key={i.id} item={i} onClick={() => onItem(i)} />
                ))}
                {list.length > 3 && (
                  <button onClick={() => onDay(d)} className="px-1.5 text-[11px] text-muted-foreground hover:underline">
                    {list.length - 3} más
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TimeGrid({
  days,
  items,
  prefs,
  now,
  onDay,
  onItem,
  onNew,
}: {
  days: Date[];
  items: CalItem[];
  prefs: Prefs;
  now: Date;
  onDay: (d: Date) => void;
  onItem: (i: CalItem) => void;
  onNew: (due: Date) => void;
}) {
  const hours = HOURS.slice(prefs.from, prefs.to);
  const pxPerMin = prefs.hourPx / 60;
  const height = (prefs.to - prefs.from) * prefs.hourPx;
  const single = days.length === 1;
  const cols = single ? "grid-cols-[3.5rem_1fr]" : "grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]";
  const nowMin = (now.getHours() - prefs.from) * 60 + now.getMinutes();

  return (
    <div className="overflow-hidden rounded-xl border">
      {/* Day headers */}
      <div className={cn("grid border-b bg-muted/50", cols)}>
        <div />
        {days.map((d, i) => (
          <button
            key={ymd(d)}
            onClick={() => onDay(d)}
            className={cn("border-l py-1.5 text-center text-xs hover:bg-muted", sameDay(d, now) && "font-semibold text-primary")}
          >
            {single ? "" : `${WEEKDAYS[i]} `}
            <span className={cn("inline-flex size-6 items-center justify-center rounded-full", sameDay(d, now) && "bg-primary text-primary-foreground")}>
              {d.getDate()}
            </span>
          </button>
        ))}
      </div>
      {/* All-day row */}
      <div className={cn("grid border-b", cols)}>
        <div className="py-1 pr-1 text-right text-[10px] text-muted-foreground">todo el día</div>
        {days.map((d) => (
          <div key={ymd(d)} className="min-h-7 space-y-0.5 border-l p-0.5">
            {itemsOn(items, d)
              .filter((i) => i.allDay)
              .map((i) => (
                <Chip key={i.id} item={i} onClick={() => onItem(i)} compact />
              ))}
          </div>
        ))}
      </div>
      {/* Hours */}
      <div className="max-h-[70vh] overflow-y-auto">
        <div className={cn("grid", cols)} style={{ height }}>
          <div className="relative">
            {hours.map((h, idx) => (
              <div key={h} className="absolute right-1 -translate-y-1/2 text-[10px] tabular-nums text-muted-foreground" style={{ top: idx * prefs.hourPx }}>
                {idx === 0 ? "" : `${String(h).padStart(2, "0")}:00`}
              </div>
            ))}
          </div>
          {days.map((d) => (
            <div
              key={ymd(d)}
              onClick={(e) => {
                if (e.target !== e.currentTarget) return;
                const offset = (e.clientY - e.currentTarget.getBoundingClientRect().top) / pxPerMin;
                onNew(slotAt(d, offset, prefs.from));
              }}
              title="Clic en un espacio libre para crear un pendiente"
              className="relative cursor-cell border-l"
            >
              {hours.map((h, idx) => (
                <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-border/70" style={{ top: idx * prefs.hourPx }} />
              ))}
              {sameDay(d, now) && nowMin >= 0 && nowMin <= (prefs.to - prefs.from) * 60 && (
                <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-red-500" style={{ top: nowMin * pxPerMin }} aria-hidden />
              )}
              {layoutDay(items, d, prefs.from, prefs.to).map((p) => (
                <button
                  key={p.item.id}
                  onClick={() => onItem(p.item)}
                  title={p.item.title}
                  className={cn(
                    "absolute overflow-hidden rounded-md border-l-2 px-1 py-0.5 text-left text-[11px] leading-tight shadow-sm",
                    KIND_STYLE[p.item.kind],
                    p.item.done && "line-through opacity-60",
                  )}
                  style={{
                    top: p.top * pxPerMin,
                    height: Math.max(18, p.height * pxPerMin - 2),
                    left: `calc(${(p.col / p.cols) * 100}% + 2px)`,
                    width: `calc(${100 / p.cols}% - 4px)`,
                  }}
                >
                  <span className="block font-medium">{p.item.title}</span>
                  {p.height * pxPerMin > 30 && (
                    <span className="block tabular-nums opacity-80">
                      {hhmm(p.item.start)} – {hhmm(p.item.end)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ItemDialog({ item, onClose }: { item: CalItem | null; onClose: () => void }) {
  return (
    <Dialog open={!!item} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        {item && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-start gap-2">
                <span className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", KIND_DOT[item.kind])} aria-hidden />
                {item.title}
              </DialogTitle>
              <DialogDescription>
                {item.allDay
                  ? item.start.toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "long", year: "numeric" })
                  : `${item.start.toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "long" })} · ${hhmm(item.start)} – ${hhmm(item.end)}`}
                {item.calendar ? ` · ${item.calendar}` : ""}
                {item.done ? " · hecha" : ""}
              </DialogDescription>
            </DialogHeader>
            {item.detail && <p className="max-h-64 overflow-y-auto whitespace-pre-line text-sm text-muted-foreground">{item.detail}</p>}
            <div className="flex flex-wrap gap-3 text-sm">
              {item.meet && (
                <a href={item.meet} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                  <Video className="size-4" aria-hidden /> Unirse a Meet
                </a>
              )}
              {item.href &&
                (item.external ? (
                  <a href={item.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                    <ExternalLink className="size-4" aria-hidden /> Abrir en Google Calendar
                  </a>
                ) : (
                  <Link href={item.href} className="text-primary hover:underline" onClick={onClose}>
                    {item.kind === "tarea" ? "Ir a Tareas" : item.kind === "renovacion" ? "Ir a Renovaciones" : "Abrir la cotización"}
                  </Link>
                ))}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
