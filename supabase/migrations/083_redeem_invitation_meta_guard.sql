-- ============================================================
-- 083_redeem_invitation_meta_guard.sql
--
-- redeem_invitation deletes the redeemer's previous account when it holds
-- no data. Teach that check about meta_ads_plans (081) and social_posts
-- (082). The function is otherwise unchanged from 079.
--
-- EBIA only: like 071, 073 and 079 it reads tables the Salud Digna
-- database does not have, and would break its invitations.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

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
    UNION ALL SELECT 1 FROM meta_ads_plans WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM social_posts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM prospects WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM demo_bookings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM astra_email_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM astra_email_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ops_contract_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ops_contract_counters WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ops_contracts WHERE account_id = v_old_account_id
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
