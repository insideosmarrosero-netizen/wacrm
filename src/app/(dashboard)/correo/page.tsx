"use client";

import { CorreoPanel } from "@/components/operaciones/integraciones";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Correo" subtitle="Bandeja de admin@ebiaus.com en modo de lectura.">
      <CorreoPanel full />
    </OpsPage>
  );
}
