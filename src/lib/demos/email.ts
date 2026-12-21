import nodemailer from "nodemailer";
import { smtpConfig } from "@/lib/cotizaciones/mail";
import { DEMO_EMAIL_ASSETS } from "./email-assets";
import { demoEmailHtml } from "./email-template";
import { DEMO_MINUTES, humanDate, humanTime } from "./slots";

/** Mailbox the client is told to answer (also the Reply-To). */
export const DEMO_REPLY_TO = process.env.DEMO_REPLY_TO?.trim() || "admin@ebiaus.com";

const gcalStamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Link that opens Google Calendar with the demo pre-filled (the client gets no native invitation). */
export function calendarAddUrl(start: Date, meetUrl: string): string {
  const end = new Date(start.getTime() + DEMO_MINUTES * 60_000);
  const qs = new URLSearchParams({
    action: "TEMPLATE",
    text: "ASTRA PACS | EBIA",
    dates: `${gcalStamp(start)}/${gcalStamp(end)}`,
    details: `Videoconferencia ASTRA PACS con EBIA: ${meetUrl}`,
    location: meetUrl,
    ctz: "America/Guayaquil",
  });
  return `https://calendar.google.com/calendar/render?${qs.toString()}`;
}

export interface DemoEmailInput {
  to: string;
  nombre: string;
  institucion: string;
  start: Date;
  meetUrl: string;
}

export function demoEmail(input: DemoEmailInput) {
  const fecha = humanDate(input.start);
  const fechaVisible = fecha.charAt(0).toUpperCase() + fecha.slice(1);
  const hora = humanTime(input.start);
  const addUrl = calendarAddUrl(input.start, input.meetUrl);
  const subject = `ASTRA | Tu próxima exploración ya tiene fecha — ${input.institucion}`.slice(0, 180);
  const html = demoEmailHtml({
    nombre_cliente: input.nombre,
    institucion: input.institucion,
    fecha_visible: fechaVisible,
    hora_visible: hora,
    zona_horaria: "Hora de Ecuador",
    meet_url: input.meetUrl,
    calendar_add_url: addUrl,
  });
  const text = [
    "ASTRA | Demostración confirmada.",
    "Explora nuevos horizontes con nosotros.",
    "Y mira todo lo que falta por descubrir.",
    "",
    `Hola ${input.nombre}:`,
    `Tu demostración virtual de ASTRA PACS para ${input.institucion} está programada.`,
    `Fecha: ${fechaVisible}`,
    `Hora: ${hora} (hora de Ecuador)`,
    "Anfitrión técnico: Osmar Rosero.",
    "Coordinación comercial: Deborah Casanova.",
    `Google Meet: ${input.meetUrl}`,
    `Agregar a Google Calendar: ${addUrl}`,
    "",
    `Para reprogramar, responde a ${DEMO_REPLY_TO}.`,
    "Descubre más allá de lo visible.",
    "Equipo ASTRA · EBIA",
  ].join("\n");
  return { subject, html, text, addUrl };
}

export async function sendDemoEmail(input: DemoEmailInput): Promise<void> {
  const cfg = smtpConfig();
  if (!cfg) throw new Error("Falta configurar el correo de salida (SMTP_USER y SMTP_PASS).");
  const { subject, html, text } = demoEmail(input);
  const transport = nodemailer.createTransport({ host: cfg.host, port: cfg.port, secure: cfg.secure, auth: cfg.auth });
  await transport.sendMail({
    from: `ASTRA | EBIA <${cfg.auth.user}>`,
    to: input.to,
    replyTo: DEMO_REPLY_TO,
    subject,
    text,
    html,
    attachments: DEMO_EMAIL_ASSETS.map((a) => ({
      filename: a.filename,
      cid: a.cid,
      contentType: a.contentType,
      content: Buffer.from(a.base64, "base64"),
    })),
  });
}
