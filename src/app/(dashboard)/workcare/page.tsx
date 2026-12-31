"use client";

import { OpsPage } from "@/components/operaciones/ops-page";
import { WorkcarePanel } from "@/components/workcare/panel";
import { PROSPECT_BRAND } from "@/lib/operaciones/prospectos-marca";

export default function Page() {
  return (
    <OpsPage title="Workcare" subtitle="Mensajes automáticos a las empresas que escriben o hacen el diagnóstico gratuito." everyBrand={PROSPECT_BRAND.company}>
      <WorkcarePanel />
    </OpsPage>
  );
}
