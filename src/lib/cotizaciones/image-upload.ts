"use client";

import { createClient } from "@/lib/supabase/client";
import { MEDIA_BUCKET } from "./model";

/**
 * Shrinks a picture in the browser to at most `max` px on its longest side
 * and re-encodes it, so quotes stay light and any phone photo (HEIC aside)
 * or WebP becomes a JPEG/PNG the PDF engine can embed.
 */
export async function prepareImage(file: File, max = 1600, keepAlpha = false): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("not_image");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("unreadable");
  });
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  if (!keepAlpha) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const type = keepAlpha ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, 0.85));
  if (!blob) throw new Error("encode");
  return blob;
}

export async function uploadMedia(path: string, blob: Blob): Promise<string> {
  const { error } = await createClient().storage.from(MEDIA_BUCKET).upload(path, blob, {
    contentType: blob.type,
    upsert: false,
    cacheControl: "31536000",
  });
  if (error) throw error;
  return path;
}

export async function removeMedia(paths: string[]) {
  if (paths.length) await createClient().storage.from(MEDIA_BUCKET).remove(paths);
}

/** Short-lived URLs to show private pictures in the CRM. */
export async function signedUrls(paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {};
  const { data } = await createClient().storage.from(MEDIA_BUCKET).createSignedUrls(paths, 3600);
  const out: Record<string, string> = {};
  for (const r of data ?? []) if (r.path && r.signedUrl) out[r.path] = r.signedUrl;
  return out;
}
