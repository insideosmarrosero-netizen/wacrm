import type { SupabaseClient } from "@supabase/supabase-js";
import { engineSendTemplate, engineSendText } from "@/lib/automations/meta-send";
import { smtpConfig } from "@/lib/cotizaciones/mail";
import { sendInvoiceEmail } from "./mail";
import { invoiceNumber, money, type Invoice, type InvoiceItem, type InvoiceSettings } from "./model";
import { buildRidePdf } from "./ride";

const WINDOW_MS = 24 * 60 * 60 * 1000;

export type WhatsappOutcome = "enviado" | "plantilla" | "omitido" | "error" | "sin_contacto";

/** "15 de enero de 2027" — vencimiento = emisión + plazo. */
export function dueDateText(inv: Pick<Invoice, "fecha_emision" | "plazo_dias">): string {
  const [y, m, d] = inv.fecha_emision.split("-").map(Number);
  const due = new Date(Date.UTC(y, m - 1, d + (inv.plazo_dias ?? 0)));
  return due.toLocaleDateString("es-EC", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * Envía el RIDE y el XML autorizado al cliente por correo, marca la
 * factura como enviada y, si se pide, avisa por WhatsApp.
 */
export async function deliverInvoice(
  admin: SupabaseClient,
  args: {
    accountId: string;
    userId: string;
    invoice: Invoice;
    items: InvoiceItem[];
    settings: InvoiceSettings;
    to: string;
    cc?: string[];
    message?: string | null;
    whatsapp?: boolean;
  },
): Promise<{ sent_to: string; whatsapp: WhatsappOutcome }> {
  const { invoice, items, settings } = args;
  if (invoice.status !== "autorizada" || !invoice.xml_autorizado) {
    throw new Error("not_authorized");
  }
  if (!smtpConfig()) throw new Error("smtp_not_configured");
  const pdf = await buildRidePdf(invoice, items, settings);
  await sendInvoiceEmail({ invoice, settings, pdf, xml: invoice.xml_autorizado, to: args.to, cc: args.cc, message: args.message });
  const sentTo = [args.to, ...(args.cc ?? [])].join(", ").slice(0, 500);
  await admin.from("fe_invoices").update({ sent_at: new Date().toISOString(), sent_to: sentTo }).eq("id", invoice.id);

  let whatsapp: WhatsappOutcome = "sin_contacto";
  if (args.whatsapp === false) whatsapp = "omitido";
  else if (invoice.contact_id) {
    whatsapp = await notifyWhatsapp(admin, args.accountId, args.userId, invoice, settings, args.to).catch((err) => {
      console.error("[facturacion] whatsapp", err);
      return "error" as const;
    });
  }
  return { sent_to: sentTo, whatsapp };
}

async function notifyWhatsapp(
  admin: SupabaseClient,
  accountId: string,
  userId: string,
  invoice: Invoice,
  settings: InvoiceSettings,
  to: string,
): Promise<WhatsappOutcome> {
  const contactId = invoice.contact_id!;
  const { data: conv } = await admin
    .from("conversations")
    .select("id, last_inbound_at")
    .eq("account_id", accountId)
    .eq("contact_id", contactId)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (!conv) return "omitido";
  const numero = invoiceNumber(invoice) ?? "";
  const first = (invoice.comprador_razon_social || "cliente").split(/\s+/)[0];
  const open = conv.last_inbound_at && Date.now() - new Date(conv.last_inbound_at).getTime() < WINDOW_MS;
  if (open) {
    await engineSendText({
      accountId,
      userId,
      conversationId: conv.id,
      contactId,
      text: `Hola ${first}, te saluda EBIA. Te enviamos la factura electrónica ${numero} por ${money(invoice.total)} al correo ${to}, con el RIDE en PDF y el XML autorizado por el SRI. Si tienes alguna consulta, escríbenos por aquí.`,
    });
    return "enviado";
  }
  const template = settings.whatsapp_template?.trim();
  if (!template) return "omitido";
  await engineSendTemplate({
    accountId,
    userId,
    conversationId: conv.id,
    contactId,
    templateName: template,
    language: "es",
    params: [first, numero, money(invoice.total), dueDateText(invoice)],
  });
  return "plantilla";
}
