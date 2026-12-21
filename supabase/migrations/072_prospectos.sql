-- ============================================================
-- 072_prospectos.sql — Prospectos (EBIA): lista de clínicas, centros de
-- imagen, veterinarias, etc. por contactar, antes de que sean contactos.
--
-- prospects  un prospecto por fila: datos de la ficha (nombre, ciudad,
--            región, tipo, línea EBIA sugerida, teléfono/WhatsApp, web,
--            fuente), estado de gestión y asesor. Al convertirlo se
--            enlaza el contacto (y el negocio, si se creó) del CRM.
--
-- phone_normalized lo llena la app (solo dígitos con código de país,
-- p. ej. 593991234567) para detectar repetidos al importar.
--
-- RLS: todos los miembros leen. Agentes, admin y propietario crean y
-- editan. Solo admin y propietario borran.
--
-- También actualiza redeem_invitation (igual que en 071) para que cuente
-- la tabla nueva como datos de la cuenta.
--
-- Idempotente — se puede ejecutar varias veces.
-- ============================================================

CREATE TABLE IF NOT EXISTS prospects (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name              text NOT NULL CHECK (length(btrim(name)) > 0),
  contact_person    text,
  priority          text,
  sector            text,
  address           text,
  verified          text,
  city              text,
  province          text,
  region            text,
  kind              text,
  line              text,              -- una o varias líneas separadas por coma
  phone             text,
  whatsapp          text,
  phone_normalized  text,
  email             text,
  website           text,
  source            text,
  notes             text,
  status            text NOT NULL DEFAULT 'nuevo'
                      CHECK (status IN ('nuevo', 'contactado', 'interesado', 'descartado', 'convertido')),
  assigned_to       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  contact_id        uuid REFERENCES contacts(id) ON DELETE SET NULL,
  deal_id           uuid REFERENCES deals(id) ON DELETE SET NULL,
  contacted_at      timestamptz,
  converted_at      timestamptz,
  import_batch      text,
  created_by        uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_prospects_account ON prospects(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_prospects_phone ON prospects(account_id, phone_normalized) WHERE phone_normalized IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_prospects_status ON prospects(account_id, status);

DROP TRIGGER IF EXISTS set_updated_at ON prospects;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON prospects
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE prospects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS prospects_select ON prospects;
DROP POLICY IF EXISTS prospects_insert ON prospects;
DROP POLICY IF EXISTS prospects_update ON prospects;
DROP POLICY IF EXISTS prospects_delete ON prospects;
CREATE POLICY prospects_select ON prospects FOR SELECT USING (is_account_member(account_id));
CREATE POLICY prospects_insert ON prospects FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY prospects_update ON prospects FOR UPDATE USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY prospects_delete ON prospects FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- redeem_invitation: contar prospects como datos -------------
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ad_referrals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_members WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_counters WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_cases WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_tasks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_compliance_items WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_attachments WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_official_reports WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_followups WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sg_counters WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_evaluation_versions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_products WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_psur WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fv_br_evaluations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sg_audits WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sg_findings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sg_capas WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sg_trainings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sg_training_attendance WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sg_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sg_document_distribution WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tv_cases WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tv_tasks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tv_custody WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tv_followups WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tv_alerts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tv_alert_units WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tv_reports WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ops_accounts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ops_account_records WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ops_tasks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ops_products WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ops_quote_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ops_quote_counters WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ops_quotes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ops_quote_items WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fe_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fe_certificates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fe_counters WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fe_invoices WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM fe_invoice_items WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM meta_ads_schedules WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM meta_ads_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM prospects WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
