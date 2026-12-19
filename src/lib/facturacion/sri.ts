import { XMLParser } from "fast-xml-parser";
import type { SriMessage } from "./model";

/** Servicios web offline del SRI. 1 = pruebas, 2 = producción. */
const HOSTS: Record<1 | 2, string> = {
  1: "https://celcer.sri.gob.ec",
  2: "https://cel.sri.gob.ec",
};

const recepcionUrl = (a: 1 | 2) => `${HOSTS[a]}/comprobantes-electronicos-ws/RecepcionComprobantesOffline`;
const autorizacionUrl = (a: 1 | 2) => `${HOSTS[a]}/comprobantes-electronicos-ws/AutorizacionComprobantesOffline`;

const TIMEOUT_MS = 30_000;

async function soap(url: string, body: string): Promise<string> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: "" },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok && !text.includes("Envelope")) {
    throw new Error(`El SRI respondió HTTP ${res.status}.`);
  }
  return text;
}

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: true,
  // Keep every value as text: a 49-digit clave must never become a number.
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => name === "mensaje" || name === "autorizacion" || name === "comprobante",
});

type Node = Record<string, unknown>;
const asArray = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const str = (v: unknown): string | null => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);

/** Busca en profundidad el primer nodo con esa clave. */
function find(node: unknown, key: string): unknown {
  if (!node || typeof node !== "object") return undefined;
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = find(n, key);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  const obj = node as Node;
  if (key in obj) return obj[key];
  for (const v of Object.values(obj)) {
    const hit = find(v, key);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function toMessages(node: unknown): SriMessage[] {
  const out: SriMessage[] = [];
  for (const m of asArray(find(node, "mensaje") as Node | Node[] | undefined)) {
    if (!m || typeof m !== "object") continue;
    const inner = asArray((m as Node).mensaje as unknown);
    out.push({
      identificador: str((m as Node).identificador) ?? undefined,
      mensaje: str(inner[0]) ?? "",
      informacionAdicional: str((m as Node).informacionAdicional) ?? undefined,
      tipo: str((m as Node).tipo) ?? undefined,
    });
  }
  return out;
}

export interface RecepcionResult {
  estado: "RECIBIDA" | "DEVUELTA" | string;
  mensajes: SriMessage[];
  /** El SRI ya tiene esa clave (error 43): se consulta la autorización. */
  yaRegistrada: boolean;
}

export function parseRecepcion(xml: string): RecepcionResult {
  const doc = parser.parse(xml);
  const resp = find(doc, "RespuestaRecepcionComprobante") ?? doc;
  const estado = str(find(resp, "estado")) ?? "DESCONOCIDO";
  const mensajes = toMessages(find(resp, "comprobantes"));
  const yaRegistrada = mensajes.some((m) => m.identificador === "43" || /CLAVE ACCESO REGISTRADA/i.test(m.mensaje));
  return { estado, mensajes, yaRegistrada };
}

export async function enviarComprobante(ambiente: 1 | 2, signedXml: string): Promise<RecepcionResult> {
  const b64 = Buffer.from(signedXml, "utf8").toString("base64");
  const body =
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.recepcion">' +
    "<soapenv:Header/><soapenv:Body><ec:validarComprobante>" +
    `<xml>${b64}</xml>` +
    "</ec:validarComprobante></soapenv:Body></soapenv:Envelope>";
  return parseRecepcion(await soap(recepcionUrl(ambiente), body));
}

export interface AutorizacionResult {
  /** AUTORIZADO | NO AUTORIZADO | EN PROCESO (sin respuesta aún) */
  estado: string;
  numeroAutorizacion: string | null;
  fechaAutorizacion: string | null;
  mensajes: SriMessage[];
  /** XML de autorización listo para entregar al cliente. */
  xmlAutorizado: string | null;
}

export function parseAutorizacion(xml: string): AutorizacionResult {
  const doc = parser.parse(xml);
  const blocks = asArray(find(doc, "autorizacion") as Node | Node[] | undefined).filter(
    (b): b is Node => !!b && typeof b === "object",
  );
  if (!blocks.length) {
    return { estado: "EN PROCESO", numeroAutorizacion: null, fechaAutorizacion: null, mensajes: [], xmlAutorizado: null };
  }
  // If several attempts exist, an AUTORIZADO one wins.
  const block = blocks.find((b) => str(b.estado) === "AUTORIZADO") ?? blocks[0];
  const estado = str(block.estado) ?? "EN PROCESO";
  const numeroAutorizacion = str(block.numeroAutorizacion);
  const fechaAutorizacion = str(block.fechaAutorizacion);
  const ambiente = str(block.ambiente);
  const comprobante = str(asArray(block.comprobante as unknown)[0]);
  const xmlAutorizado =
    estado === "AUTORIZADO" && comprobante
      ? '<?xml version="1.0" encoding="UTF-8"?><autorizacion>' +
        `<estado>${estado}</estado>` +
        `<numeroAutorizacion>${numeroAutorizacion ?? ""}</numeroAutorizacion>` +
        `<fechaAutorizacion>${fechaAutorizacion ?? ""}</fechaAutorizacion>` +
        `<ambiente>${ambiente ?? ""}</ambiente>` +
        `<comprobante><![CDATA[${comprobante.replace(/]]>/g, "]]]]><![CDATA[>")}]]></comprobante>` +
        "</autorizacion>"
      : null;
  return { estado, numeroAutorizacion, fechaAutorizacion, mensajes: toMessages(block.mensajes), xmlAutorizado };
}

export async function consultarAutorizacion(ambiente: 1 | 2, clave: string): Promise<AutorizacionResult> {
  const body =
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ec="http://ec.gob.sri.ws.autorizacion">' +
    "<soapenv:Header/><soapenv:Body><ec:autorizacionComprobante>" +
    `<claveAccesoComprobante>${clave}</claveAccesoComprobante>` +
    "</ec:autorizacionComprobante></soapenv:Body></soapenv:Envelope>";
  return parseAutorizacion(await soap(autorizacionUrl(ambiente), body));
}
