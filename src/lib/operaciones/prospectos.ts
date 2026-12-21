/**
 * Prospectos (EBIA): constants and pure helpers for the prospects list —
 * CSV parsing and column mapping, Ecuador phone normalization, region
 * inference, duplicate detection, filtering and conversion hints.
 */

export type ProspectStatus = "nuevo" | "contactado" | "interesado" | "descartado" | "convertido";

export const STATUSES: { id: ProspectStatus; label: string }[] = [
  { id: "nuevo", label: "Nuevo" },
  { id: "contactado", label: "Contactado" },
  { id: "interesado", label: "Interesado" },
  { id: "descartado", label: "Descartado" },
  { id: "convertido", label: "Convertido" },
];

export const STATUS_LABEL: Record<ProspectStatus, string> = Object.fromEntries(STATUSES.map((s) => [s.id, s.label])) as Record<
  ProspectStatus,
  string
>;

export const REGIONS = ["Austro", "Sierra Centro", "Quito", "Guayas", "Manta", "Otra"] as const;

export const LINES = [
  "Imagen médica",
  "Imagen veterinaria",
  "ASTRA PACS",
  "Medios de contraste",
  "Mantenimiento y soporte",
  "Insumos",
  "Asesoría regulatoria",
  "Training center",
] as const;

export const KINDS = [
  "Clínica",
  "Hospital",
  "Centro de imagen",
  "Consultorio",
  "Laboratorio",
  "Veterinaria",
  "Hospital veterinario",
  "Odontología",
  "Otro",
] as const;

export const PRIORITIES = ["Alta", "Media", "Baja"] as const;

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
>;

export const PROSPECT_COLUMNS =
  "id, name, contact_person, priority, sector, address, verified, city, province, region, kind, line, phone, whatsapp, phone_normalized, email, website, source, notes, status, assigned_to, contact_id, deal_id, contacted_at, converted_at, created_at";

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
const HEADER_ALIASES: [Field, string[]][] = [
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
      else p[field] = v;
    });
    if (!p.name.trim()) continue;
    out.push(cleanProspect(p));
  }
  return out;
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

export interface ImportPlan {
  fresh: ProspectInput[];
  duplicates: { row: ProspectInput; reason: "telefono" | "nombre" }[];
}

/**
 * Splits incoming prospects into new ones and repeats — repeated against
 * what is already saved or against an earlier row of the same file — by
 * phone, or by name + city.
 */
export function planImport(incoming: ProspectInput[], existing: Pick<ProspectInput, "name" | "city" | "whatsapp" | "phone">[]): ImportPlan {
  const phones = new Set(existing.map(prospectKey).filter(Boolean));
  const names = new Set(existing.map(nameCityKey));
  const plan: ImportPlan = { fresh: [], duplicates: [] };
  for (const row of incoming) {
    const key = prospectKey(row);
    const nk = nameCityKey(row);
    if (key && phones.has(key)) plan.duplicates.push({ row, reason: "telefono" });
    else if (names.has(nk)) plan.duplicates.push({ row, reason: "nombre" });
    else {
      plan.fresh.push(row);
      if (key) phones.add(key);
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
}

export function filterProspects<T extends Prospect>(rows: T[], f: ProspectFilter): T[] {
  const q = fold(f.q);
  const qDigits = f.q.replace(/\D/g, "");
  return rows.filter((p) => {
    if (f.region && (p.region ?? "") !== f.region) return false;
    if (f.line && !splitLines(p.line).includes(f.line)) return false;
    if (f.priority && (p.priority ?? "") !== f.priority) return false;
    if (f.kind && (p.kind ?? "") !== f.kind) return false;
    if (f.status === "abiertos" && (p.status === "descartado" || p.status === "convertido")) return false;
    if (f.status && f.status !== "abiertos" && p.status !== f.status) return false;
    if (f.assigned === "__none" && p.assigned_to) return false;
    if (f.assigned && f.assigned !== "__none" && p.assigned_to !== f.assigned) return false;
    if (q) {
      const hay = fold([p.name, p.contact_person, p.city, p.kind, p.address, p.notes].filter(Boolean).join(" "));
      const phoneHit = qDigits.length >= 4 && `${p.phone ?? ""}${p.whatsapp ?? ""}`.replace(/\D/g, "").includes(qDigits);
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
  const tags = ["Prospecto"];
  const f = fold(`${p.line ?? ""} ${p.kind ?? ""}`);
  if (/veterin/.test(f)) tags.push("Cliente Veterinario");
  else if (/clinic|hospital|imagen|consultorio|laboratorio|odonto/.test(f)) tags.push("Cliente Médico");
  return tags;
}

/** The note saved on the new contact with what the prospect sheet knew. */
export function conversionNote(p: ProspectInput): string {
  const parts = [
    "Convertido desde Prospectos.",
    p.kind && `Tipo: ${p.kind}${p.sector ? ` (${p.sector})` : ""}`,
    p.line && `Línea sugerida: ${p.line}`,
    p.priority && `Prioridad: ${p.priority}`,
    [p.city, p.province].filter(Boolean).length ? `Ubicación: ${[p.city, p.province].filter(Boolean).join(", ")}` : null,
    p.region && `Región: ${p.region}`,
    p.address && `Dirección: ${p.address}`,
    p.contact_person && `Contacto: ${p.contact_person}`,
    p.phone && p.whatsapp && `Teléfono: ${p.phone}`,
    p.website && `Web: ${p.website}`,
    p.source && `Fuente: ${p.source}`,
    p.verified && `Datos verificados: ${p.verified}`,
    p.notes && `Notas: ${p.notes}`,
  ];
  return parts.filter(Boolean).join("\n");
}

/** Template the import dialog offers for download. */
export const CSV_TEMPLATE =
  "Nombre,Ciudad,Provincia,Tipo,Sector,Línea EBIA sugerida,Prioridad,Teléfono,WhatsApp,Email,Web,Dirección,Por qué / notas,Fuente,Datos verificados,Contacto\n" +
  '"Clínica Ejemplo",Cuenca,Azuay,Clínica,Privado,"Imagen médica, ASTRA PACS",Alta,(07) 283 4567,099 123 4567,info@ejemplo.com,ejemplo.com,Av. Solano 1-23,Ampliará su área de imagen,Google Maps,Sí,Dra. Ana Pérez\n';
