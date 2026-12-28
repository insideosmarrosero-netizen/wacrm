-- ============================================================
-- 084_posibles_clientes.sql — Posibles clientes (Salud Digna): empresas
-- por contactar, con RUC y número de trabajadores.
--
-- Las columnas de abajo guardan lo que publica la Superintendencia de
-- Compañías y se actualizan solas (docs/posibles-clientes.md):
--   expediente, representative, representative_role, workers_year (año del
--   balance de donde sale workers) y legal_status (situación legal).
-- entity (compania, persona, cooperativa) y establishments (locales
-- abiertos según el SRI) quedan listas para personas naturales y
-- cooperativas, que no publican su número de trabajadores.
--
-- Para la base de Salud Digna, que NO lleva la 072: esa migración redefine
-- redeem_invitation con tablas que solo tiene EBIA. Aquí la tabla es la
-- misma de la 072 más unas columnas, y redeem_invitation se ajusta sobre la
-- versión que ya tenga cada base, sin nombrar tablas de otra marca.
--
-- En EBIA no hace falta. Si se ejecuta allí, solo agrega esas columnas,
-- vacías; la tabla y sus datos no cambian.
--
-- RLS: todos los miembros leen. Agentes, admin y propietario crean y
-- editan. Solo admin y propietario borran.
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

ALTER TABLE prospects ADD COLUMN IF NOT EXISTS ruc text;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS workers integer CHECK (workers > 0);
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS expediente text;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS representative text;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS representative_role text;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS workers_year smallint;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS legal_status text;
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS entity text CHECK (entity IN ('compania', 'persona', 'cooperativa'));
ALTER TABLE prospects ADD COLUMN IF NOT EXISTS establishments smallint;

-- Una empresa, una fila.
CREATE UNIQUE INDEX IF NOT EXISTS idx_prospects_ruc ON prospects(account_id, ruc) WHERE ruc IS NOT NULL;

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
-- Aceptar una invitación borra la cuenta anterior si está vacía. Sin esta
-- línea, una cuenta que solo tuviera posibles clientes los perdería.
DO $patch$
DECLARE
  v_def text := pg_get_functiondef('public.redeem_invitation(text)'::regprocedure);
  v_new text;
BEGIN
  IF v_def ~* 'from\s+prospects\s+where' THEN
    RETURN;
  END IF;
  v_new := replace(
    v_def,
    'UNION ALL SELECT 1 FROM ad_referrals WHERE account_id = v_old_account_id',
    'UNION ALL SELECT 1 FROM ad_referrals WHERE account_id = v_old_account_id' || chr(10) ||
    '    UNION ALL SELECT 1 FROM prospects WHERE account_id = v_old_account_id'
  );
  IF v_new = v_def THEN
    RAISE EXCEPTION 'redeem_invitation no tiene la forma esperada; falta aplicar la 061';
  END IF;
  EXECUTE v_new;
END;
$patch$;
