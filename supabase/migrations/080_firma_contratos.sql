-- ============================================================
-- 080_firma_contratos.sql — Firma de contratos dentro del CRM (EBIA)
--
-- ops_contracts.external_pdf_path  contract uploaded as a PDF instead of
--                                  being written from a template
-- ops_contract_signatures          one signing round of a contract: the PDF
--                                  signed by EBIA, the client's private
--                                  link and the final signed copy
-- storage bucket `contratos`       private; read and written only by the
--                                  server (service role)
--
-- A round is 'pendiente' until the client signs ('completada') or it is
-- voided ('anulada'). Members read the rounds of their account; only the
-- server writes them. The link's token is stored hashed (lookup) and
-- encrypted with ENCRYPTION_KEY (to send the same link again).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ops_contracts ADD COLUMN IF NOT EXISTS external_pdf_path text;

CREATE TABLE IF NOT EXISTS ops_contract_signatures (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id            uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contract_id           uuid NOT NULL REFERENCES ops_contracts(id) ON DELETE CASCADE,
  status                text NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'completada', 'anulada')),
  token_hash            text NOT NULL UNIQUE,
  token_enc             text NOT NULL,
  expires_at            timestamptz NOT NULL,
  -- EBIA's signature. 'certificado' = .p12, 'dibujo' = drawn on screen.
  issuer_method         text NOT NULL CHECK (issuer_method IN ('certificado', 'dibujo')),
  issuer_name           text NOT NULL,
  issuer_title          text,
  issuer_cert_subject   text,
  issuer_signed_at      timestamptz NOT NULL DEFAULT now(),
  issuer_signed_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- base = with EBIA's visible signature, before the certificate seal.
  base_path             text NOT NULL,
  sent_path             text NOT NULL,
  sent_sha256           text NOT NULL,
  client_box            jsonb NOT NULL,
  -- delivery
  sent_at               timestamptz,
  sent_to               text,
  viewed_at             timestamptz,
  -- client's signature
  client_method         text CHECK (client_method IN ('certificado', 'dibujo')),
  client_name           text,
  client_id_number      text,
  client_title          text,
  client_email          text,
  client_cert_issuer    text,
  client_signed_at      timestamptz,
  client_ip             text,
  client_user_agent     text,
  final_path            text,
  final_sha256          text,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ops_contract_signatures_contract
  ON ops_contract_signatures(contract_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ops_contract_signatures_account
  ON ops_contract_signatures(account_id);
-- One open round per contract.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ops_contract_signatures_open
  ON ops_contract_signatures(contract_id) WHERE status = 'pendiente';

ALTER TABLE ops_contract_signatures ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'ops_contract_signatures' AND policyname = 'ops_contract_signatures_select'
  ) THEN
    CREATE POLICY ops_contract_signatures_select ON ops_contract_signatures
      FOR SELECT USING (is_account_member(account_id));
  END IF;
END $$;

-- The uploaded PDF never changes after the contract is created, and an open
-- round dies when its contract goes back to draft, is voided or is signed
-- by other means (the server closes its own round before marking 'firmado').
CREATE OR REPLACE FUNCTION public.ops_contracts_signature_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.external_pdf_path := OLD.external_pdf_path;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('borrador', 'anulado', 'firmado') THEN
    UPDATE ops_contract_signatures SET status = 'anulada'
    WHERE contract_id = NEW.id AND status = 'pendiente';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_contracts_signature_sync() FROM PUBLIC, anon, authenticated;

-- Named to run after ops_contracts_guard (triggers fire in name order).
CREATE OR REPLACE TRIGGER ops_contracts_signature_sync BEFORE UPDATE ON ops_contracts
  FOR EACH ROW EXECUTE FUNCTION public.ops_contracts_signature_sync();

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('contratos', 'contratos', false, 20971520, ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;
