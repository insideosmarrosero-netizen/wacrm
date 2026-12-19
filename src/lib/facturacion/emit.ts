import type { SupabaseClient } from "@supabase/supabase-js";
import { signInvoiceXml } from "ec-sri-invoice-signer";
import { claveAcceso, padSecuencial } from "./clave";
import { loadCertificate } from "./cert";
import {
  DEFAULT_SETTINGS,
  EDITABLE,
  invoiceTotals,
  validateInvoice,
  type Invoice,
  type InvoiceItem,
  type InvoiceSettings,
  type InvoiceStatus,
  type SriMessage,
} from "./model";
import { consultarAutorizacion, enviarComprobante, type AutorizacionResult } from "./sri";
import { buildFacturaXml } from "./xml";

export class EmitError extends Error {
  constructor(
    message: string,
    public status = 400,
    public details: string[] = [],
  ) {
    super(message);
  }
}

/** A claim older than this is considered abandoned (crashed request). */
const STALE_CLAIM_MS = 3 * 60 * 1000;
/** Waits before each authorization query after a RECIBIDA. */
const POLL_DELAYS_MS = [1500, 2500, 3000, 4000];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function loadSettings(db: SupabaseClient, accountId: string): Promise<InvoiceSettings> {
  const { data, error } = await db.from("fe_settings").select("*").eq("account_id", accountId).maybeSingle();
  if (error) throw error;
  return { ...DEFAULT_SETTINGS, ...((data as Partial<InvoiceSettings> | null) ?? {}) };
}

export async function loadInvoice(db: SupabaseClient, accountId: string, id: string) {
  const { data: invoice, error } = await db
    .from("fe_invoices")
    .select("*")
    .eq("id", id)
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw error;
  if (!invoice) return null;
  const { data: items, error: iErr } = await db
    .from("fe_invoice_items")
    .select("*")
    .eq("invoice_id", id)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  if (iErr) throw iErr;
  return { invoice: invoice as Invoice, items: (items ?? []) as InvoiceItem[] };
}

export interface EmitResult {
  status: InvoiceStatus;
  mensajes: SriMessage[];
  numero_autorizacion?: string | null;
}

async function release(admin: SupabaseClient, id: string, patch: Record<string, unknown> = {}) {
  const { error } = await admin
    .from("fe_invoices")
    .update({ ...patch, emitting_at: null })
    .eq("id", id);
  if (error) console.error("[facturacion] release", error);
}

function applyAuthorization(a: AutorizacionResult): Record<string, unknown> | null {
  if (a.estado === "AUTORIZADO") {
    return {
      status: "autorizada",
      numero_autorizacion: a.numeroAutorizacion,
      fecha_autorizacion: a.fechaAutorizacion ? new Date(a.fechaAutorizacion).toISOString() : new Date().toISOString(),
      xml_autorizado: a.xmlAutorizado,
      sri_mensajes: a.mensajes,
    };
  }
  if (a.estado === "NO AUTORIZADO" || a.estado === "RECHAZADA") {
    return { status: "no_autorizada", sri_mensajes: a.mensajes };
  }
  return null;
}

/**
 * Firma, envía y consulta la autorización de una factura.
 * Uses the service-role client; the caller has already checked the user's role.
 */
export async function emitInvoice(admin: SupabaseClient, accountId: string, userId: string, id: string): Promise<EmitResult> {
  const found = await loadInvoice(admin, accountId, id);
  if (!found) throw new EmitError("Factura no encontrada.", 404);
  const { invoice, items } = found;
  if (!EDITABLE.includes(invoice.status)) {
    throw new EmitError(`La factura ya está ${invoice.status === "recibida" ? "en el SRI" : invoice.status}.`, 409);
  }

  const settings = await loadSettings(admin, accountId);
  const problems = validateInvoice(invoice, items, settings);
  if (problems.length) throw new EmitError("Corrige la factura antes de emitirla.", 422, problems);

  const cert = await loadCertificate(admin, accountId);
  if (!cert) throw new EmitError("Sube la firma electrónica (.p12) en Configuración de facturación.", 409);
  if (settings.cert_valid_to && new Date(settings.cert_valid_to).getTime() < Date.now()) {
    throw new EmitError("La firma electrónica está caducada. Sube una nueva en Configuración.", 409);
  }

  // Claim: one emission at a time per invoice.
  const staleBefore = new Date(Date.now() - STALE_CLAIM_MS).toISOString();
  const { data: claimed, error: claimErr } = await admin
    .from("fe_invoices")
    .update({ emitting_at: new Date().toISOString(), emitted_by: userId })
    .eq("id", id)
    .eq("account_id", accountId)
    .in("status", EDITABLE)
    .or(`emitting_at.is.null,emitting_at.lt.${staleBefore}`)
    .select("id");
  if (claimErr) throw claimErr;
  if (!claimed?.length) throw new EmitError("La factura ya se está emitiendo.", 409);

  try {
    // A previous attempt may have reached the SRI even if we never saw the answer.
    if (invoice.clave_acceso && invoice.ambiente) {
      const prev = await consultarAutorizacion(invoice.ambiente, invoice.clave_acceso).catch(() => null);
      const patch = prev ? applyAuthorization(prev) : null;
      if (patch?.status === "autorizada") {
        await release(admin, id, patch);
        return { status: "autorizada", mensajes: prev!.mensajes, numero_autorizacion: prev!.numeroAutorizacion };
      }
    }

    const ambiente = settings.ambiente;
    let { estab, pto_emi: ptoEmi, secuencial } = invoice;
    // Keep the number across retries unless the environment or point of emission changed.
    if (!secuencial || invoice.ambiente !== ambiente || estab !== settings.estab || ptoEmi !== settings.pto_emi) {
      const { data: seq, error: seqErr } = await admin.rpc("fe_next_secuencial", {
        p_account: accountId,
        p_ambiente: ambiente,
        p_estab: settings.estab,
        p_pto: settings.pto_emi,
      });
      if (seqErr || typeof seq !== "number") throw seqErr ?? new Error("No se obtuvo el secuencial.");
      estab = settings.estab;
      ptoEmi = settings.pto_emi;
      secuencial = padSecuencial(seq);
    }

    const clave = claveAcceso({
      fechaEmision: invoice.fecha_emision,
      codDoc: "01",
      ruc: settings.ruc!,
      ambiente,
      estab: estab!,
      ptoEmi: ptoEmi!,
      secuencial,
    });
    const xml = buildFacturaXml({
      settings: { ...settings, estab: estab!, pto_emi: ptoEmi! },
      invoice,
      items,
      ambiente,
      secuencial,
      claveAcceso: clave,
    });
    let signed: string;
    try {
      signed = signInvoiceXml(xml, cert.p12, { pkcs12Password: cert.password });
    } catch (err) {
      console.error("[facturacion] sign", err);
      throw new EmitError("No se pudo firmar la factura con el certificado guardado. Revisa la firma electrónica.", 500);
    }

    const t = invoiceTotals(items);
    const { error: saveErr } = await admin
      .from("fe_invoices")
      .update({
        ambiente,
        estab,
        pto_emi: ptoEmi,
        secuencial,
        clave_acceso: clave,
        xml_firmado: signed,
        xml_autorizado: null,
        numero_autorizacion: null,
        fecha_autorizacion: null,
        subtotal: t.subtotal,
        descuento: t.descuento,
        iva: t.iva,
        total: t.total,
      })
      .eq("id", id);
    if (saveErr) throw saveErr;

    let recepcion;
    try {
      recepcion = await enviarComprobante(ambiente, signed);
    } catch (err) {
      console.error("[facturacion] recepcion", err);
      throw new EmitError("No hubo respuesta del SRI. Inténtalo de nuevo en unos minutos.", 502);
    }

    if (recepcion.estado !== "RECIBIDA" && !recepcion.yaRegistrada) {
      // 45 = secuencial ya registrado: the next attempt takes a new number.
      const usedNumber = recepcion.mensajes.some((m) => m.identificador === "45");
      await release(admin, id, {
        status: "devuelta",
        sri_mensajes: recepcion.mensajes,
        ...(usedNumber ? { secuencial: null, clave_acceso: null } : {}),
      });
      return { status: "devuelta", mensajes: recepcion.mensajes };
    }

    await admin.from("fe_invoices").update({ status: "recibida", sri_mensajes: recepcion.mensajes }).eq("id", id);
    for (const wait of POLL_DELAYS_MS) {
      await sleep(wait);
      const a = await consultarAutorizacion(ambiente, clave).catch((err) => {
        console.error("[facturacion] autorizacion", err);
        return null;
      });
      const patch = a ? applyAuthorization(a) : null;
      if (patch) {
        await release(admin, id, patch);
        return { status: patch.status as InvoiceStatus, mensajes: a!.mensajes, numero_autorizacion: a!.numeroAutorizacion };
      }
    }
    await release(admin, id);
    return { status: "recibida", mensajes: recepcion.mensajes };
  } catch (err) {
    await release(admin, id);
    throw err;
  }
}

/** Vuelve a consultar una factura que quedó "En el SRI". */
export async function checkInvoice(admin: SupabaseClient, accountId: string, id: string): Promise<EmitResult> {
  const found = await loadInvoice(admin, accountId, id);
  if (!found) throw new EmitError("Factura no encontrada.", 404);
  const { invoice } = found;
  if (invoice.status !== "recibida" || !invoice.clave_acceso || !invoice.ambiente) {
    return { status: invoice.status, mensajes: invoice.sri_mensajes ?? [], numero_autorizacion: invoice.numero_autorizacion };
  }
  let a: AutorizacionResult;
  try {
    a = await consultarAutorizacion(invoice.ambiente, invoice.clave_acceso);
  } catch (err) {
    console.error("[facturacion] consultar", err);
    throw new EmitError("No hubo respuesta del SRI. Inténtalo de nuevo en unos minutos.", 502);
  }
  const patch = applyAuthorization(a);
  if (!patch) return { status: "recibida", mensajes: a.mensajes };
  const { error } = await admin.from("fe_invoices").update(patch).eq("id", id).eq("status", "recibida");
  if (error) throw error;
  return { status: patch.status as InvoiceStatus, mensajes: a.mensajes, numero_autorizacion: a.numeroAutorizacion };
}
