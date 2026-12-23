"use client";

import { createClient } from "@/lib/supabase/client";
import type { Quote, QuoteItem } from "@/lib/cotizaciones/model";
import { DEFAULT_CONTRACT_SETTINGS, contractFromQuote, type ContractSettings } from "./model";

export async function loadContractSettings(accountId: string): Promise<ContractSettings> {
  const { data } = await createClient().from("ops_contract_settings").select("*").eq("account_id", accountId).maybeSingle();
  return { ...DEFAULT_CONTRACT_SETTINGS, ...((data as Partial<ContractSettings> | null) ?? {}) };
}

/** Opens the quote's live contract, or creates a draft contract from the quote. Returns its id. */
export async function contractForQuote(accountId: string, quoteId: string): Promise<string> {
  const db = createClient();
  const { data: existing } = await db
    .from("ops_contracts")
    .select("id")
    .eq("account_id", accountId)
    .eq("quote_id", quoteId)
    .neq("status", "anulado")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing?.id) return existing.id as string;

  const [{ data: q, error: qErr }, { data: items, error: iErr }, settings] = await Promise.all([
    db.from("ops_quotes").select("*").eq("id", quoteId).eq("account_id", accountId).single(),
    db.from("ops_quote_items").select("*").eq("quote_id", quoteId).order("position"),
    loadContractSettings(accountId),
  ]);
  if (qErr || iErr || !q) throw qErr ?? iErr ?? new Error("quote");
  const quote = q as Quote;
  const { data: acc } = quote.ops_account_id
    ? await db.from("ops_accounts").select("ruc, email, phone, address, attention, city").eq("id", quote.ops_account_id).maybeSingle()
    : { data: null };
  const row = contractFromQuote(quote, (items ?? []) as QuoteItem[], settings, acc);
  const { data, error } = await db
    .from("ops_contracts")
    .insert({ account_id: accountId, ...row })
    .select("id")
    .single();
  if (error || !data) throw error ?? new Error("insert");
  return data.id as string;
}
