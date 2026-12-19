"use client";

import { useEffect, useState } from "react";
import { Building2, CalendarClock, ListChecks, Plug, Radar, TrendingUp } from "lucide-react";
import { CarteraTab } from "@/components/operaciones/cartera";
import { ClientesTab } from "@/components/operaciones/clientes";
import { IntegracionesTab } from "@/components/operaciones/integraciones";
import { OportunidadesTab } from "@/components/operaciones/oportunidades";
import { RenovacionesTab } from "@/components/operaciones/renovaciones";
import { TareasTab } from "@/components/operaciones/tareas";
import { OPS_ENABLED } from "@/lib/operaciones/cartera";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "cartera", label: "Cartera", title: "Recuperación de cartera", icon: Radar },
  { id: "clientes", label: "Clientes", title: "Clientes", icon: Building2 },
  { id: "oportunidades", label: "Oportunidades", title: "Oportunidades por línea", icon: TrendingUp },
  { id: "tareas", label: "Tareas", title: "Tareas del equipo", icon: ListChecks },
  { id: "renovaciones", label: "Renovaciones", title: "Renovaciones", icon: CalendarClock },
  { id: "integraciones", label: "Integraciones", title: "Agenda, correo, Meta y Drive", icon: Plug },
] as const;

type TabId = (typeof TABS)[number]["id"];

function Operaciones() {
  const [tab, setTab] = useState<TabId>("cartera");

  // Keep the open tab in ?tab= so a reload or a shared link lands on it.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL once on mount
    if (t && TABS.some((x) => x.id === t)) setTab(t as TabId);
  }, []);

  const pick = (t: TabId) => {
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", t);
    window.history.replaceState(null, "", url);
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6">
      <div>
        <p className="text-xs font-medium tracking-wide text-primary uppercase">Centro de operaciones</p>
        <h1 className="mt-1 text-2xl font-bold text-foreground">{TABS.find((t) => t.id === tab)?.title}</h1>
      </div>
      <nav className="flex gap-1 overflow-x-auto border-b border-border" aria-label="Secciones de operaciones">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => pick(t.id)}
              aria-current={tab === t.id ? "page" : undefined}
              className={cn(
                "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm",
                tab === t.id ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </nav>
      {tab === "cartera" && <CarteraTab />}
      {tab === "clientes" && <ClientesTab />}
      {tab === "oportunidades" && <OportunidadesTab />}
      {tab === "tareas" && <TareasTab />}
      {tab === "renovaciones" && <RenovacionesTab />}
      {tab === "integraciones" && <IntegracionesTab />}
    </div>
  );
}

export default function OperacionesPage() {
  if (!OPS_ENABLED) {
    return <p className="py-16 text-center text-sm text-muted-foreground">Este módulo no está disponible en este CRM.</p>;
  }
  return <Operaciones />;
}
