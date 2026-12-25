"use client";

import { createClient } from "@/lib/supabase/client";

/** A client the account already works with: an ops_accounts row, or a past quote/invoice buyer. */
export interface CarteraClient {
  /** ops_accounts.id, or null for a buyer found only in past quotes or invoices. */
  id: string | null;
  name: string;
  ruc: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  attention: string | null;
  contact_id: string | null;
}

export const CARTERA_COLUMNS = "id, name, ruc, email, phone, address, attention, contact_id";

const clean = (v: string | null | undefined) => (v ?? "").trim() || null;
const key = (c: { name: string; ruc: string | null }) =>
  (c.ruc ?? "").replace(/\D/g, "") || c.name.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Clients to pick from: every ops_accounts row, then the buyers of past quotes and
 * invoices that are not already in it (newest first), so nobody has to be typed twice.
 */
export async function loadCartera(accountId: string): Promise<{ cartera: CarteraClient[]; previous: CarteraClient[] }> {
  const db = createClient();
  const [{ data: acc }, { data: qs }, { data: inv }] = await Promise.all([
    db.from("ops_accounts").select(CARTERA_COLUMNS).eq("account_id", accountId).order("name"),
    db
      .from("ops_quotes")
      .select("client_name, client_ruc, client_email, client_phone, client_address, attention, contact_id, ops_account_id")
      .eq("account_id", accountId)
      .neq("client_name", "")
      .order("updated_at", { ascending: false })
      .limit(300),
    db
      .from("fe_invoices")
      .select("comprador_razon_social, comprador_id, comprador_email, comprador_telefono, comprador_direccion, contact_id, ops_account_id")
      .eq("account_id", accountId)
      .neq("comprador_razon_social", "")
      .order("updated_at", { ascending: false })
      .limit(300),
  ]);
  const cartera = ((acc ?? []) as CarteraClient[]).map((c) => ({ ...c }));
  const seen = new Set(cartera.map(key));
  const previous: CarteraClient[] = [];
  const add = (c: CarteraClient) => {
    if (!c.name.trim() || /^consumidor final$/i.test(c.name.trim())) return;
    const k = key(c);
    if (seen.has(k)) return;
    seen.add(k);
    previous.push(c);
  };
  for (const q of (qs ?? []) as Record<string, string | null>[]) {
    if (q.ops_account_id) continue;
    add({
      id: null,
      name: q.client_name ?? "",
      ruc: clean(q.client_ruc),
      email: clean(q.client_email),
      phone: clean(q.client_phone),
      address: clean(q.client_address),
      attention: clean(q.attention),
      contact_id: q.contact_id,
    });
  }
  for (const f of (inv ?? []) as Record<string, string | null>[]) {
    if (f.ops_account_id) continue;
    add({
      id: null,
      name: f.comprador_razon_social ?? "",
      ruc: clean(f.comprador_id),
      email: clean(f.comprador_email),
      phone: clean(f.comprador_telefono),
      address: clean(f.comprador_direccion),
      attention: null,
      contact_id: f.contact_id,
    });
  }
  return { cartera, previous };
}

export async function getCarteraClient(id: string): Promise<CarteraClient | null> {
  const { data } = await createClient().from("ops_accounts").select(CARTERA_COLUMNS).eq("id", id).maybeSingle();
  return (data as CarteraClient | null) ?? null;
}

type Billing = Omit<CarteraClient, "id" | "contact_id"> & { contact_id?: string | null };

/** Saves a client into the cartera (ops_accounts) and returns its id. */
export async function addToCartera(accountId: string, c: Billing): Promise<string> {
  const { data, error } = await createClient()
    .from("ops_accounts")
    .insert({
      account_id: accountId,
      name: c.name.trim(),
      ruc: clean(c.ruc),
      email: clean(c.email),
      phone: clean(c.phone),
      address: clean(c.address),
      attention: clean(c.attention),
      contact_id: c.contact_id ?? null,
    })
    .select("id")
    .single();
  if (error || !data) throw error ?? new Error("insert");
  return data.id as string;
}

/**
 * Fills the billing data a cartera client is still missing from a quote or invoice
 * just saved for it. Never overwrites what the client already has. Best effort.
 */
export async function completeCartera(id: string, c: Partial<Billing>): Promise<void> {
  const cur = await getCarteraClient(id);
  if (!cur) return;
  const patch: Record<string, string> = {};
  for (const k of ["ruc", "email", "phone", "address", "attention"] as const) {
    const v = clean(c[k]);
    if (v && !clean(cur[k])) patch[k] = v;
  }
  if (Object.keys(patch).length) await createClient().from("ops_accounts").update(patch).eq("id", id);
}
