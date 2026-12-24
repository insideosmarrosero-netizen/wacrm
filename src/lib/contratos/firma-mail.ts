import nodemailer from "nodemailer";
import { smtpConfig } from "@/lib/cotizaciones/mail";
import { ISSUER } from "@/lib/cotizaciones/pdf";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

interface Mail {
  subject: string;
  greeting: string;
  intro: string;
  number: string;
  link: { label: string; url: string };
  note: string;
}

export function contractMail(m: Mail) {
  const text = [`${m.greeting}:`, "", m.intro, "", `${m.link.label}: ${m.link.url}`, "", m.note, "", ISSUER.name, `${ISSUER.email} · ${ISSUER.phone} · ${ISSUER.web}`].join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#f5f4fa;font-family:Helvetica,Arial,sans-serif;color:#1c1c1f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:10px;overflow:hidden">
<tr><td style="background:#6516F7;height:6px"></td></tr>
<tr><td style="padding:24px 28px 8px"><div style="font-size:28px;font-weight:bold;color:#6516F7">ebia</div>
<div style="font-size:12px;color:#66666f">${esc(ISSUER.slogan)}</div></td></tr>
<tr><td style="padding:12px 28px 20px;font-size:14px;line-height:1.55">
<p style="margin:0 0 12px">${esc(m.greeting)}:</p>
<p style="margin:0 0 16px;white-space:pre-line">${esc(m.intro)}</p>
<p style="margin:0 0 6px;font-size:13px;color:#66666f">Contrato <strong style="color:#1c1c1f">${esc(m.number)}</strong></p>
<p style="margin:14px 0"><a href="${esc(m.link.url)}" style="display:inline-block;background:#6516F7;color:#fff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px">${esc(m.link.label)}</a></p>
<p style="margin:0;font-size:13px;color:#66666f">${esc(m.note)}</p>
</td></tr>
<tr><td style="padding:16px 28px 24px;font-size:12px;color:#66666f;border-top:1px solid #eee">
<strong style="color:#1c1c1f">${esc(ISSUER.name)}</strong><br>RUC ${esc(ISSUER.ruc)} · ${esc(ISSUER.city)}<br>
${esc(ISSUER.email)} · ${esc(ISSUER.phone)} · ${esc(ISSUER.web)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: m.subject.slice(0, 180), text, html };
}

export async function sendContractMail(args: {
  mail: Mail;
  to: string;
  /** Copy to EBIA's own mailbox. */
  bcc?: boolean;
  replyTo?: string | null;
  attachment: { filename: string; content: Buffer };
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
  await transport.sendMail({
    from: cfg.from,
    to: args.to,
    bcc: args.bcc ? cfg.auth.user : undefined,
    replyTo: args.replyTo || undefined,
    ...contractMail(args.mail),
    attachments: [{ ...args.attachment, contentType: "application/pdf" }],
  });
}
