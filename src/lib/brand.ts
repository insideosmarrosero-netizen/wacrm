/**
 * Brand presets — one codebase, one deploy per brand.
 *
 * The active brand comes from NEXT_PUBLIC_BRAND at build time (Next.js
 * inlines NEXT_PUBLIC_* into both server and client bundles). Each
 * Hostinger site sets its own value in its environment variables:
 *
 *   NEXT_PUBLIC_BRAND=saluddigna   (default when unset)
 *   NEXT_PUBLIC_BRAND=ebia
 *
 * Adding a brand: add a preset below, a `html[data-theme="<id>"]` block
 * in globals.css, the theme id in THEME_IDS/THEMES (src/lib/themes.ts),
 * and, optionally, its logo under public/brand/.
 */

export type BrandId = "saluddigna" | "ebia";

export interface BrandPreset {
  id: BrandId;
  /** Product name shown in the tab title and as the logo's alt text. */
  name: string;
  /**
   * Wordmark image under /public. When null, BrandLogo renders the
   * name as text instead, so a brand can ship before its asset exists.
   */
  logo: { src: string; width: number; height: number } | null;
  /** Optional variant for dark mode (e.g. a white wordmark). */
  logoDark?: { src: string; width: number; height: number };
  /** Accent theme applied by default (see src/lib/themes.ts). */
  themeId: "saluddigna" | "ebia";
  /** Favicon background (hex; the edge icon route can't read CSS vars). */
  iconColor: string;
}

export const BRANDS: Record<BrandId, BrandPreset> = {
  saluddigna: {
    id: "saluddigna",
    name: "Salud Digna",
    logo: { src: "/brand/logo-salud-digna.png", width: 690, height: 193 },
    themeId: "saluddigna",
    iconColor: "#1f7a35",
  },
  ebia: {
    id: "ebia",
    name: "EBIA",
    // Purple wordmark on light surfaces, white one in dark mode. A black
    // variant (logo-ebia-black.png) is kept for print/monochrome use.
    logo: { src: "/brand/logo-ebia.png", width: 507, height: 200 },
    logoDark: { src: "/brand/logo-ebia-white.png", width: 508, height: 200 },
    themeId: "ebia",
    iconColor: "#6516f7",
  },
};

function resolveBrandId(value: string | undefined): BrandId {
  const v = (value ?? "").trim().toLowerCase();
  return v === "ebia" ? "ebia" : "saluddigna";
}

export const BRAND: BrandPreset =
  BRANDS[resolveBrandId(process.env.NEXT_PUBLIC_BRAND)];
