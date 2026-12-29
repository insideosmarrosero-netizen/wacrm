import { PROSPECT_BRAND } from "./prospectos-marca";

/**
 * Prospectos (EBIA) / Posibles clientes (Salud Digna): constants and pure helpers for the prospects list —
 * CSV parsing and column mapping, Ecuador phone normalization, region
 * inference, duplicate detection, filtering and conversion hints. What
 * differs between brands lives in prospectos-marca.ts.
 */

export type ProspectStatus = "nuevo" | "contactado" | "interesado" | "descartado" | "convertido";

const o = PROSPECT_BRAND.company ? "a" : "o"; // "empresa" / "prospecto"

export const STATUSES: { id: ProspectStatus; label: string }[] = [
  { id: "nuevo", label: `Nuev${o}` },
  { id: "contactado", label: `Contactad${o}` },
  { id: "interesado", label: `Interesad${o}` },
  { id: "descartado", label: `Descartad${o}` },
  { id: "convertido", label: `Convertid${o}` },
];

export const STATUS_LABEL: Record<ProspectStatus, string> = Object.fromEntries(STATUSES.map((s) => [s.id, s.label])) as Record<
  ProspectStatus,
  string
>;

export const REGIONS = ["Austro", "Sierra Centro", "Quito", "Guayas", "Manta", "Otra"] as const;

export const LINES = PROSPECT_BRAND.lines;

export const KINDS = PROSPECT_BRAND.kinds;

export const PRIORITIES = ["Alta", "Media", "Baja"] as const;

export const ENTITIES = [
  { id: "compania", label: "Compañía" },
  { id: "persona", label: "Persona natural" },
  { id: "cooperativa", label: "Cooperativa" },
] as const;

export type Entity = (typeof ENTITIES)[number]["id"];

/** Company sizes by number of workers. */
export const SIZES = [
  { id: "micro", label: "1 a 9 trabajadores", min: 1, max: 9 },
  { id: "pequena", label: "10 a 49 trabajadores", min: 10, max: 49 },
  { id: "mediana", label: "50 a 199 trabajadores", min: 50, max: 199 },
  { id: "grande", label: "200 o más trabajadores", min: 200, max: Infinity },
] as const;

/** Pipeline name fragment for each line, when it differs from the line. */
const PIPELINE_FOR_LINE: Record<string, string> = {
  "Imagen médica": "RX humano",
  "Imagen veterinaria": "RX veterinario",
};

export interface Prospect {
  id: string;
  name: string;
  contact_person: string | null;
  priority: string | null;
  sector: string | null;
  address: string | null;
  verified: string | null;
  city: string | null;
  province: string | null;
  region: string | null;
  kind: string | null;
  line: string | null;
  phone: string | null;
  whatsapp: string | null;
  phone_normalized: string | null;
  email: string | null;
  website: string | null;
  source: string | null;
  notes: string | null;
  status: ProspectStatus;
  assigned_to: string | null;
  contact_id: string | null;
  deal_id: string | null;
  contacted_at: string | null;
  converted_at: string | null;
  created_at: string;
  /** Only where PROSPECT_BRAND.company (migration 084). */
  ruc?: string | null;
  workers?: number | null;
  /** Published by the Superintendencia de Compañías, kept by the weekly sync. */
  representative?: string | null;
  representative_role?: string | null;
  workers_year?: number | null;
  legal_status?: string | null;
  /** What it is; null for the ones typed in or imported by hand. */
  entity?: Entity | null;
  /** Open premises according to the SRI (people and cooperatives). */
  establishments?: number | null;
}

/** The editable fields of a prospect (what a form or a CSV row fills in). */
export type ProspectInput = Pick<
  Prospect,
  | "name"
  | "contact_person"
  | "priority"
  | "sector"
  | "address"
  | "verified"
  | "city"
  | "province"
  | "region"
  | "kind"
  | "line"
  | "phone"
  | "whatsapp"
  | "email"
  | "website"
  | "source"
  | "notes"
  | "ruc"
  | "workers"
>;

export const PROSPECT_COLUMNS =
  "id, name, contact_person, priority, sector, address, verified, city, province, region, kind, line, phone, whatsapp, phone_normalized, email, website, source, notes, status, assigned_to, contact_id, deal_id, contacted_at, converted_at, created_at" +
  (PROSPECT_BRAND.company ? ", ruc, workers, representative, representative_role, workers_year, legal_status, entity, establishments" : "");

// ---------------------------------------------------------------- CSV

/**
 * Parses CSV text into rows of cells. Handles quoted cells (with "" escapes
 * and line breaks inside), CRLF, a UTF-8 BOM, and either `,`, `;` or tab as
 * separator — Excel in Spanish saves with `;`. The separator is the one that
 * appears most in the first line outside quotes.
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const sep = detectSeparator(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
}

function detectSeparator(src: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const ch of src) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === "\n" || ch === "\r")) break;
    else if (!quoted && ch in counts) counts[ch]++;
  }
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return n > 0 ? best : ",";
}

/** Lowercase, no accents, no punctuation: for matching headers and names. */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

type Field = keyof ProspectInput;

/** Header aliases (folded) → field. The first matching column wins. */
const HEADER_ALIASES: [Field, readonly string[]][] = [
  ...(PROSPECT_BRAND.headerAliases as [Field, readonly string[]][]),
  ["name", ["nombre", "name", "razon social", "empresa", "establecimiento", "negocio", "institucion", "prospecto"]],
  ["contact_person", ["contacto", "persona de contacto", "responsable", "director", "doctor", "medico", "encargado"]],
  ["city", ["ciudad", "city", "canton", "localidad"]],
  ["province", ["provincia", "province", "estado"]],
  ["region", ["region", "zona"]],
  ["kind", ["tipo", "type", "categoria", "segmento", "giro"]],
  ["line", ["linea", "linea ebia", "linea ebia sugerida", "linea sugerida", "producto", "interes", "linea de negocio"]],
  ["whatsapp", ["whatsapp", "wa", "celular", "movil"]],
  ["phone", ["telefono", "phone", "tel", "telefono whatsapp", "telefono fijo", "numero"]],
  ["email", ["correo", "email", "e mail", "mail", "correo electronico"]],
  ["website", ["web", "sitio web", "website", "pagina web", "url", "sitio"]],
  ["source", ["fuente", "source", "origen", "referencia"]],
  ["priority", ["prioridad", "priority"]],
  ["sector", ["sector"]],
  ["address", ["direccion", "address", "domicilio"]],
  ["verified", ["datos verificados", "verificado", "verificacion"]],
  ["notes", ["notas", "nota", "notes", "observaciones", "comentarios", "por que notas", "por que"]],
];

/** Maps each header cell to a prospect field (or null when it is unknown). */
export function mapHeaders(headers: string[]): (Field | null)[] {
  const used = new Set<Field>();
  return headers.map((h) => {
    const f = fold(h);
    for (const [field, aliases] of HEADER_ALIASES) {
      if (used.has(field)) continue;
      if (aliases.includes(f)) {
        used.add(field);
        return field;
      }
    }
    // "teléfono / WhatsApp" style headers: match on a contained word.
    for (const [field, aliases] of HEADER_ALIASES) {
      if (used.has(field)) continue;
      if (aliases.some((a) => a.length > 3 && f.includes(a))) {
        used.add(field);
        return field;
      }
    }
    return null;
  });
}

const EMPTY: ProspectInput = {
  name: "",
  contact_person: null,
  priority: null,
  sector: null,
  address: null,
  verified: null,
  city: null,
  province: null,
  region: null,
  kind: null,
  line: null,
  phone: null,
  whatsapp: null,
  email: null,
  website: null,
  source: null,
  notes: null,
};

export function emptyProspect(): ProspectInput {
  return { ...EMPTY };
}

/** Turns parsed CSV rows (header first) into prospect inputs, cleaned up. */
export function rowsToProspects(rows: string[][]): ProspectInput[] {
  if (rows.length < 2) return [];
  const fields = mapHeaders(rows[0]);
  const out: ProspectInput[] = [];
  for (const r of rows.slice(1)) {
    const p = emptyProspect();
    fields.forEach((field, i) => {
      const v = (r[i] ?? "").trim();
      if (!field || !v) return;
      if (field === "name") p.name = v;
      else if (field === "notes" && p.notes) p.notes = `${p.notes} · ${v}`;
      else if (field === "workers") p.workers = parseWorkers(v);
      else p[field] = v;
    });
    if (!p.name.trim()) continue;
    out.push(cleanProspect(p));
  }
  return out;
}

/**
 * RUC as 13 digits. Excel drops the leading zero of provinces 01 to 09, so
 * 12 digits get it back. Anything else stays as written, to be corrected.
 */
export function normalizeRuc(raw: string | null | undefined): string | null {
  const t = raw?.trim() ?? "";
  if (!t) return null;
  const d = t.replace(/[\s-]/g, "");
  if (/^\d{13}$/.test(d)) return d;
  if (/^\d{12}$/.test(d)) return `0${d}`;
  return t;
}

/** The RUC when it is complete, for spotting repeats. */
export function rucKey(p: Pick<ProspectInput, "ruc">): string {
  const r = normalizeRuc(p.ruc) ?? "";
  return /^\d{13}$/.test(r) ? r : "";
}

/** "120", "1.200" or "50 a 100" (takes the lower end) → number of workers. */
export function parseWorkers(raw: string): number | null {
  const m = raw.match(/\d{1,3}(?:[.,]\d{3})+(?!\d)|\d+/);
  const n = m ? Number(m[0].replace(/[.,]/g, "")) : 0;
  return n > 0 && n <= 1_000_000 ? n : null;
}

/** Normalizes lines, region, priority and phones of one prospect. */
export function cleanProspect(p: ProspectInput): ProspectInput {
  const line = p.line ? normalizeLines(p.line, p.kind) : null;
  const region = p.region ? normalizeRegion(p.region) : inferRegion(p.city, p.province);
  let phone = p.phone?.trim() || null;
  let whatsapp = p.whatsapp?.trim() || null;
  // A single "Teléfono/WhatsApp" column: a lone mobile goes to WhatsApp.
  if (!whatsapp && phone && isSingleNumber(phone) && isEcuadorMobile(phone)) {
    whatsapp = phone;
    phone = null;
  }
  const priority = p.priority ? (PRIORITIES.find((x) => fold(x) === fold(p.priority ?? "")) ?? p.priority.trim()) : null;
  return {
    ...p,
    name: p.name.trim(),
    line,
    region,
    priority,
    phone: phone ? formatPhone(phone) : null,
    whatsapp: whatsapp ? formatPhone(whatsapp) : null,
    website: p.website ? p.website.trim() : null,
    ...(PROSPECT_BRAND.company ? { ruc: normalizeRuc(p.ruc), workers: p.workers ?? null } : {}),
  };
}

// ---------------------------------------------------------------- phones

/**
 * Digits with country code for an Ecuador (or international) number, or ""
 * when it does not look like a phone. 099 123 4567 → 593991234567,
 * 07 283 4567 → 59372834567, +1 305… stays as is.
 */
export function ecuadorDigits(raw: string | null | undefined): string {
  if (!raw) return "";
  const first = raw.split(/[/,;]| y /)[0];
  const plus = first.trim().startsWith("+");
  const d = first.replace(/\D/g, "");
  if (!d) return "";
  if (plus || d.startsWith("593")) return d.length >= 10 && d.length <= 15 ? d : "";
  if (d.startsWith("0") && (d.length === 10 || d.length === 9)) return `593${d.slice(1)}`;
  if (d.length === 9 && d.startsWith("9")) return `593${d}`;
  return "";
}

export function isEcuadorMobile(raw: string): boolean {
  return /^5939\d{8}$/.test(ecuadorDigits(raw));
}

/** True when the cell holds one number (no list, no extension). */
export function isSingleNumber(raw: string): boolean {
  return !/[;/,]| y |ext|pbx|\n/i.test(raw);
}

/** "+593991234567" for one readable number; anything else stays as written. */
export function formatPhone(raw: string): string {
  const d = isSingleNumber(raw) ? ecuadorDigits(raw) : "";
  return d ? `+${d}` : raw.trim();
}

/** The number to dedupe and to message on: WhatsApp first, then phone. */
export function prospectKey(p: Pick<ProspectInput, "whatsapp" | "phone">): string {
  return ecuadorDigits(p.whatsapp) || ecuadorDigits(p.phone);
}

export function waLink(p: Pick<ProspectInput, "whatsapp" | "phone">): string | null {
  const d = ecuadorDigits(p.whatsapp) || (p.phone && isEcuadorMobile(p.phone) ? ecuadorDigits(p.phone) : "");
  return d ? `https://wa.me/${d}` : null;
}

// ---------------------------------------------------------------- lines and regions

/** One line label for a free-text line ("Imagen médica (RX)" → "Imagen médica"). */
export function normalizeLine(raw: string, kind?: string | null): string {
  const f = fold(raw);
  if (PROSPECT_BRAND.company) return normalizeService(raw, f);
  const vet = /veterin|vet\b|mascota/.test(`${f} ${fold(kind ?? "")}`);
  if (/pacs|astra|voyager/.test(f)) return "ASTRA PACS";
  if (/contraste/.test(f)) return "Medios de contraste";
  if (/manten|soporte|biomed|servicio tecnico/.test(f)) return "Mantenimiento y soporte";
  if (/insumo|consumible/.test(f)) return "Insumos";
  if (/regulat|arcsa|registro sanitario/.test(f)) return "Asesoría regulatoria";
  if (/training|capacit|formacion|curso/.test(f)) return "Training center";
  if (/veterin/.test(f)) return "Imagen veterinaria";
  if (/\brx\b|rayos|radiolog|imagen|tomograf|fluoro|mamogra|ecograf|arco en c|humano|medic/.test(f))
    return vet ? "Imagen veterinaria" : "Imagen médica";
  return raw.trim();
}

/** One WorkCare service for a free-text one ("examen preocupacional" → "Exámenes ocupacionales"). */
function normalizeService(raw: string, f: string): string {
  const known = LINES.find((l) => fold(l) === f);
  if (known) return known;
  if (/\bsst\b|seguridad y salud|plan de prevencion/.test(f)) return "Plan SST";
  if (/unidad movil|brigada/.test(f)) return "Unidad móvil";
  if (/capacit|curso|formacion/.test(f)) return "Capacitaciones";
  if (/ocupacional/.test(f)) return "Exámenes ocupacionales";
  if (/laborator/.test(f)) return "Laboratorio";
  if (/\brx\b|rayos|ecograf|radiograf/.test(f)) return "Rayos X y ecografía";
  if (/consulta/.test(f)) return "Consultas médicas";
  return raw.trim();
}

/** Splits a stored line list ("Imagen médica, ASTRA PACS"). */
export function splitLines(line: string | null | undefined): string[] {
  return (line ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

/**
 * Normalizes a cell that may list several lines, keeping their order and
 * dropping repeats. Commas inside parentheses ("Imagen médica (RX, arco)")
 * do not split.
 */
export function normalizeLines(raw: string, kind?: string | null): string {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of raw) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if ((ch === "," || ch === ";" || ch === "/") && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  const out: string[] = [];
  for (const part of parts) {
    const t = part.replace(/^\s*y\s+/i, "").trim();
    if (!t) continue;
    const l = normalizeLine(t, kind);
    if (!out.includes(l)) out.push(l);
  }
  return out.join(", ");
}

const REGION_BY_PROVINCE: Record<string, string> = {
  azuay: "Austro",
  canar: "Austro",
  loja: "Austro",
  "morona santiago": "Austro",
  "zamora chinchipe": "Austro",
  "el oro": "Austro",
  tungurahua: "Sierra Centro",
  cotopaxi: "Sierra Centro",
  chimborazo: "Sierra Centro",
  bolivar: "Sierra Centro",
  pastaza: "Sierra Centro",
  pichincha: "Quito",
  guayas: "Guayas",
  "santa elena": "Guayas",
  "los rios": "Guayas",
  manabi: "Manta",
};

const REGION_BY_CITY: Record<string, string> = {
  cuenca: "Austro",
  azogues: "Austro",
  loja: "Austro",
  macas: "Austro",
  gualaceo: "Austro",
  paute: "Austro",
  "la troncal": "Austro",
  canar: "Austro",
  zamora: "Austro",
  machala: "Austro",
  ambato: "Sierra Centro",
  latacunga: "Sierra Centro",
  riobamba: "Sierra Centro",
  guaranda: "Sierra Centro",
  puyo: "Sierra Centro",
  banos: "Sierra Centro",
  quito: "Quito",
  sangolqui: "Quito",
  cumbaya: "Quito",
  tumbaco: "Quito",
  guayaquil: "Guayas",
  samborondon: "Guayas",
  duran: "Guayas",
  daule: "Guayas",
  milagro: "Guayas",
  salinas: "Guayas",
  manta: "Manta",
  portoviejo: "Manta",
  chone: "Manta",
  montecristi: "Manta",
};

export function normalizeRegion(raw: string): string {
  const f = fold(raw);
  const known = REGIONS.find((r) => fold(r) === f);
  if (known) return known;
  if (/austro/.test(f)) return "Austro";
  if (/sierra|centro/.test(f)) return "Sierra Centro";
  if (/quito|pichincha/.test(f)) return "Quito";
  if (/guaya/.test(f)) return "Guayas";
  if (/manta|manabi/.test(f)) return "Manta";
  return REGION_BY_PROVINCE[f] ?? REGION_BY_CITY[f] ?? raw.trim();
}

/** First place of a cell like "Cuenca / Azogues" or "Cuenca (también Loja)". */
function firstPlace(s: string): string {
  return fold(s.split(/[/(,;]/)[0]);
}

export function inferRegion(city: string | null, province: string | null): string | null {
  if (province && REGION_BY_PROVINCE[firstPlace(province)]) return REGION_BY_PROVINCE[firstPlace(province)];
  if (city && REGION_BY_CITY[firstPlace(city)]) return REGION_BY_CITY[firstPlace(city)];
  return null;
}

// ---------------------------------------------------------------- duplicates

/** Key used to spot a repeated prospect when it has no phone. */
export function nameCityKey(p: Pick<ProspectInput, "name" | "city">): string {
  return `${fold(p.name)}|${fold(p.city ?? "")}`;
}

export type DuplicateReason = "ruc" | "telefono" | "nombre";

export const DUPLICATE_LABEL: Record<DuplicateReason, string> = {
  ruc: "mismo RUC",
  telefono: "mismo teléfono",
  nombre: "mismo nombre y ciudad",
};

export interface ImportPlan {
  fresh: ProspectInput[];
  duplicates: { row: ProspectInput; reason: DuplicateReason }[];
}

/**
 * Splits incoming prospects into new ones and repeats — repeated against
 * what is already saved or against an earlier row of the same file — by
 * RUC, phone, or name + city.
 */
export function planImport(incoming: ProspectInput[], existing: Pick<ProspectInput, "name" | "city" | "whatsapp" | "phone" | "ruc">[]): ImportPlan {
  const phones = new Set(existing.map(prospectKey).filter(Boolean));
  const names = new Set(existing.map(nameCityKey));
  const rucs = new Set(existing.map(rucKey).filter(Boolean));
  const plan: ImportPlan = { fresh: [], duplicates: [] };
  for (const row of incoming) {
    const key = prospectKey(row);
    const nk = nameCityKey(row);
    const ruc = rucKey(row);
    if (ruc && rucs.has(ruc)) plan.duplicates.push({ row, reason: "ruc" });
    else if (key && phones.has(key)) plan.duplicates.push({ row, reason: "telefono" });
    else if (names.has(nk)) plan.duplicates.push({ row, reason: "nombre" });
    else {
      plan.fresh.push(row);
      if (key) phones.add(key);
      if (ruc) rucs.add(ruc);
      names.add(nk);
    }
  }
  return plan;
}

// ---------------------------------------------------------------- filters

export interface ProspectFilter {
  q: string;
  region: string;
  line: string;
  kind: string;
  priority: string;
  status: ProspectStatus | "" | "abiertos";
  assigned: string;
  city?: string;
  /** Id from SIZES, or "__none" for companies without the number. */
  size?: string;
  entity?: string;
  /** "con" / "sin": whether there is a contact person (Talento Humano). */
  contact?: string;
}

export function filterProspects<T extends Prospect>(rows: T[], f: ProspectFilter): T[] {
  const q = fold(f.q);
  const qDigits = f.q.replace(/\D/g, "");
  const size = SIZES.find((x) => x.id === f.size);
  return rows.filter((p) => {
    if (f.region && (p.region ?? "") !== f.region) return false;
    if (f.city && fold(p.city ?? "") !== fold(f.city)) return false;
    if (f.entity && p.entity !== f.entity) return false;
    if (f.contact === "con" && !p.contact_person) return false;
    if (f.contact === "sin" && p.contact_person) return false;
    if (f.size === "__none" && p.workers) return false;
    if (size && !(p.workers && p.workers >= size.min && p.workers <= size.max)) return false;
    if (f.line && !splitLines(p.line).includes(f.line)) return false;
    if (f.priority && (p.priority ?? "") !== f.priority) return false;
    if (f.kind && (p.kind ?? "") !== f.kind) return false;
    if (f.status === "abiertos" && (p.status === "descartado" || p.status === "convertido")) return false;
    if (f.status && f.status !== "abiertos" && p.status !== f.status) return false;
    if (f.assigned === "__none" && p.assigned_to) return false;
    if (f.assigned && f.assigned !== "__none" && p.assigned_to !== f.assigned) return false;
    if (q) {
      const hay = fold([p.name, p.contact_person, p.city, p.kind, p.address, p.notes].filter(Boolean).join(" "));
      const phoneHit = qDigits.length >= 4 && `${p.phone ?? ""}${p.whatsapp ?? ""}${p.ruc ?? ""}`.replace(/\D/g, "").includes(qDigits);
      if (!hay.includes(q) && !phoneHit) return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------- conversion

/** Pipeline whose name mentions the line ("Imagen veterinaria" → "EBIA · RX veterinario"). */
export function pipelineForLine<T extends { id: string; name: string }>(pipelines: T[], line: string | null): T | null {
  if (!line) return null;
  const l = fold(PIPELINE_FOR_LINE[line] ?? line);
  return pipelines.find((p) => fold(p.name).includes(l)) ?? null;
}

/** The pipeline of the first of the prospect's lines that has one. */
export function pipelineForProspect<T extends { id: string; name: string }>(pipelines: T[], line: string | null): T | null {
  for (const l of splitLines(line)) {
    const hit = pipelineForLine(pipelines, l);
    if (hit) return hit;
  }
  return null;
}

/** Tags to put on the contact created from a prospect. */
export function tagsForProspect(p: Pick<ProspectInput, "line" | "kind">): string[] {
  const tags = [PROSPECT_BRAND.tag];
  if (PROSPECT_BRAND.company) return tags;
  const f = fold(`${p.line ?? ""} ${p.kind ?? ""}`);
  if (/veterin/.test(f)) tags.push("Cliente Veterinario");
  else if (/clinic|hospital|imagen|consultorio|laboratorio|odonto/.test(f)) tags.push("Cliente Médico");
  return tags;
}

/** True when the Superintendencia no longer lists the company as active. */
export function isClosed(p: Pick<Prospect, "legal_status">): boolean {
  return !!p.legal_status && p.legal_status !== "ACTIVA";
}

/** The note saved on the new contact with what the prospect sheet knew. */
export function conversionNote(p: ProspectInput & Pick<Prospect, "representative" | "representative_role">): string {
  const parts = [
    PROSPECT_BRAND.text.convertedNote,
    p.ruc && `RUC: ${p.ruc}`,
    p.workers && `Trabajadores: ${p.workers}`,
    p.kind && `${PROSPECT_BRAND.text.kind}: ${p.kind}${p.sector ? ` (${p.sector})` : ""}`,
    p.line && `${PROSPECT_BRAND.company ? "Servicios sugeridos" : "Línea sugerida"}: ${p.line}`,
    p.priority && `Prioridad: ${p.priority}`,
    [p.city, p.province].filter(Boolean).length ? `Ubicación: ${[p.city, p.province].filter(Boolean).join(", ")}` : null,
    p.region && `Región: ${p.region}`,
    p.address && `Dirección: ${p.address}`,
    p.contact_person && `Contacto: ${p.contact_person}`,
    p.representative && `Representante legal: ${p.representative}${p.representative_role ? ` (${p.representative_role})` : ""}`,
    p.phone && p.whatsapp && `Teléfono: ${p.phone}`,
    p.website && `Web: ${p.website}`,
    p.source && `Fuente: ${p.source}`,
    p.verified && `Datos verificados: ${p.verified}`,
    p.notes && `Notas: ${p.notes}`,
  ];
  return parts.filter(Boolean).join("\n");
}

/** Template the import dialog offers for download. */
export const CSV_TEMPLATE = PROSPECT_BRAND.csvTemplate;
