"use client";

import { MetaAdsManager } from "@/components/operaciones/meta-ads";
import { OpsPage } from "@/components/operaciones/ops-page";
import { META_ADS } from "@/lib/operaciones/meta-ads-config";

export default function Page() {
  return (
    <OpsPage
      title="Meta Ads"
      subtitle={`Campañas e indicadores de los últimos 30 días de la cuenta ${META_ADS.account}. Pausa, activa o programa cada campaña.`}
      everyBrand
    >
      <MetaAdsManager />
    </OpsPage>
  );
}
