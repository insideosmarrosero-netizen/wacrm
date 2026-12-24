import crypto from "node:crypto";
import forge from "node-forge";
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from "pdf-lib";
import { CertError } from "@/lib/facturacion/cert";

/**
 * Electronic signature of a PDF with a certificate (.p12): a detached CMS
 * in a signature field, PAdES baseline B-B (ETSI.CAdES.detached with the
 * signing-certificate-v2 attribute). FirmaEC and Adobe Reader validate it.
 */

const { asn1, pki } = forge;
const { Class, Type } = asn1;
const OID = {
  data: "1.2.840.113549.1.7.1",
  signedData: "1.2.840.113549.1.7.2",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
  sha256: "2.16.840.1.101.3.4.2.1",
  rsa: "1.2.840.113549.1.1.1",
};

/** Room for the CMS, in bytes: a certificate chain fits well within it. */
const CMS_BYTES = 24_000;

const seq = (...v: forge.asn1.Asn1[]) => asn1.create(Class.UNIVERSAL, Type.SEQUENCE, true, v);
const set = (...v: forge.asn1.Asn1[]) => asn1.create(Class.UNIVERSAL, Type.SET, true, v);
const oid = (o: string) => asn1.create(Class.UNIVERSAL, Type.OID, false, asn1.oidToDer(o).getBytes());
const octets = (b: Buffer) => asn1.create(Class.UNIVERSAL, Type.OCTETSTRING, false, b.toString("binary"));
const int = (n: number) => asn1.create(Class.UNIVERSAL, Type.INTEGER, false, asn1.integerToDer(n).getBytes());
const nil = () => asn1.create(Class.UNIVERSAL, Type.NULL, false, "");
const der = (a: forge.asn1.Asn1) => Buffer.from(asn1.toDer(a).getBytes(), "binary");
const sha256 = (b: Uint8Array) => crypto.createHash("sha256").update(b).digest();

export interface Signer {
  cert: forge.pki.Certificate;
  key: forge.pki.rsa.PrivateKey;
  chain: forge.pki.Certificate[];
  /** Holder's name (CN). */
  subject: string;
}

const isCa = (c: forge.pki.Certificate) => !!(c.getExtension("basicConstraints") as { cA?: boolean } | null)?.cA;
const canSign = (c: forge.pki.Certificate) => {
  const ku = c.getExtension("keyUsage") as { digitalSignature?: boolean; nonRepudiation?: boolean } | null;
  return !ku || !!ku.digitalSignature || !!ku.nonRepudiation;
};
const cn = (attrs: { getField(n: string): { value?: unknown } | null }) => String(attrs.getField("CN")?.value ?? "").trim();

/** Forge returns UTF-8 names as binary strings; show them with their accents. */
function utf8(s: string): string {
  try {
    return forge.util.decodeUtf8(s);
  } catch {
    return s;
  }
}

/** Opens a .p12 and returns the pair meant for signing (some files also carry an encryption pair). */
export function openSigner(p12: Buffer, password: string, now = new Date()): Signer {
  let pfx: forge.pkcs12.Pkcs12Pfx;
  try {
    pfx = forge.pkcs12.pkcs12FromAsn1(asn1.fromDer(forge.util.createBuffer(p12.toString("binary"))), false, password);
  } catch {
    throw new CertError("No se pudo abrir la firma electrónica guardada. Vuelve a subirla en Facturación > Configuración.");
  }
  const bags = (t: string) => pfx.getBags({ bagType: t })[t] ?? [];
  const keys = [...bags(pki.oids.pkcs8ShroudedKeyBag), ...bags(pki.oids.keyBag)]
    .map((b) => b.key)
    .filter((k): k is forge.pki.rsa.PrivateKey => !!k && "n" in k);
  const certs = bags(pki.oids.certBag)
    .map((b) => b.cert)
    .filter((c): c is forge.pki.Certificate => !!c);
  const pairs = certs.flatMap((cert) => {
    const pub = cert.publicKey as forge.pki.rsa.PublicKey;
    const key = keys.find((k) => pub.n && k.n.equals(pub.n));
    return key ? [{ cert, key }] : [];
  });
  const usable = pairs.filter((p) => !isCa(p.cert) && canSign(p.cert));
  const valid = usable.find((p) => p.cert.validity.notBefore <= now && p.cert.validity.notAfter >= now);
  if (!valid) {
    throw new CertError(
      usable.length ? "La firma electrónica guardada está caducada. Sube la nueva en Facturación > Configuración." : "El archivo .p12 no contiene una firma utilizable.",
    );
  }
  return { ...valid, chain: certs.filter((c) => c !== valid.cert), subject: utf8(cn(valid.cert.subject)) || "Titular del certificado" };
}

function buildCms(digest: Buffer, s: Signer): Buffer {
  const certAsn1 = pki.certificateToAsn1(s.cert);
  const certDer = der(certAsn1);
  // Issuer and serial copied byte for byte from the certificate.
  const tbs = (certAsn1.value as forge.asn1.Asn1[])[0].value as forge.asn1.Asn1[];
  const base = tbs[0].tagClass === Class.CONTEXT_SPECIFIC ? 1 : 0;
  const [serial, issuer] = [tbs[base], tbs[base + 2]];
  const attr = (o: string, value: forge.asn1.Asn1) => seq(oid(o), set(value));
  // DER orders a SET OF by its encoding.
  const attrs = [
    attr(OID.contentType, oid(OID.data)),
    attr(OID.messageDigest, octets(digest)),
    attr(OID.signingCertificateV2, seq(seq(seq(octets(sha256(certDer)))))),
  ].sort((a, b) => Buffer.compare(der(a), der(b)));
  const signature = crypto.sign("sha256", der(set(...attrs)), pki.privateKeyToPem(s.key));
  const signerInfo = seq(
    int(1),
    seq(issuer, serial),
    seq(oid(OID.sha256), nil()),
    asn1.create(Class.CONTEXT_SPECIFIC, 0, true, attrs),
    seq(oid(OID.rsa), nil()),
    octets(signature),
  );
  return der(
    seq(
      oid(OID.signedData),
      asn1.create(Class.CONTEXT_SPECIFIC, 0, true, [
        seq(
          int(1),
          set(seq(oid(OID.sha256), nil())),
          seq(oid(OID.data)),
          asn1.create(Class.CONTEXT_SPECIFIC, 0, true, [certAsn1, ...s.chain.map((c) => pki.certificateToAsn1(c))]),
          set(signerInfo),
        ),
      ]),
    ),
  );
}

const pdfDate = (d: Date) => `D:${d.toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z`;

/** Signs the whole document with the certificate. The input must not carry other signatures. */
export async function signPdf(pdf: Uint8Array, s: Signer, info: { reason: string; location: string; now?: Date }): Promise<Buffer> {
  const doc = await PDFDocument.load(pdf);
  const { context } = doc;
  const slot = 9_999_999_999;
  const dict = context.obj({
    Type: "Sig",
    Filter: "Adobe.PPKLite",
    SubFilter: "ETSI.CAdES.detached",
    ByteRange: [0, slot, slot, slot],
    Contents: PDFHexString.of("0".repeat(CMS_BYTES * 2)),
    Name: PDFHexString.fromText(s.subject),
    Reason: PDFHexString.fromText(info.reason),
    Location: PDFHexString.fromText(info.location),
    M: PDFString.of(pdfDate(info.now ?? new Date())),
  });
  const page = doc.getPage(0);
  const widget = context.register(
    context.obj({
      Type: "Annot",
      Subtype: "Widget",
      FT: "Sig",
      Rect: [0, 0, 0, 0],
      V: context.register(dict),
      T: PDFString.of("FirmaEBIA"),
      F: 132, // print + locked
      P: page.ref,
    }),
  );
  page.node.addAnnot(widget);
  const form = doc.catalog.lookup(PDFName.of("AcroForm"));
  if (form && "set" in form) {
    const f = form as ReturnType<typeof context.obj> & { lookup(n: PDFName): unknown; set(n: PDFName, v: unknown): void };
    const fields = f.lookup(PDFName.of("Fields"));
    if (fields instanceof PDFArray) fields.push(widget);
    else f.set(PDFName.of("Fields"), context.obj([widget]));
    f.set(PDFName.of("SigFlags"), PDFNumber.of(3));
  } else {
    doc.catalog.set(PDFName.of("AcroForm"), context.register(context.obj({ SigFlags: 3, Fields: [widget] })));
  }

  const out = Buffer.from(await doc.save({ useObjectStreams: false }));
  const placeholder = "0".repeat(CMS_BYTES * 2);
  const contents = out.indexOf(`<${placeholder}>`);
  const range = new RegExp(`/ByteRange \\[ ?0 ${slot} ${slot} ${slot} ?\\]`).exec(out.toString("latin1"));
  if (contents < 0 || !range) throw new Error("signature placeholder not found");
  const end = contents + placeholder.length + 2;
  const text = `/ByteRange [0 ${contents} ${end} ${out.length - end}]`;
  out.write(text.padEnd(range[0].length, " "), range.index, "latin1");
  const digest = sha256(Buffer.concat([out.subarray(0, contents), out.subarray(end)]));
  const cms = buildCms(digest, s);
  if (cms.length > CMS_BYTES) throw new Error("CMS does not fit");
  out.write(cms.toString("hex"), contents + 1, "latin1");
  return out;
}

export class SignedPdfError extends Error {}

export interface ClientCertificate {
  subject: string;
  issuer: string;
}

const HASHES: Record<string, string> = {
  "1.3.14.3.2.26": "sha1",
  [OID.sha256]: "sha256",
  "2.16.840.1.101.3.4.2.2": "sha384",
  "2.16.840.1.101.3.4.2.3": "sha512",
};

/** Reads and checks one CMS: digest of the covered bytes, signature, dates. The issuing CA's chain is not checked. */
function checkCms(cms: Buffer, covered: Buffer, now: Date): ClientCertificate {
  const bad = (m: string) => new SignedPdfError(m);
  const kids = (a: forge.asn1.Asn1) => a.value as forge.asn1.Asn1[];
  const root = asn1.fromDer(forge.util.createBuffer(cms.toString("binary")), { parseAllBytes: false } as never);
  const sd = kids(kids(kids(root)[1])[0]);
  const certsNode = sd.find((n) => n.tagClass === Class.CONTEXT_SPECIFIC && n.type === 0);
  const signerInfo = kids(kids(sd[sd.length - 1])[0]);
  const [, sid, digestAlg, attrs, sigAlg, sig] = signerInfo;
  if (!certsNode || attrs.tagClass !== Class.CONTEXT_SPECIFIC) throw bad("La firma del PDF no tiene un formato reconocido.");
  const wantedSerial = sid.tagClass === Class.UNIVERSAL ? (kids(sid)[1].value as string) : null;
  const certs = kids(certsNode).map((c) => new crypto.X509Certificate(der(c)));
  const serialHex = wantedSerial && Buffer.from(wantedSerial, "binary").toString("hex").replace(/^0+/, "").toLowerCase();
  const cert = certs.find((c) => (serialHex ? c.serialNumber.toLowerCase().replace(/^0+/, "") === serialHex : !c.ca));
  if (!cert) throw bad("La firma del PDF no incluye el certificado del firmante.");
  const hash = HASHES[asn1.derToOid(kids(digestAlg)[0].value as string)];
  if (!hash) throw bad("La firma del PDF usa un algoritmo no admitido.");
  const md = kids(attrs).find((a) => asn1.derToOid(kids(a)[0].value as string) === OID.messageDigest);
  const digest = crypto.createHash(hash).update(covered).digest();
  if (!md || !Buffer.from(kids(kids(md)[1])[0].value as string, "binary").equals(digest)) {
    throw bad("La firma no corresponde al contenido del PDF: el archivo cambió después de firmarse.");
  }
  const sigOid = asn1.derToOid(kids(sigAlg)[0].value as string);
  const pss = sigOid === "1.2.840.113549.1.1.10";
  const signedAttrs = der(asn1.create(Class.UNIVERSAL, Type.SET, true, kids(attrs)));
  const ok = crypto.verify(
    hash,
    signedAttrs,
    pss ? { key: cert.publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: crypto.constants.RSA_PSS_SALTLEN_AUTO } : cert.publicKey,
    Buffer.from(sig.value as string, "binary"),
  );
  if (!ok) throw bad("La firma electrónica del PDF no es válida.");
  if (cert.subject === cert.issuer) throw bad("El certificado no fue emitido por una entidad de certificación.");
  if (new Date(cert.validTo) < now || new Date(cert.validFrom) > now) throw bad("El certificado con el que se firmó no está vigente.");
  const name = (dn: string) => /(?:^|\n)CN=([^\n]+)/.exec(dn)?.[1] ?? dn.replace(/\n/g, ", ");
  return { subject: name(cert.subject), issuer: name(cert.issuer) };
}

/** Per page: size and raw content bytes, plus how many annotations are not form fields. */
async function pagePrints(pdf: Buffer): Promise<string[]> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  return doc.getPages().map((p) => {
    const h = crypto.createHash("sha256");
    h.update(JSON.stringify(p.getSize()));
    const contents = p.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
    for (const s of streams) if (s && "getContents" in s) h.update((s as { getContents(): Uint8Array }).getContents());
    const annots = p.node.Annots()?.asArray() ?? [];
    const extra = annots.filter((a) => {
      const d = doc.context.lookup(a) as { get?(n: PDFName): unknown } | undefined;
      return d?.get?.(PDFName.of("Subtype")) !== PDFName.of("Widget");
    });
    return `${h.digest("hex")}:${extra.length}`;
  });
}

/**
 * Checks a PDF the client signed on their own computer (FirmaEC, Adobe):
 * it must be the exact file they were sent plus a signature that covers
 * all of it, with the pages untouched. Returns who signed.
 */
export async function verifyClientSigned(sent: Buffer, uploaded: Buffer, now = new Date()): Promise<ClientCertificate> {
  if (uploaded.length <= sent.length || !uploaded.subarray(0, sent.length).equals(sent)) {
    throw new SignedPdfError("Este archivo no es el contrato que te enviamos con tu firma añadida. Descárgalo desde esta página, fírmalo sin modificarlo y vuelve a subirlo.");
  }
  const tail = uploaded.subarray(sent.length).toString("latin1");
  const ranges = [...tail.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)].map((m) => m.slice(1).map(Number));
  if (!ranges.length) throw new SignedPdfError("El PDF no tiene tu firma electrónica. Fírmalo con FirmaEC y vuelve a subirlo.");
  const last = ranges.find(([a, b, c, d]) => a === 0 && b >= sent.length && c > b && c + d === uploaded.length);
  if (!last) throw new SignedPdfError("La firma no cubre todo el documento. Vuelve a firmar el contrato descargado de esta página.");
  const [, b, c] = last;
  const hex = uploaded.subarray(b, c).toString("latin1").trim();
  if (!/^<[0-9a-fA-F\s]+>$/.test(hex)) throw new SignedPdfError("La firma del PDF no tiene un formato reconocido.");
  let who: ClientCertificate;
  let prints: string[][];
  try {
    who = checkCms(
      Buffer.from(hex.slice(1, -1).replace(/\s/g, ""), "hex"),
      Buffer.concat([uploaded.subarray(0, b), uploaded.subarray(c)]),
      now,
    );
    prints = await Promise.all([pagePrints(sent), pagePrints(uploaded)]);
  } catch (err) {
    if (err instanceof SignedPdfError) throw err;
    console.error("[contratos/firma] verify", err);
    throw new SignedPdfError("No se pudo leer la firma del PDF. Fírmalo con FirmaEC y vuelve a subirlo.");
  }
  if (prints[0].join() !== prints[1].join()) {
    throw new SignedPdfError("El contenido del contrato fue modificado. Descárgalo de nuevo y fírmalo sin cambios.");
  }
  return who;
}
