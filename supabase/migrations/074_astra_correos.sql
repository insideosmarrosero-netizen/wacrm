-- ============================================================
-- 074_astra_correos.sql — Correos de ASTRA PACS por etapa (EBIA).
--
-- astra_email_settings  un registro por cuenta: si los envíos automáticos
--                       están encendidos (desde cuándo), enlace de WhatsApp
--                       para los botones y dirección del portal ASTRA.
-- astra_email_log       un correo enviado (o intentado) por fila. La clave
--                       dedupe_key (p. ej. "post_demo:<reserva>") evita
--                       mandar dos veces el mismo correo.
--
-- Automáticos (cron cada minuto, solo con enabled = true y para registros
-- posteriores a enabled_at): primer contacto, recordatorio de demo,
-- después de la demo e implementación. La propuesta sale con el PDF al
-- enviar una cotización de un negocio ASTRA. La bienvenida, a mano.
--
-- RLS: miembros leen; admin y propietario cambian la configuración. El
-- registro lo escribe solo la service role.
--
-- Idempotente — se puede ejecutar varias veces.
-- ============================================================

CREATE TABLE IF NOT EXISTS astra_email_settings (
  account_id    uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled       boolean NOT NULL DEFAULT false,
  enabled_at    timestamptz,
  whatsapp_url  text,
  portal_url    text,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS set_updated_at ON astra_email_settings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON astra_email_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE astra_email_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS astra_email_settings_select ON astra_email_settings;
DROP POLICY IF EXISTS astra_email_settings_write ON astra_email_settings;
CREATE POLICY astra_email_settings_select ON astra_email_settings FOR SELECT USING (is_account_member(account_id));
CREATE POLICY astra_email_settings_write ON astra_email_settings FOR ALL USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

CREATE TABLE IF NOT EXISTS astra_email_log (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('primer_contacto', 'demo_confirmada', 'demo_recordatorio', 'post_demo', 'propuesta', 'implementacion', 'bienvenida')),
  dedupe_key       text NOT NULL,
  contact_id       uuid REFERENCES contacts(id) ON DELETE SET NULL,
  deal_id          uuid REFERENCES deals(id) ON DELETE SET NULL,
  demo_booking_id  uuid REFERENCES demo_bookings(id) ON DELETE SET NULL,
  to_email         text NOT NULL,
  status           text NOT NULL DEFAULT 'enviando' CHECK (status IN ('enviando', 'enviado', 'error')),
  error            text,
  source           text NOT NULL DEFAULT 'auto' CHECK (source IN ('auto', 'manual')),
  sent_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_astra_email_log_key ON astra_email_log(account_id, dedupe_key);
CREATE INDEX IF NOT EXISTS idx_astra_email_log_deal ON astra_email_log(deal_id);
CREATE INDEX IF NOT EXISTS idx_astra_email_log_contact ON astra_email_log(contact_id);

ALTER TABLE astra_email_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS astra_email_log_select ON astra_email_log;
CREATE POLICY astra_email_log_select ON astra_email_log FOR SELECT USING (is_account_member(account_id));
