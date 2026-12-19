"use client";

import { RenovacionesTab } from "@/components/operaciones/renovaciones";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Renovaciones">
      <RenovacionesTab />
    </OpsPage>
  );
}
