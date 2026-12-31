/**
 * A calendar prepared outside the CRM, loaded from one JSON file: posts for
 * Publicaciones and campaigns for Planificar, with their images inside as
 * JPEG data URLs. Everything enters as a draft, through the same routes and
 * checks as the forms, so loading a file never publishes nor spends.
 */
export type ImportItem = { fields: Record<string, unknown>; images: string[] };
export type ImportFile = { posts: ImportItem[]; plans: ImportItem[] };

const JPEG = "data:image/jpeg;base64,";
/** The server accepts 30 changes per minute of each kind. */
const ITEMS_MAX = 25;

export function parseImport(text: string): { ok: true; file: ImportFile } | { ok: false; error: string } {
  const bad = { ok: false as const, error: "El archivo no es un calendario del CRM." };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return bad;
  }
  if (!raw || typeof raw !== "object") return bad;
  const { publicaciones = [], campanas = [] } = raw as Record<string, unknown>;
  const posts = items(publicaciones);
  const plans = items(campanas);
  if (!posts || !plans || posts.length + plans.length === 0) return bad;
  if (posts.length > ITEMS_MAX || plans.length > ITEMS_MAX) return { ok: false, error: `El archivo puede traer hasta ${ITEMS_MAX} publicaciones y ${ITEMS_MAX} campañas.` };
  return { ok: true, file: { posts, plans } };
}

function items(raw: unknown): ImportItem[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ImportItem[] = [];
  for (const item of raw) {
    const { imagenes, ...fields } = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    if (!Array.isArray(imagenes) || !imagenes.length || !imagenes.every((i) => typeof i === "string" && i.startsWith(JPEG))) return null;
    out.push({ fields, images: imagenes as string[] });
  }
  return out;
}

/** Same day, same text: it was already loaded, so a second try skips it. */
export function postKey(p: { publish_at?: unknown; caption?: unknown }): string {
  return `${Date.parse(String(p.publish_at))}|${String(p.caption ?? "").trim()}`;
}

export function planKey(p: { starts_on?: unknown; service?: unknown; variant?: unknown }): string {
  return [p.starts_on, p.service, p.variant ?? ""].join("|");
}
