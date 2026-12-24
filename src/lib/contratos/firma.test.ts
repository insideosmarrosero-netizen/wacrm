import { writeFileSync } from "node:fs";
import forge from "node-forge";
import { PDFDocument } from "pdf-lib";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { encrypt } from "@/lib/whatsapp/encryption";
import { SignedPdfError, openSigner, signPdf, verifyClientSigned, type Signer } from "./cms";
import { FirmaError, downloadPdf, roundByToken, signForClient, signForIssuer, signatureImage, signingUrl, type SignatureRow } from "./firma";
import { inspectUploadedPdf } from "./firma-pdf";
import type { Contract } from "./model";

vi.setConfig({ testTimeout: 30_000 });

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

type Pair = { cert: forge.pki.Certificate; key: forge.pki.rsa.PrivateKey };
let caSerial = 1;
function issue(cn: string, by: Pair | null, o: { encryption?: boolean; expired?: boolean } = {}): Pair {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = `0${(caSerial++).toString(16)}`.slice(-2);
  const y = 365 * 86_400_000;
  cert.validity.notBefore = new Date(Date.now() - 2 * y);
  cert.validity.notAfter = new Date(Date.now() + (o.expired ? -y : y));
  const name = [{ name: "commonName", value: cn, valueTagClass: forge.asn1.Type.UTF8 as never }];
  cert.setSubject(name);
  cert.setIssuer(by ? by.cert.subject.attributes : name);
  cert.setExtensions([
    { name: "basicConstraints", cA: !by },
    by ? { name: "keyUsage", digitalSignature: !o.encryption, nonRepudiation: !o.encryption, keyEncipherment: !!o.encryption } : { name: "keyUsage", keyCertSign: true },
  ]);
  cert.sign(by?.key ?? keys.privateKey, forge.md.sha256.create());
  return { cert, key: keys.privateKey };
}
const p12Of = (p: Pair, chain: forge.pki.Certificate[], password = "clave") =>
  Buffer.from(
    forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(p.key, [p.cert, ...chain], password, { algorithm: "3des" })).getBytes(),
    "binary",
  );

let ca: Pair;
let ebia: Pair;
let ebiaP12: Buffer;
let client: Signer;
beforeAll(() => {
  ca = issue("CA de Prueba", null);
  ebia = issue("OSMAR ROSERO PEÑA", ca);
  ebiaP12 = p12Of(ebia, [ca.cert]);
  const c = issue("CLIENTE DE PRUEBA", ca);
  client = { cert: c.cert, key: c.key, chain: [ca.cert], subject: "CLIENTE DE PRUEBA" };
});

/** Appends a signature as FirmaEC does: an incremental update after the original bytes. */
async function signLikeFirmaEc(sent: Buffer, by: Signer): Promise<Buffer> {
  const range = "/ByteRange [0 9999999999 9999999999 9999999999]";
  const size = 48_000;
  const head = Buffer.concat([
    sent,
    Buffer.from(`\n900 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached ${range} /Contents `),
  ]);
  const prev = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(sent.toString("latin1"))![1];
  const contents = `<${"0".repeat(size)}>`;
  const objAt = sent.length + 1;
  const mid = Buffer.from(" >>\nendobj\n");
  const xrefAt = head.length + contents.length + mid.length;
  const tail = Buffer.concat([
    mid,
    Buffer.from(
      `xref\n900 1\n${String(objAt).padStart(10, "0")} 00000 n \ntrailer\n<< /Size 901 /Prev ${prev} /Root ${/\/Root (\d+ \d+ R)/.exec(sent.toString("latin1"))![1]} >>\nstartxref\n${xrefAt}\n%%EOF\n`,
    ),
  ]);
  const out = Buffer.concat([head, Buffer.from(contents), tail]);
  const end = head.length + contents.length;
  const at = out.indexOf(range, sent.length);
  out.write(`/ByteRange [0 ${head.length} ${end} ${out.length - end}]`.padEnd(range.length, " "), at, "latin1");
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(Buffer.concat([out.subarray(0, head.length), out.subarray(end)]).toString("binary"));
  p7.addCertificate(by.cert);
  p7.addSigner({
    key: by.key,
    certificate: by.cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() as never },
    ],
  });
  p7.sign({ detached: true });
  const hex = Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), "binary").toString("hex");
  out.write(hex, head.length + 1, "latin1");
  return out;
}

const blank = async () => {
  const d = await PDFDocument.create();
  d.addPage().drawText("Contrato");
  return d.save();
};

/** Just enough of the Supabase client for the signing service. */
function fakeAdmin(tables: Record<string, Record<string, unknown>[]>, files: Map<string, Buffer>) {
  const from = (name: string) => {
    const rows = (tables[name] ??= []);
    const filters: ((r: Record<string, unknown>) => boolean)[] = [];
    let op: "select" | "update" = "select";
    let patch: Record<string, unknown> = {};
    const run = () => {
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "update") hit.forEach((r) => Object.assign(r, patch));
      return hit;
    };
    const q = {
      select: () => q,
      update: (p: Record<string, unknown>) => ((op = "update"), (patch = p), q),
      insert: (p: Record<string, unknown>) => {
        const row = { id: `sig-${rows.length + 1}`, status: "pendiente", viewed_at: null, sent_to: null, final_path: null, ...p };
        rows.push(row);
        filters.push((r) => r === row);
        return q;
      },
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
      gt: (k: string, v: string) => (filters.push((r) => String(r[k]) > v), q),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(ok),
    };
    return q;
  };
  const storage = {
    from: () => ({
      upload: async (p: string, b: Buffer) => (files.set(p, b), { error: null }),
      download: async (p: string) => (files.has(p) ? { data: new Blob([new Uint8Array(files.get(p)!)]), error: null } : { data: null, error: new Error("404") }),
      remove: async (ps: string[]) => (ps.forEach((p) => files.delete(p)), { error: null }),
    }),
  };
  return { from, storage } as unknown as SupabaseClient;
}

const contract = (over: Partial<Contract> = {}): Contract => ({
  id: "c1",
  number: "CTR-2026-0009",
  kind: "mantenimiento",
  status: "aprobado",
  quote_id: null,
  ops_account_id: null,
  contact_id: null,
  client_name: "Hospital de Prueba",
  client_ruc: "0190000000001",
  client_legal_rep: "María Peña",
  client_rep_title: "Directora",
  client_purpose: null,
  client_address: null,
  client_city: null,
  client_phone: null,
  client_email: null,
  client_attention: null,
  title: null,
  sign_place: "Cuenca",
  start_date: null,
  term_months: 12,
  currency: "USD",
  iva_rate: 15,
  subtotal: 700,
  installments: 1,
  payment_days: 30,
  copies: 2,
  equipment: [],
  body: "## Objeto\nTexto del contrato.\n{{FIRMAS}}",
  requires_approval: true,
  review_note: null,
  created_by: null,
  approved_by: null,
  approved_at: null,
  sent_at: null,
  signed_at: null,
  created_at: "",
  ...over,
});

async function setup(method: "certificado" | "dibujo", over: Partial<Contract> = {}) {
  const c = contract(over);
  const files = new Map<string, Buffer>();
  const tables: Record<string, Record<string, unknown>[]> = {
    ops_contracts: [c as unknown as Record<string, unknown>],
    fe_certificates: [{ account_id: "acc", p12_enc: encrypt(ebiaP12.toString("base64")), password_enc: encrypt("clave") }],
  };
  const admin = fakeAdmin(tables, files);
  if (c.external_pdf_path) files.set(c.external_pdf_path, Buffer.from(await blank()));
  const sign = () =>
    signForIssuer(admin, { contract: c, accountId: "acc", userId: "u", quoteNumber: null, name: "Osmar Rosero", title: "Presidente", method, image: signatureImage(PNG) });
  await sign();
  const row = () => tables.ops_contract_signatures.at(-1) as unknown as SignatureRow;
  const token = signingUrl("https://x", row()).split("/").pop()!;
  return { admin, files, tables, c, row, token, sign };
}
const meta = { ip: "203.0.113.7", userAgent: "Vitest", email: null };
const drawn = { method: "dibujo", image: signatureImage(PNG)!, name: "María Peña", idNumber: "0102030405", title: "Directora" } as const;

describe("certificate signature", () => {
  it("signs with the signing pair and keeps the holder's accents", async () => {
    const s = openSigner(ebiaP12, "clave");
    expect(s.subject).toBe("OSMAR ROSERO PEÑA");
    const pdf = await signPdf(await blank(), s, { reason: "Contrato", location: "Cuenca" });
    const [, , b, c, d] = /\/ByteRange \[(0) (\d+) (\d+) (\d+)\]/.exec(pdf.toString("latin1"))!;
    expect(Number(c) + Number(d)).toBe(pdf.length);
    expect(pdf[Number(b)]).toBe("<".charCodeAt(0));
    if (process.env.FIRMA_OUT) {
      writeFileSync(`${process.env.FIRMA_OUT}/ca.pem`, forge.pki.certificateToPem(ca.cert));
    }
  });

  it("rejects a wrong password and an expired or encryption-only certificate", () => {
    expect(() => openSigner(ebiaP12, "otra")).toThrow(/No se pudo abrir/);
    expect(() => openSigner(p12Of(issue("X", ca, { expired: true }), []), "clave")).toThrow(/caducada/);
    expect(() => openSigner(p12Of(issue("X", ca, { encryption: true }), []), "clave")).toThrow(/utilizable/);
  });
});

describe("client signs on screen", () => {
  for (const method of ["certificado", "dibujo"] as const) {
    it(`closes the round when EBIA signed with ${method}`, async () => {
      const t = await setup(method);
      expect(t.row().client_box.page).toBe(0);
      const round = (await roundByToken(t.admin, t.token))!;
      const { final } = await signForClient(t.admin, round, drawn, meta);
      expect(t.c.status).toBe("firmado");
      expect(t.row()).toMatchObject({ status: "completada", client_name: "María Peña" });
      expect((await PDFDocument.load(final)).getPageCount()).toBe(2); // contract + evidence
      expect(final.includes("/ByteRange")).toBe(method === "certificado");
      if (process.env.FIRMA_OUT) {
        writeFileSync(`${process.env.FIRMA_OUT}/${method}-ebia.pdf`, t.files.get(t.row().sent_path)!);
        writeFileSync(`${process.env.FIRMA_OUT}/${method}-final.pdf`, final);
      }
      // A second signature through the same link is refused and leaves no file behind.
      const n = t.files.size;
      await expect(signForClient(t.admin, round, drawn, meta)).rejects.toThrow(FirmaError);
      expect(t.files.size).toBe(n);
    });
  }

  it("adds a signature page to an uploaded PDF", async () => {
    const t = await setup("certificado", { external_pdf_path: "acc/x/contrato.pdf" });
    expect(t.row().client_box.page).toBe(1);
    const { final } = await signForClient(t.admin, (await roundByToken(t.admin, t.token))!, drawn, meta);
    expect((await PDFDocument.load(final)).getPageCount()).toBe(3);
    if (process.env.FIRMA_OUT) writeFileSync(`${process.env.FIRMA_OUT}/subido-final.pdf`, final);
  });

  it("voids the previous link when EBIA signs again, and expires", async () => {
    const t = await setup("dibujo");
    await t.sign();
    expect(await roundByToken(t.admin, t.token)).toBeNull();
    t.row().expires_at = new Date(Date.now() - 1000).toISOString();
    const round = (await roundByToken(t.admin, signingUrl("https://x", t.row()).split("/").pop()!))!;
    expect(round.expired).toBe(true);
    await expect(signForClient(t.admin, round, drawn, meta)).rejects.toThrow(FirmaError);
    expect(t.c.status).toBe("aprobado");
  });
});

describe("client signs with their own certificate", () => {
  it("accepts the sent file plus a signature, and stores it untouched", async () => {
    const t = await setup("certificado");
    const pdf = await signLikeFirmaEc(t.files.get(t.row().sent_path)!, client);
    const { final } = await signForClient(t.admin, (await roundByToken(t.admin, t.token))!, { method: "certificado", pdf }, meta);
    expect(final.equals(pdf)).toBe(true);
    expect(t.row()).toMatchObject({ client_name: "CLIENTE DE PRUEBA", client_cert_issuer: "CA de Prueba" });
    if (process.env.FIRMA_OUT) writeFileSync(`${process.env.FIRMA_OUT}/cliente-certificado.pdf`, pdf);
  });

  it("rejects unsigned, altered, foreign and self-signed files", async () => {
    const t = await setup("certificado");
    const sent = t.files.get(t.row().sent_path)!;
    const good = await signLikeFirmaEc(sent, client);
    await expect(verifyClientSigned(sent, sent)).rejects.toThrow(SignedPdfError);
    await expect(verifyClientSigned(sent, Buffer.concat([sent, Buffer.from("\n%nada\n")]))).rejects.toThrow(/no tiene tu firma/);
    await expect(verifyClientSigned(sent, Buffer.concat([good, Buffer.from("\n%más\n")]))).rejects.toThrow(/no cubre/);
    const altered = Buffer.from(good);
    altered[altered.indexOf("900 0 obj", sent.length)] = 0x38;
    await expect(verifyClientSigned(sent, altered)).rejects.toThrow(/cambió después/);
    await expect(verifyClientSigned(Buffer.from(await blank()), good)).rejects.toThrow(/no es el contrato/);
    const self = issue("FALSO", null);
    await expect(verifyClientSigned(sent, await signLikeFirmaEc(sent, { ...self, chain: [], subject: "FALSO" }))).rejects.toThrow(/entidad de certificación/);
  });
});

it("guards inputs: uploaded PDFs, signature images and storage paths", async () => {
  await expect(inspectUploadedPdf(Buffer.from("hola"))).rejects.toThrow(/no es un PDF/);
  await expect(inspectUploadedPdf(await signPdf(await blank(), openSigner(ebiaP12, "clave"), { reason: "", location: "" }))).rejects.toThrow(/ya tiene una firma/);
  expect(await inspectUploadedPdf(Buffer.from(await blank()))).toBe(1);
  expect(signatureImage("data:image/svg+xml;base64,AAAA")).toBeNull();
  await expect(downloadPdf(fakeAdmin({}, new Map()), "acc", "otra/x.pdf")).rejects.toThrow(/outside/);
});
