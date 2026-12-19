import type { SupabaseClient } from "@supabase/supabase-js";
import type { Quote, QuoteItem } from "./model";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Quote + items through the caller's RLS-scoped client. */
export async function loadQuote(db: SupabaseClient, accountId: string, id: string) {
  if (!UUID_RE.test(id)) return null;
  const { data: quote, error } = await db
    .from("ops_quotes")
    .select("*")
    .eq("id", id)
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw error;
  if (!quote) return null;
  const { data: items, error: itemsErr } = await db
    .from("ops_quote_items")
    .select("*")
    .eq("quote_id", id)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  if (itemsErr) throw itemsErr;
  return { quote: quote as Quote, items: (items ?? []) as QuoteItem[] };
}
