import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { EBIA_LOGO_PNG_BASE64 } from "@/lib/cotizaciones/logo-data";
import { ISSUER, winAnsi, wrap } from "@/lib/cotizaciones/pdf";
import { contractMoney, fillLine, placeholderValues, type Contract, type ContractContext } from "./model";

const PURPLE = rgb(0x65 / 255, 0x16 / 255, 0xf7 / 255);
const INK = rgb(0.11, 0.11, 0.12);
const MUTED = rgb(0.4, 0.4, 0.44);
const LINE = rgb(0.8, 0.8, 0.84);
const TINT = rgb(0.965, 0.955, 0.995);
const A4: [number, number] = [595.28, 841.89];
const M = 56;
const W = A4[0] - M * 2;
const SIZE = 9.5;
const LH = 13;

/**
 * Renders a contract: `body` holds the clauses as plain text, where
 * "## " / "### " start a heading, "- " a bullet, "| a | b |" a table row,
 * a line made only of **bold** text a bold paragraph, and the lines
 * {{TABLA_EQUIPOS}} and {{FIRMAS}} the generated equipment table and the
 * signature block. {{fields}} are filled from the contract.
 */
export interface ContractSigner {
  name: string | null;
  title: string | null;
}

/** Where a signature goes: page index and rectangle in PDF points. */
export interface SignatureBox {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SignatureBoxes {
  client: SignatureBox;
  issuer: SignatureBox;
}

/** `onSignatures` receives the space above each signature line; asking for it makes that space taller. */
export async function buildContractPdf(
  c: Contract,
  ctx: ContractContext = {},
  signer: ContractSigner = { name: null, title: null },
  onSignatures?: (boxes: SignatureBoxes) => void,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${c.number} · ${c.client_name || "Contrato"}`);
  doc.setAuthor(ISSUER.name);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = await doc.embedPng(Uint8Array.from(Buffer.from(EBIA_LOGO_PNG_BASE64, "base64"))).catch(() => null);
  const values = placeholderValues(c, ctx);
  const draft = c.status === "borrador" || c.status === "pendiente_aprobacion";

  let page!: PDFPage;
  let y = 0;
  const pages: PDFPage[] = [];
  const newPage = () => {
    page = doc.addPage(A4);
    pages.push(page);
    y = A4[1] - M;
    if (logo) {
      const h = 22;
      const w = (logo.width / logo.height) * h;
      page.drawImage(logo, { x: M, y: y - h + 6, width: w, height: h });
    }
    page.drawText(winAnsi(c.number), { x: A4[0] - M - bold.widthOfTextAtSize(c.number, 9), y: y - 6, size: 9, font: bold, color: PURPLE });
    y -= 34;
    if (draft) {
      page.drawText("BORRADOR", { x: 150, y: 380, size: 80, font: bold, color: rgb(0.93, 0.92, 0.97), rotate: degrees(35) });
    }
  };
  const ensure = (h: number) => {
    if (y - h < M + 20) newPage();
  };
  const text = (s: string, x: number, yy: number, o: { size?: number; f?: PDFFont; color?: ReturnType<typeof rgb> } = {}) =>
    page.drawText(winAnsi(s), { x, y: yy, size: o.size ?? SIZE, font: o.f ?? font, color: o.color ?? INK });
  const para = (s: string, o: { f?: PDFFont; size?: number; indent?: number; gap?: number; color?: ReturnType<typeof rgb> } = {}) => {
    const size = o.size ?? SIZE;
    const indent = o.indent ?? 0;
    const lines = wrap(s, o.f ?? font, size, W - indent);
    for (const l of lines) {
      ensure(LH);
      text(l, M + indent, y, { size, f: o.f, color: o.color });
      y -= LH * (size / SIZE);
    }
    y -= o.gap ?? 5;
  };

  /** Simple table: columns share the width by `weights`. */
  const table = (rows: string[][], weights: number[], o: { header?: boolean; align?: ("l" | "r")[] } = {}) => {
    const total = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => (W * w) / total);
    rows.forEach((row, ri) => {
      const isHead = o.header && ri === 0;
      const f = isHead ? bold : font;
      const size = 8.5;
      const cells = row.map((cell, i) => wrap(cell, f, size, widths[i] - 8));
      const h = Math.max(...cells.map((ls) => ls.length)) * 11 + 8;
      ensure(h);
      let x = M;
      if (isHead) page.drawRectangle({ x: M, y: y - h + 9, width: W, height: h, color: TINT });
      cells.forEach((ls, i) => {
        page.drawRectangle({ x, y: y - h + 9, width: widths[i], height: h, borderColor: LINE, borderWidth: 0.5 });
        ls.forEach((l, li) => {
          const right = o.align?.[i] === "r";
          const tx = right ? x + widths[i] - 4 - f.widthOfTextAtSize(winAnsi(l), size) : x + 4;
          text(l, tx, y - li * 11, { size, f });
        });
        x += widths[i];
      });
      y -= h;
    });
    y -= 8;
  };

  const equipmentTable = () => {
    const unitLabel = c.kind === "venta" ? "Cantidad" : "No. de visitas";
    const rows = [
      ["Denominación", "Marca", "Modelo", "Serie", unitLabel, "Valor (USD, más IVA)"],
      ...c.equipment.map((e) => [e.denomination, e.brand, e.model, e.serial, e.visits, contractMoney(e.value, c.currency)]),
      ["Total", "", "", "", "", contractMoney(c.subtotal, c.currency)],
    ];
    table(rows, [3, 1.6, 1.8, 1.6, 1.2, 1.8], { header: true, align: ["l", "l", "l", "l", "l", "r"] });
  };

  const signatures = () => {
    const room = onSignatures ? 66 : 40;
    ensure(room + 70);
    y -= room;
    const half = (W - 30) / 2;
    const box = (x: number): SignatureBox => ({ page: pages.length - 1, x, y: y + 3, width: half, height: room - 10 });
    onSignatures?.({ client: box(M), issuer: box(M + half + 30) });
    const col = (x: number, who: string, party: string, name: string, role: string) => {
      page.drawLine({ start: { x, y }, end: { x: x + half, y }, thickness: 0.6, color: INK });
      text(who, x, y - 13, { size: 8.5, f: bold });
      text(`p. ${party}`, x, y - 25, { size: 8.5 });
      text(name ? `f. ${name}` : "f.", x, y - 37, { size: 8.5 });
      if (role) text(role, x, y - 49, { size: 8.5, color: MUTED });
    };
    const sale = c.kind === "venta";
    col(M, sale ? "Por el Comprador" : "Por el Contratante", c.client_name || "", c.client_legal_rep || "", c.client_rep_title || "");
    col(M + half + 30, sale ? "Por la Vendedora" : "Por la Contratista", ISSUER.name, signer.name || "", signer.title || "");
    y -= 64;
  };

  newPage();
  let tableRows: string[][] = [];
  const flushTable = () => {
    if (!tableRows.length) return;
    const n = Math.max(...tableRows.map((r) => r.length));
    table(tableRows.map((r) => [...r, ...Array(n - r.length).fill("")]), Array(n).fill(1).map((_, i) => (n === 2 && i === 0 ? 0.8 : 1)), { header: true });
    tableRows = [];
  };

  for (const raw of (c.body || "").replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd();
    if (/^\s*\|/.test(line)) {
      const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((s) => fillLine(s.trim(), values));
      if (cells.every((s) => /^:?-{2,}:?$/.test(s))) continue; // markdown separator row
      tableRows.push(cells);
      continue;
    }
    flushTable();
    const t = line.trim();
    if (!t) {
      y -= 3;
      continue;
    }
    if (/^\{\{\s*TABLA_EQUIPOS\s*\}\}$/i.test(t)) {
      equipmentTable();
      continue;
    }
    if (/^\{\{\s*FIRMAS\s*\}\}$/i.test(t)) {
      signatures();
      continue;
    }
    const filled = fillLine(t, values);
    if (filled.startsWith("# ")) {
      ensure(40);
      para(filled.slice(2).toUpperCase(), { f: bold, size: 11, gap: 8, color: INK });
    } else if (filled.startsWith("## ")) {
      ensure(30);
      y -= 4;
      para(filled.slice(3), { f: bold, size: 10, gap: 4, color: PURPLE });
    } else if (filled.startsWith("### ")) {
      ensure(24);
      para(filled.slice(4), { f: bold, gap: 3 });
    } else if (/^[-•]\s+/.test(filled)) {
      const body = filled.replace(/^[-•]\s+/, "");
      ensure(LH);
      text("•", M + 6, y);
      para(body, { indent: 18, gap: 3 });
    } else if (/^\*\*[^*]+\*\*$/.test(filled)) {
      para(filled.slice(2, -2), { f: bold });
    } else {
      para(filled.replace(/\*\*/g, ""));
    }
  }
  flushTable();

  pages.forEach((p, i) => {
    const footer = `${ISSUER.name} · ${c.number} · Página ${i + 1} de ${pages.length}`;
    p.drawText(winAnsi(footer), { x: M, y: M - 20, size: 7.5, font, color: MUTED });
  });
  return doc.save();
}
