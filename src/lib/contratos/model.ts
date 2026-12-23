import { isMaintenance, type Quote, type QuoteItem } from "@/lib/cotizaciones/model";

export type ContractKind = "mantenimiento" | "venta";
export type ContractStatus = "borrador" | "pendiente_aprobacion" | "aprobado" | "enviado" | "firmado" | "anulado";

export const KIND_LABEL: Record<ContractKind, string> = {
  mantenimiento: "Mantenimiento",
  venta: "Venta de equipos",
};

export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = {
  borrador: "Borrador",
  pendiente_aprobacion: "Por aprobar",
  aprobado: "Listo para firma",
  enviado: "Enviado al cliente",
  firmado: "Firmado",
  anulado: "Anulado",
};

export const CONTRACT_STATUS_TONE: Record<ContractStatus, "muted" | "warn" | "ok" | "info" | "bad"> = {
  borrador: "muted",
  pendiente_aprobacion: "warn",
  aprobado: "info",
  enviado: "info",
  firmado: "ok",
  anulado: "muted",
};

export const CONTRACT_EDITABLE: ContractStatus[] = ["borrador", "pendiente_aprobacion"];

export interface EquipmentRow {
  denomination: string;
  brand: string;
  model: string;
  serial: string;
  /** Visits a year (maintenance) or units (sale). */
  visits: string;
  /** Value without VAT. */
  value: number;
}

export interface Contract {
  id: string;
  number: string;
  kind: ContractKind;
  status: ContractStatus;
  quote_id: string | null;
  ops_account_id: string | null;
  contact_id: string | null;
  client_name: string;
  client_ruc: string | null;
  client_legal_rep: string | null;
  client_rep_title: string | null;
  client_purpose: string | null;
  client_address: string | null;
  client_city: string | null;
  client_phone: string | null;
  client_email: string | null;
  client_attention: string | null;
  title: string | null;
  sign_place: string;
  start_date: string | null;
  term_months: number;
  currency: string;
  iva_rate: number;
  subtotal: number;
  installments: number;
  payment_days: number;
  copies: number;
  equipment: EquipmentRow[];
  body: string;
  requires_approval: boolean;
  review_note: string | null;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  sent_at: string | null;
  signed_at: string | null;
  created_at: string;
}

export interface ContractSettings {
  sale_approval_threshold: number;
  issuer_signer?: string | null;
  issuer_signer_title?: string | null;
  maintenance_needs_approval: boolean;
  maintenance_template: string | null;
  sale_template: string | null;
  /** Member who must approve each template before it can be used. */
  legal_reviewer_id?: string | null;
  maintenance_template_approved_by?: string | null;
  maintenance_template_approved_at?: string | null;
  sale_template_approved_by?: string | null;
  sale_template_approved_at?: string | null;
}

/** When the template of a kind was approved by the legal reviewer, or null. */
export function templateApproval(s: ContractSettings, kind: ContractKind): { by: string | null; at: string | null } {
  return kind === "venta"
    ? { by: s.sale_template_approved_by ?? null, at: s.sale_template_approved_at ?? null }
    : { by: s.maintenance_template_approved_by ?? null, at: s.maintenance_template_approved_at ?? null };
}

export const DEFAULT_CONTRACT_SETTINGS: ContractSettings = {
  sale_approval_threshold: 0,
  maintenance_needs_approval: true,
  maintenance_template: null,
  sale_template: null,
};

/** Shown in a new contract when the account has no template yet. */
export const EMPTY_TEMPLATE = `## 1. Comparecientes
Escribe aquí las cláusulas del contrato, o configura la plantilla estándar en «Plantillas».

{{TABLA_EQUIPOS}}

{{FIRMAS}}`;

/** Fields a template can use, with what they print. */
export const PLACEHOLDERS: { key: string; label: string }[] = [
  { key: "cliente.razon_social", label: "Razón social del cliente" },
  { key: "cliente.ruc", label: "RUC del cliente" },
  { key: "cliente.representante", label: "Representante legal" },
  { key: "cliente.cargo", label: "Cargo del representante" },
  { key: "cliente.objeto", label: "Objeto social" },
  { key: "cliente.direccion", label: "Dirección" },
  { key: "cliente.ciudad", label: "Ciudad" },
  { key: "cliente.telefono", label: "Teléfono" },
  { key: "cliente.correo", label: "Correo" },
  { key: "cliente.atencion", label: "Atención (notificaciones)" },
  { key: "precio", label: "Precio sin IVA" },
  { key: "precio_con_iva", label: "Precio con IVA" },
  { key: "iva_porcentaje", label: "Porcentaje de IVA" },
  { key: "cuotas", label: "Número de cuotas" },
  { key: "cuotas_letras", label: "Número de cuotas en letras" },
  { key: "valor_cuota", label: "Valor de cada cuota sin IVA" },
  { key: "plazo_pago", label: "Días para pagar cada factura" },
  { key: "plazo_meses", label: "Duración en meses" },
  { key: "fecha_inicio", label: "Fecha de inicio" },
  { key: "ejemplares", label: "Ejemplares que se firman" },
  { key: "ejemplares_letras", label: "Ejemplares en letras" },
  { key: "lugar", label: "Lugar de firma" },
  { key: "cotizacion", label: "Número de la cotización" },
  { key: "TABLA_EQUIPOS", label: "Tabla de equipos (en una línea sola)" },
  { key: "FIRMAS", label: "Bloque de firmas (en una línea sola)" },
];

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function contractMoney(n: number, currency = "USD") {
  return Number(n || 0).toLocaleString("es-EC", { style: "currency", currency, minimumFractionDigits: 2 });
}

const UNITS = ["cero", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce"];
const words = (n: number) => (n >= 0 && n < UNITS.length ? (n === 1 ? "una" : UNITS[n]) : String(n));

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export function longDate(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} de ${MONTHS[m - 1]} de ${y}`;
}

/** Blank shown where a value is still missing, so it can be filled by hand. */
export const BLANK = "__________";

export interface ContractContext {
  quoteNumber?: string | null;
}

/** Values for every {{placeholder}} in a template. Missing ones print as a blank. */
export function placeholderValues(c: Contract, ctx: ContractContext = {}): Record<string, string> {
  const cur = c.currency || "USD";
  const iva = r2((Number(c.subtotal) * Number(c.iva_rate)) / 100);
  const n = Math.max(1, Number(c.installments) || 1);
  return {
    "cliente.razon_social": c.client_name?.trim() ?? "",
    "cliente.ruc": c.client_ruc?.trim() ?? "",
    "cliente.representante": c.client_legal_rep?.trim() ?? "",
    "cliente.cargo": c.client_rep_title?.trim() ?? "",
    "cliente.objeto": c.client_purpose?.trim() ?? "",
    "cliente.direccion": c.client_address?.trim() ?? "",
    "cliente.ciudad": c.client_city?.trim() ?? "",
    "cliente.telefono": c.client_phone?.trim() ?? "",
    "cliente.correo": c.client_email?.trim() ?? "",
    "cliente.atencion": c.client_attention?.trim() ?? "",
    precio: Number(c.subtotal) > 0 ? contractMoney(c.subtotal, cur) : "",
    precio_con_iva: Number(c.subtotal) > 0 ? contractMoney(r2(Number(c.subtotal) + iva), cur) : "",
    iva_porcentaje: `${Number(c.iva_rate)} %`,
    cuotas: String(n),
    cuotas_letras: words(n),
    valor_cuota: Number(c.subtotal) > 0 ? contractMoney(r2(Number(c.subtotal) / n), cur) : "",
    plazo_pago: String(c.payment_days),
    plazo_meses: String(c.term_months),
    fecha_inicio: longDate(c.start_date),
    ejemplares: String(c.copies),
    ejemplares_letras: words(Number(c.copies)),
    lugar: c.sign_place?.trim() ?? "",
    cotizacion: ctx.quoteNumber ?? "",
  };
}

/** Replaces {{field}} in a line; unknown or empty fields print as a blank. */
export function fillLine(line: string, values: Record<string, string>): string {
  return line.replace(/\{\{\s*([a-z_.]+)\s*\}\}/gi, (_, k: string) => {
    const v = values[k];
    return v && v.trim() ? v : BLANK;
  });
}

/** What still blocks approval: missing client data or "[COMPLETAR" left in the text. */
export function contractProblems(c: Contract): string[] {
  const out: string[] = [];
  if (!c.client_name.trim()) out.push("la razón social del cliente");
  if (!c.client_ruc?.trim()) out.push("el RUC del cliente");
  if (!c.client_legal_rep?.trim()) out.push("el representante legal");
  if (!(Number(c.subtotal) > 0)) out.push("el precio");
  if (!c.equipment.length) out.push("al menos un equipo");
  if (/\[\s*completar/i.test(c.body)) out.push("los textos marcados [COMPLETAR] en las cláusulas");
  return out;
}

/** First line of a quote item, without the catalogue's long description. */
function denomination(desc: string): string {
  return desc.split("\n")[0].replace(/^Visita de Mantenimiento\s+\S+\s*/i, "").replace(/^-\s*Equipo\s*:\s*/i, "").trim() || desc.trim();
}

/** A new contract's columns, taken from an approved quote. */
export function contractFromQuote(
  q: Quote,
  items: QuoteItem[],
  settings: ContractSettings,
  account?: { ruc?: string | null; email?: string | null; phone?: string | null; address?: string | null; attention?: string | null; city?: string | null } | null,
) {
  const kind: ContractKind = items.length > 0 && items.every((i) => isMaintenance(i.description, i.code)) ? "mantenimiento" : "venta";
  const template = (kind === "venta" ? settings.sale_template : settings.maintenance_template) || EMPTY_TEMPLATE;
  const equipment: EquipmentRow[] = items.map((i) => ({
    denomination: denomination(i.description),
    brand: i.equip_brand?.trim() || "",
    model: i.equip_model?.trim() || "",
    serial: i.equip_serial?.trim() || "",
    visits: String(Number(i.quantity)),
    value: Number(i.line_total),
  }));
  return {
    kind,
    quote_id: q.id,
    ops_account_id: q.ops_account_id,
    contact_id: q.contact_id,
    client_name: q.client_name || "",
    client_ruc: q.client_ruc || account?.ruc || null,
    client_address: q.client_address || account?.address || null,
    client_city: account?.city || null,
    client_phone: q.client_phone || account?.phone || null,
    client_email: q.client_email || account?.email || null,
    client_attention: q.attention || account?.attention || null,
    title: q.title,
    currency: q.currency || "USD",
    iva_rate: Number(q.iva_rate),
    subtotal: Number(q.subtotal),
    installments: kind === "mantenimiento" ? 2 : 1,
    copies: kind === "mantenimiento" ? 3 : 2,
    equipment,
    body: template,
  };
}
