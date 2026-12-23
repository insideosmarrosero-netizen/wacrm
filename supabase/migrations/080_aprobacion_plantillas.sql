-- ============================================================
-- 080_aprobacion_plantillas.sql
--
-- Contract templates are reviewed by the account's legal reviewer
-- (a member chosen by the owner). A template can be used to create a
-- contract only while it carries that approval; any change to its text
-- clears the approval. Who approved and when is kept per template.
--
-- approve_contract_template(kind) is the only way to set the approval,
-- and only the legal reviewer can call it.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ops_contract_settings ADD COLUMN IF NOT EXISTS legal_reviewer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE ops_contract_settings ADD COLUMN IF NOT EXISTS maintenance_template_approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE ops_contract_settings ADD COLUMN IF NOT EXISTS maintenance_template_approved_at timestamptz;
ALTER TABLE ops_contract_settings ADD COLUMN IF NOT EXISTS sale_template_approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE ops_contract_settings ADD COLUMN IF NOT EXISTS sale_template_approved_at timestamptz;

-- ---- keep approvals honest ------------------------------------
CREATE OR REPLACE FUNCTION public.ops_contract_settings_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_via_rpc boolean := current_setting('ops.template_approval', true) = NEW.account_id::text;
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL THEN
      NEW.maintenance_template_approved_by := NULL; NEW.maintenance_template_approved_at := NULL;
      NEW.sale_template_approved_by := NULL; NEW.sale_template_approved_at := NULL;
    END IF;
    RETURN NEW;
  END IF;
  -- Approval columns change only through approve_contract_template (or the server).
  IF auth.uid() IS NOT NULL AND NOT v_via_rpc THEN
    NEW.maintenance_template_approved_by := OLD.maintenance_template_approved_by;
    NEW.maintenance_template_approved_at := OLD.maintenance_template_approved_at;
    NEW.sale_template_approved_by := OLD.sale_template_approved_by;
    NEW.sale_template_approved_at := OLD.sale_template_approved_at;
  END IF;
  -- A changed text needs a new review.
  IF NEW.maintenance_template IS DISTINCT FROM OLD.maintenance_template THEN
    NEW.maintenance_template_approved_by := NULL; NEW.maintenance_template_approved_at := NULL;
  END IF;
  IF NEW.sale_template IS DISTINCT FROM OLD.sale_template THEN
    NEW.sale_template_approved_by := NULL; NEW.sale_template_approved_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ops_contract_settings_guard ON ops_contract_settings;
CREATE TRIGGER ops_contract_settings_guard BEFORE INSERT OR UPDATE ON ops_contract_settings
  FOR EACH ROW EXECUTE FUNCTION public.ops_contract_settings_guard();
REVOKE ALL ON FUNCTION public.ops_contract_settings_guard() FROM PUBLIC, anon, authenticated;

-- ---- the reviewer's approval ------------------------------------
CREATE OR REPLACE FUNCTION public.approve_contract_template(p_account uuid, p_kind text)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reviewer uuid;
  v_text text;
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL OR NOT is_account_member(p_account) THEN
    RAISE EXCEPTION 'No autorizado.' USING ERRCODE = '42501';
  END IF;
  SELECT legal_reviewer_id, CASE WHEN p_kind = 'venta' THEN sale_template ELSE maintenance_template END
    INTO v_reviewer, v_text
    FROM ops_contract_settings WHERE account_id = p_account;
  IF v_reviewer IS NULL OR v_reviewer <> v_uid THEN
    RAISE EXCEPTION 'Solo el revisor legal puede aprobar plantillas de contrato.' USING ERRCODE = '42501';
  END IF;
  IF p_kind NOT IN ('mantenimiento', 'venta') THEN
    RAISE EXCEPTION 'Tipo de plantilla desconocido.' USING ERRCODE = '22023';
  END IF;
  IF v_text IS NULL OR btrim(v_text) = '' THEN
    RAISE EXCEPTION 'La plantilla está vacía.' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('ops.template_approval', p_account::text, true);
  IF p_kind = 'venta' THEN
    UPDATE ops_contract_settings SET sale_template_approved_by = v_uid, sale_template_approved_at = v_now
     WHERE account_id = p_account;
  ELSE
    UPDATE ops_contract_settings SET maintenance_template_approved_by = v_uid, maintenance_template_approved_at = v_now
     WHERE account_id = p_account;
  END IF;
  PERFORM set_config('ops.template_approval', '', true);
  RETURN v_now;
END;
$$;
REVOKE ALL ON FUNCTION public.approve_contract_template(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_contract_template(uuid, text) TO authenticated;

-- ---- no contract from an unapproved template ---------------------
CREATE OR REPLACE FUNCTION public.ops_contracts_template_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ok boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;  -- server
  END IF;
  SELECT CASE WHEN NEW.kind = 'venta' THEN sale_template_approved_at IS NOT NULL
              ELSE maintenance_template_approved_at IS NOT NULL END
    INTO v_ok
    FROM ops_contract_settings WHERE account_id = NEW.account_id;
  IF NOT COALESCE(v_ok, false) THEN
    RAISE EXCEPTION 'La plantilla de % aún no tiene la aprobación del revisor legal.',
      CASE WHEN NEW.kind = 'venta' THEN 'venta' ELSE 'mantenimiento' END
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ops_contracts_template_check ON ops_contracts;
CREATE TRIGGER ops_contracts_template_check BEFORE INSERT ON ops_contracts
  FOR EACH ROW EXECUTE FUNCTION public.ops_contracts_template_check();
REVOKE ALL ON FUNCTION public.ops_contracts_template_check() FROM PUBLIC, anon, authenticated;
