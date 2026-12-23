/** Facturación electrónica SRI (Ecuador): tipos, catálogos y cálculos. */

export type InvoiceStatus = "borrador" | "recibida" | "autorizada" | "devuelta" | "no_autorizada" | "anulada";

export const STATUS_LABEL: Record<InvoiceStatus, string> = {
  borrador: "Borrador",
  recibida: "En el SRI",
  autorizada: "Autorizada",
  devuelta: "Devuelta",
  no_autorizada: "No autorizada",
  anulada: "Anulada",
};

export const STATUS_TONE: Record<InvoiceStatus, "muted" | "warn" | "ok" | "info" | "bad"> = {
  borrador: "muted",
  recibida: "info",
  autorizada: "ok",
  devuelta: "bad",
  no_autorizada: "bad",
  anulada: "muted",
};

/** Content can change (and be re-emitted) only in these states. */
export const EDITABLE: InvoiceStatus[] = ["borrador", "devuelta", "no_autorizada"];

/** Tabla 16 del SRI: tarifas de IVA (código de impuesto 2). */
export const IVA_CODES: { code: string; label: string; rate: number }[] = [
  { code: "4", label: "IVA 15%", rate: 15 },
  { code: "5", label: "IVA 5%", rate: 5 },
  { code: "0", label: "IVA 0%", rate: 0 },
  { code: "6", label: "No objeto de IVA", rate: 0 },
  { code: "7", label: "Exento de IVA", rate: 0 },
];

export function ivaRate(code: string): number {
  const found = IVA_CODES.find((c) => c.code === code);
  if (!found) throw new Error(`Código de IVA no soportado: ${code}`);
  return found.rate;
}

/** Tabla 24 del SRI: formas de pago. */
export const FORMAS_PAGO: { code: string; label: string }[] = [
  { code: "20", label: "Otros con utilización del sistema financiero (transferencia)" },
  { code: "01", label: "Sin utilización del sistema financiero (efectivo)" },
  { code: "19", label: "Tarjeta de crédito" },
  { code: "16", label: "Tarjeta de débito" },
  { code: "17", label: "Dinero electrónico" },
  { code: "18", label: "Tarjeta prepago" },
  { code: "15", label: "Compensación de deudas" },
  { code: "21", label: "Endoso de títulos" },
];

/** Tabla 6 del SRI: tipo de identificación del comprador. */
export const TIPOS_ID: { code: string; label: string }[] = [
  { code: "04", label: "RUC" },
  { code: "05", label: "Cédula" },
  { code: "06", label: "Pasaporte" },
  { code: "07", label: "Consumidor final" },
  { code: "08", label: "Identificación del exterior" },
];

export const CONSUMIDOR_FINAL_ID = "9999999999999";
/** Facturas a consumidor final no pueden superar este total (USD). */
export const CONSUMIDOR_FINAL_MAX = 50;

export interface InvoiceSettings {
  ambiente: 1 | 2;
  ruc: string | null;
  razon_social: string | null;
  nombre_comercial: string | null;
  dir_matriz: string | null;
  dir_establecimiento: string | null;
  estab: string;
  pto_emi: string;
  secuencial_inicial: number;
  obligado_contabilidad: boolean;
  contribuyente_especial: string | null;
  agente_retencion: string | null;
  contribuyente_rimpe: string | null;
  telefono: string | null;
  email: string | null;
  whatsapp_template: string | null;
  cert_subject: string | null;
  cert_valid_to: string | null;
  cert_uploaded_at: string | null;
}

export const DEFAULT_SETTINGS: InvoiceSettings = {
  ambiente: 1,
  ruc: "0195110638001",
  razon_social: "EQUIPOS BIOMEDICOS DEL AUSTRO S.A.S.",
  nombre_comercial: "EBIA",
  dir_matriz: null,
  dir_establecimiento: null,
  estab: "001",
  pto_emi: "001",
  secuencial_inicial: 1,
  obligado_contabilidad: true,
  contribuyente_especial: null,
  agente_retencion: null,
  contribuyente_rimpe: null,
  telefono: "+593 98 261 6775",
  email: "sac@ebiaus.com",
  whatsapp_template: null,
  cert_subject: null,
  cert_valid_to: null,
  cert_uploaded_at: null,
};

export interface Invoice {
  id: string;
  account_id: string;
  status: InvoiceStatus;
  ambiente: 1 | 2 | null;
  estab: string | null;
  pto_emi: string | null;
  secuencial: string | null;
  clave_acceso: string | null;
  quote_id: string | null;
  contact_id: string | null;
  /** Client in the cartera (ops_accounts) this invoice is for. */
  ops_account_id?: string | null;
  comprador_tipo_id: string;
  comprador_id: string;
  comprador_razon_social: string;
  comprador_direccion: string | null;
  comprador_email: string | null;
  comprador_telefono: string | null;
  fecha_emision: string;
  forma_pago: string;
  plazo_dias: number | null;
  observaciones: string | null;
  subtotal: number;
  descuento: number;
  iva: number;
  total: number;
  xml_firmado: string | null;
  xml_autorizado: string | null;
  numero_autorizacion: string | null;
  fecha_autorizacion: string | null;
  sri_mensajes: SriMessage[] | null;
  emitting_at: string | null;
  sent_at: string | null;
  sent_to: string | null;
  created_by: string | null;
  emitted_by: string | null;
  created_at: string;
}

export interface InvoiceItem {
  id: string;
  invoice_id: string;
  position: number;
  codigo: string | null;
  descripcion: string;
  cantidad: number;
  precio_unitario: number;
  descuento: number;
  iva_codigo: string;
}

export interface SriMessage {
  identificador?: string;
  mensaje: string;
  informacionAdicional?: string;
  tipo?: string;
}

export const r2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

type LineIn = Pick<InvoiceItem, "cantidad" | "precio_unitario" | "descuento" | "iva_codigo">;

/** Base imponible de una línea (precioTotalSinImpuesto). */
export function lineBase(i: LineIn): number {
  return r2(Number(i.cantidad) * Number(i.precio_unitario) - Number(i.descuento || 0));
}

/** IVA de una línea, redondeado como en el detalle del XML. */
export function lineIva(i: LineIn): number {
  return r2((lineBase(i) * ivaRate(i.iva_codigo)) / 100);
}

export interface TaxGroup {
  code: string;
  rate: number;
  base: number;
  valor: number;
}

/**
 * Totales de la factura. El IVA de cada tarifa es la suma de los IVA de
 * sus líneas, así el total coincide exactamente con los detalles del XML.
 */
export function invoiceTotals(items: LineIn[]) {
  const groups = new Map<string, TaxGroup>();
  let subtotal = 0;
  let descuento = 0;
  for (const i of items) {
    const base = lineBase(i);
    const iva = lineIva(i);
    subtotal = r2(subtotal + base);
    descuento = r2(descuento + Number(i.descuento || 0));
    const g = groups.get(i.iva_codigo) ?? { code: i.iva_codigo, rate: ivaRate(i.iva_codigo), base: 0, valor: 0 };
    g.base = r2(g.base + base);
    g.valor = r2(g.valor + iva);
    groups.set(i.iva_codigo, g);
  }
  const iva = r2([...groups.values()].reduce((s, g) => s + g.valor, 0));
  return { subtotal, descuento, iva, total: r2(subtotal + iva), groups: [...groups.values()] };
}

export function money(n: number, currency = "USD") {
  return Number(n || 0).toLocaleString("es-EC", { style: "currency", currency, minimumFractionDigits: 2 });
}

/** Número visible: 001-001-000000123. */
export function invoiceNumber(inv: Pick<Invoice, "estab" | "pto_emi" | "secuencial">): string | null {
  if (!inv.estab || !inv.pto_emi || !inv.secuencial) return null;
  return `${inv.estab}-${inv.pto_emi}-${inv.secuencial}`;
}

/** Cédula ecuatoriana (módulo 10). */
export function validCedula(id: string): boolean {
  if (!/^\d{10}$/.test(id)) return false;
  const prov = Number(id.slice(0, 2));
  if (!((prov >= 1 && prov <= 24) || prov === 30)) return false;
  if (Number(id[2]) >= 6) return false;
  let sum = 0;
  for (let k = 0; k < 9; k++) {
    let d = Number(id[k]) * (k % 2 === 0 ? 2 : 1);
    if (d > 9) d -= 9;
    sum += d;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(id[9]);
}

/**
 * RUC: 13 dígitos terminados en establecimiento (001…). Para personas
 * naturales los 10 primeros son una cédula válida; para sociedades se
 * comprueba solo la forma, porque el SRI ya emite RUC sin dígito
 * verificador clásico.
 */
export function validRuc(id: string): boolean {
  if (!/^\d{13}$/.test(id)) return false;
  if (id.slice(10) === "000") return false;
  const third = Number(id[2]);
  if (third < 6) return validCedula(id.slice(0, 10));
  return true;
}

/** Problemas que impiden emitir; vacío si la factura está lista. */
export function validateInvoice(inv: Invoice, items: InvoiceItem[], s: InvoiceSettings): string[] {
  const out: string[] = [];
  if (!s.ruc || !/^\d{13}$/.test(s.ruc)) out.push("Configura el RUC del emisor.");
  if (!s.razon_social?.trim()) out.push("Configura la razón social del emisor.");
  if (!s.dir_matriz?.trim()) out.push("Configura la dirección de la matriz.");
  if (!items.length) out.push("La factura no tiene ítems.");
  for (const [k, i] of items.entries()) {
    if (!i.descripcion?.trim()) out.push(`El ítem ${k + 1} no tiene descripción.`);
    if (!(Number(i.cantidad) > 0)) out.push(`El ítem ${k + 1} necesita una cantidad mayor a 0.`);
    if (lineBase(i) < 0) out.push(`El descuento del ítem ${k + 1} es mayor que su valor.`);
  }
  const t = items.length ? invoiceTotals(items) : null;
  const id = inv.comprador_id.trim();
  switch (inv.comprador_tipo_id) {
    case "04":
      if (!validRuc(id)) out.push("El RUC del cliente no es válido.");
      break;
    case "05":
      if (!validCedula(id)) out.push("La cédula del cliente no es válida.");
      break;
    case "07":
      if (id !== CONSUMIDOR_FINAL_ID) out.push(`Consumidor final usa la identificación ${CONSUMIDOR_FINAL_ID}.`);
      if (t && t.total > CONSUMIDOR_FINAL_MAX) {
        out.push(`Una factura a consumidor final no puede superar USD ${CONSUMIDOR_FINAL_MAX}.`);
      }
      break;
    default:
      if (!id) out.push("Falta la identificación del cliente.");
  }
  if (!inv.comprador_razon_social.trim()) out.push("Falta el nombre o razón social del cliente.");
  if (!FORMAS_PAGO.some((f) => f.code === inv.forma_pago)) out.push("Elige una forma de pago válida.");
  return out;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
