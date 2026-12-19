import { invoiceTotals, ivaRate, lineBase, lineIva, type Invoice, type InvoiceItem, type InvoiceSettings } from "./model";

/** Texto para el XML: una sola línea, recortado, con entidades escapadas. */
export function x(value: string | null | undefined, max = 300): string {
  const clean = (value ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
  return clean
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const n2 = (v: number) => Number(v).toFixed(2);
/** precioUnitario admite hasta 6 decimales en la versión 1.1.0; usamos los que haya (máx. 4). */
function nPrice(v: number): string {
  const s = Number(v).toFixed(4);
  return s.replace(/(\.\d\d)(\d*?)0+$/, "$1$2");
}

/** YYYY-MM-DD → dd/mm/aaaa */
export function sriDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

const tag = (name: string, value: string | null | undefined) =>
  value === null || value === undefined || value === "" ? "" : `<${name}>${value}</${name}>`;

export interface BuildArgs {
  settings: InvoiceSettings;
  invoice: Invoice;
  items: InvoiceItem[];
  ambiente: 1 | 2;
  secuencial: string;
  claveAcceso: string;
}

/** Factura versión 1.1.0 (ficha técnica de comprobantes electrónicos, esquema offline). */
export function buildFacturaXml({ settings: s, invoice: inv, items, ambiente, secuencial, claveAcceso }: BuildArgs): string {
  const t = invoiceTotals(items);

  const infoTributaria =
    "<infoTributaria>" +
    tag("ambiente", String(ambiente)) +
    tag("tipoEmision", "1") +
    tag("razonSocial", x(s.razon_social)) +
    tag("nombreComercial", x(s.nombre_comercial)) +
    tag("ruc", s.ruc ?? "") +
    tag("claveAcceso", claveAcceso) +
    tag("codDoc", "01") +
    tag("estab", s.estab) +
    tag("ptoEmi", s.pto_emi) +
    tag("secuencial", secuencial) +
    tag("dirMatriz", x(s.dir_matriz)) +
    tag("agenteRetencion", x(s.agente_retencion, 8)) +
    tag("contribuyenteRimpe", x(s.contribuyente_rimpe, 100)) +
    "</infoTributaria>";

  const totalConImpuestos =
    "<totalConImpuestos>" +
    t.groups
      .map(
        (g) =>
          "<totalImpuesto>" +
          tag("codigo", "2") +
          tag("codigoPorcentaje", g.code) +
          tag("baseImponible", n2(g.base)) +
          tag("valor", n2(g.valor)) +
          "</totalImpuesto>",
      )
      .join("") +
    "</totalConImpuestos>";

  const plazo = inv.plazo_dias && inv.plazo_dias > 0 ? inv.plazo_dias : null;
  const pagos =
    "<pagos><pago>" +
    tag("formaPago", inv.forma_pago) +
    tag("total", n2(t.total)) +
    (plazo ? tag("plazo", String(plazo)) + tag("unidadTiempo", "dias") : "") +
    "</pago></pagos>";

  const infoFactura =
    "<infoFactura>" +
    tag("fechaEmision", sriDate(inv.fecha_emision)) +
    tag("dirEstablecimiento", x(s.dir_establecimiento || s.dir_matriz)) +
    tag("contribuyenteEspecial", x(s.contribuyente_especial, 13)) +
    tag("obligadoContabilidad", s.obligado_contabilidad ? "SI" : "NO") +
    tag("tipoIdentificacionComprador", inv.comprador_tipo_id) +
    tag("razonSocialComprador", x(inv.comprador_razon_social)) +
    tag("identificacionComprador", x(inv.comprador_id, 20)) +
    tag("direccionComprador", x(inv.comprador_direccion)) +
    tag("totalSinImpuestos", n2(t.subtotal)) +
    tag("totalDescuento", n2(t.descuento)) +
    totalConImpuestos +
    tag("propina", "0.00") +
    tag("importeTotal", n2(t.total)) +
    tag("moneda", "DOLAR") +
    pagos +
    "</infoFactura>";

  const detalles =
    "<detalles>" +
    items
      .map((i, k) => {
        const base = lineBase(i);
        return (
          "<detalle>" +
          tag("codigoPrincipal", x(i.codigo || String(k + 1), 25)) +
          tag("descripcion", x(i.descripcion)) +
          tag("cantidad", n2(i.cantidad)) +
          tag("precioUnitario", nPrice(i.precio_unitario)) +
          tag("descuento", n2(i.descuento || 0)) +
          tag("precioTotalSinImpuesto", n2(base)) +
          "<impuestos><impuesto>" +
          tag("codigo", "2") +
          tag("codigoPorcentaje", i.iva_codigo) +
          tag("tarifa", String(ivaRate(i.iva_codigo))) +
          tag("baseImponible", n2(base)) +
          tag("valor", n2(lineIva(i))) +
          "</impuesto></impuestos>" +
          "</detalle>"
        );
      })
      .join("") +
    "</detalles>";

  const extras: [string, string | null | undefined][] = [
    ["Email", inv.comprador_email],
    ["Teléfono", inv.comprador_telefono],
    ["Observaciones", inv.observaciones],
  ];
  const campos = extras.filter(([, v]) => v && v.trim());
  const infoAdicional = campos.length
    ? "<infoAdicional>" +
      campos.map(([k, v]) => `<campoAdicional nombre="${x(k)}">${x(v)}</campoAdicional>`).join("") +
      "</infoAdicional>"
    : "";

  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<factura id="comprobante" version="1.1.0">' +
    infoTributaria +
    infoFactura +
    detalles +
    infoAdicional +
    "</factura>"
  );
}
