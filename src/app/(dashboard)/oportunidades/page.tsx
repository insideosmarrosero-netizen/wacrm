"use client";

import { OportunidadesTab } from "@/components/operaciones/oportunidades";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Oportunidades por línea">
      <OportunidadesTab />
    </OpsPage>
  );
}
