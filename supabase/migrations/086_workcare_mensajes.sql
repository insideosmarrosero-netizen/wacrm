-- ============================================================
-- 086_workcare_mensajes.sql — Recorrido automático de Workcare
-- (Salud Digna): permisos de contacto, bajas y mensajes enviados.
--
-- Nace apagado: sin una fila en workcare_settings, o con mode 'apagado',
-- no se envía nada. El equipo lee; solo el servidor escribe.
--
-- Requiere la 085. En EBIA no hace falta.
-- Idempotente — se puede ejecutar varias veces.
-- ============================================================

CREATE TABLE IF NOT EXISTS workcare_settings (
  account_id    uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  mode          text NOT NULL DEFAULT 'apagado' CHECK (mode IN ('apagado', 'prueba', 'activo')),
  -- Solo cuenta lo que llega después: encender nunca escribe a los anteriores.
  active_since  timestamptz,
  test_email    text,
  test_phone    text,
  -- Última vez que pasó el reloj que mueve los envíos.
  last_tick     timestamptz,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Empresas en el recorrido, una por contacto.
CREATE TABLE IF NOT EXISTS workcare_leads (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id    uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  source        text NOT NULL CHECK (source IN ('whatsapp', 'sitio')),
  -- Parte final, al azar, del enlace para darse de baja.
  token         text NOT NULL UNIQUE CHECK (length(token) >= 32),
  started_at    timestamptz NOT NULL DEFAULT now(),
  stopped_at    timestamptz,
  stop_reason   text,
  UNIQUE (account_id, contact_id)
);

-- Registro de quién autorizó y quién pidió la baja. Solo se agregan filas:
-- vale la última. El correo y el teléfono se guardan aparte para respetar
-- una baja aunque se borre el contacto.
CREATE TABLE IF NOT EXISTS workcare_permissions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id    uuid REFERENCES contacts(id) ON DELETE SET NULL,
  email         text,
  phone         text,
  -- informe: resultado y reunión. informacion: mensajes comerciales.
  kind          text NOT NULL CHECK (kind IN ('informe', 'informacion')),
  granted       boolean NOT NULL,
  source        text NOT NULL CHECK (source IN ('sitio', 'whatsapp', 'enlace', 'equipo')),
  detail        text,
  recorded_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (contact_id IS NOT NULL OR email IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_workcare_permissions_contact ON workcare_permissions(account_id, contact_id);
CREATE INDEX IF NOT EXISTS idx_workcare_permissions_email ON workcare_permissions(account_id, email);
CREATE INDEX IF NOT EXISTS idx_workcare_permissions_phone ON workcare_permissions(account_id, phone);

-- Cada envío se anota antes de salir: la clave impide repetirlo.
CREATE TABLE IF NOT EXISTS workcare_messages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id    uuid REFERENCES contacts(id) ON DELETE SET NULL,
  dedupe_key    text NOT NULL,
  step          text NOT NULL,
  channel       text NOT NULL CHECK (channel IN ('correo', 'whatsapp', 'aviso')),
  recipient     text,
  status        text NOT NULL DEFAULT 'enviando' CHECK (status IN ('enviando', 'enviado', 'error', 'omitido')),
  detail        text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz,
  UNIQUE (account_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_workcare_messages_recent ON workcare_messages(account_id, created_at DESC);

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['workcare_settings', 'workcare_leads', 'workcare_permissions', 'workcare_messages'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (is_account_member(account_id))', t || '_select', t);
  END LOOP;
END;
$rls$;

-- ---- redeem_invitation: contar estas tablas como datos -----------
-- Igual que en la 085.
DO $patch$
DECLARE
  v_def text := pg_get_functiondef('public.redeem_invitation(text)'::regprocedure);
  v_new text;
BEGIN
  IF v_def ~* 'from\s+workcare_settings\s+where' THEN
    RETURN;
  END IF;
  v_new := replace(
    v_def,
    'UNION ALL SELECT 1 FROM ad_referrals WHERE account_id = v_old_account_id',
    'UNION ALL SELECT 1 FROM ad_referrals WHERE account_id = v_old_account_id' || chr(10) ||
    '    UNION ALL SELECT 1 FROM workcare_settings WHERE account_id = v_old_account_id' || chr(10) ||
    '    UNION ALL SELECT 1 FROM workcare_leads WHERE account_id = v_old_account_id' || chr(10) ||
    '    UNION ALL SELECT 1 FROM workcare_permissions WHERE account_id = v_old_account_id' || chr(10) ||
    '    UNION ALL SELECT 1 FROM workcare_messages WHERE account_id = v_old_account_id'
  );
  IF v_new = v_def THEN
    RAISE EXCEPTION 'redeem_invitation no tiene la forma esperada; falta aplicar la 061';
  END IF;
  EXECUTE v_new;
END;
$patch$;
