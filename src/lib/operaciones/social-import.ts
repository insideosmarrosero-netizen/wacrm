/**
 * A calendar prepared outside the CRM, loaded from one JSON file: posts for
 * Publicaciones and campaigns for Planificar, with their images inside as
 * JPEG data URLs. Everything enters as a draft, through the same routes and
 * checks as the forms, so loading a file never publishes nor spends.
 */
/** A reel brings its cover, never the video: that one is chosen later in the form. */
export type ImportItem = { fields: Record<string, unknown>; images: string[]; cover: string | null };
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

const isJpeg = (v: unknown): v is string => typeof v === "string" && v.startsWith(JPEG);

function items(raw: unknown): ImportItem[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ImportItem[] = [];
  for (const item of raw) {
    const { imagenes = [], portada = null, ...fields } = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const reel = fields.format === "reel";
    if (!Array.isArray(imagenes) || !imagenes.every(isJpeg) || (imagenes.length === 0) !== reel) return null;
    if (portada !== null && !(reel && isJpeg(portada))) return null;
    out.push({ fields, images: imagenes, cover: portada });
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
