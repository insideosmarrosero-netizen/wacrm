import nodemailer from "nodemailer";
import { ISSUER } from "./pdf";
import { money, type Quote } from "./model";

/**
 * Outgoing mail for quotes, through the mailbox's own SMTP server
 * (Hostinger: smtp.hostinger.com, port 465, SSL). The password lives
 * only in the SMTP_PASS environment variable on the server.
 */
export function smtpConfig() {
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) return null;
  const port = Number(process.env.SMTP_PORT) || 465;
  return {
    host: process.env.SMTP_HOST?.trim() || "smtp.hostinger.com",
    port,
    secure: port === 465,
    auth: { user, pass },
    from: process.env.SMTP_FROM?.trim() || `EBIA <${user}>`,
  };
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function quoteEmail(quote: Quote, message?: string | null) {
  const subject = `Cotización ${quote.number} · EBIA${quote.title ? ` · ${quote.title}` : ""}`.slice(0, 180);
  const greeting = quote.attention || quote.client_name || "Estimado cliente";
  const intro =
    message?.trim() ||
    `Adjuntamos la cotización ${quote.number}${quote.title ? ` para ${quote.title}` : ""}. Quedamos atentos a cualquier consulta.`;
  const total = money(quote.total, quote.currency);
  const until = quote.valid_until ? quote.valid_until.split("-").reverse().join("/") : null;

  const text = [
    `${greeting}:`,
    "",
    intro,
    "",
    `Total: ${total} (IVA incluido)${until ? ` · Válida hasta el ${until}` : ""}`,
    "",
    "Saludos cordiales,",
    ISSUER.name,
    `${ISSUER.email} · ${ISSUER.phone} · ${ISSUER.web}`,
    ISSUER.slogan,
  ].join("\n");

  const html = `<!doctype html><html><body style="margin:0;background:#f5f4fa;font-family:Helvetica,Arial,sans-serif;color:#1c1c1f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:10px;overflow:hidden">
<tr><td style="background:#6516F7;height:6px"></td></tr>
<tr><td style="padding:24px 28px 8px"><div style="font-size:28px;font-weight:bold;color:#6516F7">ebia</div>
<div style="font-size:12px;color:#66666f">${esc(ISSUER.slogan)}</div></td></tr>
<tr><td style="padding:12px 28px;font-size:14px;line-height:1.55">
<p style="margin:0 0 12px">${esc(greeting)}:</p>
<p style="margin:0 0 16px;white-space:pre-line">${esc(intro)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="background:#f6f3ff;border-radius:8px;width:100%"><tr><td style="padding:14px 16px;font-size:13px">
<div style="color:#66666f">Cotización</div><div style="font-weight:bold;font-size:15px">${esc(quote.number)}</div>
<div style="margin-top:8px;color:#66666f">Total (IVA incluido)</div><div style="font-weight:bold;font-size:18px;color:#6516F7">${esc(total)}</div>
${until ? `<div style="margin-top:8px;color:#66666f">Válida hasta el ${esc(until)}</div>` : ""}
</td></tr></table>
<p style="margin:16px 0 0;font-size:13px;color:#66666f">El detalle completo y las condiciones comerciales están en el PDF adjunto.</p>
</td></tr>
<tr><td style="padding:16px 28px 24px;font-size:12px;color:#66666f;border-top:1px solid #eee">
<strong style="color:#1c1c1f">${esc(ISSUER.name)}</strong><br>RUC ${esc(ISSUER.ruc)} · ${esc(ISSUER.city)}<br>
${esc(ISSUER.email)} · ${esc(ISSUER.phone)} · ${esc(ISSUER.web)}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, text, html };
}

export async function sendQuoteEmail(args: {
  quote: Quote;
  pdf: Uint8Array;
  to: string;
  cc?: string[];
  message?: string | null;
  replyTo?: string | null;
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
  const { subject, text, html } = quoteEmail(args.quote, args.message);
  const info = await transport.sendMail({
    from: cfg.from,
    to: args.to,
    cc: args.cc?.length ? args.cc : undefined,
    // Keep a copy in the sender's mailbox thread.
    bcc: cfg.auth.user,
    replyTo: args.replyTo || undefined,
    subject,
    text,
    html,
    attachments: [
      { filename: `${args.quote.number}.pdf`, content: Buffer.from(args.pdf), contentType: "application/pdf" },
    ],
  });
  return { messageId: info.messageId as string };
}

export function whatsappNotice(quote: Quote, to: string) {
  const name = (quote.attention || quote.client_name || "").split(/\s+/)[0];
  return `Hola${name ? ` ${name}` : ""}, te saluda EBIA. Te enviamos la cotización ${quote.number} al correo ${to}. Si tienes alguna consulta, escríbenos por aquí. ${ISSUER.slogan}.`;
}
