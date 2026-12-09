/**
 * Brand of this deployment. One codebase serves several CRMs, each built
 * with its own NEXT_PUBLIC_BRAND (inlined at build time):
 *
 *   saluddigna (default)  crm.saluddignaecuador.com
 *   ebia                  crm.ebiaus.com
 *
 * A brand picks the default accent theme, the logo, the product name in
 * titles and the favicon color. Its accent colors live in globals.css under
 * html[data-theme="<theme>"].
 */
export interface Brand {
  id: "saluddigna" | "ebia";
  /** Product name in page titles and the sidebar label. */
  name: string;
  /** Accent theme id from src/lib/themes.ts used by default. */
  theme: "saluddigna" | "ebia";
  /** Logo in /public, or null to show `name` as a text wordmark. */
  logo: { src: string; width: number; height: number } | null;
  /** Favicon background and browser UI color. */
  iconColor: string;
}

export const BRANDS: Record<Brand["id"], Brand> = {
  saluddigna: {
    id: "saluddigna",
    name: "Salud Digna",
    theme: "saluddigna",
    logo: { src: "/brand/logo-salud-digna.png", width: 690, height: 193 },
    iconColor: "#1f7a35",
  },
  ebia: {
    id: "ebia",
    name: "ebia",
    theme: "ebia",
    logo: null,
    iconColor: "#6516f7",
  },
};

export function resolveBrand(value: string | undefined): Brand {
  return value && Object.hasOwn(BRANDS, value) ? BRANDS[value as Brand["id"]] : BRANDS.saluddigna;
}

export const BRAND: Brand = resolveBrand(process.env.NEXT_PUBLIC_BRAND);
