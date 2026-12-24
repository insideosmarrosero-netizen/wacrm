import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCertificate } from "@/lib/facturacion/cert";
import { decrypt, encrypt } from "@/lib/whatsapp/encryption";
import { openSigner, signPdf, verifyClientSigned, type Signer } from "./cms";
import { sendContractMail } from "./firma-mail";
import { LINK_DAYS, type SignatureMethod, type SignatureStatus } from "./firma-model";
import { addSignaturePage, sha256Hex, stampClientAndEvidence, stampSignature } from "./firma-pdf";
import type { Contract } from "./model";
import { buildContractPdf, type SignatureBox, type SignatureBoxes } from "./pdf";

const BUCKET = "contratos";

/** Server-side row of ops_contract_signatures. */
export interface SignatureRow {
  id: string;
  account_id: string;
  contract_id: string;
  status: SignatureStatus;
  token_enc: string;
  expires_at: string;
  issuer_method: SignatureMethod;
  issuer_name: string;
  issuer_title: string | null;
  issuer_signed_at: string;
  base_path: string;
  sent_path: string;
  sent_sha256: string;
  client_box: SignatureBox;
  sent_to: string | null;
  viewed_at: string | null;
  client_name: string | null;
  client_signed_at: string | null;
  final_path: string | null;
}

export class FirmaError extends Error {
  constructor(
    message: string,
    public status = 409,
  ) {
    super(message);
  }
}

const hashToken = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export async function uploadPdf(admin: SupabaseClient, accountId: string, name: string, pdf: Uint8Array): Promise<string> {
  const path = `${accountId}/${crypto.randomUUID()}/${name}.pdf`;
  const { error } = await admin.storage.from(BUCKET).upload(path, Buffer.from(pdf), { contentType: "application/pdf" });
  if (error) throw error;
  return path;
}

export async function downloadPdf(admin: SupabaseClient, accountId: string, path: string): Promise<Buffer> {
  // The path of an uploaded contract is a column members can write on insert.
  if (!path.startsWith(`${accountId}/`) || path.includes("..")) throw new Error("path outside the account");
  const { data, error } = await admin.storage.from(BUCKET).download(path);
  if (error || !data) throw error ?? new Error("download");
  return Buffer.from(await data.arrayBuffer());
}

export const removePdfs = (admin: SupabaseClient, paths: string[]) => admin.storage.from(BUCKET).remove(paths);

/** PNG data URL from the signature pad → bytes. */
export function signatureImage(v: unknown): Buffer | null {
  if (typeof v !== "string" || v.length > 700_000) return null;
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]+=*)$/.exec(v);
  if (!m) return null;
  const b = Buffer.from(m[1], "base64");
  return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? b : null;
}

async function loadSigner(admin: SupabaseClient, accountId: string): Promise<Signer | null> {
  const c = await loadCertificate(admin, accountId);
  return c ? openSigner(c.p12, c.password) : null;
}

const seal = (pdf: Uint8Array, signer: Signer, number: string) =>
  signPdf(pdf, signer, { reason: `Contrato ${number}`, location: "Cuenca, Ecuador" });

/** Signs the contract for EBIA and opens a round with a new link for the client. */
export async function signForIssuer(
  admin: SupabaseClient,
  a: {
    contract: Contract;
    accountId: string;
    userId: string;
    quoteNumber: string | null;
    name: string;
    title: string | null;
    method: SignatureMethod;
    image: Buffer | null;
  },
): Promise<{ id: string }> {
  const { contract: c } = a;
  const signer = a.method === "certificado" ? await loadSigner(admin, a.accountId) : null;
  if (a.method === "certificado" && !signer) throw new FirmaError("Primero sube la firma electrónica (.p12) en Facturación > Configuración.");
  if (a.method === "dibujo" && !a.image) throw new FirmaError("Dibuja la firma antes de continuar.", 400);

  let pdf: Uint8Array;
  let boxes: SignatureBoxes | null = null;
  if (c.external_pdf_path) pdf = await downloadPdf(admin, a.accountId, c.external_pdf_path);
  else pdf = await buildContractPdf(c, { quoteNumber: a.quoteNumber }, { name: a.name, title: a.title }, (b) => (boxes = b));
  if (!boxes) {
    ({ pdf, boxes } = await addSignaturePage(pdf, {
      number: c.number,
      client: c.client_name,
      clientRep: c.client_legal_rep ?? "",
      clientTitle: c.client_rep_title ?? "",
      issuer: a.name,
      issuerTitle: a.title ?? "",
    }));
  }
  const now = new Date();
  const issuerName = signer?.subject ?? a.name;
  const base = await stampSignature(pdf, (boxes as SignatureBoxes).issuer, { method: a.method, name: issuerName, when: now, image: signer ? null : a.image });
  const sent = signer ? await seal(base, signer, c.number) : Buffer.from(base);

  const [basePath, sentPath] = await Promise.all([
    uploadPdf(admin, a.accountId, `${c.number}-base`, base),
    uploadPdf(admin, a.accountId, `${c.number}-firmado-ebia`, sent),
  ]);
  const token = crypto.randomBytes(32).toString("base64url");
  // Re-read: the contract may have gone back to draft while the PDF was built.
  const { data: fresh } = await admin.from("ops_contracts").select("status, updated_at").eq("id", c.id).maybeSingle();
  if (!fresh || !["aprobado", "enviado"].includes(fresh.status as string)) {
    await removePdfs(admin, [basePath, sentPath]);
    throw new FirmaError("El contrato cambió mientras se firmaba. Ábrelo de nuevo y revisa su estado.");
  }
  const { error: voidErr } = await admin.from("ops_contract_signatures").update({ status: "anulada" }).eq("contract_id", c.id).eq("status", "pendiente");
  if (voidErr) throw voidErr;
  const { data, error } = await admin
    .from("ops_contract_signatures")
    .insert({
      account_id: a.accountId,
      contract_id: c.id,
      token_hash: hashToken(token),
      token_enc: encrypt(token),
      expires_at: new Date(now.getTime() + LINK_DAYS * 86_400_000).toISOString(),
      issuer_method: a.method,
      issuer_name: issuerName,
      issuer_title: a.title,
      issuer_cert_subject: signer?.subject ?? null,
      issuer_signed_at: now.toISOString(),
      issuer_signed_by: a.userId,
      base_path: basePath,
      sent_path: sentPath,
      sent_sha256: sha256Hex(sent),
      client_box: (boxes as SignatureBoxes).client,
    })
    .select("id")
    .single();
  if (error || !data) {
    await removePdfs(admin, [basePath, sentPath]);
    throw error ?? new Error("insert");
  }
  return { id: data.id as string };
}

export const signingUrl = (base: string, row: Pick<SignatureRow, "token_enc">) => `${base}/firmar/${decrypt(row.token_enc)}`;

export interface PublicRound {
  row: SignatureRow;
  contract: Pick<
    Contract,
    "id" | "number" | "status" | "client_name" | "client_legal_rep" | "client_rep_title" | "client_ruc" | "title" | "created_by" | "contact_id"
  >;
  expired: boolean;
}

/** The round behind a client's link. Voided rounds do not exist for the client. */
export async function roundByToken(admin: SupabaseClient, token: string): Promise<PublicRound | null> {
  if (!TOKEN_RE.test(token)) return null;
  const { data: row, error } = await admin.from("ops_contract_signatures").select("*").eq("token_hash", hashToken(token)).maybeSingle();
  if (error) throw error;
  if (!row || row.status === "anulada") return null;
  const { data: contract, error: cErr } = await admin
    .from("ops_contracts")
    .select("id, number, status, client_name, client_legal_rep, client_rep_title, client_ruc, title, created_by, contact_id")
    .eq("id", row.contract_id)
    .maybeSingle();
  if (cErr) throw cErr;
  if (!contract) return null;
  const r = row as SignatureRow;
  return { row: r, contract: contract as PublicRound["contract"], expired: r.status === "pendiente" && new Date(r.expires_at) < new Date() };
}

export type ClientSignature =
  | { method: "dibujo"; image: Buffer; name: string; idNumber: string; title: string }
  | { method: "certificado"; pdf: Buffer };

/** Records the client's signature, closes the round and marks the contract signed. */
export async function signForClient(
  admin: SupabaseClient,
  round: PublicRound,
  sig: ClientSignature,
  meta: { ip: string; userAgent: string; email: string | null },
): Promise<{ final: Buffer; signerName: string }> {
  const { row, contract } = round;
  const now = new Date();
  let final: Buffer;
  let who: Record<string, string | null>;
  if (sig.method === "certificado") {
    const cert = await verifyClientSigned(await downloadPdf(admin, row.account_id, row.sent_path), sig.pdf, now);
    final = sig.pdf;
    who = { client_name: cert.subject, client_cert_issuer: cert.issuer };
  } else {
    const base = await downloadPdf(admin, row.account_id, row.base_path);
    const stamped = await stampClientAndEvidence(base, row.client_box, sig.image, {
      number: contract.number,
      sentSha256: row.sent_sha256,
      issuer: { name: row.issuer_name, method: row.issuer_method, when: new Date(row.issuer_signed_at) },
      client: { party: contract.client_name, name: sig.name, idNumber: sig.idNumber, title: sig.title, when: now, ip: meta.ip, userAgent: meta.userAgent },
      sentTo: row.sent_to,
      viewedAt: row.viewed_at ? new Date(row.viewed_at) : null,
    });
    // EBIA signed with its certificate: the final copy is sealed with it again, now covering the client's signature.
    const signer = row.issuer_method === "certificado" ? await loadSigner(admin, row.account_id) : null;
    if (row.issuer_method === "certificado" && !signer) throw new Error("issuer certificate missing");
    final = signer ? await seal(stamped, signer, contract.number) : Buffer.from(stamped);
    who = { client_name: sig.name, client_id_number: sig.idNumber, client_title: sig.title || null };
  }
  const finalPath = await uploadPdf(admin, row.account_id, `${contract.number}-firmado`, final);
  // Only one signature wins, and only while the round is still open.
  const { data: closed, error } = await admin
    .from("ops_contract_signatures")
    .update({
      ...who,
      status: "completada",
      client_method: sig.method,
      client_email: meta.email,
      client_signed_at: now.toISOString(),
      client_ip: meta.ip.slice(0, 100),
      client_user_agent: meta.userAgent.slice(0, 500),
      final_path: finalPath,
      final_sha256: sha256Hex(final),
    })
    .eq("id", row.id)
    .eq("status", "pendiente")
    .gt("expires_at", now.toISOString())
    .select("id");
  if (error || !closed?.length) {
    await removePdfs(admin, [finalPath]);
    if (error) throw error;
    throw new FirmaError("Este contrato ya se firmó o el enlace dejó de estar vigente. Vuelve a abrir el enlace.");
  }
  const day = new Date(now.getTime() - 5 * 3_600_000).toISOString().slice(0, 10); // Ecuador, UTC-5
  const { error: cErr } = await admin.from("ops_contracts").update({ status: "firmado", signed_at: day }).eq("id", contract.id);
  if (cErr) console.error("[contratos/firma] mark signed", cErr);
  return { final, signerName: who.client_name ?? contract.client_name };
}

/** After the client signs: notice in the CRM and the final copy by e-mail to both. Never throws. */
export async function announceSigned(admin: SupabaseClient, round: PublicRound, final: Buffer, signerName: string, to: string | null, url: string): Promise<boolean> {
  const { row, contract } = round;
  try {
    const { data: acc } = await admin.from("accounts").select("owner_user_id").eq("id", row.account_id).maybeSingle();
    const users = [...new Set([acc?.owner_user_id as string | undefined, contract.created_by].filter((x): x is string => !!x))];
    const { error } = await admin.from("notifications").insert(
      users.map((user_id) => ({
        account_id: row.account_id,
        user_id,
        type: "contract_approved",
        contact_id: contract.contact_id,
        title: `Contrato ${contract.number} firmado por el cliente`,
        body: `${signerName} · ${contract.client_name}`,
        link: `/contratos/${contract.id}`,
      })),
    );
    if (error) console.error("[contratos/firma] notify", error);
  } catch (err) {
    console.error("[contratos/firma] notify", err);
  }
  const recipient = to ?? process.env.SMTP_USER?.trim();
  if (!recipient) return false;
  try {
    await sendContractMail({
      to: recipient,
      bcc: !!to,
      mail: {
        subject: `Contrato ${contract.number} firmado · EBIA`,
        greeting: signerName,
        intro: `El contrato ${contract.number} entre ${contract.client_name} y EBIA quedó firmado por ambas partes. Adjuntamos la copia final.`,
        number: contract.number,
        link: { label: "Ver contrato firmado", url },
        note: "Guarda el PDF adjunto: es tu ejemplar del contrato.",
      },
      attachment: { filename: `${contract.number}-firmado.pdf`, content: final },
    });
    return !!to;
  } catch (err) {
    console.error("[contratos/firma] mail", err);
    return false;
  }
}
