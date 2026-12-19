/**
 * Catalogue import: CSV with a header row. Accepted columns (case and
 * accents ignored): codigo, nombre, descripcion, linea, unidad, precio.
 * Comma or semicolon separated; quoted fields may hold separators,
 * newlines and doubled quotes. Prices accept "1.234,56" or "1,234.56".
 */
export interface ProductRow {
  code: string;
  name: string;
  description: string | null;
  line: string | null;
  unit: string;
  price: number;
}

export interface ImportResult {
  rows: ProductRow[];
  errors: string[];
}

function splitCsv(text: string, sep: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out.filter((r) => r.some((x) => x.trim() !== ""));
}

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

const ALIASES: Record<keyof ProductRow, string[]> = {
  code: ["codigo", "code", "sku", "cod"],
  name: ["nombre", "name", "producto", "descripcion corta"],
  description: ["descripcion", "description", "detalle"],
  line: ["linea", "line", "categoria"],
  unit: ["unidad", "unit", "um"],
  price: ["precio", "price", "pvp", "precio unitario"],
};

export function parsePrice(raw: string): number | null {
  let s = raw.replace(/[^\d.,-]/g, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

export function parseProductsCsv(text: string): ImportResult {
  const clean = text.replace(/^\uFEFF/, "");
  const first = clean.split(/\r?\n/, 1)[0] ?? "";
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const table = splitCsv(clean, sep);
  const errors: string[] = [];
  if (table.length < 2) return { rows: [], errors: ["El archivo no tiene filas de datos."] };

  const header = table[0].map(norm);
  const col = {} as Record<keyof ProductRow, number>;
  for (const k of Object.keys(ALIASES) as (keyof ProductRow)[]) {
    col[k] = header.findIndex((h) => ALIASES[k].includes(h));
  }
  if (col.code < 0 || col.name < 0 || col.price < 0) {
    return { rows: [], errors: ["Faltan columnas obligatorias: codigo, nombre y precio."] };
  }

  const seen = new Set<string>();
  const rows: ProductRow[] = [];
  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    const get = (k: keyof ProductRow) => (col[k] >= 0 ? (r[col[k]] ?? "").trim() : "");
    const code = get("code");
    const name = get("name");
    const price = parsePrice(get("price"));
    if (!code || !name) return void errors.push(`Fila ${line}: falta código o nombre.`);
    if (price === null) return void errors.push(`Fila ${line}: precio inválido.`);
    if (seen.has(code.toLowerCase())) return void errors.push(`Fila ${line}: código ${code} repetido en el archivo.`);
    seen.add(code.toLowerCase());
    rows.push({
      code,
      name,
      description: get("description") || null,
      line: get("line") || null,
      unit: get("unit") || "unidad",
      price,
    });
  });
  return { rows, errors };
}

export const CSV_TEMPLATE = "codigo;nombre;descripcion;linea;unidad;precio\nRX-001;Equipo de rayos X portátil;Incluye instalación;RX humano;unidad;12500,00\n";
