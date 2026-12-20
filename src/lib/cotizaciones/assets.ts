import { supabaseAdmin } from "@/lib/automations/admin-client";
import { MEDIA_BUCKET, isAstra, type Quote, type QuoteItem } from "./model";
import type { QuoteAssets } from "./pdf";

const MAX_BYTES = 5 * 1024 * 1024;

/** A path in ops-media that belongs to this account (never another account's files). */
export function ownPath(accountId: string, path: string | null | undefined): path is string {
  return !!path && path.startsWith(`${accountId}/`) && !path.includes("..") && path.length < 400;
}

async function download(path: string): Promise<Uint8Array | null> {
  const { data, error } = await supabaseAdmin().storage.from(MEDIA_BUCKET).download(path);
  if (error || !data || data.size > MAX_BYTES) return null;
  return new Uint8Array(await data.arrayBuffer());
}

/**
 * Logo override and catalogue pictures for the quote PDF. Best-effort:
 * a missing or unreadable picture is simply left out.
 */
export async function loadQuoteAssets(quote: Quote & { account_id?: string }, items: QuoteItem[], accountId: string): Promise<QuoteAssets> {
  const db = supabaseAdmin();
  const assets: QuoteAssets = { images: {} };

  const { data: settings } = await db.from("ops_quote_settings").select("logo_path").eq("account_id", accountId).maybeSingle();
  const logoPath = (settings as { logo_path?: string | null } | null)?.logo_path;
  if (ownPath(accountId, logoPath)) assets.logo = await download(logoPath);

  const wanted = items.filter((i) => i.product_id && i.show_images !== false && !isAstra(i.description, i.code));
  const ids = [...new Set(wanted.map((i) => i.product_id as string))];
  if (!ids.length) return assets;
  const { data: products } = await db
    .from("ops_products")
    .select("id, line, images")
    .eq("account_id", accountId)
    .in("id", ids);
  const byId = new Map((products ?? []).map((p) => [p.id as string, p as { id: string; line: string | null; images: string[] | null }]));

  const cache = new Map<string, Uint8Array | null>();
  for (const it of wanted) {
    const p = byId.get(it.product_id as string);
    if (!p || isAstra(p.line)) continue;
    const list: Uint8Array[] = [];
    for (const path of (p.images ?? []).slice(0, 3)) {
      if (!ownPath(accountId, path)) continue;
      if (!cache.has(path)) cache.set(path, await download(path));
      const b = cache.get(path);
      if (b) list.push(b);
    }
    if (list.length) assets.images![it.id] = list;
  }
  return assets;
}
