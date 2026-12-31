-- ============================================================
-- 085_diagnosticos_empresa.sql — Diagnóstico gratuito de Workcare
-- (Salud Digna): lo que cada empresa declara en el sitio web, su
-- resultado y los permisos de contacto que dio.
--
-- Llega por POST /api/v1/diagnostics desde el servicio del sitio. Solo ese
-- servicio escribe: el equipo lee. No guarda datos de salud.
--
-- Requiere la 084 (prospects). En EBIA no hace falta.
-- Idempotente — se puede ejecutar varias veces.
-- ============================================================

CREATE TABLE IF NOT EXISTS company_diagnostics (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Parte final, larga y al azar, de la dirección del resultado.
  code            text NOT NULL UNIQUE CHECK (length(code) >= 22),
  company         text NOT NULL,
  ruc             text,
  contact_name    text NOT NULL,
  contact_role    text NOT NULL,
  email           text NOT NULL,
  phone           text NOT NULL,
  meeting         text NOT NULL CHECK (meeting IN ('video', 'empresa', 'sede')),
  workers         integer NOT NULL CHECK (workers > 0),
  activity        text NOT NULL,
  score           smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  level           text NOT NULL CHECK (level IN ('empezar', 'camino', 'avanzado')),
  -- Puntos con su área, nombre, respuesta y paso, en orden de prioridad.
  points          jsonb NOT NULL,
  -- Lo que respondió, para volver a mostrar el resultado en el sitio.
  profile         jsonb NOT NULL,
  answers         jsonb NOT NULL,
  -- Permisos: informe y reunión (siempre) e información comercial (opcional).
  consent_at      timestamptz NOT NULL,
  marketing_at    timestamptz,
  policy_version  text NOT NULL,
  contact_id      uuid REFERENCES contacts(id) ON DELETE SET NULL,
  prospect_id     uuid REFERENCES prospects(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_company_diagnostics_account ON company_diagnostics(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_company_diagnostics_prospect ON company_diagnostics(prospect_id) WHERE prospect_id IS NOT NULL;

ALTER TABLE company_diagnostics ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_diagnostics_select ON company_diagnostics;
CREATE POLICY company_diagnostics_select ON company_diagnostics FOR SELECT USING (is_account_member(account_id));
-- Derecho de eliminación de quien dejó sus datos.
DROP POLICY IF EXISTS company_diagnostics_delete ON company_diagnostics;
CREATE POLICY company_diagnostics_delete ON company_diagnostics FOR DELETE USING (is_account_member(account_id, 'admin'));

-- Aviso en la campana. La misma lista de la 077, por si esta base no la lleva.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'quote_pending_approval', 'quote_approved',
                  'quote_returned', 'site_lead',
                  'contract_pending_approval', 'contract_approved', 'contract_returned'));
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS link text;

-- ---- redeem_invitation: contar los diagnósticos como datos -------
-- Igual que en la 084: aceptar una invitación borra la cuenta anterior si
-- está vacía. Se ajusta la versión que ya tenga cada base.
DO $patch$
DECLARE
  v_def text := pg_get_functiondef('public.redeem_invitation(text)'::regprocedure);
  v_new text;
BEGIN
  IF v_def ~* 'from\s+company_diagnostics\s+where' THEN
    RETURN;
  END IF;
  v_new := replace(
    v_def,
    'UNION ALL SELECT 1 FROM ad_referrals WHERE account_id = v_old_account_id',
    'UNION ALL SELECT 1 FROM ad_referrals WHERE account_id = v_old_account_id' || chr(10) ||
    '    UNION ALL SELECT 1 FROM company_diagnostics WHERE account_id = v_old_account_id'
  );
  IF v_new = v_def THEN
    RAISE EXCEPTION 'redeem_invitation no tiene la forma esperada; falta aplicar la 061';
  END IF;
  EXECUTE v_new;
END;
$patch$;
