"use client";

import { use } from "react";
import { ContratoEditor } from "@/components/contratos/editor";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <OpsPage title="Contrato">
      <ContratoEditor id={id} />
    </OpsPage>
  );
}
