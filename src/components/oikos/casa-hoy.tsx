"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { fmtDate } from "@/components/operaciones/shared";
import { Button } from "@/components/ui/button";
import { EVENT_KINDS, isStaying, plusDays, ymd, type HouseEvent, type Prayer, type Stay } from "@/lib/oikos/casa";
import { createClient } from "@/lib/supabase/client";
import { setEventStatus } from "./actividades";
import { HousePage, State, hhmm, save, useHouseRole, useLoad, useSpaces } from "./shared";

async function loadHouse() {
  const db = createClient();
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const now = new Date().toISOString();
  const [today, next, pending, stays, prayers] = await Promise.all([
    db.from("oik_events").select("*").eq("status", "aprobada").lt("starts_at", plusDays(start, 1).toISOString()).gt("ends_at", start.toISOString()).order("starts_at"),
    db.from("oik_events").select("*").eq("status", "aprobada").gte("starts_at", plusDays(start, 1).toISOString()).order("starts_at").limit(4),
    db.from("oik_events").select("*").eq("status", "solicitada").gt("ends_at", now).order("starts_at").limit(20),
    db.from("oik_stays").select("*").or("status.in.(solicitada,aprobada,en_casa),key_out.eq.true").order("arrives_on"),
    db.from("oik_prayers").select("*").eq("status", "activa").order("created_at", { ascending: false }).limit(4),
  ]);
  const error = [today, next, pending, stays, prayers].find((r) => r.error)?.error ?? null;
  return {
    error,
    data: error
      ? null
      : {
          today: today.data as HouseEvent[],
          next: next.data as HouseEvent[],
          pending: pending.data as HouseEvent[],
          stays: stays.data as Stay[],
          prayers: prayers.data as Prayer[],
        },
  };
}

function Panel({ title, href, link, empty, children }: { title: string; href: string; link: string; empty: string | false; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        <Link href={href} className="text-xs text-primary hover:underline">
          {link}
        </Link>
      </div>
      {empty ? <p className="text-sm text-muted-foreground">{empty}</p> : <ul className="space-y-3">{children}</ul>}
    </section>
  );
}

export function CasaHoyPage() {
  const { isLeader } = useHouseRole();
  const { data, error, reload } = useLoad(loadHouse);
  const spaces = useSpaces();
  const [busy, setBusy] = useState(false);
  const day = ymd(new Date());
  const place = (id: string | null) => spaces.data?.find((s) => s.id === id)?.name;
  const guests = data?.stays.filter((s) => isStaying(s, day)) ?? [];
  const arriving = data?.stays.filter((s) => s.status === "aprobada" && s.arrives_on > day).slice(0, 3) ?? [];
  const requests = data?.stays.filter((s) => s.status === "solicitada") ?? [];
  const keys = data?.stays.filter((s) => s.key_out && s.status !== "en_casa" && s.status !== "aprobada") ?? [];
  const overdue = data?.stays.filter((s) => s.status === "en_casa" && s.leaves_on < day) ?? [];
  const pendingCount = (data?.pending.length ?? 0) + requests.length + keys.length + overdue.length;

  const run = async (write: () => Promise<boolean>) => {
    setBusy(true);
    if (await write()) reload();
    setBusy(false);
  };
  const eventLine = (e: HouseEvent, withDay: boolean) => (
    <li key={e.id} className="flex gap-3 text-sm">
      <span className="w-24 shrink-0 tabular-nums text-muted-foreground">
        {withDay ? new Date(e.starts_at).toLocaleDateString("es-EC", { weekday: "short", day: "numeric", month: "short" }) : `${hhmm(e.starts_at)} a ${hhmm(e.ends_at)}`}
      </span>
      <span>
        <span className="font-medium">{e.title}</span>
        <span className="block text-xs text-muted-foreground">{[EVENT_KINDS[e.kind], place(e.space_id), withDay && hhmm(e.starts_at)].filter(Boolean).join(" · ")}</span>
      </span>
    </li>
  );

  return (
    <HousePage title="La casa hoy" subtitle={new Date().toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "long" })}>
      <State error={error} loading={!data}>
        {data && (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Panel title="Actividades de hoy" href="/actividades" link="Ver la semana" empty={data.today.length === 0 && "Hoy no hay actividades aprobadas."}>
              {data.today.map((e) => eventLine(e, false))}
            </Panel>
            <Panel title={pendingCount ? `Por atender (${pendingCount})` : "Por atender"} href="/actividades" link="Ir a la agenda" empty={pendingCount === 0 && "Todo al día."}>
              {data.pending.map((e) => (
                <li key={e.id} className="flex items-start gap-3 text-sm">
                  <span className="flex-1">
                    <span className="font-medium">{e.title}</span>
                    <span className="block text-xs text-muted-foreground">{[fmtDate(e.starts_at, true), place(e.space_id)].filter(Boolean).join(" · ")}</span>
                  </span>
                  {isLeader && (
                    <Button size="sm" disabled={busy} onClick={() => run(() => setEventStatus(e, "aprobada"))}>
                      Aprobar
                    </Button>
                  )}
                </li>
              ))}
              {requests.map((s) => (
                <li key={s.id} className="flex items-start gap-3 text-sm">
                  <span className="flex-1">
                    <span className="font-medium">Hospedaje de {s.guest_name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {fmtDate(s.arrives_on)} al {fmtDate(s.leaves_on)} · {place(s.room_id)}
                    </span>
                  </span>
                  {isLeader && (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => run(() => save(createClient().from("oik_stays").update({ status: "aprobada" }).eq("id", s.id).select("id"), "Hospedaje aprobado"))}
                    >
                      Aprobar
                    </Button>
                  )}
                </li>
              ))}
              {overdue.map((s) => (
                <li key={`o-${s.id}`} className="text-sm">
                  <Link href="/hospedaje" className="font-medium hover:underline">
                    {s.guest_name} debía salir el {fmtDate(s.leaves_on)}
                  </Link>
                </li>
              ))}
              {keys.map((s) => (
                <li key={`k-${s.id}`} className="text-sm">
                  <Link href="/hospedaje" className="font-medium hover:underline">
                    Falta que {s.guest_name} devuelva la llave
                  </Link>
                </li>
              ))}
            </Panel>
            <Panel title="Hospedados" href="/hospedaje" link="Ver hospedaje" empty={guests.length + arriving.length === 0 && "No hay huéspedes ni llegadas aprobadas."}>
              {guests.map((s) => (
                <li key={s.id} className="text-sm">
                  <span className="font-medium">{s.guest_name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {place(s.room_id)} · hasta el {fmtDate(s.leaves_on)}
                  </span>
                </li>
              ))}
              {arriving.map((s) => (
                <li key={s.id} className="text-sm">
                  <span className="font-medium">{s.guest_name}</span>
                  <span className="block text-xs text-muted-foreground">
                    Llega el {fmtDate(s.arrives_on)} · {place(s.room_id)}
                  </span>
                </li>
              ))}
            </Panel>
            <Panel title="Próximos días" href="/actividades" link="Ver la agenda" empty={data.next.length === 0 && "No hay más actividades aprobadas."}>
              {data.next.map((e) => eventLine(e, true))}
            </Panel>
            <div className="lg:col-span-2">
              <Panel title="Peticiones de oración" href="/oracion" link="Ver todas" empty={data.prayers.length === 0 && "No hay peticiones activas."}>
                {data.prayers.map((p) => (
                  <li key={p.id} className="text-sm">
                    <span className="line-clamp-2">{p.confidential ? "Petición reservada" : p.request}</span>
                    <span className="block text-xs text-muted-foreground">{p.confidential ? "Ábrela en Peticiones" : p.requested_by || "Anónima"}</span>
                  </li>
                ))}
              </Panel>
            </div>
          </div>
        )}
      </State>
    </HousePage>
  );
}
