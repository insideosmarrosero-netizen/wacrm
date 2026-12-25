import type { SupabaseClient } from "@supabase/supabase-js";
import { UUID_RE } from "@/lib/cotizaciones/server";
import type { Contract } from "./model";

/** Contract, its quote's number and the issuer's signer, through the caller's RLS-scoped client. */
export async function loadContract(db: SupabaseClient, accountId: string, id: string) {
  if (!UUID_RE.test(id)) return null;
  const { data, error } = await db.from("ops_contracts").select("*").eq("id", id).eq("account_id", accountId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const contract = data as Contract;
  const [{ data: q }, { data: s }] = await Promise.all([
    contract.quote_id
      ? db.from("ops_quotes").select("number").eq("id", contract.quote_id).maybeSingle()
      : Promise.resolve({ data: null }),
    db.from("ops_contract_settings").select("issuer_signer, issuer_signer_title").eq("account_id", accountId).maybeSingle(),
  ]);
  return {
    contract,
    quoteNumber: (q as { number?: string } | null)?.number ?? null,
    signer: {
      name: (s as { issuer_signer?: string | null } | null)?.issuer_signer ?? null,
      title: (s as { issuer_signer_title?: string | null } | null)?.issuer_signer_title ?? null,
    },
  };
}
