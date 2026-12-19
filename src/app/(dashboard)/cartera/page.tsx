"use client";

import { CarteraTab } from "@/components/operaciones/cartera";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage title="Recuperación de cartera">
      <CarteraTab />
    </OpsPage>
  );
}
