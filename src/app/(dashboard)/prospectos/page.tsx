"use client";

import { ProspectosTab } from "@/components/operaciones/prospectos";
import { OpsPage } from "@/components/operaciones/ops-page";
import { PROSPECT_BRAND } from "@/lib/operaciones/prospectos-marca";

export default function Page() {
  return (
    <OpsPage title={PROSPECT_BRAND.text.title} everyBrand>
      <ProspectosTab />
    </OpsPage>
  );
}
