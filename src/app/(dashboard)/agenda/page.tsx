"use client";

import { AgendaPanel } from "@/components/operaciones/integraciones";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Agenda" subtitle="Eventos de Google Calendar de EBIA: reuniones, demostraciones y publicaciones.">
      <AgendaPanel full />
    </OpsPage>
  );
}
