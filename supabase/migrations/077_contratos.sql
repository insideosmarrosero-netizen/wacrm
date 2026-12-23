-- ============================================================
-- 077_contratos.sql — Contratos (EBIA)
--
-- ops_contract_settings  per-account: approval threshold for equipment
--                        sales and the issuer data printed in contracts
-- ops_contracts          one contract, created from an approved quote,
--                        numbered CTR-<year>-<seq> per account
-- ops_contract_counters  yearly sequence per account
--
-- kind: 'mantenimiento' (maintenance service) or 'venta' (equipment sale).
-- The clauses live in `body` (copied from the standard template when the
-- contract is created from the account's template in
-- ops_contract_settings, editable while it is a draft); `{{...}}` fields in
-- it are filled from the contract's columns when the PDF is rendered.
--
-- Workflow: borrador → [pendiente_aprobacion →] aprobado → enviado →
-- firmado (anulado from any open state). Sales whose value (without
-- VAT) reaches the account's threshold (0 by default: every sale) and,
-- unless the account turns it off, maintenance contracts need the
-- owner's approval (requires_approval, kept by trigger); any other
-- contract can be marked ready for signature by its author. Content is editable only while
-- borrador or pendiente_aprobacion. Sending is a manual mark: the CRM
-- does not send contracts.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS ops_contract_settings (
  account_id                  uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  -- 0 = every sale contract goes through the owner.
  sale_approval_threshold     numeric(14,2) NOT NULL DEFAULT 0 CHECK (sale_approval_threshold >= 0),
  maintenance_needs_approval  boolean NOT NULL DEFAULT true,
  issuer_phone                text,
  issuer_notice_attention     text,
  issuer_notice_email         text,
  -- Who signs for the issuer (printed in the signature block).
  issuer_signer               text,
  issuer_signer_title         text,
  -- Standard clause templates, kept per account (not in the code base:
  -- they are the account's own legal text). A new contract copies one.
  maintenance_template        text,
  sale_template               text,
  updated_at                  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ops_contract_counters (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  year       integer NOT NULL,
  last_seq   integer NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, year)
);

CREATE TABLE IF NOT EXISTS ops_contracts (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id           uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  number               text,
  kind                 text NOT NULL DEFAULT 'mantenimiento' CHECK (kind IN ('mantenimiento', 'venta')),
  status               text NOT NULL DEFAULT 'borrador'
                         CHECK (status IN ('borrador', 'pendiente_aprobacion', 'aprobado', 'enviado', 'firmado', 'anulado')),
  quote_id             uuid REFERENCES ops_quotes(id) ON DELETE SET NULL,
  ops_account_id       uuid REFERENCES ops_accounts(id) ON DELETE SET NULL,
  contact_id           uuid REFERENCES contacts(id) ON DELETE SET NULL,
  -- client (Contratante)
  client_name          text NOT NULL DEFAULT '',
  client_ruc           text,
  client_legal_rep     text,
  client_rep_title     text,
  client_purpose       text,
  client_address       text,
  client_city          text,
  client_phone         text,
  client_email         text,
  client_attention     text,
  -- terms
  title                text,
  sign_place           text NOT NULL DEFAULT 'Cuenca',
  start_date           date,
  term_months          integer NOT NULL DEFAULT 12 CHECK (term_months BETWEEN 1 AND 120),
  currency             text NOT NULL DEFAULT 'USD',
  iva_rate             numeric(5,2) NOT NULL DEFAULT 15 CHECK (iva_rate BETWEEN 0 AND 100),
  subtotal             numeric(14,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  installments         integer NOT NULL DEFAULT 2 CHECK (installments BETWEEN 1 AND 60),
  payment_days         integer NOT NULL DEFAULT 30 CHECK (payment_days BETWEEN 0 AND 365),
  copies               integer NOT NULL DEFAULT 2 CHECK (copies BETWEEN 1 AND 10),
  -- [{denomination, brand, model, tube_model, serial, tube_serial, visits, value}]
  equipment            jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(equipment) = 'array'),
  body                 text NOT NULL DEFAULT '',
  requires_approval    boolean NOT NULL DEFAULT false,
  review_note          text,
  created_by           uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  approved_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at          timestamptz,
  sent_at              timestamptz,
  signed_at            date,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, number)
);
CREATE INDEX IF NOT EXISTS idx_ops_contracts_account ON ops_contracts(account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ops_contracts_quote ON ops_contracts(quote_id) WHERE quote_id IS NOT NULL;

-- ---- numbering + approval flag ---------------------------------
CREATE OR REPLACE FUNCTION public.ops_contracts_requires_approval(p_account uuid, p_kind text, p_subtotal numeric)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE p_kind
    WHEN 'venta' THEN p_subtotal >= COALESCE(
      (SELECT sale_approval_threshold FROM ops_contract_settings WHERE account_id = p_account), 0)
    ELSE COALESCE(
      (SELECT maintenance_needs_approval FROM ops_contract_settings WHERE account_id = p_account), true)
  END;
$$;

CREATE OR REPLACE FUNCTION public.ops_contracts_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_year integer := extract(year FROM current_date)::integer;
  v_seq  integer;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.status := 'borrador';
    NEW.created_by := auth.uid();
    NEW.approved_by := NULL; NEW.approved_at := NULL;
    NEW.sent_at := NULL; NEW.signed_at := NULL;
    NEW.number := NULL;
  END IF;
  NEW.requires_approval := ops_contracts_requires_approval(NEW.account_id, NEW.kind, NEW.subtotal);
  IF NEW.number IS NULL THEN
    INSERT INTO ops_contract_counters (account_id, year, last_seq)
    VALUES (NEW.account_id, v_year, 1)
    ON CONFLICT (account_id, year) DO UPDATE SET last_seq = ops_contract_counters.last_seq + 1
    RETURNING last_seq INTO v_seq;
    NEW.number := 'CTR-' || v_year || '-' || lpad(v_seq::text, 4, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ops_contracts_before_insert ON ops_contracts;
CREATE TRIGGER ops_contracts_before_insert BEFORE INSERT ON ops_contracts
  FOR EACH ROW EXECUTE FUNCTION public.ops_contracts_before_insert();

-- ---- guard -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.ops_contracts_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean := v_uid IS NOT NULL AND is_account_member(OLD.account_id, 'owner');
  v_content_changed boolean;
BEGIN
  NEW.updated_at := now();
  NEW.number := OLD.number;
  NEW.account_id := OLD.account_id;
  NEW.created_by := OLD.created_by;

  v_content_changed := (
    NEW.kind, NEW.quote_id, NEW.ops_account_id, NEW.contact_id, NEW.client_name, NEW.client_ruc,
    NEW.client_legal_rep, NEW.client_rep_title, NEW.client_purpose, NEW.client_address, NEW.client_city,
    NEW.client_phone, NEW.client_email, NEW.client_attention, NEW.title, NEW.sign_place, NEW.start_date,
    NEW.term_months, NEW.currency, NEW.iva_rate, NEW.subtotal, NEW.installments, NEW.payment_days,
    NEW.copies, NEW.equipment, NEW.body
  ) IS DISTINCT FROM (
    OLD.kind, OLD.quote_id, OLD.ops_account_id, OLD.contact_id, OLD.client_name, OLD.client_ruc,
    OLD.client_legal_rep, OLD.client_rep_title, OLD.client_purpose, OLD.client_address, OLD.client_city,
    OLD.client_phone, OLD.client_email, OLD.client_attention, OLD.title, OLD.sign_place, OLD.start_date,
    OLD.term_months, OLD.currency, OLD.iva_rate, OLD.subtotal, OLD.installments, OLD.payment_days,
    OLD.copies, OLD.equipment, OLD.body
  );

  IF v_content_changed AND OLD.status NOT IN ('borrador', 'pendiente_aprobacion') THEN
    RAISE EXCEPTION 'El contrato % ya no se puede editar (estado: %).', OLD.number, OLD.status
      USING ERRCODE = '42501';
  END IF;

  NEW.requires_approval := ops_contracts_requires_approval(NEW.account_id, NEW.kind, NEW.subtotal);

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'borrador' AND NEW.status IN ('pendiente_aprobacion', 'anulado'))
      OR (OLD.status = 'borrador' AND NEW.status = 'aprobado' AND (v_is_owner OR NOT NEW.requires_approval))
      OR (OLD.status = 'pendiente_aprobacion' AND NEW.status IN ('aprobado', 'borrador') AND v_is_owner)
      OR (OLD.status = 'pendiente_aprobacion' AND NEW.status IN ('borrador', 'anulado') AND v_uid = OLD.created_by)
      OR (OLD.status = 'aprobado' AND NEW.status IN ('enviado', 'firmado', 'anulado'))
      OR (OLD.status = 'aprobado' AND NEW.status = 'borrador' AND (v_is_owner OR NOT NEW.requires_approval))
      OR (OLD.status = 'enviado' AND NEW.status IN ('firmado', 'anulado'))
      OR (OLD.status = 'enviado' AND NEW.status = 'aprobado')
      OR v_uid IS NULL
    ) THEN
      RAISE EXCEPTION 'Cambio de estado no permitido: % → %.', OLD.status, NEW.status
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'aprobado' AND OLD.status IN ('borrador', 'pendiente_aprobacion') THEN
      NEW.approved_by := v_uid;
      NEW.approved_at := now();
    ELSIF NEW.status = 'borrador' THEN
      NEW.approved_by := NULL;
      NEW.approved_at := NULL;
    ELSE
      NEW.approved_by := OLD.approved_by;
      NEW.approved_at := OLD.approved_at;
    END IF;
    IF NEW.status = 'enviado' THEN
      NEW.sent_at := now();
    ELSIF NEW.status = 'aprobado' THEN
      NEW.sent_at := NULL;
    END IF;
    IF NEW.status = 'firmado' AND NEW.signed_at IS NULL THEN
      NEW.signed_at := current_date;
    END IF;
  ELSE
    NEW.approved_by := OLD.approved_by;
    NEW.approved_at := OLD.approved_at;
    NEW.sent_at := OLD.sent_at;
    IF OLD.status <> 'firmado' THEN
      NEW.signed_at := OLD.signed_at;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ops_contracts_guard ON ops_contracts;
CREATE TRIGGER ops_contracts_guard BEFORE UPDATE ON ops_contracts
  FOR EACH ROW EXECUTE FUNCTION public.ops_contracts_guard();

-- ---- notifications --------------------------------------------
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'quote_pending_approval', 'quote_approved',
                  'quote_returned', 'site_lead',
                  'contract_pending_approval', 'contract_approved', 'contract_returned'));

CREATE OR REPLACE FUNCTION public.ops_contracts_after_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner uuid;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT owner_user_id INTO v_owner FROM accounts WHERE id = NEW.account_id;
    IF NEW.status = 'pendiente_aprobacion' AND v_owner IS NOT NULL AND v_owner IS DISTINCT FROM auth.uid() THEN
      INSERT INTO notifications (account_id, user_id, type, contact_id, actor_user_id, title, body, link)
      VALUES (NEW.account_id, v_owner, 'contract_pending_approval', NEW.contact_id, auth.uid(),
              'Contrato ' || NEW.number || ' por aprobar',
              NULLIF(btrim(COALESCE(NEW.client_name, '') || ' · USD ' || to_char(NEW.subtotal, 'FM999G999G990D00')), '·'),
              '/contratos/' || NEW.id);
    ELSIF NEW.status IN ('aprobado', 'borrador') AND OLD.status = 'pendiente_aprobacion'
          AND NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM auth.uid() THEN
      INSERT INTO notifications (account_id, user_id, type, contact_id, actor_user_id, title, body, link)
      VALUES (NEW.account_id, NEW.created_by,
              CASE WHEN NEW.status = 'aprobado' THEN 'contract_approved' ELSE 'contract_returned' END,
              NEW.contact_id, auth.uid(),
              'Contrato ' || NEW.number || CASE WHEN NEW.status = 'aprobado' THEN ' aprobado: listo para firma' ELSE ' devuelto para corregir' END,
              NEW.review_note, '/contratos/' || NEW.id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS ops_contracts_after_update ON ops_contracts;
CREATE TRIGGER ops_contracts_after_update AFTER UPDATE ON ops_contracts
  FOR EACH ROW EXECUTE FUNCTION public.ops_contracts_after_update();

-- ---- RLS -----------------------------------------------------
ALTER TABLE ops_contract_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_contract_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_contracts         ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ops_contract_settings_select ON ops_contract_settings;
DROP POLICY IF EXISTS ops_contract_settings_write ON ops_contract_settings;
CREATE POLICY ops_contract_settings_select ON ops_contract_settings FOR SELECT USING (is_account_member(account_id));
-- Only the owner sets the approval threshold.
CREATE POLICY ops_contract_settings_write ON ops_contract_settings FOR ALL
  USING (is_account_member(account_id, 'owner')) WITH CHECK (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS ops_contract_counters_select ON ops_contract_counters;
CREATE POLICY ops_contract_counters_select ON ops_contract_counters FOR SELECT USING (is_account_member(account_id));

DROP POLICY IF EXISTS ops_contracts_select ON ops_contracts;
DROP POLICY IF EXISTS ops_contracts_insert ON ops_contracts;
DROP POLICY IF EXISTS ops_contracts_update ON ops_contracts;
DROP POLICY IF EXISTS ops_contracts_delete ON ops_contracts;
CREATE POLICY ops_contracts_select ON ops_contracts FOR SELECT USING (is_account_member(account_id));
CREATE POLICY ops_contracts_insert ON ops_contracts FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY ops_contracts_update ON ops_contracts FOR UPDATE
  USING (is_account_member(account_id, 'agent') AND (created_by = auth.uid() OR is_account_member(account_id, 'owner')))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY ops_contracts_delete ON ops_contracts FOR DELETE
  USING (
    is_account_member(account_id, 'owner')
    OR (created_by = auth.uid() AND status = 'borrador' AND is_account_member(account_id, 'agent'))
  );

-- requires_approval stays callable: the guard runs as the caller.
REVOKE ALL ON FUNCTION public.ops_contracts_requires_approval(uuid, text, numeric) FROM anon;
REVOKE ALL ON FUNCTION public.ops_contracts_before_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ops_contracts_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ops_contracts_after_update() FROM PUBLIC, anon, authenticated;
