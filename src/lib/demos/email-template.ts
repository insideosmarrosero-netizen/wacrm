/**
 * ASTRA Meetings brand e-mail ("demostración confirmada"), carried over
 * as-is from the Make scenario EBIA_AG_02C (V3). Images are inline CID
 * attachments (see ./email-assets.ts).
 */
export interface DemoEmailVars {
  nombre_cliente: string;
  institucion: string;
  fecha_visible: string;
  hora_visible: string;
  zona_horaria: string;
  meet_url: string;
  calendar_add_url: string;
}

const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function demoEmailHtml(v: DemoEmailVars): string {
  return `<!doctype html>
<html lang="es"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>ASTRA | Demostración confirmada</title></head>
<body style="margin:0;padding:0;background:#050505;color:#ffffff;font-family:'Neue Montreal','Helvetica Neue',Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;color:#050505;">Tu demostración virtual de ASTRA PACS: fecha, Meet y calendario.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#050505;border-collapse:collapse;"><tr><td align="center" style="padding:32px 12px 46px;">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;border:1px solid #303030;border-collapse:collapse;background:#0b0b0b;">
<tr><td align="center" style="padding:40px 24px 34px;"><img src="cid:astra-logo" alt="ASTRA" width="178" style="display:block;width:178px;max-width:100%;height:auto;border:0;"/></td></tr>
<tr><td style="border-top:1px solid #454545;font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td align="center" style="padding:0;background:#050505;"><img src="cid:astra-meetings-hero" width="600" alt="Nave espacial frente a la atmósfera terrestre iluminada en tonos azules y anaranjados" style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;text-decoration:none;" /></td></tr>
<tr><td align="center" style="padding:31px 36px 35px;background:#0A0A0A;border-bottom:1px solid #454545;">
<h1 style="margin:0;font-family:'Neue Montreal','Helvetica Neue',Arial,sans-serif;font-size:31px;font-weight:400;letter-spacing:-.55px;line-height:1.28;color:#FFFFFF;">Explora nuevos horizontes con nosotros.</h1>
<p style="margin:12px 0 0;font-family:'Neue Montreal','Helvetica Neue',Arial,sans-serif;font-size:15px;line-height:1.6;color:#BDBDBD;">Y mira todo lo que falta por descubrir.</p>
</td></tr>
<tr><td style="padding:43px 44px 18px;">
<p style="margin:0 0 17px;font-size:11px;font-weight:bold;letter-spacing:2.3px;color:#a9a9a9;">ASTRA · DEMOSTRACIÓN CONFIRMADA</p>

<p style="margin:27px 0 0;font-size:15px;line-height:1.8;color:#d0d0d0;">Hola ${esc(v.nombre_cliente)},</p>
<p style="margin:12px 0 0;font-size:15px;line-height:1.8;color:#d0d0d0;">Nos alegra conectar con <strong style="color:#ffffff;">${esc(v.institucion)}</strong>. Tu demostración virtual de ASTRA PACS está programada. Conoceremos cómo organizar, visualizar y compartir estudios de imagen médica de forma más ágil.</p>
</td></tr>
<tr><td style="padding:20px 44px 0;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #474747;border-bottom:1px solid #474747;border-collapse:collapse;"><tr><td style="padding:26px 0;">
<p style="margin:0 0 14px;font-size:11px;font-weight:bold;letter-spacing:2px;color:#bdbdbd;">DETALLES DE NUESTRA CONEXIÓN</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="border-left:2px solid #b0b0b0;"><tr><td style="padding:2px 0 5px 15px;">
<p style="margin:0;color:#ffffff;font-size:20px;font-weight:500;line-height:1.5;">${esc(v.fecha_visible)}</p>
<p style="margin:7px 0 0;color:#d0d0d0;font-size:15px;line-height:1.5;">${esc(v.hora_visible)} · ${esc(v.zona_horaria)}</p>
<p style="margin:7px 0 0;color:#c4c4c4;font-size:14px;">Videoconferencia en Google Meet</p>
<p style="margin:7px 0 0;color:#c4c4c4;font-size:14px;">Anfitrión técnico: <strong style="color:#ffffff;">Osmar Rosero</strong></p>
<p style="margin:7px 0 0;color:#c4c4c4;font-size:14px;">Coordinación comercial: <strong style="color:#ffffff;">Deborah Casanova</strong></p>
</td></tr></table></td></tr></table></td></tr>
<tr><td align="center" style="padding:35px 44px 13px;"><table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#ffffff" style="border-radius:3px;"><a href="${esc(v.meet_url)}" style="display:inline-block;padding:16px 30px;background:#ffffff;color:#090909;font-size:14px;font-weight:bold;text-decoration:none;">Unirse a Google Meet</a></td></tr></table>
<p style="margin:20px 0 0;"><a href="${esc(v.calendar_add_url)}" style="font-size:13px;line-height:1.6;color:#ffffff;text-decoration:underline;">Agregar a Google Calendar</a></p>
<p style="margin:9px 0 0;color:#a8a8a8;font-size:11px;line-height:1.6;">Al abrir el enlace, podrás agregar esta reunión a tu calendario. No recibirás otra invitación por correo.</p>
</td></tr>
<tr><td style="padding:27px 44px 40px;">
<p style="margin:0;color:#c9c9c9;font-size:14px;line-height:1.8;">Te recomendamos conectarte unos minutos antes. Si necesitas cambiar el horario, responde a este correo y coordinaremos una nueva opción.</p>
<p style="margin:29px 0 0;color:#ffffff;font-size:19px;line-height:1.5;text-align:center;">Descubre más allá de lo visible.</p>
<p style="margin:10px 0 0;color:#bfbfbf;font-size:14px;text-align:center;">Equipo ASTRA · EBIA</p>
</td></tr>
<tr><td style="border-top:1px solid #454545;padding:27px 25px 30px;text-align:center;">
<img src="cid:ebia-logo" alt="EBIA" width="65" style="display:block;margin:0 auto;width:65px;height:auto;border:0;"/>
<p style="margin:8px 0 0;color:#969696;font-size:11px;">ASTRA es un servicio de EBIA · <a style="color:#969696;text-decoration:none;" href="mailto:admin@ebiaus.com">admin@ebiaus.com</a></p>
</td></tr>
</table></td></tr></table></body></html>`;
}
