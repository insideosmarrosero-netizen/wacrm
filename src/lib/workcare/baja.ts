import type { SupabaseClient } from "@supabase/supabase-js";
import { digits } from "./modelo";
import { optOut } from "./motor";

/** Opts out whoever owns the link, everywhere they are known. False when the link is not one of ours. */
export async function optOutByToken(db: SupabaseClient, token: string): Promise<boolean> {
  if (!/^[a-f0-9]{48}$/.test(token)) return false;
  const { data: lead, error } = await db.from("workcare_leads").select("account_id, contact_id").eq("token", token).maybeSingle();
  if (error) throw new Error(error.message);
  if (!lead) return false;
  const { data: c, error: e } = await db.from("contacts").select("email, phone").eq("id", lead.contact_id).eq("account_id", lead.account_id).maybeSingle();
  if (e) throw new Error(e.message);
  // The check may carry another address than the contact: the e-mail went there.
  const { data: checks, error: e2 } = await db.from("company_diagnostics").select("email, phone").eq("account_id", lead.account_id).eq("contact_id", lead.contact_id);
  if (e2) throw new Error(e2.message);
  const seen = new Set([`${c?.email?.toLowerCase() ?? ""}|${digits(c?.phone)}`]);
  await optOut(db, lead.account_id, { contactId: lead.contact_id, email: c?.email, phone: c?.phone }, "enlace", { detail: "Enlace del correo" });
  for (const d of checks ?? []) {
    const key = `${d.email.toLowerCase()}|${digits(d.phone)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await optOut(db, lead.account_id, { contactId: lead.contact_id, email: d.email, phone: d.phone }, "enlace", { detail: "Enlace del correo" });
  }
  return true;
}
