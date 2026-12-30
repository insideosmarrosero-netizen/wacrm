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
  /** Symbol shown before the text wordmark (transparent PNG in /public), with its color. */
  mark?: { src: string; color: string };
  /** Optional mark drawn on the favicon (PNG data URL); default is a chat glyph. */
  iconMark?: string;
  /** Favicon background and browser UI color. */
  iconColor: string;
}

/** The violet "ebia" box from the logo, 64×64 with transparent margins. */
const EBIA_MARK = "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";

/** The Casa Oikos symbol in white, 64×64 with transparent margins. */
const OIKOS_MARK = "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAEyUlEQVR42u2bTWgdVRTHf2cmTZuQBqtd1G4ECRQRrR+4SLFxYYUidiFuiqAiRHCluFBx1YqgS124tRHroriIFbpwoVRRit8tRitYQdDEIlhFi43Ny3t/F+8MXMaEN3dm+kbIXBjeTd69597zu+ee+zHnmSQ2ckrY4KkF0AJoAbQAWgAtgBZAC6AF0AJoARRLZjbwAdLc3zcCTwDHgC+B34GfgO3+veXKG5B4fhx4EHgL+Bk4HdYJyu0C3okmICnqGSArkWSen5Q0K+mkpGX9N/0iabuXtUBGmD8oaSFX79usnKTE89dL+lFSJ1qfugBISoP8rKRzuY53Ja16J3uSlvIAgs9xSXO5uite75sAdiJpVNIpL/drrD4jdcwjSSNmtippF/AqsM+/6gZTLZtuPTfxvAwzM0naCrwN3O31Lagb1ku8zceBaUDApti+j9SgfOodOQDMAdcEHU+LuhbA3AKOufKdAQp1JW0DnnXlbeirgCvflfQQcDxQPo2UnZpZF3gBuLeA8piZgIPATreq4S6DgfL3A68H5p2WWFk6kvb6aHaLWKZbyyM++sPdB0hKXPmbgTcC8ysrbzPwSiDHCvR5N3BH1YFMSnQ289RbfOQnfOTLdCKzloeB24LpM8hfANznbXaHbQGJmfWAp4BbgdUyZu+KdCSNAs9EOLJsvu8vYC1XBEBP0g7g6Qojn7V90UdyygEUkXXZ299dhyMvsxUWMAtsi+j0mrPJPf2jni/qyZfd8ibW21NcaR8w5ntzVWx8GbgBmIncM8j9BVVXgLLmM+0dr2p+y678ZORIJsAtTR6H9+ecURnnl7W9p0T9rcB1dTjAslvh22tqfBS4KUJWVuZq4HKTAKZqavyqyOUza2/C7whqSWUA7KgIIKs3ucb/iqSxwPk1YgGjDcKv5QT7f7kTVAULsiYBLNfUdsefMuB6TQJYqjiCWb0/fSscK2slWAUaAfB9xX1Alv6KhJmV+dvrNrYT/LQm+CvAmRKK/AH81iSAd4NzuypMAYBTEctZVu8C/fcDjQH4yp+qzmgc+MhHM4lQpgN83ZgPMLNV+re/VZeiLcAPwHuRMA34pDEAfiX2ppthUvFQJOBI5Nq+GfgcuFRhGlaaAomZXQQOeafLAuj6dvh94LTLKnK/N2Zmi4ED7Q0bQM+vxOfcIY7Qvxcs4wxTv198McICsgPUiaZ8gPozQUb/amzRIXRLWgHAPHDSlRskJxvx4+4Q02FbAD5qZmZLwAO+o0tLQsjkPRns8DQIgJl9B3zsZbtDBZB12qfCZ8AB+u/80zLTwV+uLgDPRco4QgPX4iGErkP4kP4LzbM+HXqRo5LJedmV2uQQNGA1mgfOVZkGlY/DAYQzwJ3Aay43DUAUWap6HvDwGHA0OPevBzI1s0vA85VWoxoDJJIgf4+kD3IBEr1cgMTiWgESQf6wl8vSigdKLARlswiR+bIBEnWHyFgOxD5JRyWdXyNE5vx6ITIBhGlJJxxcls6GbfnnpKQv/PsofSz2FyMekDQIRAr0fMlE0rX0r8Dvov9OYcp3cjNmdiGLDsnL8JgBJO3x1WYG+MfM9gYRJYk75J3AS/RfmRfXp/3JzAZPLYAWQAugBdACaAG0AFoALYAWwAZN/wJ0x/w9IujOoQAAAABJRU5ErkJggg==";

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
    logo: null, // the house has a symbol, shown next to its name
    mark: { src: "/brand/oikos-mark.png", color: "#0546b2" },
    iconColor: "#0546b2",
    iconMark: `data:image/png;base64,${OIKOS_MARK}`,
  },
};

export function resolveBrand(value: string | undefined): Brand {
  return value && Object.hasOwn(BRANDS, value) ? BRANDS[value as Brand["id"]] : BRANDS.saluddigna;
}

export const BRAND: Brand = resolveBrand(process.env.NEXT_PUBLIC_BRAND);
