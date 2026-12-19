import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { fmtDate, winAnsi, wrap } from "@/lib/cotizaciones/pdf";
import { code128Bars } from "./code128";
import {
  FORMAS_PAGO,
  IVA_CODES,
  TIPOS_ID,
  invoiceNumber,
  invoiceTotals,
  lineBase,
  money,
  type Invoice,
  type InvoiceItem,
  type InvoiceSettings,
} from "./model";

const PURPLE = rgb(0x65 / 255, 0x16 / 255, 0xf7 / 255);
const INK = rgb(0.11, 0.11, 0.12);
const MUTED = rgb(0.4, 0.4, 0.44);
const LINE = rgb(0.8, 0.8, 0.84);

const A4: [number, number] = [595.28, 841.89];
const M = 36;

function fmtDateTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("es-EC", { timeZone: "America/Guayaquil", hour12: false });
}

/** RIDE (representación impresa) de una factura. Sin autorización lleva marca de agua. */
export async function buildRidePdf(inv: Invoice, items: InvoiceItem[], s: InvoiceSettings): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const numero = invoiceNumber(inv) ?? "BORRADOR";
  doc.setTitle(`Factura ${numero}`);
  doc.setAuthor(s.razon_social ?? "");
  doc.setCreator("CRM EBIA");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const authorized = inv.status === "autorizada" || inv.status === "anulada";
  const t = invoiceTotals(items);
  const W = A4[0] - 2 * M;

  let page: PDFPage = doc.addPage(A4);
  let y = A4[1] - M;
  type O = { size?: number; f?: PDFFont; color?: typeof INK };
  const text = (str: string, x: number, yy: number, o: O = {}) =>
    page.drawText(winAnsi(str), { x, y: yy, size: o.size ?? 8, font: o.f ?? font, color: o.color ?? INK });
  const right = (str: string, xr: number, yy: number, o: O = {}) => {
    const w = (o.f ?? font).widthOfTextAtSize(winAnsi(str), o.size ?? 8);
    text(str, xr - w, yy, o);
  };
  const box = (x: number, yTop: number, w: number, h: number) =>
    page.drawRectangle({ x, y: yTop - h, width: w, height: h, borderColor: LINE, borderWidth: 0.8, borderOpacity: 1 });

  // ---- emisor (izquierda) y datos tributarios (derecha) ----
  const colW = (W - 10) / 2;
  const leftLines: [string, string, boolean][] = [
    ["", s.razon_social ?? "", true],
    ["", s.nombre_comercial ?? "", false],
    ["Dirección matriz:", s.dir_matriz ?? "", false],
    ["Dirección sucursal:", s.dir_establecimiento && s.dir_establecimiento !== s.dir_matriz ? s.dir_establecimiento : "", false],
    ["Contribuyente especial Nro.:", s.contribuyente_especial ?? "", false],
    ["Obligado a llevar contabilidad:", s.obligado_contabilidad ? "SI" : "NO", false],
    ["Agente de retención Resolución Nro.:", s.agente_retencion ?? "", false],
    ["", s.contribuyente_rimpe ?? "", true],
    ["", [s.telefono, s.email].filter(Boolean).join(" · "), false],
  ];
  text((s.nombre_comercial || "ebia").toLowerCase(), M + 8, y - 30, { size: 28, f: bold, color: PURPLE });
  let ly = y - 52;
  for (const [k, v, strong] of leftLines) {
    if (!v) continue;
    const label = k ? `${k} ` : "";
    const lines = wrap(label + v, strong ? bold : font, 8, colW - 16);
    for (const l of lines) {
      text(l, M + 8, ly, { f: strong ? bold : font });
      ly -= 11;
    }
  }

  const rx = M + colW + 10;
  let ry = y - 16;
  const rLine = (label: string, value: string, o: O = {}) => {
    text(label, rx + 8, ry, { f: bold, size: o.size ?? 8 });
    if (value) text(value, rx + 8 + bold.widthOfTextAtSize(winAnsi(label), o.size ?? 8) + 4, ry, o);
    ry -= (o.size ?? 8) + 6;
  };
  rLine("R.U.C.:", s.ruc ?? "", { size: 10 });
  text("FACTURA", rx + 8, ry, { size: 13, f: bold });
  ry -= 18;
  rLine("No.", numero, { size: 10, f: bold });
  text("NÚMERO DE AUTORIZACIÓN", rx + 8, ry, { f: bold });
  ry -= 11;
  text(inv.numero_autorizacion ?? (authorized ? "" : "Pendiente"), rx + 8, ry, { size: 7.5 });
  ry -= 14;
  rLine("FECHA Y HORA DE AUTORIZACIÓN:", fmtDateTime(inv.fecha_autorizacion));
  rLine("AMBIENTE:", (inv.ambiente ?? s.ambiente) === 2 ? "PRODUCCIÓN" : "PRUEBAS");
  rLine("EMISIÓN:", "NORMAL");
  text("CLAVE DE ACCESO", rx + 8, ry, { f: bold });
  ry -= 6;
  if (inv.clave_acceso) {
    const { bars, modules } = code128Bars(inv.clave_acceso);
    const bw = colW - 16;
    const unit = bw / modules;
    const bh = 34;
    for (const [start, width] of bars) {
      page.drawRectangle({ x: rx + 8 + start * unit, y: ry - bh, width: width * unit, height: bh, color: INK });
    }
    ry -= bh + 10;
    text(inv.clave_acceso, rx + 8, ry, { size: 7.2 });
    ry -= 10;
  } else {
    ry -= 12;
    text("Se genera al emitir", rx + 8, ry, { color: MUTED });
    ry -= 10;
  }
  const headH = Math.max(y - ly, y - ry) + 6;
  box(M, y, colW, headH);
  box(rx, y, colW, headH);
  y -= headH + 8;

  // ---- comprador ----
  const tipo = TIPOS_ID.find((x) => x.code === inv.comprador_tipo_id)?.label ?? "";
  const buyerRows: [string, string, string, string][] = [
    ["Razón social / Nombres y apellidos:", inv.comprador_razon_social, `${tipo}:`, inv.comprador_id],
    ["Fecha de emisión:", fmtDate(inv.fecha_emision), "Guía de remisión:", ""],
    ["Dirección:", inv.comprador_direccion ?? "", "", ""],
  ];
  const by0 = y;
  y -= 13;
  for (const [k1, v1, k2, v2] of buyerRows) {
    text(k1, M + 8, y, { f: bold });
    const v1x = M + 8 + bold.widthOfTextAtSize(winAnsi(k1), 8) + 4;
    text(wrap(v1, font, 8, (k2 ? W * 0.62 : W - 20) - (v1x - M))[0] ?? "", v1x, y);
    if (k2) {
      text(k2, M + W * 0.66, y, { f: bold });
      text(v2, M + W * 0.66 + bold.widthOfTextAtSize(winAnsi(k2), 8) + 4, y);
    }
    y -= 12;
  }
  box(M, by0, W, by0 - y);
  y -= 10;

  // ---- detalle ----
  const cols = { code: M + 4, qty: M + 92, desc: M + 132, price: M + W - 150, disc: M + W - 82, total: M + W - 4 };
  const descW = cols.price - cols.desc - 54;
  const head = () => {
    page.drawRectangle({ x: M, y: y - 6, width: W, height: 17, color: PURPLE });
    const o = { size: 7.5, f: bold, color: rgb(1, 1, 1) };
    text("Cod. principal", cols.code, y, o);
    right("Cant.", cols.qty + 26, y, o);
    text("Descripción", cols.desc, y, o);
    right("Precio unitario", cols.price, y, o);
    right("Descuento", cols.disc, y, o);
    right("Precio total", cols.total, y, o);
    y -= 19;
  };
  const newPage = () => {
    page = doc.addPage(A4);
    y = A4[1] - M;
    text(`Factura ${numero} (continuación)`, M, y, { f: bold, size: 9 });
    y -= 20;
  };
  head();
  for (const it of items) {
    const lines = wrap(it.descripcion, font, 7.8, descW);
    const h = Math.max(1, lines.length) * 10 + 6;
    if (y - h < M + 30) {
      newPage();
      head();
    }
    text(it.codigo ?? "", cols.code, y, { size: 7.5, color: MUTED });
    right(String(Number(it.cantidad)), cols.qty + 26, y, { size: 7.8 });
    lines.forEach((l, i) => text(l, cols.desc, y - i * 10, { size: 7.8 }));
    right(Number(it.precio_unitario).toFixed(4).replace(/(\.\d\d)(\d*?)0+$/, "$1$2"), cols.price, y, { size: 7.8 });
    right(Number(it.descuento).toFixed(2), cols.disc, y, { size: 7.8 });
    right(lineBase(it).toFixed(2), cols.total, y, { size: 7.8 });
    y -= h;
    page.drawLine({ start: { x: M, y: y + 10 }, end: { x: M + W, y: y + 10 }, thickness: 0.4, color: LINE });
  }
  y -= 8;

  // ---- info adicional + forma de pago (izquierda), totales (derecha) ----
  const totalRows: [string, number][] = [];
  for (const c of IVA_CODES) {
    const g = t.groups.find((x) => x.code === c.code);
    const label =
      c.code === "6" ? "SUBTOTAL NO OBJETO DE IVA" : c.code === "7" ? "SUBTOTAL EXENTO DE IVA" : `SUBTOTAL ${c.rate}%`;
    if (g || c.code === "4" || c.code === "0") totalRows.push([label, g?.base ?? 0]);
  }
  totalRows.push(["SUBTOTAL SIN IMPUESTOS", t.subtotal], ["TOTAL DESCUENTO", t.descuento]);
  for (const g of t.groups.filter((x) => x.rate > 0)) totalRows.push([`IVA ${g.rate}%`, g.valor]);
  if (!t.groups.some((x) => x.rate > 0)) totalRows.push(["IVA 15%", 0]);
  totalRows.push(["VALOR TOTAL", t.total]);

  const blockH = totalRows.length * 13 + 8;
  if (y - Math.max(blockH, 120) < M + 20) newPage();
  const tw = 220;
  const tx = M + W - tw;
  const ty0 = y;
  for (const [k, v] of totalRows) {
    const strong = k === "VALOR TOTAL";
    text(k, tx + 6, y - 9, { f: strong ? bold : font, size: strong ? 8.5 : 7.8 });
    right(v.toFixed(2), M + W - 6, y - 9, { f: strong ? bold : font, size: strong ? 8.5 : 7.8 });
    page.drawLine({ start: { x: tx, y: y - 13 }, end: { x: M + W, y: y - 13 }, thickness: 0.4, color: LINE });
    y -= 13;
  }
  box(tx, ty0, tw, ty0 - y);

  // Left column
  const lw = W - tw - 10;
  let iy = ty0;
  const extras: [string, string | null][] = [
    ["Email", inv.comprador_email],
    ["Teléfono", inv.comprador_telefono],
    ["Observaciones", inv.observaciones],
  ];
  const shown = extras.filter((e): e is [string, string] => !!e[1]?.trim());
  if (shown.length) {
    const top = iy;
    iy -= 12;
    text("Información adicional", M + 6, iy, { f: bold });
    iy -= 12;
    for (const [k, v] of shown) {
      const lines = wrap(`${k}: ${v}`, font, 7.8, lw - 12);
      for (const l of lines.slice(0, 6)) {
        text(l, M + 6, iy, { size: 7.8 });
        iy -= 10;
      }
    }
    box(M, top, lw, top - iy);
    iy -= 8;
  }
  const fp = FORMAS_PAGO.find((f) => f.code === inv.forma_pago)?.label ?? inv.forma_pago;
  const ptop = iy;
  iy -= 12;
  text("Forma de pago", M + 6, iy, { f: bold });
  right("Valor", M + lw - 70, iy, { f: bold });
  right("Plazo", M + lw - 6, iy, { f: bold });
  iy -= 12;
  text(wrap(`${inv.forma_pago} - ${fp}`, font, 7.5, lw - 140)[0] ?? "", M + 6, iy, { size: 7.5 });
  right(money(t.total), M + lw - 70, iy, { size: 7.5 });
  right(inv.plazo_dias ? `${inv.plazo_dias} días` : "-", M + lw - 6, iy, { size: 7.5 });
  iy -= 8;
  box(M, ptop, lw, ptop - iy);

  // ---- marca de agua ----
  if (!authorized || inv.status === "anulada") {
    const mark = inv.status === "anulada" ? "ANULADA" : "SIN VALOR TRIBUTARIO";
    for (const p of doc.getPages()) {
      const size = 44;
      const w = bold.widthOfTextAtSize(mark, size);
      p.drawText(mark, {
        x: A4[0] / 2 - (w / 2) * Math.cos(Math.PI / 6),
        y: A4[1] / 2 - (w / 2) * Math.sin(Math.PI / 6),
        size,
        font: bold,
        color: rgb(0.85, 0.2, 0.2),
        opacity: 0.18,
        rotate: degrees(30),
      });
    }
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const label = winAnsi(`Factura ${numero} · Página ${i + 1} de ${pages.length}`);
    p.drawText(label, { x: A4[0] - M - font.widthOfTextAtSize(label, 7), y: M - 14, size: 7, font, color: MUTED });
  });

  return doc.save();
}
