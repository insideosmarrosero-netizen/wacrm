import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { EBIA_LOGO_PNG_BASE64 } from "./logo-data";
import { equipmentText, isAstra, money, type Quote, type QuoteItem } from "./model";

/** Pictures and logo bytes loaded by the server before rendering. */
export interface QuoteAssets {
  /** Replacement logo (PNG or JPEG); the bundled official logo otherwise. */
  logo?: Uint8Array | null;
  /** Product pictures per quote item id, already in display order. */
  images?: Record<string, Uint8Array[]>;
}

const isPng = (b: Uint8Array) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/** Issuer block printed on every quote. */
export const ISSUER = {
  name: "Equipos Biomédicos del Austro S.A.S.",
  brand: "ebia",
  ruc: "0195110638001",
  city: "Cuenca, Ecuador",
  email: "sac@ebiaus.com",
  web: "www.ebiaus.com",
  phone: "+593 98 261 6775",
  slogan: "El Futuro nos acerca",
};

const PURPLE = rgb(0x65 / 255, 0x16 / 255, 0xf7 / 255);
const INK = rgb(0.11, 0.11, 0.12);
const MUTED = rgb(0.4, 0.4, 0.44);
const LINE = rgb(0.88, 0.88, 0.9);
const TINT = rgb(0.965, 0.955, 0.995);

const A4: [number, number] = [595.28, 841.89];
const M = 42; // page margin

/**
 * The standard PDF fonts only cover WinAnsi (Latin-1 plus a few signs).
 * Map common typographic characters and drop anything else, so a quote
 * with an emoji or a CJK name never fails to render.
 */
export function winAnsi(s: string | null | undefined): string {
  if (!s) return "";
  return s
    .replace(/[\u2018\u2019\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201F]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[\u00A0\u2007\u202F]/g, " ")
    .replace(/\t/g, "  ")
    .replace(/[^\n\x20-\x7E\u00A1-\u00FF€•]/g, "");
}

export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of winAnsi(text).split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push("");
      continue;
    }
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) <= width) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      // A single word wider than the column is cut into pieces.
      let piece = w;
      while (font.widthOfTextAtSize(piece, size) > width && piece.length > 1) {
        let cut = piece.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(piece.slice(0, cut), size) > width) cut--;
        out.push(piece.slice(0, cut));
        piece = piece.slice(cut);
      }
      line = piece;
    }
    out.push(line);
  }
  return out;
}

export function fmtDate(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

async function embedImage(doc: PDFDocument, bytes: Uint8Array): Promise<PDFImage | null> {
  try {
    if (isPng(bytes)) return await doc.embedPng(bytes);
    if (isJpeg(bytes)) return await doc.embedJpg(bytes);
  } catch {
    /* a damaged picture is skipped, never fails the quote */
  }
  return null;
}

export async function buildQuotePdf(quote: Quote, items: QuoteItem[], assets: QuoteAssets = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Cotización ${quote.number}`);
  doc.setAuthor(ISSUER.name);
  doc.setCreator("CRM EBIA");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const cur = quote.currency || "USD";
  const logo =
    (assets.logo && (await embedImage(doc, assets.logo))) ||
    (await doc.embedPng(Uint8Array.from(Buffer.from(EBIA_LOGO_PNG_BASE64, "base64"))));
  const pictures: Record<string, PDFImage[]> = {};
  for (const it of items) {
    if (it.show_images === false || isAstra(it.description, it.code)) continue;
    const list: PDFImage[] = [];
    for (const b of (assets.images?.[it.id] ?? []).slice(0, 3)) {
      const img = await embedImage(doc, b);
      if (img) list.push(img);
    }
    if (list.length) pictures[it.id] = list;
  }

  let page: PDFPage = doc.addPage(A4);
  let y = A4[1] - M;
  const W = A4[0] - 2 * M;

  const text = (s: string, x: number, yy: number, opts: { size?: number; f?: PDFFont; color?: typeof INK } = {}) =>
    page.drawText(winAnsi(s), { x, y: yy, size: opts.size ?? 9, font: opts.f ?? font, color: opts.color ?? INK });
  const right = (s: string, xr: number, yy: number, opts: { size?: number; f?: PDFFont; color?: typeof INK } = {}) => {
    const size = opts.size ?? 9;
    const w = (opts.f ?? font).widthOfTextAtSize(winAnsi(s), size);
    text(s, xr - w, yy, opts);
  };

  // ---- header ----
  const header = () => {
    page.drawRectangle({ x: 0, y: A4[1] - 6, width: A4[0], height: 6, color: PURPLE });
    const lh = 40;
    const lw = Math.min(170, (logo.width / logo.height) * lh);
    page.drawImage(logo, { x: M, y: y - lh + 2, width: lw, height: (lw / logo.width) * logo.height });
    text(ISSUER.slogan, M, y - lh - 10, { size: 8, color: PURPLE });
    const lines = [ISSUER.name, `RUC ${ISSUER.ruc}`, ISSUER.city, `${ISSUER.email} · ${ISSUER.phone}`, ISSUER.web];
    lines.forEach((l, i) => right(l, A4[0] - M, y - 6 - i * 11, { size: 8, f: i === 0 ? bold : font, color: i === 0 ? INK : MUTED }));
    y -= 72;
    page.drawLine({ start: { x: M, y }, end: { x: A4[0] - M, y }, thickness: 0.6, color: LINE });
    y -= 22;
  };
  header();

  const newPage = () => {
    page = doc.addPage(A4);
    y = A4[1] - M;
    header();
  };
  const ensure = (h: number) => {
    if (y - h < M + 40) newPage();
  };

  // ---- title ----
  text("COTIZACIÓN", M, y, { size: 16, f: bold });
  right(quote.number, A4[0] - M, y, { size: 13, f: bold, color: PURPLE });
  y -= 16;
  right(`Fecha: ${fmtDate(quote.issue_date)}${quote.valid_until ? `   ·   Válida hasta: ${fmtDate(quote.valid_until)}` : ""}`, A4[0] - M, y, {
    size: 8.5,
    color: MUTED,
  });
  if (quote.title) {
    for (const l of wrap(quote.title, font, 10, W * 0.6)) {
      text(l, M, y, { size: 10, color: MUTED });
      y -= 13;
    }
  } else y -= 6;
  y -= 10;

  // ---- client ----
  const clientLines: [string, string][] = (
    [
      ["Cliente", quote.client_name],
      ["RUC / CI", quote.client_ruc],
      ["Atención", quote.attention],
      ["Correo", quote.client_email],
      ["Teléfono", quote.client_phone],
      ["Dirección", quote.client_address],
    ] as [string, string | null][]
  ).filter((x): x is [string, string] => !!x[1]);
  const boxH = 14 + clientLines.length * 13;
  page.drawRectangle({ x: M, y: y - boxH, width: W, height: boxH, color: TINT });
  let cy = y - 16;
  for (const [k, v] of clientLines) {
    text(k, M + 10, cy, { size: 8.5, f: bold, color: MUTED });
    text(wrap(v, font, 9, W - 110)[0] ?? "", M + 90, cy, { size: 9 });
    cy -= 13;
  }
  y -= boxH + 18;

  // ---- items ----
  const cols = { code: M, desc: M + 62, qty: M + W - 190, price: M + W - 130, disc: M + W - 70, total: M + W };
  const descW = cols.qty - cols.desc - 30;
  const tableHead = () => {
    page.drawRectangle({ x: M, y: y - 6, width: W, height: 18, color: PURPLE });
    const o = { size: 8, f: bold, color: rgb(1, 1, 1) };
    text("Código", cols.code + 4, y, o);
    text("Descripción", cols.desc, y, o);
    right("Cant.", cols.qty, y, o);
    right("P. unitario", cols.price, y, o);
    right("Desc.", cols.disc, y, o);
    right("Total", cols.total - 4, y, o);
    y -= 20;
  };
  tableHead();
  items.forEach((it, idx) => {
    const lines = wrap(it.description, font, 8.5, descW);
    const equip = equipmentText(it);
    const eqLines = equip ? wrap(equip, bold, 8, descW) : [];
    const h = (Math.max(1, lines.length) + eqLines.length) * 11 + 8;
    if (y - h < M + 40) {
      newPage();
      tableHead();
    }
    if (idx % 2 === 1) page.drawRectangle({ x: M, y: y - h + 9, width: W, height: h, color: rgb(0.985, 0.985, 0.99) });
    text(it.code ?? "", cols.code + 4, y, { size: 8, color: MUTED });
    lines.forEach((l, i) => text(l, cols.desc, y - i * 11, { size: 8.5 }));
    eqLines.forEach((l, i) => text(l, cols.desc, y - (lines.length + i) * 11, { size: 8, f: bold, color: PURPLE }));
    right(Number(it.quantity).toLocaleString("es-EC"), cols.qty, y, { size: 8.5 });
    right(money(it.unit_price, cur), cols.price, y, { size: 8.5 });
    right(Number(it.discount_pct) ? `${Number(it.discount_pct)}%` : "-", cols.disc, y, { size: 8.5, color: MUTED });
    right(money(it.line_total, cur), cols.total - 4, y, { size: 8.5, f: bold });
    y -= h;
    const pics = pictures[it.id];
    if (pics) {
      const ph = 96;
      const gap = 8;
      const maxW = (cols.total - cols.desc - gap * 2) / 3;
      if (y - ph - 8 < M + 40) {
        newPage();
        tableHead();
      }
      let x = cols.desc;
      for (const img of pics) {
        const scale = Math.min(maxW / img.width, ph / img.height);
        const w = img.width * scale;
        const hh = img.height * scale;
        page.drawRectangle({ x: x - 1, y: y - ph + 4, width: w + 2, height: ph, borderColor: LINE, borderWidth: 0.5 });
        page.drawImage(img, { x, y: y - ph + 4 + (ph - hh) / 2, width: w, height: hh });
        x += w + gap;
      }
      y -= ph + 8;
    }
  });
  page.drawLine({ start: { x: M, y: y + 4 }, end: { x: A4[0] - M, y: y + 4 }, thickness: 0.6, color: LINE });
  y -= 10;

  // ---- totals ----
  ensure(90);
  const tx = A4[0] - M - 200;
  const row = (label: string, value: string, strong = false) => {
    text(label, tx, y, { size: strong ? 10.5 : 9, f: strong ? bold : font, color: strong ? INK : MUTED });
    right(value, A4[0] - M - 4, y, { size: strong ? 10.5 : 9, f: strong ? bold : font, color: strong ? PURPLE : INK });
    y -= strong ? 18 : 14;
  };
  if (Number(quote.discount_total) > 0) {
    row("Subtotal", money(Number(quote.subtotal) + Number(quote.discount_total), cur));
    row("Descuento", `- ${money(quote.discount_total, cur)}`);
  }
  row(Number(quote.discount_total) > 0 ? "Subtotal neto" : "Subtotal", money(quote.subtotal, cur));
  row(`IVA ${Number(quote.iva_rate)}%`, money(quote.iva, cur));
  page.drawLine({ start: { x: tx, y: y + 10 }, end: { x: A4[0] - M, y: y + 10 }, thickness: 0.6, color: LINE });
  y -= 2;
  row("TOTAL", money(quote.total, cur), true);
  y -= 8;

  // ---- conditions ----
  const conditions: [string, string | null][] = [
    ["Validez de la oferta", quote.valid_until ? `Hasta el ${fmtDate(quote.valid_until)}` : null],
    ["Forma de pago", quote.payment_terms],
    ["Tiempo de entrega", quote.delivery_terms],
    ["Garantía", quote.warranty_terms],
    ["Plazos regulatorios", quote.show_import_note === false ? null : quote.import_note],
    ["Observaciones", quote.notes],
  ];
  const present = conditions.filter((c): c is [string, string] => !!c[1]?.trim());
  if (present.length) {
    ensure(40);
    text("Condiciones comerciales", M, y, { size: 10.5, f: bold });
    y -= 16;
    for (const [k, v] of present) {
      const lines = wrap(v, font, 8.5, W - 120);
      ensure(lines.length * 11 + 6);
      text(k, M, y, { size: 8.5, f: bold, color: MUTED });
      lines.forEach((l, i) => text(l, M + 120, y - i * 11, { size: 8.5 }));
      y -= lines.length * 11 + 6;
    }
  }

  // ---- footer on every page ----
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: M + 14 }, end: { x: A4[0] - M, y: M + 14 }, thickness: 0.5, color: LINE });
    const left = winAnsi(`${ISSUER.name} · ${ISSUER.web} · ${ISSUER.slogan}`);
    p.drawText(left, { x: M, y: M, size: 7.5, font, color: MUTED });
    const pg = `${quote.number} · Página ${i + 1} de ${pages.length}`;
    p.drawText(winAnsi(pg), { x: A4[0] - M - font.widthOfTextAtSize(winAnsi(pg), 7.5), y: M, size: 7.5, font, color: MUTED });
  });

  return doc.save();
}
