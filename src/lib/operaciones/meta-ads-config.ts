import { BRAND, type Brand } from "@/lib/brand";

/**
 * How each CRM reaches its own Meta ad account. Every brand has exactly one
 * entry, so one CRM can never read or change the other's campaigns.
 *
 *  make   EBIA: Make scenarios fixed to the "EBIA Publicidad" ad account.
 *  graph  Salud Digna: Meta's Marketing API with its own app and token
 *         (META_ADS_ACCOUNT_ID and META_ADS_ACCESS_TOKEN on the server).
 */
export interface MetaAdsConfig {
  provider: "make" | "graph";
  /** Ad account name shown in the page and in messages. */
  account: string;
}

export const META_ADS_BY_BRAND: Record<Brand["id"], MetaAdsConfig> = {
  ebia: { provider: "make", account: "EBIA Publicidad" },
  saluddigna: { provider: "graph", account: "Salud Digna" },
  // Not in the Casa Oikos menu; without META_ADS_* on the server it does nothing.
  oikos: { provider: "graph", account: "Casa Oikos" },
};

export const META_ADS = META_ADS_BY_BRAND[BRAND.id];
