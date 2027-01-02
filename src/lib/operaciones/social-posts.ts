/**
 * Instagram and Facebook posts without ad spend (Salud Digna): rules and
 * calendar helpers shared by the page and the server. Publishing lives in
 * social-publish; the database side in social-posts-server.
 */
import { ecuadorLocalToIso } from "./meta-ads";
import { addMonths, daysInMonth, isOwnImagePath } from "./meta-ads-plan";

/** Public bucket (migration 082); Meta reads the files from it. */
export const SOCIAL_BUCKET = "social-media";

/** Image height for a 1080 px width: 4:5 in the feed, 9:16 on full screen. */
export const FORMATS = {
  post: { label: "Publicación", height: 1350, video: false },
  carousel: { label: "Carrusel", height: 1350, video: false },
  story: { label: "Historia", height: 1920, video: false },
  reel: { label: "Reel", height: 1920, video: true },
} as const;

export type Format = keyof typeof FORMATS;

export const CAPTION_MAX = 2200;
const HASHTAGS_MAX = 30;
export const HEADLINE_MAX = 80;
/** Instagram takes 2 to 10 images per carousel. */
export const SLIDES_MIN = 2;
export const SLIDES_MAX = 10;
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024;

export interface PostInput {
  format: Format;
  to_instagram: boolean;
  to_facebook: boolean;
  /** Empty for stories: Meta does not show text with them. */
  caption: string;
  /** Text drawn on the brand artwork; unused once a photo or video is chosen. */
  headline: string;
  /** Object path in SOCIAL_BUCKET; null = brand artwork, drawn when it is scheduled. */
  media_path: string | null;
  /** Carousel slides in order, in SOCIAL_BUCKET; empty for every other format. */
  media_paths: string[];
  /** Reels only: JPEG in SOCIAL_BUCKET shown on the profile; the video starts without it. */
  cover_path: string | null;
  custom_media: boolean;
  /** Realistic images or video made with AI: Meta shows its label, and stops recommending them without it. */
  ai_generated: boolean;
  /** ISO instant. */
  publish_at: string;
}

export type PostStatus = "draft" | "scheduled" | "publishing" | "published" | "error";

export interface Post extends PostInput {
  id: string;
  status: PostStatus;
  ig_media_id: string | null;
  ig_error: string | null;
  fb_post_id: string | null;
  fb_error: string | null;
  /** The reel is out on Facebook, but with a frame of the video as its cover. */
  fb_cover_error: string | null;
}

export const POST_COLUMNS =
  "id, status, format, to_instagram, to_facebook, caption, headline, media_path, media_paths, cover_path, custom_media, ai_generated, publish_at, ig_media_id, ig_error, fb_post_id, fb_error, fb_cover_error";

/** "2027-01-15T15:00:00Z" → "2027-01-15T10:00" in Ecuador (UTC-5, no DST). */
export function toEcuadorLocal(iso: string): string {
  return new Date(Date.parse(iso) - 5 * 3_600_000).toISOString().slice(0, 16);
}

export function parsePost(raw: unknown, accountId: string): { ok: true; post: PostInput } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof r.format !== "string" || !Object.hasOwn(FORMATS, r.format)) return fail("Elige qué vas a publicar.");
  const format = r.format as Format;
  const to_instagram = r.to_instagram === true;
  const to_facebook = r.to_facebook === true;
  if (!to_instagram && !to_facebook) return fail("Elige Instagram, Facebook o los dos.");
  const caption = format !== "story" && typeof r.caption === "string" ? r.caption.trim() : "";
  if (format !== "story" && !caption) return fail("Escribe el texto.");
  if (caption.length > CAPTION_MAX) return fail(`El texto puede tener hasta ${CAPTION_MAX.toLocaleString("es-EC")} caracteres.`);
  if ((caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > HASHTAGS_MAX) return fail(`Instagram acepta hasta ${HASHTAGS_MAX} etiquetas (#).`);
  const carousel = format === "carousel";
  const slides = carousel ? (r.media_paths ?? []) : [];
  if (!Array.isArray(slides) || !slides.every((p): p is string => isOwnImagePath(p, accountId) && !isVideoPath(p))) {
    return fail("Una de las imágenes no es válida. Vuelve a elegirla.");
  }
  if (slides.length > SLIDES_MAX) return fail(`El carrusel puede tener hasta ${SLIDES_MAX} imágenes.`);
  const media_path = carousel ? null : (r.media_path ?? null);
  if (media_path !== null && !isOwnImagePath(media_path, accountId)) return fail("El archivo no es válido. Vuelve a elegirlo.");
  const cover_path = FORMATS[format].video ? (r.cover_path ?? null) : null;
  if (cover_path !== null && (!isOwnImagePath(cover_path, accountId) || !/\.jpe?g$/i.test(cover_path))) return fail("La portada no es válida. Vuelve a elegirla.");
  const custom_media = media_path !== null && r.custom_media === true;
  if (media_path !== null && isVideoPath(media_path) !== FORMATS[format].video) return fail("El archivo no corresponde al formato. Vuelve a elegirlo.");
  const headline = !carousel && typeof r.headline === "string" ? r.headline.trim() : "";
  if (headline.length > HEADLINE_MAX) return fail(`El titular puede tener hasta ${HEADLINE_MAX} caracteres.`);
  if (!FORMATS[format].video && !carousel && !custom_media && !headline) return fail("Escribe el titular de la imagen.");
  if (typeof r.publish_at !== "string" || !Number.isFinite(Date.parse(r.publish_at))) return fail("Indica el día y la hora.");
  return {
    ok: true,
    post: { format, to_instagram, to_facebook, caption, headline, media_path, media_paths: slides, cover_path, custom_media, ai_generated: r.ai_generated === true, publish_at: new Date(r.publish_at).toISOString() },
  };
}

export function isVideoPath(path: string): boolean {
  return /\.(mp4|mov)$/i.test(path);
}

/** The files Meta has to read, in order; empty when something is missing. */
export function postFiles(p: Pick<PostInput, "format" | "media_path" | "media_paths">): string[] {
  if (p.format === "carousel") return p.media_paths.length >= SLIDES_MIN ? p.media_paths : [];
  return p.media_path ? [p.media_path] : [];
}

/** The image that stands for the post on the profile; null when there is none yet. */
export function postThumb(p: Pick<PostInput, "format" | "media_path" | "media_paths" | "cover_path">): string | null {
  if (FORMATS[p.format].video) return p.cover_path;
  return (p.format === "carousel" ? p.media_paths[0] : p.media_path) ?? null;
}

/** What stays on the profile, newest first. Stories disappear after a day. */
export function feedOrder<T extends Pick<PostInput, "format" | "publish_at">>(posts: T[]): T[] {
  return posts.filter((p) => p.format !== "story").sort((a, b) => Date.parse(b.publish_at) - Date.parse(a.publish_at));
}

export function missingFile(format: Format): string {
  if (format === "carousel") return `El carrusel necesita al menos ${SLIDES_MIN} imágenes.`;
  return FORMATS[format].video ? "Elige el video del reel." : "Falta la imagen.";
}

/** Rules that only matter when it is scheduled, not for a draft. */
export function scheduleProblem(p: Pick<PostInput, "publish_at">, now: Date): string | null {
  const at = Date.parse(p.publish_at);
  if (at <= now.getTime()) return "Elige una hora que aún no haya pasado.";
  if (at > now.getTime() + 366 * 86_400_000) return "Programa como máximo un año adelante.";
  return null;
}

export function localToIso(date: string, time: string): string | null {
  return ecuadorLocalToIso(`${date}T${time}`);
}

export function postTitle(p: Pick<PostInput, "format" | "caption" | "headline">): string {
  const first = (p.caption || p.headline).split("\n")[0].trim().replace(/\.$/, "");
  if (!first) return FORMATS[p.format].label;
  return first.length > 60 ? `${first.slice(0, 59).trimEnd()}…` : first;
}

export function postPlaces(p: Pick<PostInput, "to_instagram" | "to_facebook">): string {
  return [p.to_instagram && "Instagram", p.to_facebook && "Facebook"].filter(Boolean).join(" y ");
}

/** Something already went out, so the post can be retried but not edited. */
export function isPartlyPublished(p: Pick<Post, "ig_media_id" | "fb_post_id">): boolean {
  return !!(p.ig_media_id || p.fb_post_id);
}

/** Why it did not go out, in words; null when nothing failed. */
export function postProblem(p: Post): string | null {
  const lines = [p.ig_error && `Instagram: ${p.ig_error}`, p.fb_error && `Facebook: ${p.fb_error}`].filter(Boolean);
  if (!lines.length) return null;
  const done = p.ig_media_id ? "Ya salió en Instagram. " : p.fb_post_id ? "Ya salió en Facebook. " : "";
  return done + lines.join(" ");
}

/** Minutes after which a post that has not gone out means the clock is not running. */
export const LATE_MINUTES = 10;

export function isLate(p: Pick<Post, "status" | "publish_at">, now: Date): boolean {
  return p.status === "scheduled" && Date.parse(p.publish_at) < now.getTime() - LATE_MINUTES * 60_000;
}

/** Dates of the month in rows of seven, Monday first; null where the row belongs to another month. */
export function monthGrid(month: string): (string | null)[] {
  const first = (new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7;
  const days = Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  return [...Array<null>(first).fill(null), ...days];
}

/** First and one-past-last instants of the month, in Ecuador time. */
export function monthRange(month: string): { from: string; to: string } {
  return { from: ecuadorLocalToIso(`${month}-01T00:00`)!, to: ecuadorLocalToIso(`${addMonths(month, 1)}-01T00:00`)! };
}

const DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

/** "2027-01-12" → "mar 12". */
export function dayLabel(date: string): string {
  return `${DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]} ${Number(date.slice(8))}`;
}
