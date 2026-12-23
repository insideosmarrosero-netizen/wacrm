"use client";

import { createClient } from "@/lib/supabase/client";
import { r2 } from "./model";
import { equipmentText, type QuoteItem } from "@/lib/cotizaciones/model";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Guayaquil" });

/** IVA % de una cotización → código SRI. */
export function ivaCodeForRate(rate: number): string {
  if (Number(rate) === 0) return "0";
  if (Number(rate) === 5) return "5";
  return "4";
}

/** Guess the buyer's id type from the number typed in the quote. */
export function tipoIdFor(id: string | null | undefined): string {
  const v = (id ?? "").replace(/\D/g, "");
  if (v.length === 13) return "04";
  if (v.length === 10) return "05";
  return "06";
}

/** Nueva factura en borrador. Returns its id. */
export async function createBlankInvoice(accountId: string): Promise<string> {
  const { data, error } = await createClient()
    .from("fe_invoices")
    .insert({ account_id: accountId, fecha_emision: today() })
    .select("id")
    .single();
  if (error || !data) throw error ?? new Error("insert");
  return data.id as string;
}

/** Copia cliente e ítems de una cotización a una factura en borrador. */
export async function createInvoiceFromQuote(accountId: string, quoteId: string): Promise<string> {
  const db = createClient();
  const [{ data: q, error: qErr }, { data: items, error: iErr }] = await Promise.all([
    db.from("ops_quotes").select("*").eq("id", quoteId).eq("account_id", accountId).single(),
    db.from("ops_quote_items").select("*").eq("quote_id", quoteId).order("position"),
  ]);
  if (qErr || iErr || !q) throw qErr ?? iErr ?? new Error("quote");
  const ruc = (q.client_ruc as string | null)?.replace(/\s/g, "") ?? "";
  const { data: inv, error } = await db
    .from("fe_invoices")
    .insert({
      account_id: accountId,
      quote_id: quoteId,
      contact_id: q.contact_id,
      ops_account_id: q.ops_account_id ?? null,
      comprador_tipo_id: tipoIdFor(ruc),
      comprador_id: ruc,
      comprador_razon_social: q.client_name ?? "",
      comprador_direccion: q.client_address,
      comprador_email: q.client_email,
      comprador_telefono: q.client_phone,
      fecha_emision: today(),
      observaciones: q.number ? `Cotización ${q.number}` : null,
    })
    .select("id")
    .single();
  if (error || !inv) throw error ?? new Error("insert");
  const code = ivaCodeForRate(Number(q.iva_rate));
  const rows = (items ?? []).map((it, i) => ({
    account_id: accountId,
    invoice_id: inv.id,
    position: i,
    codigo: it.code,
    descripcion: [String(it.description).replace(/\s+/g, " ").trim(), equipmentText(it as QuoteItem)]
      .filter(Boolean)
      .join(" · "),
    cantidad: Number(it.quantity),
    precio_unitario: Number(it.unit_price),
    descuento: r2((Number(it.quantity) * Number(it.unit_price) * Number(it.discount_pct)) / 100),
    iva_codigo: code,
  }));
  if (rows.length) {
    const { error: rErr } = await db.from("fe_invoice_items").insert(rows);
    if (rErr) throw rErr;
  }
  return inv.id as string;
}
