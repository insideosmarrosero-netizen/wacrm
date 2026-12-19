"use client";

import { CotizacionesLista } from "@/components/cotizaciones/lista";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Cotizaciones" subtitle="Crea, aprueba y envía cotizaciones con la marca EBIA.">
      <CotizacionesLista />
    </OpsPage>
  );
}
