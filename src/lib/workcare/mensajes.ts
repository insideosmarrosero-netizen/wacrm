import type { DiagnosticInput } from "@/lib/operaciones/diagnosticos";
import { LEVELS } from "@/lib/operaciones/diagnosticos";
import type { TemplatePayload } from "@/lib/whatsapp/template-validators";
import type { IMAGES } from "./imagenes";

/**
 * Every text of the Workcare journey. The check is a guide based on what the
 * company declares: never call it an audit or a certificate, and never say
 * that Workcare is registered or when the service starts.
 */
export const SITE = "https://saluddignaecuador.com/empresas.html";
export const CHECK = "https://saluddignaecuador.com/empresas/diagnostico/";
export const MAILBOX = "sac@saluddignaecuador.com";
const PRIVACY = "https://saluddignaecuador.com/privacidad.html";
export const resultUrl = (code: string) => `${CHECK}?r=${encodeURIComponent(code)}`;

export type Image = keyof typeof IMAGES;
export interface Email {
  subject: string;
  html: string;
  text: string;
  images: Image[];
}
export type EmailKind = "primer_contacto" | "invitacion" | "resultado" | "seguimiento";
export interface EmailVars {
  name: string | null;
  company: string | null;
  /** Link to stop receiving messages. */
  optOut: string;
  check?: Pick<DiagnosticInput, "code" | "level" | "points">;
}

const e = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const F = "font-family:Figtree,'Segoe UI',Helvetica,Arial,sans-serif;";
const A = "font-family:Archivo,'Arial Black',Helvetica,Arial,sans-serif;";
const T = '<table role="presentation" cellpadding="0" cellspacing="0" border="0"';
const p = (t: string, style = "") => `<p style="margin:0 0 16px;${F}font-size:16px;line-height:1.55;color:#26302A;${style}">${t}</p>`;
const heading = (t: string) => `<p style="margin:26px 0 10px;${F}font-size:18px;line-height:1.3;font-weight:700;color:#08130B;">${t}</p>`;
const note = (t: string) => `<p style="margin:20px 0 0;${F}font-size:14px;line-height:1.5;color:#55625A;">${t}</p>`;
const link = (t: string, u: string) => `<p style="margin:0 0 22px;${F}font-size:16px;line-height:1.5;"><a href="${e(u)}" style="color:#1F7A35;font-weight:600;">${t}</a></p>`;
const button = (t: string, u: string) =>
  `${T} style="margin:24px 0 14px;"><tr><td style="border-radius:999px;background:#1F7A35;"><a href="${e(u)}" style="display:inline-block;padding:15px 28px;${F}font-size:16px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:999px;">${t}</a></td></tr></table>`;
const list = (items: string[]) =>
  `${T} width="100%" style="margin:4px 0 20px;">${items
    .map((x) => `<tr><td width="22" valign="top" style="padding:13px 0;border-top:1px solid #D9E2DB;"><div style="width:9px;height:9px;margin-top:7px;border-radius:9px;background:#7ED957;font-size:0;line-height:0;">&nbsp;</div></td><td style="padding:12px 0;border-top:1px solid #D9E2DB;${F}font-size:16px;line-height:1.5;color:#26302A;">${x}</td></tr>`)
    .join("")}</table>`;
const photo = (img: Image, alt: string) =>
  `<tr><td style="background:#08130B;border-radius:18px 18px 0 0;"><img src="cid:${img}" width="600" alt="${e(alt)}" style="display:block;width:100%;height:auto;border:0;border-radius:18px 18px 0 0;${A}font-size:28px;line-height:1.2;color:#FFFFFF;"></td></tr>`;

function levels(level: DiagnosticInput["level"]) {
  const keys = Object.keys(LEVELS) as (keyof typeof LEVELS)[];
  const at = keys.indexOf(level);
  return `${T} width="100%"><tr>${keys
    .map((k, i) => `<td width="33%" valign="top" style="padding-right:${i < 2 ? 6 : 0}px;"><div style="height:10px;border-radius:10px;background:${i <= at ? "#7ED957" : "#2C4A34"};font-size:0;line-height:0;">&nbsp;</div><p style="margin:9px 0 0;${F}font-size:14px;line-height:1.3;color:${i === at ? "#FFFFFF" : "#A9BBAE"};font-weight:${i === at ? 700 : 400};">${LEVELS[k]}</p></td>`)
    .join("")}</tr></table>`;
}

function page(subject: string, preview: string, top: string, body: string, why: string, optOut: string | null) {
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${e(subject)}</title><link href="https://fonts.googleapis.com/css2?family=Archivo:wght@600&amp;family=Figtree:wght@400;600;700&amp;display=swap" rel="stylesheet"></head>
<body style="margin:0;padding:0;background:#EEF3EF;"><div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preview}</div>
${T} width="100%" style="background:#EEF3EF;"><tr><td align="center" style="padding:28px 12px;">${T} width="100%" style="max-width:600px;margin:0 auto;">${top}<tr><td style="background:#FFFFFF;border-radius:0 0 18px 18px;padding:32px 32px 34px;">${body}</td></tr><tr><td style="padding:24px 32px 8px;${F}font-size:13px;line-height:1.55;color:#55625A;"><strong style="color:#165C27;">Workcare by Salud Digna</strong><br>Calle Larga 11-43, piso 1, barrio El Vado, Cuenca<br><a href="mailto:${MAILBOX}" style="color:#1F7A35;">${MAILBOX}</a> · DIGNACARE S.A.S. · RUC 0195178259001<br><br>${why} ${optOut ? `<a href="${e(optOut)}" style="color:#1F7A35;">No quiero recibir más mensajes</a> · ` : ""}<a href="${PRIVACY}" style="color:#1F7A35;">Cómo cuidamos tus datos</a></td></tr></table></td></tr></table></body></html>`;
}

const GUIDE = "El resultado es orientativo: se basa en lo que respondiste y no es una auditoría ni un certificado.";

export function workcareEmail(kind: EmailKind, v: EmailVars): Email {
  const hello = v.name ? `Hola, ${v.name}:` : "Hola:";
  const company = v.company?.trim() || "tu empresa";
  const c = e(company);
  const foot = (why: string, out: boolean) => ["", "Workcare by Salud Digna", MAILBOX, why, ...(out ? [`No quiero recibir más mensajes: ${v.optOut}`] : [])];
  const make = (subject: string, preview: string, images: Image[], top: string, body: string, why: string, out: boolean, text: string[]): Email => ({
    // A header takes one line: a company name typed on the website must not add another.
    subject: subject.replace(/\s+/g, " ").slice(0, 180),
    html: page(subject, preview, top, body, e(why), out ? v.optOut : null),
    text: [hello, "", ...text, ...foot(why, out)].join("\n"),
    images,
  });

  if (kind === "primer_contacto") {
    return make(
      v.name ? `Gracias por escribir a Workcare, ${v.name}` : "Gracias por escribir a Workcare",
      "Conoce los servicios y revisa gratis cómo está tu empresa.",
      ["gracias"],
      photo("gracias", "Gracias por escribirnos."),
      p(e(hello)) +
        p("Workcare es el servicio de Salud Digna para empresas, en Cuenca. Somos tu unidad médica externa: trabajamos junto a tu Talento Humano para cuidar la salud y la seguridad de tu gente.") +
        list([
          "<strong>Un equipo asignado.</strong> Agente de seguridad y salud, médico ocupacional y especialistas de apoyo.",
          "<strong>Evaluaciones médicas.</strong> Del ingreso al retiro, en nuestra sede o en tu empresa.",
          "<strong>Tu plan en orden.</strong> Evidencias y vencimientos a la vista en DignaOS, nuestro sistema.",
        ]) +
        heading("Empieza por saber cómo está tu empresa") +
        p("Haz el diagnóstico gratuito. Respondes unas preguntas en pocos minutos y ves qué conviene atender primero.", "margin-bottom:0;") +
        button("Hacer el diagnóstico gratuito", CHECK) +
        link("Ver los servicios", SITE) +
        p("¿Prefieres hablar con una persona? Responde a este correo y te contestamos.", "margin-bottom:0;"),
      "Recibes este correo porque escribiste a Workcare.",
      false,
      [
        "Workcare es el servicio de Salud Digna para empresas, en Cuenca. Trabajamos junto a tu Talento Humano para cuidar la salud y la seguridad de tu gente.",
        "",
        `Haz el diagnóstico gratuito: ${CHECK}`,
        `Ver los servicios: ${SITE}`,
        "",
        "¿Prefieres hablar con una persona? Responde a este correo.",
      ],
    );
  }

  if (kind === "invitacion") {
    return make(
      `¿Cómo está ${company} en salud y seguridad?`,
      "Un diagnóstico gratuito para saber qué atender primero.",
      ["invitacion"],
      photo("invitacion", "¿Cómo está tu empresa hoy?"),
      p(e(hello)) +
        p("Si hoy te preguntaran qué trabajadores tienen su evaluación médica al día y qué documentos de seguridad vencen pronto, ¿podrías responder en cinco minutos?") +
        p("El diagnóstico gratuito te ayuda a ordenar esa respuesta. Al terminar ves:", "margin-bottom:8px;") +
        list([`En qué punto está ${c} hoy.`, "Las prioridades que conviene atender primero.", "Qué podemos hacer juntos desde ahí."]) +
        p("Toma pocos minutos. Ten a mano cuántas personas trabajan en la empresa y a qué se dedican.", "margin-bottom:0;") +
        button("Empezar el diagnóstico", CHECK) +
        note("El resultado es orientativo: se basa en lo que respondas y no es una auditoría ni un certificado."),
      "Recibes este correo porque aceptaste recibir información de Workcare.",
      true,
      ["El diagnóstico gratuito te muestra en qué punto está tu empresa en salud y seguridad y qué conviene atender primero. Toma pocos minutos.", "", `Empezar el diagnóstico: ${CHECK}`, "", "El resultado es orientativo: no es una auditoría ni un certificado."],
    );
  }

  if (!v.check) throw new Error(`workcareEmail: ${kind} needs the check`);
  const url = resultUrl(v.check.code);

  if (kind === "resultado") {
    const first = v.check.points.filter((x) => x.answer !== "si").slice(0, 3);
    const level = LEVELS[v.check.level];
    return make(
      `El diagnóstico de ${company} está listo`,
      "Tu nivel hoy y por dónde empezar.",
      ["firma"],
      `<tr><td style="background:#08130B;border-radius:18px 18px 0 0;padding:32px 32px 34px;"><img src="cid:firma" width="150" alt="Workcare by Salud Digna" style="display:block;width:150px;height:auto;border:0;color:#FFFFFF;"><h1 style="margin:34px 0 26px;${A}font-size:32px;line-height:1.1;font-weight:600;letter-spacing:-.02em;color:#FFFFFF;">Así está ${c} hoy.</h1>${levels(v.check.level)}</td></tr>`,
      p(e(hello)) +
        p(`Gracias por completar el diagnóstico. Según tus respuestas, ${c} está en el nivel <strong>${level}</strong>. ${first.length ? "Esto es lo que conviene atender primero:" : "No quedaron pendientes en lo que revisamos: lo siguiente es mantener al día las evidencias y los vencimientos."}`, first.length ? "margin-bottom:8px;" : "") +
        (first.length ? list(first.map((x) => `<strong>${e(x.name)}.</strong>${x.step ? ` ${e(x.step)}` : ""}`)) : "") +
        p("En el resultado completo ves cada tema.", "margin-bottom:0;") +
        button("Ver el resultado completo", url) +
        p("Si quieres revisarlo con nosotros, responde a este correo con un día y una hora. Son 20 minutos, en tu oficina o por videollamada.", "margin-bottom:0;") +
        note(`${GUIDE} El enlace es de tu empresa; compártelo solo con quien deba verlo.`),
      `Recibes este correo porque pediste el diagnóstico de ${company}.`,
      false,
      [`Según tus respuestas, ${company} está en el nivel ${level}.`, ...(first.length ? ["", "Lo que conviene atender primero:", ...first.map((x) => `- ${x.name}. ${x.step}`.trim())] : []), "", `Ver el resultado completo: ${url}`, "", GUIDE],
    );
  }

  return make(
    v.name ? `${v.name}, ¿vemos juntos el resultado?` : "¿Vemos juntos el resultado?",
    "20 minutos para decidir por dónde empezar.",
    ["seguimiento"],
    photo("seguimiento", "¿Por dónde empezamos?"),
    p(e(hello)) +
      p(`Hace unos días recibiste el diagnóstico de ${c}. Tener la lista es el primer paso. El siguiente es decidir qué va primero, quién lo hace y cuándo.`) +
      p("En una reunión de 20 minutos:", "margin-bottom:8px;") +
      list(["Revisamos juntos el resultado.", "Aclaramos qué te pide la norma según tu tamaño y tu actividad.", `Vemos qué incluiría una propuesta para ${c}.`]) +
      button("Proponer un día y una hora", `mailto:${MAILBOX}?subject=${encodeURIComponent("Reunión sobre el diagnóstico de Workcare")}`) +
      link("Volver a ver mi resultado", url) +
      p("Si no es el momento, no hay problema. Este es el último mensaje que te enviamos sobre el diagnóstico, y tu resultado queda en el enlace.", "margin-bottom:0;"),
    `Recibes este correo porque pediste el diagnóstico de ${company}.`,
    true,
    [`Hace unos días recibiste el diagnóstico de ${company}. ¿Lo revisamos juntos en 20 minutos? Responde a este correo con un día y una hora.`, "", `Volver a ver mi resultado: ${url}`, "", "Este es el último mensaje que te enviamos sobre el diagnóstico."],
  );
}

/** Answers inside the 24-hour window: plain text, no approval from Meta. */
export const REPLIES = {
  primer_contacto: `Hola, gracias por escribir a Workcare, el servicio de Salud Digna para empresas 👋

Aquí puedes ver los servicios:
${SITE}

Y aquí, revisar gratis cómo está tu empresa hoy. Toma pocos minutos y te dice qué conviene atender primero:
${CHECK}

Si prefieres recibirlo por correo, escríbenos tu nombre, tu empresa y tu correo.`,
  permiso: `Gracias. Te enviamos la información a tu correo.

¿Nos autorizas a escribirte por correo y WhatsApp sobre los servicios de Workcare? Responde SÍ o NO. Puedes cambiar de opinión cuando quieras.`,
  precio: `Depende de cuántas personas trabajan, del nivel de riesgo de la actividad y de los lugares de trabajo.

El diagnóstico gratuito ya nos da esos datos y te sirve a ti también:
${CHECK}

Con eso preparamos una propuesta que separa la asesoría mensual de las evaluaciones médicas.`,
  inicio: `La fecha de inicio la acordamos en la propuesta, cuando estén completos los registros que pide la norma para este servicio.

Mientras tanto puedes hacer el diagnóstico, y nos reunimos para revisar el resultado:
${CHECK}`,
  si: "Gracias, quedó anotado. Si cambias de opinión, responde BAJA y no te escribimos más.",
  no: "Entendido. No te enviaremos información comercial. Si necesitas algo, escríbenos por aquí.",
  baja: "Listo. No te enviaremos más mensajes sobre nuestros servicios. Si necesitas algo, escríbenos por aquí.",
  reunion: "¡Gracias! Una persona del equipo te escribe por aquí para acordar el día y la hora.",
  ahora_no: "Entendido, no te escribimos más sobre esto. Tu resultado queda en el enlace.",
} as const;

const OUT = "Responde BAJA para no recibir más mensajes.";
const SAMPLE = "Empresa de Ejemplo";

/** The templates for Meta. `image` lives in /public/workcare. */
export const TEMPLATES: (Omit<TemplatePayload, "header_type" | "header_media_url"> & { image?: string })[] = [
  {
    name: "workcare_bienvenida",
    category: "Marketing",
    language: "es",
    image: "bienvenida.jpg",
    body_text: `Hola, {{1}} 👋 Gracias por tu interés en Workcare, el servicio de Salud Digna para empresas.

Trabajamos junto a tu Talento Humano para cuidar la salud y la seguridad de tu gente.

En nuestro sitio puedes ver los servicios y hacer un diagnóstico gratuito de tu empresa.`,
    footer_text: OUT,
    buttons: [
      { type: "URL", text: "Hacer el diagnóstico", url: CHECK },
      { type: "URL", text: "Ver los servicios", url: SITE },
    ],
    sample_values: { body: ["Ana"] },
  },
  {
    name: "workcare_diagnostico_invitacion",
    category: "Marketing",
    language: "es",
    image: "invitacion.jpg",
    body_text: `Hola, {{1}}. ¿Sabes qué trabajadores de {{2}} tienen su evaluación médica al día y qué documentos vencen pronto?

El diagnóstico gratuito de Workcare te ayuda a verlo. Respondes unas preguntas en pocos minutos y ves por dónde empezar.

El resultado es orientativo y no reemplaza una auditoría.`,
    footer_text: OUT,
    buttons: [{ type: "URL", text: "Empezar el diagnóstico", url: CHECK }],
    sample_values: { body: ["Ana", SAMPLE] },
  },
  {
    name: "workcare_diagnostico_resultado",
    category: "Utility",
    language: "es",
    body_text: `Hola, {{1}}. El diagnóstico que pediste para {{2}} está listo.

Ábrelo con el botón para ver el nivel de tu empresa y sus prioridades.

El resultado es orientativo y se basa en tus respuestas. El enlace es de tu empresa: compártelo solo con quien deba verlo.`,
    footer_text: "Workcare by Salud Digna",
    buttons: [{ type: "URL", text: "Ver el resultado", url: `${CHECK}?r={{1}}`, example: `${CHECK}?r=ejemplo` }],
    sample_values: { body: ["Ana", SAMPLE] },
  },
  {
    name: "workcare_diagnostico_seguimiento",
    category: "Marketing",
    language: "es",
    image: "seguimiento.jpg",
    body_text: `Hola, {{1}}. ¿Pudiste ver el resultado del diagnóstico de {{2}}?

Si te sirve, lo revisamos juntos en 20 minutos, en tu oficina o por videollamada, y vemos por dónde empezar.

Si no es el momento, no te escribimos más sobre esto.`,
    footer_text: OUT,
    buttons: [
      { type: "QUICK_REPLY", text: "Quiero una reunión" },
      { type: "QUICK_REPLY", text: "Ahora no" },
      { type: "URL", text: "Ver mi resultado", url: `${CHECK}?r={{1}}`, example: `${CHECK}?r=ejemplo` },
    ],
    sample_values: { body: ["Ana", SAMPLE] },
  },
];
