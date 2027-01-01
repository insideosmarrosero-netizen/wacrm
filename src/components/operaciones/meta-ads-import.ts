import { MEDIA_BUCKET } from "@/lib/operaciones/meta-ads-plan";
import { parseImport, planKey, postKey, type ImportItem } from "@/lib/operaciones/social-import";
import { SOCIAL_BUCKET } from "@/lib/operaciones/social-posts";
import { uploadAccountMedia } from "@/lib/storage/upload-media";
import { createClient } from "@/lib/supabase/client";

async function upload(bucket: string, images: string[]): Promise<string[]> {
  const paths: string[] = [];
  for (const data of images) {
    const bytes = Uint8Array.from(atob(data.slice(data.indexOf(",") + 1)), (c) => c.charCodeAt(0));
    paths.push((await uploadAccountMedia(bucket, new File([bytes], "imagen.jpg", { type: "image/jpeg" }))).path);
  }
  return paths;
}

async function create(route: string, body: Record<string, unknown>): Promise<void> {
  const res = await fetch(`/api/meta-ads/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Error ${res.status}`);
}

/** Loads a calendar file as drafts. What is already in the CRM is skipped, so it can be repeated after a failure. */
export async function importCalendar(file: File, accountId: string, onProgress: (text: string) => void): Promise<{ posts: number; plans: number; skipped: number; first: string | null }> {
  const parsed = parseImport(await file.text());
  if (!parsed.ok) throw new Error(parsed.error);
  const { posts, plans } = parsed.file;
  const db = createClient();
  const [savedPosts, savedPlans] = await Promise.all([
    db.from("social_posts").select("publish_at, caption").eq("account_id", accountId),
    db.from("meta_ads_plans").select("starts_on, service, variant").eq("account_id", accountId),
  ]);
  const failed = savedPosts.error ?? savedPlans.error;
  if (failed) throw new Error(`No se pudo leer lo que ya está en el CRM: ${failed.message}`);
  const seen = new Set([...(savedPosts.data ?? []).map(postKey), ...(savedPlans.data ?? []).map(planKey)]);

  const newPosts = posts.filter((p) => !seen.has(postKey(p.fields)));
  const newPlans = plans.filter((p) => !seen.has(planKey(p.fields)));
  const total = newPosts.length + newPlans.length;
  let n = 0;
  const step = () => onProgress(`Cargando ${++n} de ${total}…`);
  for (const p of newPosts) {
    step();
    await create("publicaciones", { ...p.fields, ...(await postMedia(p)), programar: false });
  }
  for (const p of newPlans) {
    step();
    const [image_path] = await upload(MEDIA_BUCKET, p.images.slice(0, 1));
    await create("planes", { ...p.fields, image_path, custom_image: true });
  }
  const days = posts.map((p) => String(p.fields.publish_at)).sort();
  return { posts: newPosts.length, plans: newPlans.length, skipped: posts.length + plans.length - total, first: days[0] ?? null };
}

async function postMedia(p: ImportItem): Promise<Record<string, unknown>> {
  if (p.fields.format === "reel") return p.cover ? { cover_path: (await upload(SOCIAL_BUCKET, [p.cover]))[0] } : {};
  const carousel = p.fields.format === "carousel";
  const paths = await upload(SOCIAL_BUCKET, carousel ? p.images : p.images.slice(0, 1));
  return carousel ? { media_paths: paths } : { media_path: paths[0], custom_media: true };
}
