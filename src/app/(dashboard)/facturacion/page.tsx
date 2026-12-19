"use client";

import { FacturasLista } from "@/components/facturacion/lista";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Facturación electrónica" subtitle="Emite facturas autorizadas por el SRI sin salir del CRM.">
      <FacturasLista />
    </OpsPage>
  );
}
