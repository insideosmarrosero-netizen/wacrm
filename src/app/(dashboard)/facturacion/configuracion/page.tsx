"use client";

import { FacturacionConfig } from "@/components/facturacion/configuracion";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Configuración de facturación" subtitle="Datos del emisor, numeración y firma electrónica.">
      <FacturacionConfig />
    </OpsPage>
  );
}
