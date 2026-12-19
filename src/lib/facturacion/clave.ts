import crypto from "crypto";

/** Dígito verificador módulo 11 (pesos 2..7 de derecha a izquierda), ficha técnica SRI. */
export function mod11(digits: string): number {
  let sum = 0;
  let w = 2;
  for (let k = digits.length - 1; k >= 0; k--) {
    sum += Number(digits[k]) * w;
    w = w === 7 ? 2 : w + 1;
  }
  const dv = 11 - (sum % 11);
  if (dv === 11) return 0;
  if (dv === 10) return 1;
  return dv;
}

export interface ClaveInput {
  /** YYYY-MM-DD */
  fechaEmision: string;
  codDoc: string;
  ruc: string;
  ambiente: 1 | 2;
  estab: string;
  ptoEmi: string;
  secuencial: string;
  /** 8 dígitos; aleatorio si se omite. */
  codigoNumerico?: string;
}

/** Clave de acceso de 49 dígitos. */
export function claveAcceso(i: ClaveInput): string {
  const [y, m, d] = i.fechaEmision.split("-");
  const codigo = i.codigoNumerico ?? String(crypto.randomInt(0, 100_000_000)).padStart(8, "0");
  const base = `${d}${m}${y}${i.codDoc}${i.ruc}${i.ambiente}${i.estab}${i.ptoEmi}${i.secuencial}${codigo}1`;
  if (!/^\d{48}$/.test(base)) throw new Error("Datos inválidos para la clave de acceso.");
  return base + mod11(base);
}

export const padSecuencial = (n: number) => String(n).padStart(9, "0");
