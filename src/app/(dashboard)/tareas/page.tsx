"use client";

import { TareasTab } from "@/components/operaciones/tareas";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Tareas del equipo">
      <TareasTab />
    </OpsPage>
  );
}
