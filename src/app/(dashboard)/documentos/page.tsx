"use client";

import { DrivePanel } from "@/components/operaciones/integraciones";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Documentos" subtitle="Documentos recientes de Google Drive de EBIA.">
      <DrivePanel full />
    </OpsPage>
  );
}
