import forge from "node-forge";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decrypt, encrypt } from "@/lib/whatsapp/encryption";

export interface CertInfo {
  subject: string;
  validFrom: Date;
  validTo: Date;
}

export class CertError extends Error {}

/**
 * Abre el .p12 y devuelve los datos del certificado de firma (el que
 * tiene llave privada). Lanza CertError si la clave es incorrecta o el
 * archivo no trae una llave.
 */
export function inspectP12(p12: Buffer, password: string): CertInfo {
  let pkcs12: forge.pkcs12.Pkcs12Pfx;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(p12.toString("binary")));
    pkcs12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password);
  } catch {
    throw new CertError("No se pudo abrir el archivo .p12: revisa que la clave sea correcta.");
  }
  const keyBags = [
    ...(pkcs12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(pkcs12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ];
  if (!keyBags.some((b) => b.key)) throw new CertError("El archivo .p12 no contiene una llave privada.");
  const certs = (pkcs12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [])
    .map((b) => b.cert)
    .filter((c): c is forge.pki.Certificate => !!c);
  if (!certs.length) throw new CertError("El archivo .p12 no contiene un certificado.");
  // The signing certificate is the one with digitalSignature / nonRepudiation; fall back to the leaf.
  const signing =
    certs.find((c) => {
      const ku = c.getExtension("keyUsage") as { digitalSignature?: boolean; nonRepudiation?: boolean } | null;
      return !!ku && (ku.digitalSignature || ku.nonRepudiation) && !(c.getExtension("basicConstraints") as { cA?: boolean } | null)?.cA;
    }) ?? certs.find((c) => !(c.getExtension("basicConstraints") as { cA?: boolean } | null)?.cA) ?? certs[0];
  const cn = signing.subject.getField("CN")?.value as string | undefined;
  return {
    subject: cn || signing.subject.attributes.map((a) => `${a.shortName}=${a.value}`).join(", "),
    validFrom: signing.validity.notBefore,
    validTo: signing.validity.notAfter,
  };
}

/** Guarda el .p12 y su clave cifrados (solo service role). */
export async function saveCertificate(admin: SupabaseClient, accountId: string, p12: Buffer, password: string, info: CertInfo) {
  const { error } = await admin.from("fe_certificates").upsert({
    account_id: accountId,
    p12_enc: encrypt(p12.toString("base64")),
    password_enc: encrypt(password),
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
  const { error: sErr } = await admin.from("fe_settings").upsert(
    {
      account_id: accountId,
      cert_subject: info.subject.slice(0, 300),
      cert_valid_to: info.validTo.toISOString(),
      cert_uploaded_at: new Date().toISOString(),
    },
    { onConflict: "account_id" },
  );
  if (sErr) throw sErr;
}

export async function deleteCertificate(admin: SupabaseClient, accountId: string) {
  const { error } = await admin.from("fe_certificates").delete().eq("account_id", accountId);
  if (error) throw error;
  await admin
    .from("fe_settings")
    .update({ cert_subject: null, cert_valid_to: null, cert_uploaded_at: null })
    .eq("account_id", accountId);
}

export async function loadCertificate(admin: SupabaseClient, accountId: string): Promise<{ p12: Buffer; password: string } | null> {
  const { data, error } = await admin
    .from("fe_certificates")
    .select("p12_enc, password_enc")
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return { p12: Buffer.from(decrypt(data.p12_enc as string), "base64"), password: decrypt(data.password_enc as string) };
}
