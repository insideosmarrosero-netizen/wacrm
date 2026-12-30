/**
 * Brand of this deployment. One codebase serves several CRMs, each built
 * with its own NEXT_PUBLIC_BRAND (inlined at build time):
 *
 *   saluddigna (default)  crm.saluddignaecuador.com
 *   ebia                  crm.ebiaus.com
 *   oikos                 Casa Oikos
 *
 * A brand picks the default accent theme, the logo, the product name in
 * titles and the favicon color. Its accent colors live in globals.css under
 * html[data-theme="<theme>"].
 */
export interface Brand {
  id: "saluddigna" | "ebia" | "oikos";
  /** Product name in page titles and the sidebar label. */
  name: string;
  /** Accent theme id from src/lib/themes.ts used by default. */
  theme: "saluddigna" | "ebia" | "oikos";
  /** Logo in /public, or null to show `name` as a text wordmark. */
  logo: { src: string; width: number; height: number } | null;
  /** Optional logo for dark mode (same size), when the main one has dark text. */
  logoDark?: string;
  /** Optional mark drawn on the favicon (PNG data URL); default is a chat glyph. */
  iconMark?: string;
  /** Favicon background and browser UI color. */
  iconColor: string;
}

/** The violet "ebia" box from the logo, 64×64 with transparent margins. */
const EBIA_MARK = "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";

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
    logo: { src: "/brand/logo-ebia.png", width: 720, height: 131 },
    logoDark: "/brand/logo-ebia-dark.png",
    iconColor: "#6516f7",
    iconMark: `data:image/png;base64,${EBIA_MARK}`,
  },
  oikos: {
    id: "oikos",
    name: "Casa Oikos",
    theme: "oikos",
    logo: null, // wordmark until the house has a logo file
    iconColor: "#9a4a2b",
  },
};

export function resolveBrand(value: string | undefined): Brand {
  return value && Object.hasOwn(BRANDS, value) ? BRANDS[value as Brand["id"]] : BRANDS.saluddigna;
}

export const BRAND: Brand = resolveBrand(process.env.NEXT_PUBLIC_BRAND);
