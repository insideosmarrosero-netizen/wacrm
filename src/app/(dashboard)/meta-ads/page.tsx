"use client";

import { useState } from "react";
import { MetaAdsManager } from "@/components/operaciones/meta-ads";
import { MetaAdsPlanner } from "@/components/operaciones/meta-ads-planificar";
import { SocialPlanner } from "@/components/operaciones/meta-ads-publicaciones";
import { OpsPage } from "@/components/operaciones/ops-page";
import { META_ADS } from "@/lib/operaciones/meta-ads-config";
import { cn } from "@/lib/utils";

/** Creating campaigns and posts goes straight to Meta, so it needs the graph provider. */
const CAN_PLAN = META_ADS.provider === "graph";

const VIEWS = [
  { id: "plan", label: "Planificar" },
  { id: "posts", label: "Publicaciones" },
  { id: "manage", label: "Administrar" },
] as const;

const SUBTITLES: Record<(typeof VIEWS)[number]["id"], string> = {
  plan: `Planifica las campañas de la cuenta ${META_ADS.account} y envíalas a Meta en pausa.`,
  posts: "Programa publicaciones, historias y reels de Instagram y Facebook.",
  manage: `Campañas e indicadores de los últimos 30 días de la cuenta ${META_ADS.account}. Pausa, activa o programa cada campaña.`,
};

export default function Page() {
  const [view, setView] = useState<(typeof VIEWS)[number]["id"]>(CAN_PLAN ? "plan" : "manage");
  return (
    <OpsPage
      title="Meta Ads"
      subtitle={SUBTITLES[view]}
      everyBrand
    >
      {CAN_PLAN && (
        <nav aria-label="Vistas de Meta Ads" className="flex max-w-md gap-1 rounded-xl bg-muted p-1">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              aria-current={view === v.id ? "page" : undefined}
              onClick={() => setView(v.id)}
              className={cn(
                "min-h-11 flex-auto rounded-lg px-2 text-[15px] font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                view === v.id ? "bg-card text-primary shadow-sm" : "text-muted-foreground",
              )}
            >
              {v.label}
            </button>
          ))}
        </nav>
      )}
      {view === "plan" ? <MetaAdsPlanner /> : view === "posts" ? <SocialPlanner /> : <MetaAdsManager />}
    </OpsPage>
  );
}
