import { ecuadorDigits, fold, formatPhone, nameCityKey, normalizeRuc, parseWorkers } from "./prospectos";

/**
 * Weekly refresh of Posibles clientes with the public lists of the
 * Superintendencia de Compañías. scripts/posibles-clientes/actualizar.py
 * reads and filters those lists and posts them to /api/v1/prospects/sync.
 *
 * Rule: the sync owns only what the Superintendencia publishes. Status,
 * adviser, notes, services, priority, email and the Talento Humano contact
 * belong to the sales team and are never overwritten.
 */
export interface OfficialCompany {
  ruc: string;
  name: string;
  expediente: string | null;
  city: string | null;
  province: string | null;
  address: string | null;
  phone: string | null;
  representative: string | null;
  representative_role: string | null;
  ciiu: string | null;
  activity: string | null;
  workers: number;
  workers_year: number | null;
}

/** What the sync reads of a saved row. */
export interface SavedCompany {
  id: string;
  name: string;
  ruc: string | null;
  city: string | null;
  province: string | null;
  address: string | null;
  phone: string | null;
  whatsapp: string | null;
  kind: string | null;
  sector: string | null;
  expediente: string | null;
  representative: string | null;
  representative_role: string | null;
  workers: number | null;
  workers_year: number | null;
  legal_status: string | null;
}

export const SAVED_COLUMNS =
  "id, name, ruc, city, province, address, phone, whatsapp, kind, sector, expediente, representative, representative_role, workers, workers_year, legal_status";

export const SOURCE = "Superintendencia de Compañías";

/** Sector for a CIIU code ("F4100.10" → "Construcción"). */
export function sectorForCiiu(ciiu: string | null): string {
  const c = (ciiu ?? "").trim().toUpperCase();
  if (/^C1[01]/.test(c)) return "Alimentos y bebidas";
  if (/^N79/.test(c)) return "Hotelería y turismo";
  const byLetter: Record<string, string> = {
    A: "Agricultura y ganadería",
    B: "Minería",
    C: "Industria y manufactura",
    F: "Construcción",
    G: "Comercio",
    H: "Transporte y logística",
    I: "Hotelería y turismo",
    O: "Sector público",
    P: "Educación",
    Q: "Salud",
  };
  return byLetter[c[0]] ?? (c ? "Servicios" : "Otro");
}

/** "CATAMAYO (LA TOMA)" → "Catamayo"; "MORONA SANTIAGO" → "Morona Santiago". */
export function placeName(raw: string | null): string | null {
  const t = raw?.replace(/\(.*?\)/g, "").trim().toLowerCase();
  if (!t) return null;
  return t.replace(/\p{L}+/gu, (w, i: number) => (i > 0 && /^(de|del|la|las|los|el|y)$/.test(w) ? w : w[0].toUpperCase() + w.slice(1)));
}

/** The phone, or null for fillers such as 072000000 or 072999999. */
export function officialPhone(raw: string | null): string | null {
  if (!raw || !ecuadorDigits(raw) || /(\d)\1{5,}$/.test(raw.replace(/\D/g, ""))) return null;
  return formatPhone(raw);
}

const text = (v: unknown, max = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** Validates one row of the request; null when it cannot be used. */
export function readCompany(v: unknown): OfficialCompany | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const ruc = normalizeRuc(text(o.ruc));
  const name = text(o.name);
  const workers = parseWorkers(String(o.workers ?? ""));
  if (!ruc || !/^\d{13}$/.test(ruc) || !name || !workers) return null;
  const year = Number(o.workers_year);
  return {
    ruc,
    name,
    workers,
    workers_year: Number.isInteger(year) && year > 2000 && year < 2100 ? year : null,
    expediente: text(o.expediente),
    city: placeName(text(o.city)),
    province: placeName(text(o.province)),
    address: text(o.address),
    phone: officialPhone(text(o.phone)),
    representative: text(o.representative),
    representative_role: text(o.representative_role),
    ciiu: text(o.ciiu),
    activity: text(o.activity, 500),
  };
}

export interface SyncPlan {
  insert: Record<string, unknown>[];
  update: { id: string; patch: Record<string, unknown> }[];
  unchanged: number;
}

/**
 * Compares official companies with the saved ones. A row matches by RUC, or
 * by name and city when it was typed in without a RUC.
 */
export function planSync(incoming: OfficialCompany[], saved: SavedCompany[]): SyncPlan {
  const byRuc = new Map(saved.filter((s) => s.ruc).map((s) => [s.ruc, s]));
  const byName = new Map(saved.filter((s) => !s.ruc).map((s) => [nameCityKey(s), s]));
  const plan: SyncPlan = { insert: [], update: [], unchanged: 0 };
  const seen = new Set<string>();
  for (const c of incoming) {
    if (seen.has(c.ruc)) continue;
    seen.add(c.ruc);
    const kind = sectorForCiiu(c.ciiu);
    let row = byRuc.get(c.ruc);
    if (!row) {
      const key = nameCityKey(c);
      row = byName.get(key);
      byName.delete(key);
    }
    if (!row) {
      const digits = ecuadorDigits(c.phone);
      plan.insert.push({
        name: c.name,
        ruc: c.ruc,
        kind,
        sector: c.activity,
        city: c.city,
        province: c.province,
        address: c.address,
        phone: c.phone,
        phone_normalized: digits || null,
        workers: c.workers,
        workers_year: c.workers_year,
        expediente: c.expediente,
        representative: c.representative,
        representative_role: c.representative_role,
        legal_status: "ACTIVA",
        priority: c.workers >= 50 ? "Alta" : "Media",
        source: SOURCE,
        import_batch: SOURCE,
      });
      continue;
    }
    // Always follow the source.
    const wanted: Record<string, unknown> = {
      expediente: c.expediente,
      representative: c.representative,
      representative_role: c.representative_role,
      legal_status: "ACTIVA",
    };
    // A number the team corrected stays until a newer balance comes out.
    if (!row.workers || (c.workers_year ?? 0) > (row.workers_year ?? 0)) {
      wanted.workers = c.workers;
      wanted.workers_year = c.workers_year;
    }
    // Fill in only what is empty.
    if (!row.ruc) wanted.ruc = c.ruc;
    if (!row.kind) wanted.kind = kind;
    if (!row.sector) wanted.sector = c.activity;
    if (!row.city) wanted.city = c.city;
    if (!row.province) wanted.province = c.province;
    if (!row.address) wanted.address = c.address;
    if (!row.phone && !row.whatsapp && c.phone) {
      wanted.phone = c.phone;
      wanted.phone_normalized = ecuadorDigits(c.phone) || null;
    }
    const current = row as unknown as Record<string, unknown>;
    const patch = Object.fromEntries(Object.entries(wanted).filter(([k, v]) => v != null && v !== current[k]));
    if (Object.keys(patch).length) plan.update.push({ id: row.id, patch });
    else plan.unchanged++;
  }
  return plan;
}

/** Companies the source reports as no longer active: ruc → legal status. */
export function readClosed(v: unknown): { ruc: string; status: string }[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const ruc = normalizeRuc(text(x?.ruc));
    const status = text(x?.status);
    return ruc && status && fold(status) !== "activa" ? [{ ruc, status }] : [];
  });
}
