"use client";

import { use } from "react";
import { FacturaEditor } from "@/components/facturacion/editor";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <OpsPage title="Factura">
      <FacturaEditor id={id} />
    </OpsPage>
  );
}
