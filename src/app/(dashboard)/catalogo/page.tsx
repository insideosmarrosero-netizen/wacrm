"use client";

import { Catalogo } from "@/components/cotizaciones/catalogo";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Catálogo y condiciones" subtitle="Lista de precios sin IVA y condiciones que se usan al cotizar.">
      <Catalogo />
    </OpsPage>
  );
}
