import crypto from "node:crypto";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { ISSUER, winAnsi, wrap } from "@/lib/cotizaciones/pdf";
import type { SignatureBox, SignatureBoxes } from "./pdf";
import { CONSENT, METHOD_LABEL, ecuadorTime, type SignatureMethod } from "./firma-model";

const INK = rgb(0.11, 0.11, 0.12);
const MUTED = rgb(0.4, 0.4, 0.44);
const PURPLE = rgb(0x65 / 255, 0x16 / 255, 0xf7 / 255);
const A4: [number, number] = [595.28, 841.89];
const M = 56;

export const sha256Hex = (b: Uint8Array) => crypto.createHash("sha256").update(b).digest("hex");

export class PdfInputError extends Error {}

/** Checks a contract uploaded as PDF. Returns its page count. */
export async function inspectUploadedPdf(pdf: Buffer): Promise<number> {
  if (pdf.subarray(0, 1024).indexOf("%PDF-") < 0) throw new PdfInputError("El archivo no es un PDF.");
  if (pdf.includes("/ByteRange")) {
    throw new PdfInputError("Este PDF ya tiene una firma electrónica, y agregar otras la dañaría. Sube el contrato sin firmar.");
  }
  try {
    return (await PDFDocument.load(pdf)).getPageCount();
  } catch {
    throw new PdfInputError("No se pudo leer el PDF. Si está protegido con clave, guárdalo sin protección y vuelve a subirlo.");
  }
}

/** Adds a page with both signature spaces: for uploaded contracts, and templates without {{FIRMAS}}. */
export async function addSignaturePage(
  pdf: Uint8Array,
  who: { number: string; client: string; clientRep: string; clientTitle: string; issuer: string; issuerTitle: string },
): Promise<{ pdf: Uint8Array; boxes: SignatureBoxes }> {
  const doc = await PDFDocument.load(pdf);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const index = doc.getPageCount();
  const page = doc.addPage(A4);
  const text = (s: string, x: number, y: number, f = font, size = 9.5, color = INK) =>
    page.drawText(winAnsi(s), { x, y, size, font: f, color });
  text(`Firmas del contrato ${who.number}`, M, 760, bold, 13, PURPLE);
  let y = 738;
  for (const l of wrap(`Las partes firman el contrato que consta en ${index === 1 ? "la página anterior" : `las ${index} páginas anteriores`}.`, font, 9.5, A4[0] - M * 2)) {
    text(l, M, y);
    y -= 13;
  }
  const half = (A4[0] - M * 2 - 30) / 2;
  const line = 620;
  const col = (x: number, head: string, party: string, name: string, role: string) => {
    page.drawLine({ start: { x, y: line }, end: { x: x + half, y: line }, thickness: 0.6, color: INK });
    let yy = line - 13;
    text(head, x, yy, bold, 8.5);
    for (const l of [...wrap(`p. ${party}`, font, 8.5, half), ...(name ? wrap(name, font, 8.5, half) : []), ...(role ? wrap(role, font, 8.5, half) : [])]) {
      yy -= 12;
      text(l, x, yy, font, 8.5);
    }
  };
  col(M, "Por el cliente", who.client, who.clientRep, who.clientTitle);
  col(M + half + 30, "Por EBIA", ISSUER.name, who.issuer, who.issuerTitle);
  const box = (x: number): SignatureBox => ({ page: index, x, y: line + 3, width: half, height: 56 });
  return { pdf: await doc.save(), boxes: { client: box(M), issuer: box(M + half + 30) } };
}

/** Cuts text to one line of the given width. */
function fit(s: string, font: PDFFont, size: number, width: number): string {
  let t = winAnsi(s).replace(/\n/g, " ");
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}

export interface Stamp {
  method: SignatureMethod;
  name: string;
  when: Date;
  /** PNG of the drawn signature. */
  image?: Buffer | null;
}

async function drawStamp(doc: PDFDocument, box: SignatureBox, s: Stamp) {
  const page: PDFPage = doc.getPage(box.page);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const size = 6.5;
  if (s.image) {
    const img = await doc.embedPng(s.image);
    const h = box.height - 10;
    const k = Math.min(box.width / img.width, h / img.height);
    page.drawImage(img, { x: box.x, y: box.y + 9, width: img.width * k, height: img.height * k });
    page.drawText(fit(`Firmado en pantalla por ${s.name}, ${ecuadorTime(s.when)}`, font, size, box.width), { x: box.x, y: box.y + 1, size, font, color: MUTED });
    return;
  }
  page.drawRectangle({ x: box.x, y: box.y + 4, width: 2, height: 36, color: PURPLE });
  const t = (v: string, y: number, f: PDFFont, z: number, color = INK) =>
    page.drawText(fit(v, f, z, box.width - 10), { x: box.x + 8, y: box.y + y, size: z, font: f, color });
  t("Firmado electrónicamente por:", 33, font, size, MUTED);
  t(s.name, 21, bold, 9);
  t(`${ecuadorTime(s.when)} (hora de Ecuador)`, 9, font, size, MUTED);
}

export async function stampSignature(pdf: Uint8Array, box: SignatureBox, stamp: Stamp): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf);
  await drawStamp(doc, box, stamp);
  return doc.save();
}

export interface Evidence {
  number: string;
  sentSha256: string;
  issuer: { name: string; method: SignatureMethod; when: Date };
  client: { party: string; name: string; idNumber: string; title: string; when: Date; ip: string; userAgent: string };
  sentTo: string | null;
  viewedAt: Date | null;
}

/** Client's drawn signature plus a last page recording how both parties signed. */
export async function stampClientAndEvidence(pdf: Uint8Array, box: SignatureBox, image: Buffer, e: Evidence): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf);
  await drawStamp(doc, box, { method: "dibujo", name: e.client.name, when: e.client.when, image });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage(A4);
  let y = 770;
  const W = A4[0] - M * 2;
  const put = (s: string, f = font, size = 9, color = INK, x = M, width = W) => {
    for (const l of wrap(s, f, size, width)) {
      page.drawText(winAnsi(l), { x, y, size, font: f, color });
      y -= size * 1.4;
    }
  };
  const row = (k: string, v: string) => {
    page.drawText(winAnsi(k), { x: M, y, size: 9, font, color: MUTED });
    // Long unbroken values (hashes, user agents) are split to fit.
    put(v.replace(/\S{64}/g, "$& "), font, 9, INK, M + 130, W - 130);
    y -= 3;
  };
  put(`Constancia de firma del contrato ${e.number}`, bold, 13, PURPLE);
  y -= 10;
  put(`Firma por ${ISSUER.name}`, bold, 10);
  y -= 2;
  row("Firmante", e.issuer.name);
  row("Tipo de firma", METHOD_LABEL[e.issuer.method]);
  row("Fecha y hora", `${ecuadorTime(e.issuer.when)} (hora de Ecuador)`);
  y -= 8;
  put(`Firma por ${e.client.party}`, bold, 10);
  y -= 2;
  row("Firmante", e.client.name);
  row("Cédula o pasaporte", e.client.idNumber);
  if (e.client.title) row("Cargo", e.client.title);
  row("Tipo de firma", METHOD_LABEL.dibujo);
  row("Fecha y hora", `${ecuadorTime(e.client.when)} (hora de Ecuador)`);
  row("Dirección IP", e.client.ip);
  row("Navegador", e.client.userAgent.slice(0, 250));
  row("Enlace enviado a", e.sentTo || "Entregado directamente por EBIA");
  if (e.viewedAt) row("Enlace abierto", `${ecuadorTime(e.viewedAt)} (hora de Ecuador)`);
  row("Aceptación", CONSENT);
  y -= 8;
  put("Documento presentado al cliente", bold, 10);
  y -= 2;
  row("Huella SHA-256", e.sentSha256);
  return doc.save();
}
