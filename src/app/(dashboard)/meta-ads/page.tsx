"use client";

import { MetaAdsManager } from "@/components/operaciones/meta-ads";
import { OpsPage } from "@/components/operaciones/ops-page";

export default function Page() {
  return (
    <OpsPage
      title="Meta Ads"
      subtitle="Campañas e indicadores de los últimos 30 días de la cuenta EBIA Publicidad. Pausa, activa o programa cada campaña."
    >
      <MetaAdsManager />
    </OpsPage>
  );
}
