"use client";

import { use } from "react";
import { CotizacionEditor } from "@/components/cotizaciones/editor";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <OpsPage title="Cotización">
      <CotizacionEditor id={id} />
    </OpsPage>
  );
}
