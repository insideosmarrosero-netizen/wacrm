-- ============================================================
-- 068_notifications_site_lead.sql
-- A request sent from the EBIA websites (edge function site-lead)
-- notifies the team in the CRM bell, so it enters the follow-up flow
-- instead of sitting unseen among the contacts.
-- Idempotent.
-- ============================================================
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'quote_pending_approval', 'quote_approved',
                  'quote_returned', 'site_lead'));
