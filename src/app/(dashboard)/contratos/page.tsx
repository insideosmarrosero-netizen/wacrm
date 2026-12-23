"use client";

import { ContratosLista } from "@/components/contratos/lista";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Contratos" subtitle="Contratos de mantenimiento y de venta, creados desde cotizaciones aprobadas.">
      <ContratosLista />
    </OpsPage>
  );
}
