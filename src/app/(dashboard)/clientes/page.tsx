"use client";

import { ClientesTab } from "@/components/operaciones/clientes";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Clientes">
      <ClientesTab />
    </OpsPage>
  );
}
