import forge from "node-forge";
import { describe, expect, it } from "vitest";
import { signInvoiceXml } from "ec-sri-invoice-signer";
import { claveAcceso, mod11 } from "./clave";
import { PATTERNS, code128Values } from "./code128";
import { inspectP12 } from "./cert";
import {
  DEFAULT_SETTINGS,
  invoiceTotals,
  validCedula,
  validRuc,
  validateInvoice,
  type Invoice,
  type InvoiceItem,
} from "./model";
import { buildRidePdf } from "./ride";
import { parseAutorizacion, parseRecepcion } from "./sri";
import { buildFacturaXml, x } from "./xml";

const settings = { ...DEFAULT_SETTINGS, dir_matriz: "Av. Ordóñez Lasso & Calle 1, Cuenca" };

const invoice: Invoice = {
  id: "00000000-0000-0000-0000-000000000001",
  account_id: "00000000-0000-0000-0000-000000000002",
  status: "borrador",
  ambiente: null,
  estab: null,
  pto_emi: null,
  secuencial: null,
  clave_acceso: null,
  quote_id: null,
  contact_id: null,
  comprador_tipo_id: "04",
  comprador_id: "0190000000001",
  comprador_razon_social: "Clínica <Santa> Ana",
  comprador_direccion: "Cuenca",
  comprador_email: "compras@example.com",
  comprador_telefono: null,
  fecha_emision: "2026-12-19",
  forma_pago: "20",
  plazo_dias: 30,
  observaciones: "Pedido 123",
  subtotal: 0,
  descuento: 0,
  iva: 0,
  total: 0,
  xml_firmado: null,
  xml_autorizado: null,
  numero_autorizacion: null,
  fecha_autorizacion: null,
  sri_mensajes: null,
  emitting_at: null,
  sent_at: null,
  sent_to: null,
  created_by: null,
  emitted_by: null,
  created_at: "2026-12-19T00:00:00Z",
};

const items: InvoiceItem[] = [
  { id: "a", invoice_id: invoice.id, position: 0, codigo: "TUTOM", descripcion: "Tomógrafo veterinario", cantidad: 1, precio_unitario: 1000, descuento: 50, iva_codigo: "4" },
  { id: "b", invoice_id: invoice.id, position: 1, codigo: null, descripcion: "Medio de contraste", cantidad: 3, precio_unitario: 10.3333, descuento: 0, iva_codigo: "0" },
];

function selfSignedP12(password: string): Buffer {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  const attrs = [{ name: "commonName", value: "EBIA PRUEBA" }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([{ name: "keyUsage", digitalSignature: true, nonRepudiation: true }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: "3des" });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), "binary");
}

describe("clave de acceso", () => {
  it("mod11 follows the SRI rules", () => {
    expect(mod11("1")).toBe(9); // 1*2=2 → 11-2
    expect(mod11("0")).toBe(0); // 11 → 0
    expect(mod11("5")).toBe(1); // 5*2=10 → 11-10=1
  });
  it("builds 49 digits ending in a valid check digit", () => {
    const c = claveAcceso({
      fechaEmision: "2026-12-19",
      codDoc: "01",
      ruc: "0195110638001",
      ambiente: 1,
      estab: "001",
      ptoEmi: "001",
      secuencial: "000000123",
      codigoNumerico: "12345678",
    });
    expect(c).toHaveLength(49);
    expect(c.startsWith("19122026010195110638001100100100000012312345678")).toBe(true);
    expect(Number(c[48])).toBe(mod11(c.slice(0, 48)));
  });
});

describe("validaciones", () => {
  it("cédula and RUC", () => {
    expect(validCedula("1710034065")).toBe(true);
    expect(validCedula("1710034066")).toBe(false);
    expect(validRuc("1710034065001")).toBe(true);
    expect(validRuc("0195110638001")).toBe(true);
    expect(validRuc("0195110638000")).toBe(false);
  });
  it("flags missing issuer data and consumidor final over the limit", () => {
    const p = validateInvoice(
      { ...invoice, comprador_tipo_id: "07", comprador_id: "9999999999999" },
      items,
      { ...settings, dir_matriz: null },
    );
    expect(p).toContain("Configura la dirección de la matriz.");
    expect(p.some((m) => m.includes("consumidor final"))).toBe(true);
    expect(validateInvoice(invoice, items, settings)).toEqual([]);
  });
});

describe("totales", () => {
  it("groups IVA by rate and adds line values", () => {
    const t = invoiceTotals(items);
    expect(t.subtotal).toBe(981);
    expect(t.descuento).toBe(50);
    expect(t.iva).toBe(142.5);
    expect(t.total).toBe(1123.5);
    expect(t.groups.map((g) => g.code).sort()).toEqual(["0", "4"]);
  });
});

describe("XML y firma", () => {
  const clave = claveAcceso({ fechaEmision: "2026-12-19", codDoc: "01", ruc: "0195110638001", ambiente: 1, estab: "001", ptoEmi: "001", secuencial: "000000001" });
  const xml = buildFacturaXml({ settings, invoice, items, ambiente: 1, secuencial: "000000001", claveAcceso: clave });

  it("escapes text and keeps the SRI order", () => {
    expect(x("a & <b>\n c")).toBe("a &amp; &lt;b&gt; c");
    expect(xml).toContain("<razonSocialComprador>Clínica &lt;Santa&gt; Ana</razonSocialComprador>");
    expect(xml).toContain("<precioUnitario>10.3333</precioUnitario>");
    expect(xml).toContain("<importeTotal>1123.50</importeTotal>");
    expect(xml).toContain("<plazo>30</plazo><unidadTiempo>dias</unidadTiempo>");
    const order = ["<fechaEmision>", "<obligadoContabilidad>", "<tipoIdentificacionComprador>", "<totalSinImpuestos>", "<totalConImpuestos>", "<importeTotal>", "<pagos>"];
    const idx = order.map((t) => xml.indexOf(t));
    expect(idx.every((v, i) => v > 0 && (i === 0 || v > idx[i - 1]))).toBe(true);
  });

  it("signs with a .p12 (XAdES-BES)", () => {
    const p12 = selfSignedP12("clave123");
    expect(inspectP12(p12, "clave123").subject).toBe("EBIA PRUEBA");
    expect(() => inspectP12(p12, "mala")).toThrow();
    const signed = signInvoiceXml(xml, p12, { pkcs12Password: "clave123" });
    expect(signed).toContain("<ds:Signature");
    expect(signed).toContain("xades:SignedProperties");
    expect(signed.indexOf("<ds:Signature")).toBeLessThan(signed.indexOf("</factura>"));
  }, 30_000);
});

describe("respuestas del SRI", () => {
  it("parses a DEVUELTA with messages", () => {
    const r = parseRecepcion(`<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><ns2:validarComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.recepcion"><RespuestaRecepcionComprobante><estado>DEVUELTA</estado><comprobantes><comprobante><claveAcceso>123</claveAcceso><mensajes><mensaje><identificador>43</identificador><mensaje>CLAVE ACCESO REGISTRADA</mensaje><tipo>ERROR</tipo></mensaje></mensajes></comprobante></comprobantes></RespuestaRecepcionComprobante></ns2:validarComprobanteResponse></soap:Body></soap:Envelope>`);
    expect(r.estado).toBe("DEVUELTA");
    expect(r.mensajes).toEqual([{ identificador: "43", mensaje: "CLAVE ACCESO REGISTRADA", informacionAdicional: undefined, tipo: "ERROR" }]);
    expect(r.yaRegistrada).toBe(true);
  });

  it("parses an AUTORIZADO and keeps the 49-digit number as text", () => {
    const num = "1912202601019511063800110010010000000011234567811";
    const a = parseAutorizacion(`<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><ns2:autorizacionComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.autorizacion"><RespuestaAutorizacionComprobante><claveAccesoConsultada>${num}</claveAccesoConsultada><numeroComprobantes>1</numeroComprobantes><autorizaciones><autorizacion><estado>AUTORIZADO</estado><numeroAutorizacion>${num}</numeroAutorizacion><fechaAutorizacion>2026-12-19T10:00:00-05:00</fechaAutorizacion><ambiente>PRUEBAS</ambiente><comprobante><![CDATA[<?xml version="1.0" encoding="UTF-8"?><factura id="comprobante"></factura>]]></comprobante><mensajes/></autorizacion></autorizaciones></RespuestaAutorizacionComprobante></ns2:autorizacionComprobanteResponse></soap:Body></soap:Envelope>`);
    expect(a.estado).toBe("AUTORIZADO");
    expect(a.numeroAutorizacion).toBe(num);
    expect(a.xmlAutorizado).toContain("<![CDATA[<?xml");
  });

  it("treats an empty answer as still in process", () => {
    const a = parseAutorizacion(`<soap:Envelope xmlns:soap="x"><soap:Body><RespuestaAutorizacionComprobante><numeroComprobantes>0</numeroComprobantes><autorizaciones/></RespuestaAutorizacionComprobante></soap:Body></soap:Envelope>`);
    expect(a.estado).toBe("EN PROCESO");
  });
});

describe("RIDE", () => {
  it("Code 128 patterns are well formed", () => {
    expect(PATTERNS).toHaveLength(107);
    PATTERNS.forEach((p, i) => expect([...p].reduce((s, c) => s + Number(c), 0)).toBe(i === 106 ? 13 : 11));
    const v = code128Values("123");
    expect(v[0]).toBe(105);
    expect(v.slice(1, 4)).toEqual([12, 100, 19]);
  });
  it("renders a PDF", async () => {
    const pdf = await buildRidePdf({ ...invoice, status: "autorizada", estab: "001", pto_emi: "001", secuencial: "000000001", clave_acceso: "1912202601019511063800110010010000000011234567811", numero_autorizacion: "1912202601019511063800110010010000000011234567811", fecha_autorizacion: "2026-12-19T15:00:00Z" }, items, settings);
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
  });
});
