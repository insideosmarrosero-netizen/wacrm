/**
 * ASTRA PACS e-mails for every stage of the sale, in the "Horizonte V3"
 * look of the demo confirmation (./email-template.ts): black card, ASTRA
 * logo, the horizon image, one kicker line, short copy, optional detail
 * box and one white button. Images are the same inline CID attachments
 * (./email-assets.ts).
 *
 * Copy only states what ASTRA's own landing (astra.ebiaus.com) states:
 * DICOM archive in ASTRA Cloud, browser viewer, controlled sharing, ASTRA
 * Voyager (software or dedicated device), roles, HTTPS, activity log and
 * backups.
 */

export type AstraEmailKind =
  | "primer_contacto"
  | "demo_recordatorio"
  | "post_demo"
  | "propuesta"
  | "implementacion"
  | "bienvenida";

export interface AstraEmailVars {
  nombre: string;
  institucion: string;
  /** Mailbox the client answers (Reply-To). */
  replyTo: string;
  /** Optional link for the main button (WhatsApp, Meet, portal…). */
  ctaUrl?: string | null;
  /** demo_recordatorio: "Miércoles 23 de diciembre", "10:30", Meet link. */
  fecha?: string;
  hora?: string;
  meetUrl?: string | null;
  /** propuesta: quote number and validity, if there is one. */
  cotizacion?: string | null;
  validaHasta?: string | null;
  /** bienvenida: ASTRA portal address. */
  portalUrl?: string | null;
}

export const ASTRA_EMAIL_LABEL: Record<AstraEmailKind, string> = {
  primer_contacto: "1 · Primer contacto",
  demo_recordatorio: "3 · Recordatorio de demo",
  post_demo: "4 · Después de la demo",
  propuesta: "5 · Propuesta",
  implementacion: "6 · Implementación",
  bienvenida: "7 · Bienvenida a ASTRA",
};

const esc = (s: string | null | undefined) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

interface Block {
  subject: string;
  preheader: string;
  kicker: string;
  paragraphs: string[]; // already-escaped HTML
  details?: { title: string; lines: string[] }; // escaped HTML lines
  steps?: { title: string; items: [string, string][] };
  cta?: { label: string; url: string } | null;
  note?: string;
  closing: string;
}

const P = 'style="margin:12px 0 0;font-size:15px;line-height:1.8;color:#d0d0d0;"';
const STRONG = 'style="color:#ffffff;"';

function render(b: Block): string {
  const paras = b.paragraphs.map((p, i) => `<p ${i === 0 ? P.replace("12px", "27px") : P}>${p}</p>`).join("\n");
  const details = b.details
    ? `<tr><td style="padding:20px 44px 0;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #474747;border-bottom:1px solid #474747;border-collapse:collapse;"><tr><td style="padding:26px 0;">
<p style="margin:0 0 14px;font-size:11px;font-weight:bold;letter-spacing:2px;color:#bdbdbd;">${b.details.title}</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="border-left:2px solid #b0b0b0;"><tr><td style="padding:2px 0 5px 15px;">
${b.details.lines.map((l, i) => (i === 0 ? `<p style="margin:0;color:#ffffff;font-size:20px;font-weight:500;line-height:1.5;">${l}</p>` : `<p style="margin:7px 0 0;color:#c4c4c4;font-size:14px;">${l}</p>`)).join("\n")}
</td></tr></table></td></tr></table></td></tr>`
    : "";
  const steps = b.steps
    ? `<tr><td style="padding:20px 44px 0;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #474747;border-bottom:1px solid #474747;border-collapse:collapse;"><tr><td style="padding:26px 0 14px;">
<p style="margin:0 0 16px;font-size:11px;font-weight:bold;letter-spacing:2px;color:#bdbdbd;">${b.steps.title}</p>
${b.steps.items
  .map(
    ([t, d], i) => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 14px;"><tr>
<td width="38" valign="top" style="font-size:12px;color:#8a8a8a;letter-spacing:1px;padding-top:3px;">${String(i + 1).padStart(2, "0")}</td>
<td valign="top"><p style="margin:0;color:#ffffff;font-size:15px;">${t}</p><p style="margin:4px 0 0;color:#bdbdbd;font-size:13px;line-height:1.6;">${d}</p></td></tr></table>`,
  )
  .join("\n")}
</td></tr></table></td></tr>`
    : "";
  const cta = b.cta
    ? `<tr><td align="center" style="padding:35px 44px 13px;"><table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#ffffff" style="border-radius:3px;"><a href="${esc(b.cta.url)}" style="display:inline-block;padding:16px 30px;background:#ffffff;color:#090909;font-size:14px;font-weight:bold;text-decoration:none;">${esc(b.cta.label)}</a></td></tr></table>
${b.note ? `<p style="margin:14px 0 0;color:#a8a8a8;font-size:11px;line-height:1.6;">${b.note}</p>` : ""}
</td></tr>`
    : b.note
      ? `<tr><td align="center" style="padding:28px 44px 0;"><p style="margin:0;color:#a8a8a8;font-size:12px;line-height:1.6;">${b.note}</p></td></tr>`
      : "";

  return `<!doctype html>
<html lang="es"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${esc(b.subject)}</title></head>
<body style="margin:0;padding:0;background:#050505;color:#ffffff;font-family:'Neue Montreal','Helvetica Neue',Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;color:#050505;">${esc(b.preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#050505;border-collapse:collapse;"><tr><td align="center" style="padding:32px 12px 46px;">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;border:1px solid #303030;border-collapse:collapse;background:#0b0b0b;">
<tr><td align="center" style="padding:40px 24px 34px;"><img src="cid:astra-logo" alt="ASTRA" width="178" style="display:block;width:178px;max-width:100%;height:auto;border:0;"/></td></tr>
<tr><td style="border-top:1px solid #454545;font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td align="center" style="padding:0;background:#050505;"><img src="cid:astra-meetings-hero" width="600" alt="Nave espacial frente a la atmósfera terrestre" style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;text-decoration:none;" /></td></tr>
<tr><td align="center" style="padding:31px 36px 35px;background:#0A0A0A;border-bottom:1px solid #454545;">
<h1 style="margin:0;font-size:31px;font-weight:400;letter-spacing:-.55px;line-height:1.28;color:#FFFFFF;">Explora nuevos horizontes con nosotros.</h1>
<p style="margin:12px 0 0;font-size:15px;line-height:1.6;color:#BDBDBD;">Y mira todo lo que falta por descubrir.</p>
</td></tr>
<tr><td style="padding:43px 44px 18px;">
<p style="margin:0 0 17px;font-size:11px;font-weight:bold;letter-spacing:2.3px;color:#a9a9a9;">${b.kicker}</p>
${paras}
</td></tr>
${details}
${steps}
${cta}
<tr><td style="padding:27px 44px 40px;">
<p style="margin:0;color:#c9c9c9;font-size:14px;line-height:1.8;">${b.closing}</p>
<p style="margin:29px 0 0;color:#ffffff;font-size:19px;line-height:1.5;text-align:center;">Descubre más allá de lo visible.</p>
<p style="margin:10px 0 0;color:#bfbfbf;font-size:14px;text-align:center;">Equipo ASTRA · EBIA</p>
</td></tr>
<tr><td style="border-top:1px solid #454545;padding:27px 25px 30px;text-align:center;">
<img src="cid:ebia-logo" alt="EBIA" width="65" style="display:block;margin:0 auto;width:65px;height:auto;border:0;"/>
<p style="margin:8px 0 0;color:#969696;font-size:11px;">ASTRA es un servicio de EBIA · <a style="color:#969696;text-decoration:none;" href="mailto:admin@ebiaus.com">admin@ebiaus.com</a></p>
</td></tr>
</table></td></tr></table></body></html>`;
}

function block(kind: AstraEmailKind, v: AstraEmailVars): Block {
  const nombre = esc(v.nombre) || "equipo";
  const inst = `<strong ${STRONG}>${esc(v.institucion)}</strong>`;
  const reply = esc(v.replyTo);
  const replyLine = `Si tienes cualquier duda, responde a este correo y te atendemos.`;
  switch (kind) {
    case "primer_contacto":
      return {
        subject: `ASTRA | Tu archivo de imágenes, listo para despegar — ${v.institucion}`,
        preheader: "Gracias por tu interés en ASTRA PACS. Agenda una demo de 30 minutos.",
        kicker: "ASTRA · PRIMER CONTACTO",
        paragraphs: [
          `Hola ${nombre},`,
          `Gracias por tu interés en ASTRA PACS para ${inst}. ASTRA guarda cada estudio de imagen en ASTRA Cloud y lo lleva a tu navegador, para que tu equipo lo consulte desde cualquier lugar, sin instalar programas en cada equipo.`,
          `Te proponemos una demostración virtual de 30 minutos por Google Meet. Veremos cómo se vería tu archivo de imágenes y cómo ASTRA Voyager se adapta a la infraestructura de tu centro.`,
        ],
        steps: {
          title: "LO QUE VERÁS EN LA DEMO",
          items: [
            ["Almacenamiento DICOM", "Los estudios de tus equipos, ordenados por paciente, fecha y modalidad."],
            ["Visor en el navegador", "Series, ventana y nivel, medición y comparación sin descargar nada."],
            ["Compartir con control", "Un enlace con permiso, vigencia y contraseña para colegas o pacientes."],
          ],
        },
        cta: v.ctaUrl ? { label: "Agendar mi demostración", url: v.ctaUrl } : null,
        note: v.ctaUrl ? "Te escribimos por WhatsApp para elegir el horario." : `Responde a ${reply} con el día y la hora que te queden mejor.`,
        closing: replyLine,
      };
    case "demo_recordatorio":
      return {
        subject: `ASTRA | Mañana despegamos: tu demo de ASTRA PACS — ${v.institucion}`,
        preheader: `Recordatorio: ${v.fecha ?? ""} a las ${v.hora ?? ""} (hora de Ecuador).`,
        kicker: "ASTRA · RECORDATORIO DE DEMOSTRACIÓN",
        paragraphs: [
          `Hola ${nombre},`,
          `Te recordamos la demostración virtual de ASTRA PACS para ${inst}. Si puedes, invita a quien lee o comparte los estudios en tu centro: es la mejor forma de ver si ASTRA encaja en su día a día.`,
        ],
        details: {
          title: "DETALLES DE NUESTRA CONEXIÓN",
          lines: [esc(v.fecha), `${esc(v.hora)} · Hora de Ecuador`, "Videoconferencia en Google Meet"],
        },
        cta: v.meetUrl ? { label: "Unirse a Google Meet", url: v.meetUrl } : null,
        note: "Te recomendamos conectarte unos minutos antes.",
        closing: "Si necesitas cambiar el horario, responde a este correo y coordinamos una nueva opción.",
      };
    case "post_demo":
      return {
        subject: `ASTRA | Gracias por explorar ASTRA PACS — ${v.institucion}`,
        preheader: "Resumen de la demo y siguientes pasos.",
        kicker: "ASTRA · DESPUÉS DE LA DEMOSTRACIÓN",
        paragraphs: [
          `Hola ${nombre},`,
          `Gracias por tu tiempo en la demostración de ASTRA PACS. Fue un gusto conocer cómo trabaja ${inst}.`,
          `El siguiente paso es preparar una propuesta a la medida de tu centro. Para eso confirmamos contigo los equipos de imagen que enviarán estudios, el volumen aproximado y si prefieres ASTRA Voyager como software en tu servidor o como equipo dedicado.`,
        ],
        steps: {
          title: "SIGUIENTES PASOS",
          items: [
            ["Datos de tu centro", "Equipos, modalidades y volumen aproximado de estudios."],
            ["Propuesta ASTRA", "Te enviamos la propuesta con el alcance y las condiciones."],
            ["Implementación", "Coordinamos la instalación de ASTRA Voyager y la capacitación."],
          ],
        },
        cta: v.ctaUrl ? { label: "Conversar por WhatsApp", url: v.ctaUrl } : null,
        closing: `Puedes responder a este correo con esos datos o con cualquier pregunta que haya quedado de la demo.`,
      };
    case "propuesta":
      return {
        subject: `ASTRA | Tu propuesta de ASTRA PACS — ${v.institucion}`,
        preheader: "Te compartimos la propuesta de ASTRA PACS para tu centro.",
        kicker: "ASTRA · PROPUESTA",
        paragraphs: [
          `Hola ${nombre},`,
          `Te compartimos la propuesta de ASTRA PACS para ${inst}, preparada con lo que conversamos en la demostración.`,
          `En el documento adjunto encontrarás el alcance, la modalidad de ASTRA Voyager recomendada para tu centro y las condiciones comerciales.`,
        ],
        details: v.cotizacion
          ? { title: "TU PROPUESTA", lines: [esc(v.cotizacion), ...(v.validaHasta ? [`Válida hasta el ${esc(v.validaHasta)}`] : [])] }
          : undefined,
        cta: v.ctaUrl ? { label: "Resolver dudas por WhatsApp", url: v.ctaUrl } : null,
        closing: "Si quieres revisarla en una llamada corta, responde a este correo y la agendamos.",
      };
    case "implementacion":
      return {
        subject: `ASTRA | Iniciamos tu implementación — ${v.institucion}`,
        preheader: "Comienza la misión: así será la puesta en marcha de ASTRA PACS.",
        kicker: "ASTRA · IMPLEMENTACIÓN",
        paragraphs: [
          `Hola ${nombre},`,
          `Gracias por confiar en ASTRA. Comenzamos la implementación de ASTRA PACS en ${inst}. Este es el plan de vuelo; te acompañamos en cada etapa.`,
        ],
        steps: {
          title: "PLAN DE IMPLEMENTACIÓN",
          items: [
            ["Reunión de inicio", "Confirmamos responsables, equipos de imagen y fechas."],
            ["Compatibilidad", "Revisamos tu infraestructura antes de instalar ASTRA Voyager."],
            ["Instalación de ASTRA Voyager", "Como software en tu servidor o como equipo dedicado conectado a tu red."],
            ["Usuarios y roles", "Creamos los accesos: cada usuario ve solo lo que le corresponde."],
            ["Capacitación", "Visor en el navegador, búsqueda de estudios y compartir con enlace."],
            ["Puesta en marcha", "Primeros estudios en ASTRA Cloud y acompañamiento de los primeros días."],
          ],
        },
        cta: v.ctaUrl ? { label: "Agendar la reunión de inicio", url: v.ctaUrl } : null,
        closing: "Para avanzar, responde a este correo con el nombre y contacto de la persona responsable de sistemas o de los equipos de imagen.",
      };
    case "bienvenida":
      return {
        subject: `ASTRA | Bienvenido a bordo, ${v.institucion}`,
        preheader: "ASTRA PACS ya está en marcha en tu centro.",
        kicker: "ASTRA · BIENVENIDA",
        paragraphs: [
          `Hola ${nombre},`,
          `Bienvenido a ASTRA. Desde hoy, los estudios de ${inst} llegan a ASTRA Cloud y tu equipo puede abrirlos en el navegador, desde el consultorio o a distancia.`,
          `Cada usuario recibe sus datos de acceso por separado. Por seguridad, nunca los enviamos en este correo.`,
        ],
        steps: {
          title: "PARA EMPEZAR",
          items: [
            ["Ingresa con tu usuario", "Abre ASTRA en tu navegador; no necesitas instalar programas."],
            ["Busca un estudio", "Por paciente, fecha o modalidad."],
            ["Compártelo con control", "Genera un enlace con permiso, vigencia y contraseña."],
          ],
        },
        cta: v.portalUrl ? { label: "Abrir ASTRA", url: v.portalUrl } : null,
        note: "Tus estudios viajan cifrados por HTTPS, cada acceso queda registrado y se conservan con respaldos periódicos.",
        closing: `Para soporte, responde a este correo o escríbenos a ${reply}. Estamos contigo en cada misión.`,
      };
  }
}

export function astraEmail(kind: AstraEmailKind, v: AstraEmailVars): { subject: string; html: string; text: string } {
  const b = block(kind, v);
  const html = render(b);
  const strip = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const text = [
    b.kicker.replace(/^ASTRA · /, "ASTRA | "),
    "",
    ...b.paragraphs.map(strip),
    ...(b.details ? ["", ...b.details.lines.map(strip)] : []),
    ...(b.steps ? ["", strip(b.steps.title), ...b.steps.items.map(([t, d], i) => `${i + 1}. ${strip(t)}: ${strip(d)}`)] : []),
    ...(b.cta ? ["", `${b.cta.label}: ${b.cta.url}`] : []),
    ...(b.note ? ["", strip(b.note)] : []),
    "",
    strip(b.closing),
    "",
    "Descubre más allá de lo visible.",
    "Equipo ASTRA · EBIA",
  ].join("\n");
  return { subject: b.subject.slice(0, 180), html, text };
}

export const ASTRA_EMAIL_KINDS = Object.keys(ASTRA_EMAIL_LABEL) as AstraEmailKind[];
