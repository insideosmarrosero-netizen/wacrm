export type QuoteStatus =
  | "borrador"
  | "pendiente_aprobacion"
  | "aprobada"
  | "enviada"
  | "aceptada"
  | "rechazada"
  | "anulada";

export const STATUS_LABEL: Record<QuoteStatus, string> = {
  borrador: "Borrador",
  pendiente_aprobacion: "Por aprobar",
  aprobada: "Aprobada",
  enviada: "Enviada",
  aceptada: "Aceptada",
  rechazada: "Rechazada",
  anulada: "Anulada",
};

export const STATUS_TONE: Record<QuoteStatus, "muted" | "warn" | "ok" | "info" | "bad"> = {
  borrador: "muted",
  pendiente_aprobacion: "warn",
  aprobada: "info",
  enviada: "info",
  aceptada: "ok",
  rechazada: "bad",
  anulada: "muted",
};

export const EDITABLE: QuoteStatus[] = ["borrador", "pendiente_aprobacion"];

export interface Quote {
  id: string;
  number: string;
  status: QuoteStatus;
  contact_id: string | null;
  ops_account_id: string | null;
  deal_id: string | null;
  client_name: string;
  client_ruc: string | null;
  client_email: string | null;
  client_phone: string | null;
  client_address: string | null;
  attention: string | null;
  title: string | null;
  issue_date: string;
  valid_until: string | null;
  currency: string;
  iva_rate: number;
  subtotal: number;
  discount_total: number;
  iva: number;
  total: number;
  payment_terms: string | null;
  delivery_terms: string | null;
  warranty_terms: string | null;
  import_note: string | null;
  /** Print the import / regulatory note (sales and regulatory advisory only). */
  show_import_note?: boolean;
  notes: string | null;
  review_note: string | null;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  sent_at: string | null;
  sent_to: string | null;
  created_at: string;
}

export interface QuoteItem {
  id: string;
  quote_id: string;
  position: number;
  product_id: string | null;
  code: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  discount_pct: number;
  line_total: number;
  /** Print the catalogue pictures under this line (never for ASTRA). */
  show_images: boolean;
  /** Equipment serviced, on maintenance lines (see isMaintenance). */
  modality?: Modality | null;
  equip_brand?: string | null;
  equip_model?: string | null;
  equip_serial?: string | null;
}

export interface Product {
  id: string;
  code: string;
  name: string;
  description: string | null;
  line: string | null;
  unit: string;
  price: number;
  active: boolean;
  /** Storage paths in the ops-media bucket. */
  images: string[];
}

export interface QuoteSettings {
  validity_days: number;
  iva_rate: number;
  payment_terms: string | null;
  delivery_terms: string | null;
  warranty_terms: string | null;
  import_note: string | null;
  whatsapp_template: string | null;
  /** Optional replacement for the bundled logo (ops-media path). */
  logo_path?: string | null;
}

export const DEFAULT_IMPORT_NOTE =
  "Si esta cotización es para la importación de equipos o para un proceso de asesoría regulatoria, los tiempos que determine el ente regulador no están en manos de EBIA: dependen de los plazos de cumplimiento y de envío de entregables del Ministerio del Ambiente y de la Subsecretaría de Aplicaciones Nucleares. Esos plazos no forman parte de los tiempos de entrega ofrecidos.";


export const DEFAULT_SETTINGS: QuoteSettings = {
  validity_days: 30,
  iva_rate: 15,
  payment_terms: null,
  delivery_terms: null,
  warranty_terms: null,
  import_note: DEFAULT_IMPORT_NOTE,
  whatsapp_template: null,
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Same arithmetic as the database (ops_quote_items.line_total, ops_quotes_recalc). */
export function lineTotal(i: Pick<QuoteItem, "quantity" | "unit_price" | "discount_pct">): number {
  return r2(Number(i.quantity) * Number(i.unit_price) * (1 - Number(i.discount_pct) / 100));
}

export function totals(items: Pick<QuoteItem, "quantity" | "unit_price" | "discount_pct">[], ivaRate: number) {
  const gross = r2(items.reduce((s, i) => s + r2(Number(i.quantity) * Number(i.unit_price)), 0));
  const subtotal = r2(items.reduce((s, i) => s + lineTotal(i), 0));
  const iva = r2((subtotal * Number(ivaRate)) / 100);
  return { gross, discount: r2(gross - subtotal), subtotal, iva, total: r2(subtotal + iva) };
}

export function money(n: number, currency = "USD") {
  return Number(n || 0).toLocaleString("es-EC", { style: "currency", currency, minimumFractionDigits: 2 });
}

/** Default valid-until date (YYYY-MM-DD) from an issue date. */
export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const MEDIA_BUCKET = "ops-media";
export const MAX_PRODUCT_IMAGES = 6;

/** ASTRA is software: its quotes never carry equipment pictures. */
export function isAstra(...texts: (string | null | undefined)[]): boolean {
  return texts.some((t) => !!t && /astra/i.test(t));
}

export type Modality =
  | "radiodiagnostico_medico"
  | "radiodiagnostico_odontologico"
  | "radiodiagnostico_veterinario"
  | "radiologia_intervencionista"
  | "otros_sistemas";

export const MODALITY_LABEL: Record<Modality, string> = {
  radiodiagnostico_medico: "Radiodiagnóstico Médico",
  radiodiagnostico_odontologico: "Radiodiagnóstico Odontológico",
  radiodiagnostico_veterinario: "Radiodiagnóstico Veterinario",
  radiologia_intervencionista: "Radiología Intervencionista",
  otros_sistemas: "Otros sistemas",
};

export const MODALITIES = Object.keys(MODALITY_LABEL) as Modality[];

/** A maintenance service line: its catalogue line or its text says "mantenimiento". */
export function isMaintenance(...texts: (string | null | undefined)[]): boolean {
  return texts.some((t) => !!t && /mantenimiento/i.test(t.normalize("NFD").replace(/[\u0300-\u036f]/g, "")));
}

type Equip = Pick<QuoteItem, "modality" | "equip_brand" | "equip_model" | "equip_serial">;

/** What is still missing on a maintenance line, as field labels. */
export function missingEquipment(i: Equip): string[] {
  const out: string[] = [];
  if (!i.modality) out.push("modalidad");
  if (!i.equip_brand?.trim()) out.push("marca");
  if (!i.equip_model?.trim()) out.push("modelo");
  if (!i.equip_serial?.trim()) out.push("serie");
  return out;
}

/** "Modalidad: … · Marca: … · Modelo: … · Serie: …", or "" when nothing was given. */
export function equipmentText(i: Equip): string {
  const parts = [
    i.modality ? `Modalidad: ${MODALITY_LABEL[i.modality] ?? i.modality}` : null,
    i.equip_brand?.trim() ? `Marca: ${i.equip_brand.trim()}` : null,
    i.equip_model?.trim() ? `Modelo: ${i.equip_model.trim()}` : null,
    i.equip_serial?.trim() ? `Serie: ${i.equip_serial.trim()}` : null,
  ].filter(Boolean);
  return parts.join(" · ");
}
