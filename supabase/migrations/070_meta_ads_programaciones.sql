-- ============================================================
-- 070_meta_ads_programaciones.sql — Meta Ads (EBIA): pausar, activar y
-- programar campañas desde el CRM.
--
-- meta_ads_schedules  programaciones por campaña: una vez (run_at) o
--                     semanal (días ISO 1=lunes…7=domingo + hora HH:MM,
--                     hora de Ecuador). next_run_at lo calcula el trigger.
-- meta_ads_log        historial de cada cambio de estado, manual o
--                     programado, con su resultado.
--
-- El reloj es /api/automations/cron (pg_cron cada minuto): reclama las
-- programaciones vencidas con meta_ads_claim_due() y ejecuta el escenario
-- de Make que cambia el estado de la campaña.
--
-- RLS: todos los miembros leen. Admin y propietario crean, editan y
-- borran programaciones. El historial lo escribe solo el servidor.
--
-- Idempotente — se puede ejecutar varias veces.
-- ============================================================

CREATE TABLE IF NOT EXISTS meta_ads_schedules (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign_id    text NOT NULL CHECK (campaign_id ~ '^[0-9]{6,25}$'),
  campaign_name  text,
  action         text NOT NULL CHECK (action IN ('ACTIVE', 'PAUSED')),
  kind           text NOT NULL CHECK (kind IN ('once', 'weekly')),
  run_at         timestamptz,
  time_of_day    text CHECK (time_of_day IS NULL OR time_of_day ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  weekdays       smallint[] NOT NULL DEFAULT '{}',
  enabled        boolean NOT NULL DEFAULT true,
  next_run_at    timestamptz,
  last_run_at    timestamptz,
  note           text,
  created_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meta_ads_schedules_shape CHECK (
    (kind = 'once' AND run_at IS NOT NULL)
    OR (kind = 'weekly' AND time_of_day IS NOT NULL AND cardinality(weekdays) > 0
        AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[])
  )
);

CREATE INDEX IF NOT EXISTS idx_meta_ads_schedules_account ON meta_ads_schedules(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_meta_ads_schedules_due ON meta_ads_schedules(next_run_at) WHERE enabled;

CREATE TABLE IF NOT EXISTS meta_ads_log (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign_id    text NOT NULL,
  campaign_name  text,
  action         text NOT NULL,
  source         text NOT NULL CHECK (source IN ('manual', 'programado')),
  schedule_id    uuid REFERENCES meta_ads_schedules(id) ON DELETE SET NULL,
  user_id        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ok             boolean NOT NULL,
  error          text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_meta_ads_log_account ON meta_ads_log(account_id, created_at DESC);

-- ---- Próxima ejecución -------------------------------------
-- Primera ocurrencia estrictamente posterior a p_after, en hora de Ecuador.
CREATE OR REPLACE FUNCTION public.meta_ads_next_run(
  p_kind text,
  p_run_at timestamptz,
  p_time text,
  p_weekdays smallint[],
  p_after timestamptz
) RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_day date;
  v_candidate timestamptz;
BEGIN
  IF p_kind = 'once' THEN
    RETURN CASE WHEN p_run_at > p_after THEN p_run_at ELSE NULL END;
  END IF;
  IF p_time IS NULL OR p_weekdays IS NULL OR cardinality(p_weekdays) = 0 THEN
    RETURN NULL;
  END IF;
  v_day := (p_after AT TIME ZONE 'America/Guayaquil')::date;
  FOR i IN 0..7 LOOP
    IF extract(isodow FROM v_day + i)::smallint = ANY (p_weekdays) THEN
      v_candidate := ((v_day + i) + p_time::time) AT TIME ZONE 'America/Guayaquil';
      IF v_candidate > p_after THEN
        RETURN v_candidate;
      END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.meta_ads_schedules_touch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.enabled THEN
    NEW.next_run_at := meta_ads_next_run(
      NEW.kind, NEW.run_at, NEW.time_of_day, NEW.weekdays,
      GREATEST(now(), COALESCE(NEW.last_run_at, '-infinity'::timestamptz))
    );
    IF NEW.next_run_at IS NULL THEN
      IF TG_OP = 'INSERT' OR NEW.last_run_at IS NULL THEN
        RAISE EXCEPTION 'La fecha programada ya pasó.' USING ERRCODE = '22023';
      END IF;
      -- Programación de una sola vez que ya se ejecutó.
      NEW.enabled := false;
    END IF;
  ELSE
    NEW.next_run_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS meta_ads_schedules_touch ON meta_ads_schedules;
CREATE TRIGGER meta_ads_schedules_touch BEFORE INSERT OR UPDATE ON meta_ads_schedules
  FOR EACH ROW EXECUTE FUNCTION public.meta_ads_schedules_touch();

-- ---- Reloj ---------------------------------------------------
-- Reclama las programaciones vencidas (y avanza su próxima ejecución en la
-- misma sentencia, así dos relojes simultáneos no ejecutan la misma). Las
-- que llevan más de 2 horas vencidas (el CRM estuvo caído) se avanzan sin
-- ejecutar y quedan en el historial como omitidas.
CREATE OR REPLACE FUNCTION public.meta_ads_claim_due(p_limit integer DEFAULT 20)
RETURNS SETOF meta_ads_schedules
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  WITH stale AS (
    UPDATE meta_ads_schedules s
       SET last_run_at = now()
     WHERE s.id IN (
       SELECT id FROM meta_ads_schedules
        WHERE enabled AND next_run_at <= now() - interval '2 hours'
        FOR UPDATE SKIP LOCKED
     )
    RETURNING s.*
  )
  INSERT INTO meta_ads_log (account_id, campaign_id, campaign_name, action, source, schedule_id, user_id, ok, error)
  SELECT account_id, campaign_id, campaign_name, action, 'programado', id, created_by, false,
         'Omitida: el CRM no estuvo disponible a la hora programada.'
    FROM stale;

  RETURN QUERY
  UPDATE meta_ads_schedules s
     SET last_run_at = now()
   WHERE s.id IN (
     SELECT id FROM meta_ads_schedules
      WHERE enabled AND next_run_at <= now()
      ORDER BY next_run_at
      LIMIT GREATEST(1, LEAST(p_limit, 100))
      FOR UPDATE SKIP LOCKED
   )
  RETURNING s.*;
END;
$$;

-- ---- RLS ----------------------------------------------------
ALTER TABLE meta_ads_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_ads_log       ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meta_ads_schedules_select ON meta_ads_schedules;
DROP POLICY IF EXISTS meta_ads_schedules_insert ON meta_ads_schedules;
DROP POLICY IF EXISTS meta_ads_schedules_update ON meta_ads_schedules;
DROP POLICY IF EXISTS meta_ads_schedules_delete ON meta_ads_schedules;
CREATE POLICY meta_ads_schedules_select ON meta_ads_schedules FOR SELECT USING (is_account_member(account_id));
CREATE POLICY meta_ads_schedules_insert ON meta_ads_schedules FOR INSERT WITH CHECK (
  is_account_member(account_id, 'admin') AND created_by = auth.uid()
);
CREATE POLICY meta_ads_schedules_update ON meta_ads_schedules FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY meta_ads_schedules_delete ON meta_ads_schedules FOR DELETE USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS meta_ads_log_select ON meta_ads_log;
CREATE POLICY meta_ads_log_select ON meta_ads_log FOR SELECT USING (is_account_member(account_id));

REVOKE ALL ON FUNCTION public.meta_ads_claim_due(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.meta_ads_claim_due(integer) TO service_role;
REVOKE ALL ON FUNCTION public.meta_ads_schedules_touch() FROM PUBLIC, anon, authenticated;
