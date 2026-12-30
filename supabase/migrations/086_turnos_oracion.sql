-- ============================================================
-- 086_turnos_oracion.sql — Turnos de la casa de oración (Casa Oikos)
--
-- oik_shifts        un turno: inicio, fin, motivo y cuántas personas necesita.
-- oik_shift_people  quién cubre cada turno.
--
-- RLS: todos los miembros leen; agentes o más crean, asignan y borran.
-- Requiere 085. Idempotente.
-- ============================================================

CREATE TABLE IF NOT EXISTS oik_shifts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  topic       text,
  needed      integer NOT NULL DEFAULT 1 CHECK (needed BETWEEN 1 AND 50),
  created_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, id),
  UNIQUE (account_id, starts_at, ends_at),   -- repetir la creación no duplica turnos
  CHECK (ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS oik_shift_people (
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  shift_id    uuid NOT NULL,
  person_id   uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shift_id, person_id),
  FOREIGN KEY (account_id, shift_id) REFERENCES oik_shifts(account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, person_id) REFERENCES oik_people(account_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_oik_shift_people_person ON oik_shift_people(person_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['oik_shifts', 'oik_shift_people'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_write', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (is_account_member(account_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (is_account_member(account_id, ''agent'')) WITH CHECK (is_account_member(account_id, ''agent''))', t || '_write', t);
  END LOOP;
END $$;

-- El freno de 085, ahora también con los turnos.
CREATE OR REPLACE FUNCTION public.oik_protect_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND (
       EXISTS (SELECT 1 FROM oik_people WHERE account_id = OLD.id)
    OR EXISTS (SELECT 1 FROM oik_spaces WHERE account_id = OLD.id)
    OR EXISTS (SELECT 1 FROM oik_events WHERE account_id = OLD.id)
    OR EXISTS (SELECT 1 FROM oik_shifts WHERE account_id = OLD.id)
    OR EXISTS (SELECT 1 FROM oik_prayers WHERE account_id = OLD.id)) THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.oik_protect_account() FROM PUBLIC, anon, authenticated;
