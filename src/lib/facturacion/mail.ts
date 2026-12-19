import nodemailer from "nodemailer";
import { smtpConfig } from "@/lib/cotizaciones/mail";
import { invoiceNumber, money, type Invoice, type InvoiceSettings } from "./model";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function invoiceEmail(inv: Invoice, s: InvoiceSettings, message?: string | null) {
  const numero = invoiceNumber(inv) ?? "";
  const issuer = s.razon_social ?? "EBIA";
  const subject = `Factura electrónica ${numero} · ${s.nombre_comercial || issuer}`.slice(0, 180);
  const greeting = inv.comprador_razon_social || "Estimado cliente";
  const intro =
    message?.trim() ||
    `Adjuntamos su factura electrónica ${numero}, autorizada por el SRI. Encontrará el RIDE en PDF y el archivo XML del comprobante.`;
  const total = money(inv.total);
  const text = [
    `${greeting}:`,
    "",
    intro,
    "",
    `Factura: ${numero}`,
    `Total: ${total}`,
    `Clave de acceso: ${inv.clave_acceso ?? ""}`,
    "",
    "Saludos cordiales,",
    issuer,
    [s.email, s.telefono].filter(Boolean).join(" · "),
  ].join("\n");

  const html = `<!doctype html><html><body style="margin:0;background:#f5f4fa;font-family:Helvetica,Arial,sans-serif;color:#1c1c1f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:10px;overflow:hidden">
<tr><td style="background:#6516F7;height:6px"></td></tr>
<tr><td style="padding:24px 28px 8px"><div style="font-size:28px;font-weight:bold;color:#6516F7">${esc((s.nombre_comercial || "ebia").toLowerCase())}</div></td></tr>
<tr><td style="padding:12px 28px;font-size:14px;line-height:1.55">
<p style="margin:0 0 12px">${esc(greeting)}:</p>
<p style="margin:0 0 16px;white-space:pre-line">${esc(intro)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="background:#f6f3ff;border-radius:8px;width:100%"><tr><td style="padding:14px 16px;font-size:13px">
<div style="color:#66666f">Factura</div><div style="font-weight:bold;font-size:15px">${esc(numero)}</div>
<div style="margin-top:8px;color:#66666f">Total</div><div style="font-weight:bold;font-size:18px;color:#6516F7">${esc(total)}</div>
<div style="margin-top:8px;color:#66666f">Clave de acceso</div><div style="font-size:11px;word-break:break-all">${esc(inv.clave_acceso ?? "")}</div>
</td></tr></table>
</td></tr>
<tr><td style="padding:16px 28px 24px;font-size:12px;color:#66666f;border-top:1px solid #eee">
<strong style="color:#1c1c1f">${esc(issuer)}</strong><br>RUC ${esc(s.ruc ?? "")}<br>
${esc([s.email, s.telefono].filter(Boolean).join(" · "))}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

export async function sendInvoiceEmail(args: {
  invoice: Invoice;
  settings: InvoiceSettings;
  pdf: Uint8Array;
  xml: string;
  to: string;
  cc?: string[];
  message?: string | null;
}) {
  const cfg = smtpConfig();
  if (!cfg) throw new Error("smtp_not_configured");
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: cfg.auth,
    connectionTimeout: 15_000,
    socketTimeout: 30_000,
  });
  const { subject, text, html } = invoiceEmail(args.invoice, args.settings, args.message);
  const name = `factura-${invoiceNumber(args.invoice) ?? args.invoice.id}`;
  const info = await transport.sendMail({
    from: cfg.from,
    to: args.to,
    cc: args.cc?.length ? args.cc : undefined,
    bcc: cfg.auth.user,
    subject,
    text,
    html,
    attachments: [
      { filename: `${name}.pdf`, content: Buffer.from(args.pdf), contentType: "application/pdf" },
      { filename: `${name}.xml`, content: args.xml, contentType: "application/xml" },
    ],
  });
  return { messageId: info.messageId as string };
}
