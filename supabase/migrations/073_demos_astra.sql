-- ============================================================
-- 073_demos_astra.sql — Demos virtuales de ASTRA PACS (EBIA).
--
-- demo_bookings  una reserva por fila. La crea el agente IA por WhatsApp
--                (source = 'ia') o un asesor desde la Agenda ('manual').
--                El CRM crea el evento con Google Meet en el calendario
--                "Reuniones comerciales" (escenario Make "Demos ASTRA ·
--                Crear evento con Meet (CRM)") y manda el correo de marca
--                ASTRA desde el SMTP del CRM.
--
-- Un solo horario confirmado por cuenta y hora de inicio (índice único
-- parcial): dos clientes no pueden quedarse con la misma franja.
--
-- RLS: todos los miembros leen. Agentes, admin y propietario crean y
-- editan. Solo admin y propietario borran. El agente IA escribe con la
-- service role.
--
-- También actualiza redeem_invitation (igual que en 072) para que cuente
-- la tabla nueva como datos de la cuenta.
--
-- Idempotente — se puede ejecutar varias veces.
-- ============================================================

CREATE TABLE IF NOT EXISTS demo_bookings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id         uuid REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id    uuid REFERENCES conversations(id) ON DELETE SET NULL,
  deal_id            uuid REFERENCES deals(id) ON DELETE SET NULL,
  product            text NOT NULL DEFAULT 'ASTRA PACS',
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL CHECK (ends_at > starts_at),
  status             text NOT NULL DEFAULT 'confirmada'
                       CHECK (status IN ('confirmada', 'cancelada', 'realizada', 'no_asistio')),
  client_name        text,
  institution        text,
  email              text,
  phone              text,
  google_event_id    text,
  meet_url           text,
  calendar_event_url text,
  calendar_status    text NOT NULL DEFAULT 'pendiente'
                       CHECK (calendar_status IN ('pendiente', 'creado', 'error', 'cancelado')),
  calendar_error     text,
  email_status       text NOT NULL DEFAULT 'pendiente'
                       CHECK (email_status IN ('pendiente', 'enviando', 'enviado', 'error', 'sin_correo')),
  email_error        text,
  email_sent_at      timestamptz,
  source             text NOT NULL DEFAULT 'ia' CHECK (source IN ('ia', 'manual')),
  notes              text,
  cancelled_at       timestamptz,
  created_by         uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_demo_bookings_slot
  ON demo_bookings(account_id, starts_at) WHERE status = 'confirmada';
CREATE INDEX IF NOT EXISTS idx_demo_bookings_account ON demo_bookings(account_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS idx_demo_bookings_contact ON demo_bookings(contact_id);

DROP TRIGGER IF EXISTS set_updated_at ON demo_bookings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON demo_bookings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE demo_bookings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS demo_bookings_select ON demo_bookings;
DROP POLICY IF EXISTS demo_bookings_insert ON demo_bookings;
DROP POLICY IF EXISTS demo_bookings_update ON demo_bookings;
DROP POLICY IF EXISTS demo_bookings_delete ON demo_bookings;
CREATE POLICY demo_bookings_select ON demo_bookings FOR SELECT USING (is_account_member(account_id));
CREATE POLICY demo_bookings_insert ON demo_bookings FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY demo_bookings_update ON demo_bookings FOR UPDATE USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY demo_bookings_delete ON demo_bookings FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ---- redeem_invitation: contar demo_bookings como datos -----------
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
    UNION ALL SELECT 1 FROM demo_bookings WHERE account_id = v_old_account_id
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
