"use client";

import { Calendario } from "@/components/operaciones/calendario";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Agenda" subtitle="Reuniones de Google Calendar, tareas, renovaciones y cotizaciones por vencer de EBIA.">
      <Calendario />
    </OpsPage>
  );
}
