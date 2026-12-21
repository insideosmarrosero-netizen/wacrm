"use client";

import { ProspectosTab } from "@/components/operaciones/prospectos";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Prospectos">
      <ProspectosTab />
    </OpsPage>
  );
}
