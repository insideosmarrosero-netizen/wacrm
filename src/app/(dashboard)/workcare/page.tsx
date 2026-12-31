"use client";

import { OpsPage } from "@/components/operaciones/ops-page";
import { WorkcarePanel } from "@/components/workcare/panel";
import { PROSPECT_BRAND } from "@/lib/operaciones/prospectos-marca";

export default function Page() {
  if (!PROSPECT_BRAND.company) return <p className="py-16 text-center text-sm text-muted-foreground">Este módulo no está disponible en este CRM.</p>;
  return (
    <OpsPage title="Workcare" subtitle="Mensajes automáticos a las empresas que escriben o hacen el diagnóstico gratuito." everyBrand>
      <WorkcarePanel />
    </OpsPage>
  );
}
