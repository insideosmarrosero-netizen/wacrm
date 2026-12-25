export type SignatureMethod = "certificado" | "dibujo";
export type SignatureStatus = "pendiente" | "completada" | "anulada";

export const METHOD_LABEL: Record<SignatureMethod, string> = {
  certificado: "firma electrónica con certificado",
  dibujo: "firma dibujada en pantalla",
};

/** One signing round, as members of the account read it. */
export interface ContractSignature {
  id: string;
  contract_id: string;
  status: SignatureStatus;
  expires_at: string;
  issuer_method: SignatureMethod;
  issuer_name: string;
  issuer_signed_at: string;
  sent_at: string | null;
  sent_to: string | null;
  viewed_at: string | null;
  client_method: SignatureMethod | null;
  client_name: string | null;
  client_id_number: string | null;
  client_cert_issuer: string | null;
  client_signed_at: string | null;
  final_path: string | null;
  created_at: string;
}

export const SIGNATURE_COLUMNS =
  "id, contract_id, status, expires_at, issuer_method, issuer_name, issuer_signed_at, sent_at, sent_to, viewed_at, client_method, client_name, client_id_number, client_cert_issuer, client_signed_at, final_path, created_at";

export const LINK_DAYS = 30;
export const MAX_PDF_BYTES = 15 * 1024 * 1024;

/** Text the client accepts when signing on screen; printed in the evidence page. */
export const CONSENT =
  "He leído el contrato completo, estoy facultado para firmarlo en nombre del cliente y acepto firmarlo por medios electrónicos.";

/** Date and time in Ecuador, for people and for the evidence page. */
export function ecuadorTime(d: Date | string): string {
  return new Date(d).toLocaleString("es-EC", {
    timeZone: "America/Guayaquil",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}
