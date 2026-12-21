"use client";

import { Calendario } from "@/components/operaciones/calendario";
import { DemosAstra } from "@/components/operaciones/demos-astra";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Agenda" subtitle="Demos ASTRA, reuniones de Google Calendar, tareas, renovaciones y cotizaciones por vencer de EBIA.">
      <DemosAstra />
      <Calendario />
    </OpsPage>
  );
}
