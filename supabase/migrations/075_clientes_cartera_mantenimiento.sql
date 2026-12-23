-- ============================================================
-- 075_clientes_cartera_mantenimiento.sql
--
-- Clientes de cartera: ops_accounts keeps the client's billing data
-- (RUC, correo, teléfono, dirección, atención) so a quote or an invoice
-- can be filled by picking the client instead of typing it again.
-- fe_invoices gains ops_account_id to remember which client it is.
--
-- Mantenimiento: ops_quote_items gains the equipment being serviced
-- (modalidad, marca, modelo, serie). The editor requires them on
-- maintenance lines; they print under the line in the quote.
--
-- Additive and idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ops_accounts ADD COLUMN IF NOT EXISTS ruc       text;
ALTER TABLE ops_accounts ADD COLUMN IF NOT EXISTS email     text;
ALTER TABLE ops_accounts ADD COLUMN IF NOT EXISTS phone     text;
ALTER TABLE ops_accounts ADD COLUMN IF NOT EXISTS address   text;
ALTER TABLE ops_accounts ADD COLUMN IF NOT EXISTS attention text;

ALTER TABLE fe_invoices ADD COLUMN IF NOT EXISTS ops_account_id uuid
  REFERENCES ops_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_fe_invoices_ops_account
  ON fe_invoices(ops_account_id) WHERE ops_account_id IS NOT NULL;

ALTER TABLE ops_quote_items ADD COLUMN IF NOT EXISTS modality     text;
ALTER TABLE ops_quote_items ADD COLUMN IF NOT EXISTS equip_brand  text;
ALTER TABLE ops_quote_items ADD COLUMN IF NOT EXISTS equip_model  text;
ALTER TABLE ops_quote_items ADD COLUMN IF NOT EXISTS equip_serial text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ops_quote_items_modality_check'
  ) THEN
    ALTER TABLE ops_quote_items ADD CONSTRAINT ops_quote_items_modality_check
      CHECK (modality IS NULL OR modality IN (
        'radiodiagnostico_medico',
        'radiodiagnostico_odontologico',
        'radiodiagnostico_veterinario',
        'radiologia_intervencionista'
      ));
  END IF;
END;
$$;
