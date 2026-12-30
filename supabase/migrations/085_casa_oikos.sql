-- ============================================================
-- 085_casa_oikos.sql — CRM de Casa Oikos
--
-- oik_people      personas de la casa y su etapa (visitante → capacitación
--                 ADN → voluntario → liderazgo).
-- oik_spaces      espacios y habitaciones, con su aporte sugerido.
-- oik_events      agenda: Casa de Oración, Tiempos Oikos, talleres,
--                 reuniones y reservas de terceros.
-- oik_attendance  quién asistió a cada actividad.
-- oik_stays       hospedaje por habitación.
-- oik_prayers     peticiones de oración.
--
-- RLS: todos los miembros leen; agentes o más escriben; admin y
-- propietario aprueban reservas y hospedajes, configuran espacios y borran.
-- Una petición reservada solo la ven quien la registró, admin y propietario.
--
-- La base impide dos actividades aprobadas a la vez en un espacio que no es
-- compartido, y dos hospedajes aprobados a la vez en una habitación.
--
-- Solo la usa Casa Oikos (NEXT_PUBLIC_BRAND=oikos). En otras bases las
-- tablas quedan vacías. Idempotente.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS oik_people (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id            uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  full_name             text NOT NULL CHECK (length(btrim(full_name)) > 0),
  phone                 text,
  email                 text,
  stage                 text NOT NULL DEFAULT 'visitante'
                          CHECK (stage IN ('visitante', 'adn', 'voluntario', 'lider', 'inactivo')),
  service_area          text,
  church                text,
  university            text,
  adn_completed_on      date,
  commitment_signed_on  date,
  notes                 text,
  created_by            uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, id),
  -- El manual pide la Capacitación ADN antes de servir como voluntario.
  CONSTRAINT oik_people_volunteer_adn CHECK (stage <> 'voluntario' OR adn_completed_on IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS oik_spaces (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(btrim(name)) > 0),
  kind          text NOT NULL DEFAULT 'espacio' CHECK (kind IN ('espacio', 'habitacion')),
  floor         smallint,
  capacity      integer CHECK (capacity IS NULL OR capacity > 0),
  shared        boolean NOT NULL DEFAULT false,   -- admite varias actividades a la vez
  contribution  text,                             -- aporte sugerido, texto libre
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, id),
  UNIQUE (account_id, name)
);

CREATE TABLE IF NOT EXISTS oik_events (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind               text NOT NULL
                       CHECK (kind IN ('oracion', 'tiempo_oikos', 'taller', 'discipulado', 'reunion', 'reserva')),
  title              text NOT NULL CHECK (length(btrim(title)) > 0),
  space_id           uuid,
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  status             text NOT NULL DEFAULT 'solicitada'
                       CHECK (status IN ('solicitada', 'aprobada', 'cancelada')),
  responsible        text,
  contact_phone      text,
  contribution       numeric(10,2) CHECK (contribution IS NULL OR contribution >= 0),
  contribution_paid  boolean NOT NULL DEFAULT false,
  headcount          integer CHECK (headcount IS NULL OR headcount >= 0),
  notes              text,
  exclusive          boolean NOT NULL DEFAULT true, -- lo llena el trigger según oik_spaces.shared
  created_by         uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, id),
  CHECK (ends_at > starts_at),
  CONSTRAINT oik_events_space_fk FOREIGN KEY (account_id, space_id)
    REFERENCES oik_spaces(account_id, id) ON DELETE SET NULL (space_id),
  CONSTRAINT oik_events_no_overlap EXCLUDE USING gist (
    space_id WITH =, tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (status = 'aprobada' AND exclusive AND space_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_oik_events_when ON oik_events(account_id, starts_at);

CREATE TABLE IF NOT EXISTS oik_attendance (
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  event_id    uuid NOT NULL,
  person_id   uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, person_id),
  FOREIGN KEY (account_id, event_id) REFERENCES oik_events(account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, person_id) REFERENCES oik_people(account_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_oik_attendance_person ON oik_attendance(person_id);

CREATE TABLE IF NOT EXISTS oik_stays (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  room_id       uuid NOT NULL,
  guest_name    text NOT NULL CHECK (length(btrim(guest_name)) > 0),
  organization  text,
  phone         text,
  party_size    integer NOT NULL DEFAULT 1 CHECK (party_size > 0),
  arrives_on    date NOT NULL,
  leaves_on     date NOT NULL,
  status        text NOT NULL DEFAULT 'solicitada'
                  CHECK (status IN ('solicitada', 'aprobada', 'en_casa', 'finalizada', 'cancelada')),
  key_out       boolean NOT NULL DEFAULT false,
  contribution  numeric(10,2) CHECK (contribution IS NULL OR contribution >= 0),
  notes         text,
  created_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (leaves_on > arrives_on),
  FOREIGN KEY (account_id, room_id) REFERENCES oik_spaces(account_id, id) ON DELETE CASCADE,
  -- El día de salida queda libre para otra llegada.
  CONSTRAINT oik_stays_no_overlap EXCLUDE USING gist (
    room_id WITH =, daterange(arrives_on, leaves_on) WITH &&
  ) WHERE (status IN ('aprobada', 'en_casa'))
);
CREATE INDEX IF NOT EXISTS idx_oik_stays_when ON oik_stays(account_id, arrives_on);

CREATE TABLE IF NOT EXISTS oik_prayers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  request       text NOT NULL CHECK (length(btrim(request)) > 0),
  requested_by  text,                              -- vacío = anónima
  confidential  boolean NOT NULL DEFAULT false,
  status        text NOT NULL DEFAULT 'activa' CHECK (status IN ('activa', 'respondida', 'archivada')),
  answer        text,
  created_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_oik_prayers_status ON oik_prayers(account_id, status, created_at DESC);

-- ---- Reglas -------------------------------------------------
-- Solo admin y propietario aprueban, o cambian fecha y lugar de algo ya
-- aprobado. auth.uid() es NULL para el servidor (service role) y el SQL Editor.
CREATE OR REPLACE FUNCTION public.oik_events_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  NEW.exclusive := NOT COALESCE((SELECT s.shared FROM oik_spaces s WHERE s.id = NEW.space_id), false);
  IF auth.uid() IS NOT NULL AND NOT is_account_member(NEW.account_id, 'admin') THEN
    IF NEW.status = 'aprobada' AND (TG_OP = 'INSERT' OR OLD.status <> 'aprobada'
        OR (NEW.space_id, NEW.starts_at, NEW.ends_at) IS DISTINCT FROM (OLD.space_id, OLD.starts_at, OLD.ends_at)) THEN
      RAISE EXCEPTION 'Solo un líder puede aprobar o mover una actividad aprobada' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.oik_stays_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  IF NOT EXISTS (SELECT 1 FROM oik_spaces s WHERE s.id = NEW.room_id AND s.kind = 'habitacion') THEN
    RAISE EXCEPTION 'El hospedaje necesita una habitación' USING ERRCODE = '23514';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT is_account_member(NEW.account_id, 'admin') THEN
    IF NEW.status IN ('aprobada', 'en_casa', 'finalizada')
       AND (TG_OP = 'INSERT' OR OLD.status NOT IN ('aprobada', 'en_casa', 'finalizada')
        OR (NEW.room_id, NEW.arrives_on, NEW.leaves_on) IS DISTINCT FROM (OLD.room_id, OLD.arrives_on, OLD.leaves_on)) THEN
      RAISE EXCEPTION 'Solo un líder puede aprobar o mover un hospedaje aprobado' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Al cambiar "compartido" en un espacio se recalculan sus actividades futuras;
-- si ya hay choques, la restricción rechaza el cambio.
CREATE OR REPLACE FUNCTION public.oik_spaces_shared_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE oik_events SET updated_at = now() WHERE space_id = NEW.id AND ends_at > now();
  RETURN NEW;
END $$;

-- redeem_invitation borra la cuenta personal de quien acepta una invitación.
-- Este freno evita que se pierdan datos de la casa sin tener que redeclarar
-- esa función, que es distinta en cada base.
CREATE OR REPLACE FUNCTION public.oik_protect_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND (
       EXISTS (SELECT 1 FROM oik_people WHERE account_id = OLD.id)
    OR EXISTS (SELECT 1 FROM oik_spaces WHERE account_id = OLD.id)
    OR EXISTS (SELECT 1 FROM oik_events WHERE account_id = OLD.id)
    OR EXISTS (SELECT 1 FROM oik_prayers WHERE account_id = OLD.id)) THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;
  RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS oik_events_guard ON oik_events;
CREATE TRIGGER oik_events_guard BEFORE INSERT OR UPDATE ON oik_events
  FOR EACH ROW EXECUTE FUNCTION public.oik_events_guard();
DROP TRIGGER IF EXISTS oik_stays_guard ON oik_stays;
CREATE TRIGGER oik_stays_guard BEFORE INSERT OR UPDATE ON oik_stays
  FOR EACH ROW EXECUTE FUNCTION public.oik_stays_guard();
DROP TRIGGER IF EXISTS oik_spaces_shared_sync ON oik_spaces;
CREATE TRIGGER oik_spaces_shared_sync AFTER UPDATE OF shared ON oik_spaces
  FOR EACH ROW WHEN (OLD.shared IS DISTINCT FROM NEW.shared) EXECUTE FUNCTION public.oik_spaces_shared_sync();
DROP TRIGGER IF EXISTS oik_protect_account ON accounts;
CREATE TRIGGER oik_protect_account BEFORE DELETE ON accounts
  FOR EACH ROW EXECUTE FUNCTION public.oik_protect_account();
DROP TRIGGER IF EXISTS set_updated_at ON oik_people;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON oik_people
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON oik_prayers;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON oik_prayers
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

REVOKE ALL ON FUNCTION public.oik_events_guard(), public.oik_stays_guard(),
  public.oik_spaces_shared_sync(), public.oik_protect_account() FROM PUBLIC, anon, authenticated;

-- ---- RLS ----------------------------------------------------
DO $$
DECLARE t text; w text; d text;
BEGIN
  FOR t, w, d IN SELECT * FROM (VALUES
    ('oik_people', 'agent', 'admin'), ('oik_spaces', 'admin', 'admin'), ('oik_events', 'agent', 'admin'),
    ('oik_attendance', 'agent', 'agent'), ('oik_stays', 'agent', 'admin')) AS v(t, w, d)
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_delete', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (is_account_member(account_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT WITH CHECK (is_account_member(account_id, %L))', t || '_insert', t, w);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE USING (is_account_member(account_id, %L)) WITH CHECK (is_account_member(account_id, %L))', t || '_update', t, w, w);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE USING (is_account_member(account_id, %L))', t || '_delete', t, d);
  END LOOP;
END $$;

ALTER TABLE oik_prayers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS oik_prayers_select ON oik_prayers;
DROP POLICY IF EXISTS oik_prayers_insert ON oik_prayers;
DROP POLICY IF EXISTS oik_prayers_update ON oik_prayers;
DROP POLICY IF EXISTS oik_prayers_delete ON oik_prayers;
CREATE POLICY oik_prayers_select ON oik_prayers FOR SELECT USING (
  is_account_member(account_id)
  AND (NOT confidential OR created_by = auth.uid() OR is_account_member(account_id, 'admin')));
CREATE POLICY oik_prayers_insert ON oik_prayers FOR INSERT WITH CHECK (
  is_account_member(account_id, 'agent') AND created_by = auth.uid());
CREATE POLICY oik_prayers_update ON oik_prayers FOR UPDATE USING (
  is_account_member(account_id, 'agent')
  AND (NOT confidential OR created_by = auth.uid() OR is_account_member(account_id, 'admin')))
  WITH CHECK (is_account_member(account_id, 'agent')
  AND (NOT confidential OR created_by = auth.uid() OR is_account_member(account_id, 'admin')));
CREATE POLICY oik_prayers_delete ON oik_prayers FOR DELETE USING (
  is_account_member(account_id, 'agent') AND (created_by = auth.uid() OR is_account_member(account_id, 'admin')));
