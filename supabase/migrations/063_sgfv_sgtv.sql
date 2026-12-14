-- ============================================================
-- 063_sgfv_sgtv.sql — Ajustes de Farmacovigilancia (PFV-002 a
-- PFV-009) y módulo de Tecnovigilancia (PTV-001 a PTV-005) de EBIA.
--
-- Fuentes:
--   * PFV-002/003/006/007/008/009: reconstrucciones controladas de
--     trabajo (no son copias firmadas). Las reglas que dependen de ellas
--     quedan marcadas y deben validarse contra las copias oficiales.
--   * PTV-001 a PTV-005 v1.0 (02/08/2026): documentos controlados.
--
-- Cambios:
--   1. Roles por sistema (fv / tv) en fv_members.
--   2. FV: estado "evaluacion_completada", evaluación ampliada
--      (PFV-002 §5), versiones inmutables de la evaluación,
--      beneficio-riesgo ampliado, documento enviado a ARCSA, bloqueo de
--      cierre con CAPA abierta.
--   3. FV: productos y PSUR/PBRER (PFV-006 + ACT-FV-003), evaluaciones
--      beneficio-riesgo (PFV-007 + FFV-008).
--   4. Comunes FV/TV: auditorías, hallazgos y CAPA (PFV-008, PTV-004),
--      capacitación e inducción (PFV-009, PTV-005), control documental
--      (EV-FV-007, FTV-004).
--   5. TV: casos TV-AAAA-#### (PTV-001/002, FTV-001/002, RTV-001),
--      custodia de evidencia, reportes a CNTV/UZTV con plazos de
--      48 h / 10 días / 30 días, alertas, FSCA y retiros con
--      conciliación de unidades (PTV-003, RTV-002).
--
-- Mismo modelo que 062: lectura por RLS para el personal designado del
-- sistema, escritura solo por RPC, audit log inmutable, nada se borra.
-- Idempotente.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Roles por sistema
-- ------------------------------------------------------------
ALTER TABLE fv_members ADD COLUMN IF NOT EXISTS system text NOT NULL DEFAULT 'fv';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fv_members_system_check') THEN
    ALTER TABLE fv_members ADD CONSTRAINT fv_members_system_check CHECK (system IN ('fv', 'tv'));
  END IF;
END;
$$;

DROP INDEX IF EXISTS fv_members_active_user_uidx;
DROP INDEX IF EXISTS fv_members_active_rfv_uidx;
DROP INDEX IF EXISTS fv_members_active_suplente_uidx;
CREATE UNIQUE INDEX IF NOT EXISTS fv_members_active_user_sys_uidx
  ON fv_members (account_id, system, user_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS fv_members_active_rfv_sys_uidx
  ON fv_members (account_id, system) WHERE revoked_at IS NULL AND fv_role = 'rfv';
CREATE UNIQUE INDEX IF NOT EXISTS fv_members_active_suplente_sys_uidx
  ON fv_members (account_id, system) WHERE revoked_at IS NULL AND fv_role = 'suplente';

-- Rol del usuario actual en un sistema (NULL = cualquiera de los dos).
CREATE OR REPLACE FUNCTION public.sg_has_role(p_account uuid, p_system text, p_roles text[] DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT is_account_member(p_account)
     AND EXISTS (
       SELECT 1 FROM fv_members m
       WHERE m.account_id = p_account
         AND m.user_id = auth.uid()
         AND m.revoked_at IS NULL
         AND (p_system IS NULL OR m.system = p_system)
         AND (p_roles IS NULL OR m.fv_role = ANY (p_roles))
     );
$$;

CREATE OR REPLACE FUNCTION public.fv_has_role(p_account uuid, p_roles text[] DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT sg_has_role(p_account, 'fv', p_roles);
$$;

CREATE OR REPLACE FUNCTION public.sg_require(p_account uuid, p_system text, p_roles text[])
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT sg_has_role(p_account, p_system, p_roles) THEN
    RAISE EXCEPTION 'No tienes permiso para esta acción en el sistema de %',
      CASE p_system WHEN 'tv' THEN 'Tecnovigilancia' ELSE 'Farmacovigilancia' END
      USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_responsible(p_account uuid, p_system text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT user_id FROM fv_members
   WHERE account_id = p_account AND system = p_system AND revoked_at IS NULL
     AND fv_role IN ('rfv', 'suplente')
   ORDER BY (fv_role = 'rfv') DESC LIMIT 1;
$$;

DROP FUNCTION IF EXISTS public.fv_set_member(uuid, uuid, text, text);
CREATE OR REPLACE FUNCTION public.fv_set_member(
  p_account uuid, p_user uuid, p_role text, p_notes text DEFAULT NULL, p_system text DEFAULT 'fv')
RETURNS fv_members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_members;
BEGIN
  IF NOT is_account_member(p_account, 'admin') THEN
    RAISE EXCEPTION 'Solo un administrador de la cuenta puede designar personal' USING ERRCODE = '42501';
  END IF;
  IF p_system NOT IN ('fv', 'tv') THEN
    RAISE EXCEPTION 'Sistema no válido' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE user_id = p_user AND account_id = p_account) THEN
    RAISE EXCEPTION 'La persona no pertenece a esta cuenta' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Designación ' || p_system || ' ' || p_role);
  UPDATE fv_members
     SET revoked_at = now(), revoked_by = auth.uid(), revoke_reason = 'Reemplazado por nueva designación'
   WHERE account_id = p_account AND system = p_system AND revoked_at IS NULL
     AND (user_id = p_user OR (p_role IN ('rfv', 'suplente') AND fv_role = p_role));
  INSERT INTO fv_members (account_id, user_id, fv_role, notes, designated_by, system)
  VALUES (p_account, p_user, p_role, p_notes, auth.uid(), p_system)
  RETURNING * INTO v;
  INSERT INTO fv_settings (account_id) VALUES (p_account) ON CONFLICT DO NOTHING;
  RETURN v;
END;
$$;

-- ------------------------------------------------------------
-- Utilidades comunes
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sg_counters (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  kind       text NOT NULL,
  year       int  NOT NULL,
  last_seq   int  NOT NULL,
  PRIMARY KEY (account_id, kind, year)
);
ALTER TABLE sg_counters ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.sg_next_code(p_account uuid, p_kind text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_year int := extract(year FROM now() AT TIME ZONE 'America/Guayaquil')::int;
  v_seq int;
BEGIN
  INSERT INTO sg_counters (account_id, kind, year, last_seq) VALUES (p_account, p_kind, v_year, 1)
  ON CONFLICT (account_id, kind, year) DO UPDATE SET last_seq = sg_counters.last_seq + 1
  RETURNING last_seq INTO v_seq;
  RETURN format('%s-%s-%s', p_kind, v_year, lpad(v_seq::text, 4, '0'));
END;
$$;

-- Actualiza columnas permitidas de cualquier tabla desde un jsonb.
CREATE OR REPLACE FUNCTION public.sg_apply_patch(p_table regclass, p_id uuid, p jsonb, p_allowed text[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sets text;
  v_bad text;
BEGIN
  IF p IS NULL OR p = '{}'::jsonb THEN
    RETURN;
  END IF;
  SELECT string_agg(k, ', ') INTO v_bad
  FROM jsonb_object_keys(p) k WHERE NOT (k = ANY (p_allowed));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Campos no editables en este paso: %', v_bad USING ERRCODE = '22023';
  END IF;
  SELECT string_agg(
           CASE
             WHEN a.atttypid = 'text[]'::regtype THEN
               format('%I = CASE WHEN jsonb_typeof($1->%L) = ''array'' THEN ARRAY(SELECT jsonb_array_elements_text($1->%L)) ELSE NULL END', k, k, k)
             ELSE
               format('%I = nullif($1->>%L, '''')::%s', k, k, format_type(a.atttypid, a.atttypmod))
           END, ', ')
    INTO v_sets
  FROM jsonb_object_keys(p) k
  JOIN pg_attribute a ON a.attrelid = p_table AND a.attname = k AND NOT a.attisdropped;
  IF v_sets IS NULL THEN
    RETURN;
  END IF;
  EXECUTE format('UPDATE %s SET %s WHERE id = $2', p_table, v_sets) USING p, p_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_apply_patch(p_case uuid, p jsonb, p_allowed text[])
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT sg_apply_patch('public.fv_cases'::regclass, p_case, p, p_allowed);
$$;

CREATE OR REPLACE FUNCTION public.sg_need(p jsonb, p_fields text[])
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY p_fields LOOP
    IF coalesce(trim(p ->> f), '') = '' THEN
      RAISE EXCEPTION 'Falta completar: %', f USING ERRCODE = '22023';
    END IF;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- Parámetros de TV (PTV-002 §12)
-- ------------------------------------------------------------
ALTER TABLE fv_settings
  ADD COLUMN IF NOT EXISTS tv_public_health_hours int NOT NULL DEFAULT 48,
  ADD COLUMN IF NOT EXISTS tv_serious_days int NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS tv_other_days int NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS tv_final_report_months int NOT NULL DEFAULT 6;

CREATE OR REPLACE FUNCTION public.fv_update_settings(p_account uuid, p jsonb)
RETURNS fv_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_settings;
BEGIN
  IF NOT (is_account_member(p_account, 'admin') OR sg_has_role(p_account, NULL, ARRAY['rfv'])) THEN
    RAISE EXCEPTION 'Solo un Responsable o un administrador pueden cambiar los plazos' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(p ->> 'reason'), '') = '' THEN
    RAISE EXCEPTION 'Justifica el cambio de plazos' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p ->> 'reason');
  INSERT INTO fv_settings (account_id) VALUES (p_account) ON CONFLICT DO NOTHING;
  UPDATE fv_settings SET
    serious_deadline_days    = coalesce(nullif(p ->> 'serious_deadline_days', '')::int, serious_deadline_days),
    serious_deadline_kind    = coalesce(nullif(p ->> 'serious_deadline_kind', ''), serious_deadline_kind),
    nonserious_deadline_days = CASE WHEN p ? 'nonserious_deadline_days'
                                    THEN nullif(p ->> 'nonserious_deadline_days', '')::int
                                    ELSE nonserious_deadline_days END,
    nonserious_deadline_kind = coalesce(nullif(p ->> 'nonserious_deadline_kind', ''), nonserious_deadline_kind),
    tv_public_health_hours   = coalesce(nullif(p ->> 'tv_public_health_hours', '')::int, tv_public_health_hours),
    tv_serious_days          = coalesce(nullif(p ->> 'tv_serious_days', '')::int, tv_serious_days),
    tv_other_days            = coalesce(nullif(p ->> 'tv_other_days', '')::int, tv_other_days),
    tv_final_report_months   = coalesce(nullif(p ->> 'tv_final_report_months', '')::int, tv_final_report_months),
    updated_at = now(), updated_by = auth.uid()
  WHERE account_id = p_account
  RETURNING * INTO v;
  RETURN v;
END;
$$;

-- ------------------------------------------------------------
-- 2. Ajustes de los casos FV (PFV-002 / PFV-003)
-- ------------------------------------------------------------
ALTER TABLE fv_cases
  ADD COLUMN IF NOT EXISTS indication text,
  ADD COLUMN IF NOT EXISTS dose text,
  ADD COLUMN IF NOT EXISTS route text,
  ADD COLUMN IF NOT EXISTS therapy_start date,
  ADD COLUMN IF NOT EXISTS therapy_end date,
  ADD COLUMN IF NOT EXISTS dechallenge text,
  ADD COLUMN IF NOT EXISTS rechallenge text,
  ADD COLUMN IF NOT EXISTS alternative_causes text,
  ADD COLUMN IF NOT EXISTS external_info text;

ALTER TABLE fv_cases DROP CONSTRAINT IF EXISTS fv_cases_status_check;
ALTER TABLE fv_cases ADD CONSTRAINT fv_cases_status_check CHECK (status IN (
  'nuevo', 'pendiente_informacion', 'en_evaluacion', 'evaluacion_completada',
  'notificacion_pendiente', 'no_reportable', 'notificado', 'en_seguimiento', 'cerrado', 'anulado'));
ALTER TABLE fv_cases DROP CONSTRAINT IF EXISTS fv_cases_benefit_risk_check;
ALTER TABLE fv_cases ADD CONSTRAINT fv_cases_benefit_risk_check CHECK (benefit_risk IN (
  'sin_cambio', 'requiere_revision', 'posible_senal', 'escalamiento'));
ALTER TABLE fv_cases DROP CONSTRAINT IF EXISTS fv_cases_dechallenge_check;
ALTER TABLE fv_cases ADD CONSTRAINT fv_cases_dechallenge_check CHECK (dechallenge IN ('positiva', 'negativa', 'no_aplica', 'desconocida'));
ALTER TABLE fv_cases DROP CONSTRAINT IF EXISTS fv_cases_rechallenge_check;
ALTER TABLE fv_cases ADD CONSTRAINT fv_cases_rechallenge_check CHECK (rechallenge IN ('positiva', 'negativa', 'no_aplica', 'desconocida'));

ALTER TABLE fv_official_reports ADD COLUMN IF NOT EXISTS sent_document_attachment_id uuid REFERENCES fv_attachments(id) ON DELETE RESTRICT;

-- Versiones inmutables de la evaluación (PFV-002 §7: "sin sobrescribir").
CREATE TABLE IF NOT EXISTS fv_evaluation_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  case_id     uuid NOT NULL REFERENCES fv_cases(id) ON DELETE RESTRICT,
  version     int  NOT NULL,
  data        jsonb NOT NULL,
  reason      text,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, version)
);

-- ------------------------------------------------------------
-- 3. FV: productos y PSUR/PBRER (PFV-006)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fv_products (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id               uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  product_name             text NOT NULL,
  active_ingredient        text,
  sanitary_registration    text,
  manufacturer             text,
  authorization_date       date,
  international_birth_date date,
  commercial_status        text NOT NULL DEFAULT 'registrado' CHECK (commercial_status IN (
                             'registrado', 'importado', 'comercializado', 'suspendido', 'discontinuado')),
  commercialization_start  date,
  notes                    text,
  active                   boolean NOT NULL DEFAULT true,
  created_by               uuid,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fv_psur (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id           uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  product_id           uuid NOT NULL REFERENCES fv_products(id) ON DELETE RESTRICT,
  report_kind          text NOT NULL DEFAULT 'PSUR' CHECK (report_kind IN ('PSUR', 'PBRER')),
  period_start         date,
  period_end           date,
  due_date             date,
  status               text NOT NULL DEFAULT 'planificado' CHECK (status IN (
                         'planificado', 'en_elaboracion', 'en_revision', 'aprobado', 'presentado', 'no_aplica')),
  version              int NOT NULL DEFAULT 1,
  elaborated_by        text,
  reviewed_by          text,
  approved_by          text,
  submitted_at         date,
  submission_reference text,
  not_applicable_reason text,
  review_on_change     text,
  notes                text,
  created_by           uuid,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- FV: evaluaciones beneficio-riesgo (PFV-007 / FFV-008)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fv_br_evaluations (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id             uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  code                   text NOT NULL,
  product_id             uuid REFERENCES fv_products(id) ON DELETE RESTRICT,
  product_text           text,
  case_id                uuid REFERENCES fv_cases(id) ON DELETE RESTRICT,
  origin                 text NOT NULL CHECK (origin IN ('caso_individual', 'tendencia', 'psur', 'alerta_regulatoria',
                           'fabricante', 'literatura', 'ficha_tecnica', 'medida_internacional', 'senal', 'requerimiento_arcsa')),
  reason                 text NOT NULL,
  source                 text,
  risk_identified        text,
  evidence_summary       text,
  frequency_severity     text,
  expected_benefit       text,
  affected_population    text,
  existing_measures      text,
  potential_impact       text,
  conclusion             text,
  classification         text CHECK (classification IN ('sin_cambio', 'vigilancia_reforzada', 'posible_senal',
                           'cambio_relevante', 'medida_minimizacion', 'comunicacion_inmediata')),
  communication_required boolean NOT NULL DEFAULT false,
  communication_channel  text,
  communicated_at        timestamptz,
  communication_reference text,
  actions                text,
  status                 text NOT NULL DEFAULT 'abierta' CHECK (status IN ('abierta', 'evaluada', 'comunicada', 'cerrada')),
  evaluated_by           uuid,
  evaluated_at           timestamptz,
  closed_by              uuid,
  closed_at              timestamptz,
  closure_note           text,
  created_by             uuid,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, code)
);

-- ------------------------------------------------------------
-- 4. Comunes FV/TV: auditorías, hallazgos, CAPA, capacitación,
--    documentos
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sg_audits (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  system             text NOT NULL CHECK (system IN ('fv', 'tv')),
  code               text NOT NULL,
  objective          text NOT NULL,
  scope              text,
  criteria           text,
  auditor_name       text,
  planned_date       date,
  executed_date      date,
  method             text,
  sample             text,
  participants       text,
  documents_reviewed text,
  conclusion         text,
  report_date        date,
  followup_date      date,
  status             text NOT NULL DEFAULT 'planificada' CHECK (status IN ('planificada', 'en_ejecucion', 'informe_emitido', 'cerrada', 'cancelada')),
  created_by         uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, code)
);

CREATE TABLE IF NOT EXISTS sg_findings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  system         text NOT NULL CHECK (system IN ('fv', 'tv')),
  audit_id       uuid NOT NULL REFERENCES sg_audits(id) ON DELETE RESTRICT,
  classification text NOT NULL CHECK (classification IN ('nc_critica', 'nc_mayor', 'nc_menor', 'observacion', 'oportunidad_mejora')),
  requirement    text NOT NULL,
  evidence       text NOT NULL,
  plan_due_at    timestamptz,
  status         text NOT NULL DEFAULT 'abierto' CHECK (status IN ('abierto', 'en_tratamiento', 'cerrado')),
  closure_note   text,
  closed_by      uuid,
  closed_at      timestamptz,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sg_capas (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id               uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  system                   text NOT NULL CHECK (system IN ('fv', 'tv')),
  code                     text NOT NULL,
  source_type              text NOT NULL CHECK (source_type IN ('hallazgo', 'caso', 'beneficio_riesgo', 'alerta', 'otro')),
  finding_id               uuid REFERENCES sg_findings(id) ON DELETE RESTRICT,
  fv_case_id               uuid REFERENCES fv_cases(id) ON DELETE RESTRICT,
  tv_case_id               uuid,
  br_id                    uuid REFERENCES fv_br_evaluations(id) ON DELETE RESTRICT,
  alert_id                 uuid,
  description              text NOT NULL,
  correction               text,
  root_cause               text,
  corrective_action        text,
  preventive_action        text,
  responsible_user         uuid,
  due_date                 date,
  effectiveness_criteria   text,
  implementation_note      text,
  implemented_at           timestamptz,
  effectiveness_result     text,
  effectiveness_verified_by uuid,
  effectiveness_verified_at timestamptz,
  status                   text NOT NULL DEFAULT 'abierta' CHECK (status IN ('abierta', 'implementada', 'cerrada', 'cancelada')),
  cancel_reason            text,
  created_by               uuid,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, code)
);

CREATE TABLE IF NOT EXISTS sg_trainings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  system            text NOT NULL CHECK (system IN ('fv', 'tv')),
  kind              text NOT NULL DEFAULT 'capacitacion' CHECK (kind IN ('capacitacion', 'induccion', 'refuerzo', 'extraordinaria')),
  cycle_year        int NOT NULL,
  topic             text NOT NULL,
  objective         text,
  audience          text,
  modality          text CHECK (modality IN ('presencial', 'virtual', 'taller', 'autoformacion', 'externa')),
  instructor        text,
  planned_date      date,
  duration_hours    numeric(5, 1),
  evaluation_method text,
  status            text NOT NULL DEFAULT 'planificada' CHECK (status IN ('planificada', 'ejecutada', 'cancelada')),
  executed_date     date,
  effectiveness     text,
  notes             text,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sg_training_attendance (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  system              text NOT NULL CHECK (system IN ('fv', 'tv')),
  training_id         uuid NOT NULL REFERENCES sg_trainings(id) ON DELETE RESTRICT,
  user_id             uuid,
  person_name         text NOT NULL,
  role_area           text,
  attended            boolean NOT NULL DEFAULT true,
  evaluation_result   text,
  passed              boolean,
  needs_reinforcement boolean NOT NULL DEFAULT false,
  notes               text,
  created_by          uuid,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sg_documents (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  system            text NOT NULL CHECK (system IN ('fv', 'tv')),
  code              text NOT NULL,
  title             text NOT NULL,
  doc_type          text NOT NULL CHECK (doc_type IN ('manual', 'politica', 'procedimiento', 'formulario', 'registro', 'plan', 'acta', 'evidencia', 'otro')),
  version           text NOT NULL DEFAULT '1.0',
  status            text NOT NULL DEFAULT 'por_cargar' CHECK (status IN ('por_cargar', 'borrador', 'vigente', 'obsoleto')),
  is_reconstruction boolean NOT NULL DEFAULT false,
  effective_date    date,
  obsoleted_at      timestamptz,
  notes             text,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, system, code, version)
);

CREATE TABLE IF NOT EXISTS sg_document_distribution (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  system         text NOT NULL CHECK (system IN ('fv', 'tv')),
  document_id    uuid NOT NULL REFERENCES sg_documents(id) ON DELETE RESTRICT,
  user_id        uuid,
  person_name    text NOT NULL,
  delivered_at   timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  revoked_at     timestamptz,
  revoke_reason  text,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- 5. Tecnovigilancia: casos (PTV-001 / PTV-002)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tv_cases (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id             uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  code                   text NOT NULL,
  status                 text NOT NULL DEFAULT 'nuevo' CHECK (status IN (
                           'nuevo', 'en_investigacion', 'notificacion_pendiente', 'no_reportable', 'notificado',
                           'en_seguimiento', 'canalizado', 'cerrado', 'anulado')),
  -- Recepción (PTV-001 §6–§9)
  received_at            timestamptz NOT NULL,
  registered_at          timestamptz NOT NULL DEFAULT now(),
  register_due_at        timestamptz NOT NULL,
  channel                text NOT NULL,
  channel_detail         text,
  received_by            uuid,
  reporter_name          text,
  reporter_institution   text,
  reporter_profession    text,
  reporter_contact       text,
  reporter_relation      text,
  patient_code           text,
  patient_age            text,
  patient_sex            text CHECK (patient_sex IN ('F', 'M', 'desconocido')),
  patient_condition      text,
  device_name            text NOT NULL,
  brand                  text,
  model                  text,
  sanitary_registration  text,
  lot_number             text,
  serial_number          text,
  udi                    text,
  software_version       text,
  accessories            text,
  manufacturer           text,
  supplier               text,
  event_description      text NOT NULL,
  event_date             date,
  event_place            text,
  consequences           text,
  actions_taken          text,
  current_status         text,
  intended_use           text,
  operator               text,
  operator_training      text,
  installation           text,
  configuration          text,
  consumables            text,
  maintenance            text,
  environment            text,
  -- Acciones inmediatas (PTV-001 §7)
  immediate_actions      text,
  use_suspended          boolean,
  device_preserved       boolean,
  escalated_at           timestamptz,
  -- Clasificación inicial (PTV-001 §10)
  origin                 text CHECK (origin IN ('cliente', 'establecimiento', 'usuario', 'interno', 'fabricante', 'autoridad', 'otro')),
  event_kind             text CHECK (event_kind IN ('evento_adverso', 'mal_funcionamiento', 'queja_tecnica', 'error_uso',
                           'instalacion', 'mantenimiento', 'etiquetado', 'software', 'accesorio')),
  consequence            text CHECK (consequence IN ('sin_dano', 'dano_temporal', 'deterioro_grave', 'muerte',
                           'amenaza_salud_publica', 'desconocida')),
  device_status          text CHECK (device_status IN ('en_uso', 'fuera_servicio', 'inmovilizado', 'disponible_analisis',
                           'reparado', 'devuelto', 'no_localizado')),
  urgency                text CHECK (urgency IN ('critica', 'alta', 'media', 'rutinaria')),
  info_status            text CHECK (info_status IN ('suficiente', 'incompleta', 'insuficiente')),
  assigned_to            uuid,
  assigned_at            timestamptz,
  receipt_confirmed_at   timestamptz,
  -- Evaluación inicial (PTV-001 §11)
  initial_eval_due_at    timestamptz NOT NULL,
  ie_event_occurred      boolean,
  ie_possible_relation   boolean,
  ie_serious_potential   boolean,
  ie_channel_identified  boolean,
  ie_possibly_reportable boolean,
  ie_notes               text,
  initial_evaluated_by   uuid,
  initial_evaluated_at   timestamptz,
  channeled_reason       text,
  -- Investigación y riesgo (PTV-002 §6–§9, FTV-002)
  inv_questions          text,
  inv_identification     text,
  inv_use                text,
  inv_installation_service text,
  inv_chronology         text,
  inv_technical_analysis text,
  inv_background         text,
  inv_distribution       text,
  immobilization_needed  boolean,
  causality              text CHECK (causality IN ('relacionado', 'posiblemente_relacionado', 'no_relacionado', 'no_concluyente')),
  causality_justification text,
  risk_severity          text,
  risk_probability       text,
  risk_detectability     text,
  risk_exposure          text,
  risk_controls          text,
  residual_risk          text,
  root_cause             text,
  investigation_conclusion text,
  investigation_limitations text,
  investigated_by        uuid,
  investigated_at        timestamptz,
  investigation_version  int NOT NULL DEFAULT 0,
  -- Reportabilidad (PTV-002 §10–§12)
  confirmed_at           timestamptz,
  report_category        text CHECK (report_category IN ('amenaza_salud_publica', 'muerte_deterioro_grave', 'otro_reportable')),
  report_decision        text CHECK (report_decision IN ('si', 'no', 'consulta')),
  report_justification   text,
  exemption_basis        text,
  report_deadline        timestamptz,
  deadline_basis         text,
  technical_reviewer     uuid,
  decided_by             uuid,
  decided_at             timestamptz,
  final_report_due_at    timestamptz,
  final_report_waiver    text,
  -- Cierre (PTV-002 §16)
  closure_conclusion     text,
  closure_residual_risk  text,
  closure_parties_informed text,
  closed_by              uuid,
  closed_at              timestamptz,
  voided_reason          text,
  duplicate_of           uuid REFERENCES tv_cases(id) ON DELETE RESTRICT,
  voided_by              uuid,
  voided_at              timestamptz,
  created_by             uuid,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tv_cases_code_format CHECK (code ~ '^TV-[0-9]{4}-[0-9]{4,}$'),
  UNIQUE (account_id, code)
);
CREATE INDEX IF NOT EXISTS tv_cases_account_status_idx ON tv_cases (account_id, status, received_at DESC);

CREATE TABLE IF NOT EXISTS tv_tasks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  case_id         uuid NOT NULL REFERENCES tv_cases(id) ON DELETE RESTRICT,
  kind            text NOT NULL CHECK (kind IN ('confirmacion_recepcion', 'evaluacion_inicial', 'informacion_faltante',
                    'regulatoria', 'reporte_final', 'seguimiento', 'investigacion', 'otra')),
  title           text NOT NULL,
  due_at          timestamptz,
  assigned_to     uuid,
  status          text NOT NULL DEFAULT 'abierta' CHECK (status IN ('abierta', 'completada', 'cancelada')),
  completion_note text,
  completed_by    uuid,
  completed_at    timestamptz,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tv_tasks_case_idx ON tv_tasks (case_id, status);

CREATE TABLE IF NOT EXISTS tv_custody (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  case_id      uuid NOT NULL REFERENCES tv_cases(id) ON DELETE RESTRICT,
  event        text NOT NULL CHECK (event IN ('recepcion', 'transferencia', 'inspeccion', 'reparacion', 'devolucion', 'disposicion')),
  occurred_at  timestamptz NOT NULL,
  delivered_by text,
  received_by  text,
  item         text NOT NULL,
  condition    text,
  seals        text,
  location     text,
  intervention text,
  justification text,
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tv_followups (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  case_id            uuid NOT NULL REFERENCES tv_cases(id) ON DELETE RESTRICT,
  contact_at         timestamptz NOT NULL DEFAULT now(),
  medium             text NOT NULL CHECK (medium IN ('telefono', 'correo', 'whatsapp', 'presencial', 'oficio', 'otro')),
  counterpart        text NOT NULL CHECK (counterpart IN ('notificador', 'establecimiento', 'fabricante', 'titular', 'arcsa', 'cliente', 'interno', 'otro')),
  info_requested     text,
  response           text,
  new_events         text,
  notes              text,
  requires_followup  boolean NOT NULL DEFAULT false,
  next_due_at        timestamptz,
  created_by         uuid NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- TV: alertas, FSCA y retiros (PTV-003, RTV-002)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tv_alerts (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id               uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  code                     text NOT NULL,
  source                   text NOT NULL CHECK (source IN ('arcsa', 'fabricante', 'titular', 'autoridad_extranjera', 'interno', 'cliente', 'otro')),
  source_reference         text,
  received_at              timestamptz NOT NULL,
  title                    text NOT NULL,
  description              text,
  device                   text,
  manufacturer             text,
  models                   text,
  lots_serials             text,
  software                 text,
  countries                text,
  action_type              text NOT NULL DEFAULT 'informativa' CHECK (action_type IN ('informativa', 'fsca', 'correccion_campo', 'inmovilizacion', 'retiro')),
  authenticity_verified    boolean,
  verification_notes       text,
  applicability            text NOT NULL DEFAULT 'en_evaluacion' CHECK (applicability IN ('en_evaluacion', 'aplica', 'no_aplica')),
  applicability_justification text,
  sources_consulted        text,
  priority                 text CHECK (priority IN ('critica', 'alta', 'media', 'baja')),
  plan_scope               text,
  plan_immediate_measure   text,
  plan_definitive_action   text,
  plan_communication       text,
  plan_followup            text,
  effectiveness_criteria   text,
  arcsa_notification_required boolean,
  arcsa_notified_at        timestamptz,
  arcsa_reference          text,
  effectiveness_result     text,
  closure_conclusion       text,
  tv_case_id               uuid REFERENCES tv_cases(id) ON DELETE RESTRICT,
  status                   text NOT NULL DEFAULT 'registrada' CHECK (status IN ('registrada', 'no_aplica', 'en_ejecucion', 'cerrada')),
  closed_by                uuid,
  closed_at                timestamptz,
  created_by               uuid,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, code)
);

CREATE TABLE IF NOT EXISTS tv_alert_units (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  alert_id        uuid NOT NULL REFERENCES tv_alerts(id) ON DELETE RESTRICT,
  client_name     text,
  location        text,
  model           text,
  lot_number      text,
  serial_number   text,
  quantity        int NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_status     text NOT NULL DEFAULT 'pendiente' CHECK (unit_status IN ('pendiente', 'localizada', 'inmovilizada', 'corregida',
                    'recuperada', 'devuelta', 'destruida', 'no_localizada')),
  communicated_at timestamptz,
  acknowledged_at timestamptz,
  executed_at     timestamptz,
  note            text,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sg_capas DROP CONSTRAINT IF EXISTS sg_capas_tv_case_fk;
ALTER TABLE sg_capas ADD CONSTRAINT sg_capas_tv_case_fk FOREIGN KEY (tv_case_id) REFERENCES tv_cases(id) ON DELETE RESTRICT;
ALTER TABLE sg_capas DROP CONSTRAINT IF EXISTS sg_capas_alert_fk;
ALTER TABLE sg_capas ADD CONSTRAINT sg_capas_alert_fk FOREIGN KEY (alert_id) REFERENCES tv_alerts(id) ON DELETE RESTRICT;

-- ------------------------------------------------------------
-- Adjuntos: ahora sirven a todos los registros de ambos sistemas
-- ------------------------------------------------------------
ALTER TABLE fv_attachments
  ADD COLUMN IF NOT EXISTS system text NOT NULL DEFAULT 'fv',
  ADD COLUMN IF NOT EXISTS tv_case_id uuid REFERENCES tv_cases(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS ref_type text,
  ADD COLUMN IF NOT EXISTS ref_id uuid;
ALTER TABLE fv_attachments DROP CONSTRAINT IF EXISTS fv_attachments_kind_check;
ALTER TABLE fv_attachments DROP CONSTRAINT IF EXISTS fv_attachments_owner;
ALTER TABLE fv_attachments ADD CONSTRAINT fv_attachments_owner
  CHECK (case_id IS NOT NULL OR compliance_item_id IS NOT NULL OR tv_case_id IS NOT NULL OR ref_id IS NOT NULL);
ALTER TABLE fv_attachments DROP CONSTRAINT IF EXISTS fv_attachments_ref_type_check;
ALTER TABLE fv_attachments ADD CONSTRAINT fv_attachments_ref_type_check CHECK (ref_type IS NULL OR ref_type IN (
  'product', 'psur', 'br', 'audit', 'finding', 'capa', 'training', 'document', 'alert', 'alert_unit'));
CREATE INDEX IF NOT EXISTS fv_attachments_tv_case_idx ON fv_attachments (tv_case_id);
CREATE INDEX IF NOT EXISTS fv_attachments_ref_idx ON fv_attachments (ref_type, ref_id);

CREATE TABLE IF NOT EXISTS tv_reports (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id             uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  case_id                uuid NOT NULL REFERENCES tv_cases(id) ON DELETE RESTRICT,
  report_type            text NOT NULL CHECK (report_type IN ('inicial', 'seguimiento', 'final')),
  destination            text NOT NULL CHECK (destination IN ('CNTV', 'UZTV')),
  channel                text NOT NULL,
  sent_at                timestamptz NOT NULL,
  official_reference     text,
  status                 text NOT NULL DEFAULT 'enviado' CHECK (status IN ('enviado', 'observado', 'complementacion')),
  notes                  text,
  evidence_attachment_id uuid NOT NULL REFERENCES fv_attachments(id) ON DELETE RESTRICT,
  notified_by            uuid NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------
-- Auditoría, inmutabilidad y RLS de las tablas nuevas
-- ------------------------------------------------------------
ALTER TABLE fv_audit_log ADD COLUMN IF NOT EXISTS system text NOT NULL DEFAULT 'fv';

CREATE OR REPLACE FUNCTION public.fv_audit_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  v_old jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  v_rec jsonb := coalesce(v_new, v_old);
  v_changed text[];
  v_case uuid;
  v_system text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT array_agg(n.key ORDER BY n.key) INTO v_changed
    FROM jsonb_each(v_new) n
    WHERE n.key NOT IN ('updated_at')
      AND n.value IS DISTINCT FROM v_old -> n.key;
    IF v_changed IS NULL THEN
      RETURN NEW;
    END IF;
  END IF;

  v_case := CASE
              WHEN TG_TABLE_NAME IN ('fv_cases', 'tv_cases') THEN (v_rec ->> 'id')::uuid
              ELSE coalesce(nullif(v_rec ->> 'case_id', '')::uuid, nullif(v_rec ->> 'tv_case_id', '')::uuid)
            END;
  v_system := coalesce(v_rec ->> 'system', CASE WHEN TG_TABLE_NAME LIKE 'tv\_%' THEN 'tv' ELSE 'fv' END);

  INSERT INTO fv_audit_log (account_id, case_id, table_name, row_id, action,
                            changed_fields, old_data, new_data, actor_user_id, reason, system)
  VALUES ((v_rec ->> 'account_id')::uuid, v_case, TG_TABLE_NAME,
          coalesce(v_rec ->> 'id', v_rec ->> 'account_id'), TG_OP,
          v_changed, v_old, v_new, auth.uid(),
          nullif(current_setting('fv.reason', true), ''), v_system);
  RETURN coalesce(NEW, OLD);
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fv_evaluation_versions', 'fv_products', 'fv_psur', 'fv_br_evaluations', 'sg_audits',
                           'sg_findings', 'sg_capas', 'sg_trainings', 'sg_training_attendance', 'sg_documents',
                           'sg_document_distribution', 'tv_cases', 'tv_tasks', 'tv_custody', 'tv_followups',
                           'tv_alerts', 'tv_alert_units', 'tv_reports'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_audit', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION fv_audit_trigger()', t || '_audit', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION fv_block_change()', t || '_no_delete', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_truncate', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I
                    FOR EACH STATEMENT EXECUTE FUNCTION fv_block_change()', t || '_no_truncate', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;

  FOREACH t IN ARRAY ARRAY['fv_evaluation_versions', 'tv_custody', 'tv_followups'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_update', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION fv_block_change()', t || '_no_update', t);
  END LOOP;

  FOREACH t IN ARRAY ARRAY['fv_products', 'fv_psur', 'fv_br_evaluations', 'sg_audits', 'sg_capas', 'sg_trainings',
                           'sg_documents', 'tv_cases', 'tv_alerts', 'tv_alert_units'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_touch', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION fv_touch_updated_at()', t || '_touch', t);
  END LOOP;

  -- Lectura: FV
  FOREACH t IN ARRAY ARRAY['fv_evaluation_versions', 'fv_products', 'fv_psur', 'fv_br_evaluations'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (sg_has_role(account_id, ''fv''))', t || '_select', t);
  END LOOP;
  -- Lectura: TV
  FOREACH t IN ARRAY ARRAY['tv_cases', 'tv_tasks', 'tv_custody', 'tv_followups', 'tv_alerts', 'tv_alert_units', 'tv_reports'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (sg_has_role(account_id, ''tv''))', t || '_select', t);
  END LOOP;
  -- Lectura: comunes por sistema de la fila
  FOREACH t IN ARRAY ARRAY['sg_audits', 'sg_findings', 'sg_capas', 'sg_trainings', 'sg_training_attendance',
                           'sg_documents', 'sg_document_distribution'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (sg_has_role(account_id, system))', t || '_select', t);
  END LOOP;
END;
$$;

DROP POLICY IF EXISTS fv_attachments_select ON fv_attachments;
CREATE POLICY fv_attachments_select ON fv_attachments FOR SELECT USING (sg_has_role(account_id, system));
DROP POLICY IF EXISTS fv_audit_log_select ON fv_audit_log;
CREATE POLICY fv_audit_log_select ON fv_audit_log FOR SELECT USING (sg_has_role(account_id, system));

DROP POLICY IF EXISTS "FV members can read evidence" ON storage.objects;
CREATE POLICY "FV members can read evidence"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'fv-evidencias' AND sg_has_role(fv_storage_account(name), NULL));
DROP POLICY IF EXISTS "FV members can upload evidence" ON storage.objects;
CREATE POLICY "FV members can upload evidence"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'fv-evidencias'
              AND sg_has_role(fv_storage_account(name), NULL, ARRAY['rfv', 'suplente', 'tecnico']));

-- ============================================================
-- Adjuntos (todas las entidades)
-- ============================================================
CREATE OR REPLACE FUNCTION public.sg_ref_owner(p_ref_type text, p_ref_id uuid, OUT account_id uuid, OUT system text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  CASE p_ref_type
    WHEN 'product'    THEN SELECT t.account_id, 'fv' INTO account_id, system FROM fv_products t WHERE t.id = p_ref_id;
    WHEN 'psur'       THEN SELECT t.account_id, 'fv' INTO account_id, system FROM fv_psur t WHERE t.id = p_ref_id;
    WHEN 'br'         THEN SELECT t.account_id, 'fv' INTO account_id, system FROM fv_br_evaluations t WHERE t.id = p_ref_id;
    WHEN 'audit'      THEN SELECT t.account_id, t.system INTO account_id, system FROM sg_audits t WHERE t.id = p_ref_id;
    WHEN 'finding'    THEN SELECT t.account_id, t.system INTO account_id, system FROM sg_findings t WHERE t.id = p_ref_id;
    WHEN 'capa'       THEN SELECT t.account_id, t.system INTO account_id, system FROM sg_capas t WHERE t.id = p_ref_id;
    WHEN 'training'   THEN SELECT t.account_id, t.system INTO account_id, system FROM sg_trainings t WHERE t.id = p_ref_id;
    WHEN 'document'   THEN SELECT t.account_id, t.system INTO account_id, system FROM sg_documents t WHERE t.id = p_ref_id;
    WHEN 'alert'      THEN SELECT t.account_id, 'tv' INTO account_id, system FROM tv_alerts t WHERE t.id = p_ref_id;
    WHEN 'alert_unit' THEN SELECT t.account_id, 'tv' INTO account_id, system FROM tv_alert_units t WHERE t.id = p_ref_id;
    ELSE NULL;
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_add_attachment(p jsonb)
RETURNS fv_attachments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_attachments;
  v_account uuid;
  v_system text;
  v_case uuid := nullif(p ->> 'case_id', '')::uuid;
  v_item uuid := nullif(p ->> 'compliance_item_id', '')::uuid;
  v_tv uuid := nullif(p ->> 'tv_case_id', '')::uuid;
  v_ref_type text := nullif(p ->> 'ref_type', '');
  v_ref uuid := nullif(p ->> 'ref_id', '')::uuid;
  v_path text := p ->> 'storage_path';
BEGIN
  IF v_case IS NOT NULL THEN
    SELECT account_id, 'fv' INTO v_account, v_system FROM fv_cases WHERE id = v_case;
  ELSIF v_item IS NOT NULL THEN
    SELECT account_id, 'fv' INTO v_account, v_system FROM fv_compliance_items WHERE id = v_item;
  ELSIF v_tv IS NOT NULL THEN
    SELECT account_id, 'tv' INTO v_account, v_system FROM tv_cases WHERE id = v_tv;
  ELSIF v_ref IS NOT NULL THEN
    SELECT o.account_id, o.system INTO v_account, v_system FROM sg_ref_owner(v_ref_type, v_ref) o;
  END IF;
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'Adjunto sin registro de destino válido' USING ERRCODE = '22023';
  END IF;
  PERFORM sg_require(v_account, v_system, ARRAY['rfv', 'suplente', 'tecnico']);
  IF v_path IS NULL OR split_part(v_path, '/', 1) <> v_account::text THEN
    RAISE EXCEPTION 'Ruta de archivo inválida' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'fv-evidencias' AND name = v_path) THEN
    RAISE EXCEPTION 'El archivo no se encuentra en el almacenamiento' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Carga de adjunto');
  INSERT INTO fv_attachments (account_id, system, case_id, compliance_item_id, tv_case_id, ref_type, ref_id, kind,
                              storage_path, file_name, mime_type, size_bytes, description, uploaded_by)
  VALUES (v_account, v_system, v_case, v_item, v_tv, CASE WHEN v_ref IS NOT NULL THEN v_ref_type END, v_ref,
          coalesce(nullif(p ->> 'kind', ''), 'otro'), v_path, p ->> 'file_name', p ->> 'mime_type',
          nullif(p ->> 'size_bytes', '')::bigint, nullif(p ->> 'description', ''), auth.uid())
  RETURNING * INTO v;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_has_attachment(p_ref_type text, p_ref uuid, p_kind text DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM fv_attachments
                 WHERE ref_type = p_ref_type AND ref_id = p_ref AND (p_kind IS NULL OR kind = p_kind));
$$;

-- ============================================================
-- FV: funciones ajustadas
-- ============================================================
CREATE OR REPLACE FUNCTION public.fv_create_case(p_account uuid, p jsonb)
RETURNS fv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases;
  v_year int := extract(year FROM now() AT TIME ZONE 'America/Guayaquil')::int;
  v_seq int;
  v_received timestamptz := coalesce(nullif(p ->> 'received_at', '')::timestamptz, now());
  v_assignee uuid := sg_responsible(p_account, 'fv');
BEGIN
  IF auth.uid() IS NULL OR NOT (is_account_member(p_account, 'agent') OR sg_has_role(p_account, NULL)) THEN
    RAISE EXCEPTION 'No tienes permiso para registrar casos en esta cuenta' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(p ->> 'event_description'), '') = '' THEN
    RAISE EXCEPTION 'Describe el evento adverso' USING ERRCODE = '22023';
  END IF;
  IF coalesce(trim(p ->> 'product_name'), '') = '' AND coalesce(trim(p ->> 'active_ingredient'), '') = '' THEN
    RAISE EXCEPTION 'Indica el medicamento sospechoso (nombre comercial o principio activo)' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p ->> 'channel', '') = '' THEN
    RAISE EXCEPTION 'Indica el canal de recepción' USING ERRCODE = '22023';
  END IF;
  IF v_received > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'La fecha de recepción no puede estar en el futuro' USING ERRCODE = '22023';
  END IF;

  INSERT INTO fv_counters (account_id, year, last_seq) VALUES (p_account, v_year, 1)
  ON CONFLICT (account_id, year) DO UPDATE SET last_seq = fv_counters.last_seq + 1
  RETURNING last_seq INTO v_seq;

  PERFORM fv_set_reason('Registro inicial del caso (PFV-001)');
  INSERT INTO fv_settings (account_id) VALUES (p_account) ON CONFLICT DO NOTHING;
  INSERT INTO fv_cases (account_id, code, code_year, code_seq, received_at, register_due_at,
                        channel, event_description, received_by, assigned_to, assigned_at, created_by)
  VALUES (p_account, format('FV-%s-%s', v_year, lpad(v_seq::text, 4, '0')), v_year, v_seq,
          v_received, fv_add_business_days(v_received, 1),
          p ->> 'channel', p ->> 'event_description', auth.uid(),
          v_assignee, CASE WHEN v_assignee IS NOT NULL THEN now() END, auth.uid())
  RETURNING * INTO v;

  PERFORM fv_apply_patch(v.id, p - ARRAY['channel', 'event_description', 'received_at'], ARRAY[
    'channel_detail', 'reporter_name', 'reporter_profession', 'reporter_institution', 'reporter_contact',
    'reporter_relation', 'patient_initials', 'patient_age', 'patient_sex', 'product_name', 'active_ingredient',
    'concentration', 'presentation', 'lot_number', 'expiry_date', 'sanitary_registration',
    'event_onset_date', 'event_current_status', 'event_evolution', 'event_type', 'initial_severity',
    'patient_status', 'needs_immediate_action', 'initial_classification_notes']);
  SELECT * INTO v FROM fv_cases WHERE id = v.id;

  IF coalesce(trim(v.reporter_contact), '') <> '' THEN
    PERFORM fv_open_task(v, 'confirmacion_recepcion', 'Confirmar recepción al notificador',
                         fv_add_business_days(v.registered_at, 3));
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_save_evaluation(p_case uuid, p jsonb, p_reason text DEFAULT NULL)
RETURNS fv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases := fv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
  v_fields text[] := ARRAY[
    'event_type', 'seriousness', 'severity', 'seriousness_criteria', 'outcome', 'expectedness', 'causality',
    'causality_method', 'causality_justification', 'concomitant_meds', 'relevant_history', 'chronology',
    'meddra_pt', 'meddra_llt', 'meddra_version', 'drug_coding_system', 'drug_code', 'benefit_risk',
    'evaluation_conclusion', 'indication', 'dose', 'route', 'therapy_start', 'therapy_end', 'dechallenge',
    'rechallenge', 'alternative_causes', 'external_info'];
  v_reason text;
BEGIN
  IF v.status IN ('nuevo', 'pendiente_informacion') THEN
    RAISE EXCEPTION 'Completa la validación mínima antes de evaluar' USING ERRCODE = '55000';
  END IF;
  IF v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El caso está % y no admite cambios', v.status USING ERRCODE = '55000';
  END IF;
  IF v.evaluated_at IS NOT NULL AND coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Justifica la nueva versión de la evaluación' USING ERRCODE = '22023';
  END IF;
  PERFORM sg_need(p, ARRAY['seriousness', 'outcome', 'expectedness', 'causality', 'causality_justification', 'benefit_risk']);
  IF coalesce(p ->> 'event_type', v.event_type) = 'falla_terapeutica' AND p ->> 'seriousness' <> 'grave' THEN
    RAISE EXCEPTION 'Toda falla terapéutica se clasifica como grave (Instructivo BPFV ARCSA)' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'seriousness' = 'grave' AND jsonb_array_length(coalesce(p -> 'seriousness_criteria', '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Indica el criterio de gravedad' USING ERRCODE = '22023';
  END IF;

  v_reason := coalesce(nullif(trim(p_reason), ''), 'Evaluación inicial (PFV-002)');
  PERFORM fv_set_reason(v_reason);
  PERFORM fv_apply_patch(p_case, p, v_fields);
  UPDATE fv_cases SET evaluated_by = auth.uid(), evaluated_at = now(),
                      evaluation_version = evaluation_version + 1,
                      status = CASE WHEN status = 'en_evaluacion' THEN 'evaluacion_completada' ELSE status END
   WHERE id = p_case RETURNING * INTO v;

  INSERT INTO fv_evaluation_versions (account_id, case_id, version, data, reason, created_by)
  SELECT v.account_id, v.id, v.evaluation_version,
         (SELECT jsonb_object_agg(k, to_jsonb(v) -> k) FROM unnest(v_fields) k), v_reason, auth.uid();

  IF v.benefit_risk IN ('requiere_revision', 'posible_senal', 'escalamiento')
     AND NOT EXISTS (SELECT 1 FROM fv_tasks WHERE case_id = p_case AND kind = 'beneficio_riesgo' AND status = 'abierta') THEN
    PERFORM fv_open_task(v, 'beneficio_riesgo',
      'Evaluar beneficio-riesgo (PFV-007 / FFV-008) y registrar la evaluación', NULL,
      (SELECT user_id FROM fv_members WHERE account_id = v.account_id AND system = 'fv'
         AND revoked_at IS NULL AND fv_role = 'rfv' LIMIT 1));
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_decide_reportability(p_case uuid, p jsonb)
RETURNS fv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases := fv_lock_case(p_case, ARRAY['rfv', 'suplente']);
  s fv_settings;
  v_decision text := p ->> 'report_decision';
  v_deadline timestamptz := nullif(p ->> 'report_deadline', '')::timestamptz;
  v_basis text;
  v_days int;
  v_kind text;
BEGIN
  IF v.status NOT IN ('en_evaluacion', 'evaluacion_completada', 'notificacion_pendiente', 'no_reportable') THEN
    RAISE EXCEPTION 'La reportabilidad se decide con la evaluación completada' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM fv_official_reports WHERE case_id = p_case) THEN
    RAISE EXCEPTION 'El caso ya fue notificado' USING ERRCODE = '55000';
  END IF;
  IF v.evaluated_at IS NULL THEN
    RAISE EXCEPTION 'Documenta la evaluación antes de decidir la reportabilidad' USING ERRCODE = '55000';
  END IF;
  IF v_decision NOT IN ('si', 'no', 'consulta') OR p ->> 'is_valid' IS NULL THEN
    RAISE EXCEPTION 'Indica si el caso es válido y si corresponde reportar' USING ERRCODE = '22023';
  END IF;
  IF coalesce(trim(p ->> 'report_justification'), '') = '' THEN
    RAISE EXCEPTION 'La decisión de reportabilidad requiere justificación' USING ERRCODE = '22023';
  END IF;
  IF NOT (p ->> 'is_valid')::boolean AND v_decision = 'si' THEN
    RAISE EXCEPTION 'Un caso no válido no se reporta; revisa la validación' USING ERRCODE = '22023';
  END IF;

  IF v_decision = 'si' THEN
    IF coalesce(p ->> 'planned_channel', '') = '' THEN
      RAISE EXCEPTION 'Indica el canal oficial previsto' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO s FROM fv_settings WHERE account_id = v.account_id;
    IF v.seriousness = 'grave' THEN
      v_days := s.serious_deadline_days; v_kind := s.serious_deadline_kind;
    ELSE
      v_days := s.nonserious_deadline_days; v_kind := s.nonserious_deadline_kind;
    END IF;
    IF v_deadline IS NULL THEN
      IF v_days IS NULL THEN
        RAISE EXCEPTION 'No hay plazo configurado para casos no graves: ingresa la fecha límite' USING ERRCODE = '22023';
      END IF;
      v_deadline := CASE WHEN v_kind = 'habiles' THEN fv_add_business_days(v.received_at, v_days)
                         ELSE v.received_at + make_interval(days => v_days) END;
      v_basis := format('%s días %s desde la recepción (caso %s)', v_days, v_kind,
                        CASE WHEN v.seriousness = 'grave' THEN 'grave' ELSE 'no grave' END);
    ELSE
      v_basis := 'Fecha límite ingresada manualmente';
    END IF;
  END IF;

  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Decisión de reportabilidad (PFV-003)'));
  UPDATE fv_cases SET
    is_valid = (p ->> 'is_valid')::boolean,
    report_decision = v_decision,
    report_justification = p ->> 'report_justification',
    planned_channel = CASE WHEN v_decision = 'si' THEN p ->> 'planned_channel' END,
    report_deadline = CASE WHEN v_decision = 'si' THEN v_deadline END,
    deadline_basis = CASE WHEN v_decision = 'si' THEN v_basis END,
    decided_by = auth.uid(),
    decided_at = now(),
    status = CASE v_decision WHEN 'si' THEN 'notificacion_pendiente'
                             WHEN 'no' THEN 'no_reportable'
                             ELSE 'evaluacion_completada' END
  WHERE id = p_case
  RETURNING * INTO v;

  UPDATE fv_tasks SET status = 'cancelada', completed_by = auth.uid(), completed_at = now(),
                      completion_note = 'Reemplazada por nueva decisión de reportabilidad'
   WHERE case_id = p_case AND kind = 'regulatoria' AND status = 'abierta';
  IF v_decision = 'si' THEN
    PERFORM fv_open_task(v, 'regulatoria', 'Notificar a ARCSA por el canal oficial', v.report_deadline);
  ELSIF v_decision = 'consulta'
        AND NOT EXISTS (SELECT 1 FROM fv_tasks WHERE case_id = p_case AND kind = 'consulta_tecnica' AND status = 'abierta') THEN
    PERFORM fv_open_task(v, 'consulta_tecnica', 'Resolver consulta técnica de reportabilidad',
                         nullif(p ->> 'due_at', '')::timestamptz);
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_register_official_report(p_case uuid, p jsonb)
RETURNS fv_official_reports
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases := fv_lock_case(p_case, ARRAY['rfv', 'suplente']);
  r fv_official_reports;
  v_evidence uuid := nullif(p ->> 'evidence_attachment_id', '')::uuid;
  v_doc uuid := nullif(p ->> 'sent_document_attachment_id', '')::uuid;
BEGIN
  IF v.report_decision IS DISTINCT FROM 'si' OR v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'Solo se registra notificación oficial en casos reportables abiertos' USING ERRCODE = '55000';
  END IF;
  IF coalesce(p ->> 'channel', '') = '' OR nullif(p ->> 'sent_at', '') IS NULL THEN
    RAISE EXCEPTION 'Indica el canal oficial y la fecha y hora de envío' USING ERRCODE = '22023';
  END IF;
  IF (p ->> 'sent_at')::timestamptz > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'La fecha de envío no puede estar en el futuro' USING ERRCODE = '22023';
  END IF;
  IF v_evidence IS NULL OR NOT EXISTS (SELECT 1 FROM fv_attachments WHERE id = v_evidence AND case_id = p_case) THEN
    RAISE EXCEPTION 'Adjunta el acuse o la confirmación del envío' USING ERRCODE = '22023';
  END IF;
  IF v_doc IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fv_attachments WHERE id = v_doc AND case_id = p_case) THEN
    RAISE EXCEPTION 'Documento enviado no válido' USING ERRCODE = '22023';
  END IF;

  PERFORM fv_set_reason('Registro de notificación oficial a ARCSA (PFV-003)');
  INSERT INTO fv_official_reports (account_id, case_id, channel, report_type, sent_at, official_code, notes,
                                   evidence_attachment_id, sent_document_attachment_id, notified_by)
  VALUES (v.account_id, p_case, p ->> 'channel', coalesce(nullif(p ->> 'report_type', ''), 'inicial'),
          (p ->> 'sent_at')::timestamptz, nullif(p ->> 'official_code', ''), nullif(p ->> 'notes', ''),
          v_evidence, v_doc, auth.uid())
  RETURNING * INTO r;

  IF v.status = 'notificacion_pendiente' THEN
    UPDATE fv_cases SET status = 'notificado' WHERE id = p_case;
  END IF;
  UPDATE fv_tasks SET status = 'completada', completed_by = auth.uid(), completed_at = now(),
                      completion_note = 'Notificación oficial registrada con evidencia'
   WHERE case_id = p_case AND kind = 'regulatoria' AND status = 'abierta';
  RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_close_checklist(p_case uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases;
  v_open int;
  v_reports int;
  v_capas int;
BEGIN
  SELECT * INTO v FROM fv_cases WHERE id = p_case;
  IF NOT FOUND OR NOT fv_has_role(v.account_id) THEN
    RAISE EXCEPTION 'Caso no encontrado' USING ERRCODE = 'P0002';
  END IF;
  SELECT count(*) INTO v_open FROM fv_tasks WHERE case_id = p_case AND status = 'abierta';
  SELECT count(*) INTO v_reports FROM fv_official_reports WHERE case_id = p_case;
  SELECT count(*) INTO v_capas FROM sg_capas WHERE fv_case_id = p_case AND status IN ('abierta', 'implementada');
  RETURN jsonb_build_object(
    'evaluacion_completa', v.evaluated_at IS NOT NULL,
    'reportabilidad_definida', v.report_decision IN ('si', 'no'),
    'evidencia_arcsa', CASE WHEN v.report_decision = 'si' THEN v_reports > 0 ELSE true END,
    'sin_tareas_abiertas', v_open = 0,
    'tareas_abiertas', v_open,
    'capa_cerradas', v_capas = 0,
    'capas_abiertas', v_capas
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_close_case(p_case uuid, p jsonb)
RETURNS fv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases := fv_lock_case(p_case, ARRAY['rfv', 'suplente']);
  c jsonb;
BEGIN
  IF v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El caso ya está %', v.status USING ERRCODE = '55000';
  END IF;
  c := fv_close_checklist(p_case);
  IF NOT (c ->> 'evaluacion_completa')::boolean THEN
    RAISE EXCEPTION 'No se puede cerrar: falta la evaluación' USING ERRCODE = '55000';
  END IF;
  IF NOT (c ->> 'reportabilidad_definida')::boolean THEN
    RAISE EXCEPTION 'No se puede cerrar: la reportabilidad no está definida' USING ERRCODE = '55000';
  END IF;
  IF NOT (c ->> 'evidencia_arcsa')::boolean THEN
    RAISE EXCEPTION 'No se puede cerrar: falta la evidencia de la notificación oficial a ARCSA' USING ERRCODE = '55000';
  END IF;
  IF NOT (c ->> 'sin_tareas_abiertas')::boolean THEN
    RAISE EXCEPTION 'No se puede cerrar: hay % tarea(s) abierta(s)', c ->> 'tareas_abiertas' USING ERRCODE = '55000';
  END IF;
  IF NOT (c ->> 'capa_cerradas')::boolean THEN
    RAISE EXCEPTION 'No se puede cerrar: hay % CAPA sin eficacia verificada', c ->> 'capas_abiertas' USING ERRCODE = '55000';
  END IF;
  PERFORM sg_need(p, ARRAY['final_conclusion', 'final_outcome', 'final_classification', 'final_benefit_risk', 'capa_status']);
  IF p ->> 'capa_status' = 'abierta' THEN
    RAISE EXCEPTION 'No se puede cerrar con una CAPA abierta' USING ERRCODE = '55000';
  END IF;
  IF p ->> 'capa_status' = 'cerrada' AND coalesce(trim(p ->> 'capa_reference'), '') = '' THEN
    RAISE EXCEPTION 'Indica la referencia de la CAPA' USING ERRCODE = '22023';
  END IF;

  PERFORM fv_set_reason('Cierre técnico y documental del caso');
  UPDATE fv_cases SET
    final_conclusion = p ->> 'final_conclusion',
    final_outcome = p ->> 'final_outcome',
    final_classification = p ->> 'final_classification',
    final_reportability = CASE WHEN report_decision = 'si' THEN 'reportado' ELSE 'no_reportable' END,
    final_benefit_risk = p ->> 'final_benefit_risk',
    signal_detected = coalesce((p ->> 'signal_detected')::boolean, false),
    capa_status = p ->> 'capa_status',
    capa_reference = nullif(p ->> 'capa_reference', ''),
    closed_by = auth.uid(),
    closed_at = now(),
    status = 'cerrado'
  WHERE id = p_case
  RETURNING * INTO v;
  RETURN v;
END;
$$;

-- ============================================================
-- PSUR/PBRER (PFV-006)
-- ============================================================
CREATE OR REPLACE FUNCTION public.fv_save_product(p_account uuid, p jsonb)
RETURNS fv_products
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_products;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
BEGIN
  PERFORM sg_require(p_account, 'fv', ARRAY['rfv', 'suplente', 'tecnico']);
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Registro de producto'));
  IF v_id IS NULL THEN
    PERFORM sg_need(p, ARRAY['product_name']);
    INSERT INTO fv_products (account_id, product_name, created_by) VALUES (p_account, p ->> 'product_name', auth.uid())
    RETURNING id INTO v_id;
  ELSIF NOT EXISTS (SELECT 1 FROM fv_products WHERE id = v_id AND account_id = p_account) THEN
    RAISE EXCEPTION 'Producto no encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_apply_patch('public.fv_products'::regclass, v_id, p - ARRAY['id', 'reason'], ARRAY[
    'product_name', 'active_ingredient', 'sanitary_registration', 'manufacturer', 'authorization_date',
    'international_birth_date', 'commercial_status', 'commercialization_start', 'notes', 'active']);
  SELECT * INTO v FROM fv_products WHERE id = v_id;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_save_psur(p_account uuid, p jsonb)
RETURNS fv_psur
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_psur;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
BEGIN
  PERFORM sg_require(p_account, 'fv', ARRAY['rfv', 'suplente', 'tecnico']);
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Registro de PSUR/PBRER'));
  IF v_id IS NULL THEN
    PERFORM sg_need(p, ARRAY['product_id', 'due_date']);
    IF NOT EXISTS (SELECT 1 FROM fv_products WHERE id = (p ->> 'product_id')::uuid AND account_id = p_account) THEN
      RAISE EXCEPTION 'Producto no encontrado' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO fv_psur (account_id, product_id, created_by) VALUES (p_account, (p ->> 'product_id')::uuid, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v FROM fv_psur WHERE id = v_id AND account_id = p_account FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Informe no encontrado' USING ERRCODE = 'P0002';
    END IF;
    IF v.status IN ('presentado', 'no_aplica') THEN
      RAISE EXCEPTION 'Un informe presentado o con acta de no aplicación no se modifica: crea una nueva versión' USING ERRCODE = '55000';
    END IF;
  END IF;
  PERFORM sg_apply_patch('public.fv_psur'::regclass, v_id, p - ARRAY['id', 'reason', 'product_id'], ARRAY[
    'report_kind', 'period_start', 'period_end', 'due_date', 'version', 'elaborated_by', 'reviewed_by',
    'approved_by', 'review_on_change', 'notes']);
  SELECT * INTO v FROM fv_psur WHERE id = v_id;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_set_psur_status(p_id uuid, p jsonb)
RETURNS fv_psur
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_psur;
  v_status text := p ->> 'status';
BEGIN
  SELECT * INTO v FROM fv_psur WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Informe no encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(v.account_id, 'fv', CASE WHEN v_status IN ('aprobado', 'presentado', 'no_aplica')
                                              THEN ARRAY['rfv', 'suplente'] ELSE ARRAY['rfv', 'suplente', 'tecnico'] END);
  IF v.status IN ('presentado', 'no_aplica') THEN
    RAISE EXCEPTION 'El informe ya está cerrado (%)', v.status USING ERRCODE = '55000';
  END IF;
  IF v_status = 'presentado' THEN
    IF nullif(p ->> 'submitted_at', '') IS NULL THEN
      RAISE EXCEPTION 'Indica la fecha de presentación' USING ERRCODE = '22023';
    END IF;
    IF NOT sg_has_attachment('psur', p_id, 'evidencia_presentacion') THEN
      RAISE EXCEPTION 'Adjunta la evidencia de presentación a ARCSA' USING ERRCODE = '22023';
    END IF;
  ELSIF v_status = 'no_aplica' THEN
    IF coalesce(trim(p ->> 'not_applicable_reason'), '') = '' THEN
      RAISE EXCEPTION 'Justifica la no aplicación' USING ERRCODE = '22023';
    END IF;
    IF NOT sg_has_attachment('psur', p_id, 'acta_no_aplica') THEN
      RAISE EXCEPTION 'Adjunta el ACT-FV-003 firmado: “No aplica” sin acta y soporte no es suficiente (PFV-006 §7)' USING ERRCODE = '22023';
    END IF;
  ELSIF v_status = 'aprobado' AND (coalesce(trim(v.approved_by), '') = '' OR coalesce(trim(v.elaborated_by), '') = '') THEN
    RAISE EXCEPTION 'Registra quién elaboró y quién aprobó el informe' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Cambio de estado PSUR/PBRER: ' || v_status));
  UPDATE fv_psur SET
    status = v_status,
    submitted_at = CASE WHEN v_status = 'presentado' THEN (p ->> 'submitted_at')::date ELSE submitted_at END,
    submission_reference = CASE WHEN v_status = 'presentado' THEN nullif(p ->> 'submission_reference', '') ELSE submission_reference END,
    not_applicable_reason = CASE WHEN v_status = 'no_aplica' THEN p ->> 'not_applicable_reason' ELSE not_applicable_reason END
  WHERE id = p_id RETURNING * INTO v;
  RETURN v;
END;
$$;

-- ============================================================
-- Beneficio-riesgo (PFV-007)
-- ============================================================
CREATE OR REPLACE FUNCTION public.fv_save_br(p_account uuid, p jsonb)
RETURNS fv_br_evaluations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_br_evaluations;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
BEGIN
  PERFORM sg_require(p_account, 'fv', ARRAY['rfv', 'suplente', 'tecnico']);
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Evaluación beneficio-riesgo (FFV-008)'));
  IF v_id IS NULL THEN
    PERFORM sg_need(p, ARRAY['origin', 'reason']);
    INSERT INTO fv_br_evaluations (account_id, code, origin, reason, created_by)
    VALUES (p_account, sg_next_code(p_account, 'BR'), p ->> 'origin', p ->> 'reason', auth.uid())
    RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v FROM fv_br_evaluations WHERE id = v_id AND account_id = p_account FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Evaluación no encontrada' USING ERRCODE = 'P0002';
    END IF;
    IF v.status = 'cerrada' THEN
      RAISE EXCEPTION 'La evaluación está cerrada' USING ERRCODE = '55000';
    END IF;
  END IF;
  PERFORM sg_apply_patch('public.fv_br_evaluations'::regclass, v_id, p - ARRAY['id', 'reason'], ARRAY[
    'product_id', 'product_text', 'case_id', 'origin', 'source', 'risk_identified', 'evidence_summary',
    'frequency_severity', 'expected_benefit', 'affected_population', 'existing_measures', 'potential_impact',
    'conclusion', 'classification', 'communication_required', 'communication_channel', 'actions']);
  -- Un cambio relevante o que exige comunicación inmediata siempre se comunica a ARCSA.
  UPDATE fv_br_evaluations SET
    communication_required = CASE WHEN classification IN ('cambio_relevante', 'comunicacion_inmediata') THEN true
                                  ELSE communication_required END,
    evaluated_by = CASE WHEN classification IS NOT NULL AND conclusion IS NOT NULL THEN auth.uid() ELSE evaluated_by END,
    evaluated_at = CASE WHEN classification IS NOT NULL AND conclusion IS NOT NULL THEN now() ELSE evaluated_at END,
    status = CASE WHEN status = 'abierta' AND classification IS NOT NULL AND conclusion IS NOT NULL THEN 'evaluada' ELSE status END
  WHERE id = v_id RETURNING * INTO v;
  IF v.case_id IS NOT NULL THEN
    UPDATE fv_tasks SET status = 'completada', completed_by = auth.uid(), completed_at = now(),
                        completion_note = 'Evaluación beneficio-riesgo ' || v.code || ' registrada'
     WHERE case_id = v.case_id AND kind = 'beneficio_riesgo' AND status = 'abierta' AND v.status <> 'abierta';
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_register_br_communication(p_id uuid, p jsonb)
RETURNS fv_br_evaluations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_br_evaluations;
BEGIN
  SELECT * INTO v FROM fv_br_evaluations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Evaluación no encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(v.account_id, 'fv', ARRAY['rfv', 'suplente']);
  IF v.status NOT IN ('evaluada', 'comunicada') THEN
    RAISE EXCEPTION 'Completa la evaluación (clasificación y conclusión) antes de comunicar' USING ERRCODE = '55000';
  END IF;
  PERFORM sg_need(p, ARRAY['communication_channel', 'communicated_at']);
  IF NOT sg_has_attachment('br', p_id, 'evidencia_comunicacion') THEN
    RAISE EXCEPTION 'Adjunta la evidencia de la comunicación a ARCSA' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Comunicación a ARCSA de cambio beneficio-riesgo (PFV-007)');
  UPDATE fv_br_evaluations SET communication_channel = p ->> 'communication_channel',
    communicated_at = (p ->> 'communicated_at')::timestamptz,
    communication_reference = nullif(p ->> 'communication_reference', ''), status = 'comunicada'
  WHERE id = p_id RETURNING * INTO v;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_close_br(p_id uuid, p_note text)
RETURNS fv_br_evaluations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_br_evaluations;
BEGIN
  SELECT * INTO v FROM fv_br_evaluations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Evaluación no encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(v.account_id, 'fv', ARRAY['rfv', 'suplente']);
  IF v.status = 'abierta' THEN
    RAISE EXCEPTION 'No se puede cerrar sin clasificación y conclusión' USING ERRCODE = '55000';
  END IF;
  IF v.communication_required AND v.communicated_at IS NULL THEN
    RAISE EXCEPTION 'No se puede cerrar: falta la comunicación a ARCSA con evidencia' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM sg_capas WHERE br_id = p_id AND status IN ('abierta', 'implementada')) THEN
    RAISE EXCEPTION 'No se puede cerrar: hay medidas (CAPA) sin eficacia verificada' USING ERRCODE = '55000';
  END IF;
  IF coalesce(trim(p_note), '') = '' THEN
    RAISE EXCEPTION 'Describe la verificación de las medidas implementadas' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Cierre de evaluación beneficio-riesgo');
  UPDATE fv_br_evaluations SET status = 'cerrada', closed_by = auth.uid(), closed_at = now(), closure_note = p_note
   WHERE id = p_id RETURNING * INTO v;
  RETURN v;
END;
$$;

-- ============================================================
-- Auditorías, hallazgos y CAPA (PFV-008, PTV-004)
-- ============================================================
CREATE OR REPLACE FUNCTION public.sg_save_audit(p_account uuid, p_system text, p jsonb)
RETURNS sg_audits
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v sg_audits;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
BEGIN
  PERFORM sg_require(p_account, p_system, ARRAY['rfv', 'suplente', 'tecnico']);
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Registro de auditoría'));
  IF v_id IS NULL THEN
    PERFORM sg_need(p, ARRAY['objective']);
    INSERT INTO sg_audits (account_id, system, code, objective, created_by)
    VALUES (p_account, p_system, sg_next_code(p_account, 'AUD-' || upper(p_system)), p ->> 'objective', auth.uid())
    RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v FROM sg_audits WHERE id = v_id AND account_id = p_account AND system = p_system FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Auditoría no encontrada' USING ERRCODE = 'P0002';
    END IF;
    IF v.status IN ('cerrada', 'cancelada') THEN
      RAISE EXCEPTION 'La auditoría está %', v.status USING ERRCODE = '55000';
    END IF;
  END IF;
  PERFORM sg_apply_patch('public.sg_audits'::regclass, v_id, p - ARRAY['id', 'reason'], ARRAY[
    'objective', 'scope', 'criteria', 'auditor_name', 'planned_date', 'executed_date', 'method', 'sample',
    'participants', 'documents_reviewed', 'conclusion', 'report_date', 'followup_date']);
  SELECT * INTO v FROM sg_audits WHERE id = v_id;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_set_audit_status(p_id uuid, p_status text, p_reason text)
RETURNS sg_audits
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v sg_audits;
BEGIN
  SELECT * INTO v FROM sg_audits WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auditoría no encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(v.account_id, v.system, ARRAY['rfv', 'suplente']);
  IF v.status IN ('cerrada', 'cancelada') THEN
    RAISE EXCEPTION 'La auditoría está %', v.status USING ERRCODE = '55000';
  END IF;
  IF p_status = 'informe_emitido' THEN
    IF v.executed_date IS NULL OR coalesce(trim(v.conclusion), '') = '' OR v.report_date IS NULL THEN
      RAISE EXCEPTION 'Registra fecha de ejecución, conclusión y fecha del informe' USING ERRCODE = '22023';
    END IF;
    IF NOT sg_has_attachment('audit', p_id, 'informe_auditoria') THEN
      RAISE EXCEPTION 'Adjunta el informe de auditoría' USING ERRCODE = '22023';
    END IF;
  ELSIF p_status = 'cerrada' THEN
    IF v.status <> 'informe_emitido' THEN
      RAISE EXCEPTION 'Primero emite el informe' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM sg_findings WHERE audit_id = p_id AND status <> 'cerrado') THEN
      RAISE EXCEPTION 'No se puede cerrar: hay hallazgos abiertos' USING ERRCODE = '55000';
    END IF;
  ELSIF p_status = 'cancelada' AND coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Indica el motivo de la cancelación' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(coalesce(nullif(p_reason, ''), 'Auditoría: ' || p_status));
  UPDATE sg_audits SET status = p_status WHERE id = p_id RETURNING * INTO v;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_add_finding(p_audit uuid, p jsonb)
RETURNS sg_findings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  a sg_audits;
  f sg_findings;
  v_due timestamptz;
BEGIN
  SELECT * INTO a FROM sg_audits WHERE id = p_audit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auditoría no encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(a.account_id, a.system, ARRAY['rfv', 'suplente', 'tecnico']);
  IF a.status IN ('cerrada', 'cancelada') THEN
    RAISE EXCEPTION 'La auditoría está %', a.status USING ERRCODE = '55000';
  END IF;
  PERFORM sg_need(p, ARRAY['classification', 'requirement', 'evidence']);
  -- PTV-004 §12: plazo orientativo para el plan de acción en TV.
  v_due := coalesce(nullif(p ->> 'plan_due_at', '')::timestamptz,
                    CASE WHEN a.system = 'tv' THEN
                      CASE p ->> 'classification'
                        WHEN 'nc_critica' THEN now()
                        WHEN 'nc_mayor' THEN fv_add_business_days(now(), 10)
                        WHEN 'nc_menor' THEN fv_add_business_days(now(), 20)
                      END
                    END);
  PERFORM fv_set_reason('Registro de hallazgo');
  INSERT INTO sg_findings (account_id, system, audit_id, classification, requirement, evidence, plan_due_at, created_by)
  VALUES (a.account_id, a.system, p_audit, p ->> 'classification', p ->> 'requirement', p ->> 'evidence', v_due, auth.uid())
  RETURNING * INTO f;
  RETURN f;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_close_finding(p_id uuid, p_note text)
RETURNS sg_findings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  f sg_findings;
BEGIN
  SELECT * INTO f FROM sg_findings WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hallazgo no encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(f.account_id, f.system, ARRAY['rfv', 'suplente']);
  IF f.status = 'cerrado' THEN
    RAISE EXCEPTION 'El hallazgo ya está cerrado' USING ERRCODE = '55000';
  END IF;
  IF coalesce(trim(p_note), '') = '' THEN
    RAISE EXCEPTION 'Describe el cierre del hallazgo' USING ERRCODE = '22023';
  END IF;
  -- PFV-008 §8 / PTV-004 §12: una no conformidad solo se cierra con CAPA de eficacia verificada.
  IF f.classification LIKE 'nc\_%' THEN
    IF NOT EXISTS (SELECT 1 FROM sg_capas WHERE finding_id = p_id AND status = 'cerrada') THEN
      RAISE EXCEPTION 'Una no conformidad solo se cierra con una CAPA de eficacia verificada' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM sg_capas WHERE finding_id = p_id AND status IN ('abierta', 'implementada')) THEN
      RAISE EXCEPTION 'Hay CAPA del hallazgo sin eficacia verificada' USING ERRCODE = '55000';
    END IF;
  END IF;
  PERFORM fv_set_reason(p_note);
  UPDATE sg_findings SET status = 'cerrado', closure_note = p_note, closed_by = auth.uid(), closed_at = now()
   WHERE id = p_id RETURNING * INTO f;
  RETURN f;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_save_capa(p_account uuid, p_system text, p jsonb)
RETURNS sg_capas
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v sg_capas;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
BEGIN
  PERFORM sg_require(p_account, p_system, ARRAY['rfv', 'suplente', 'tecnico']);
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Registro de CAPA'));
  IF v_id IS NULL THEN
    PERFORM sg_need(p, ARRAY['source_type', 'description']);
    INSERT INTO sg_capas (account_id, system, code, source_type, description, created_by)
    VALUES (p_account, p_system, sg_next_code(p_account, 'CAPA-' || upper(p_system)), p ->> 'source_type',
            p ->> 'description', auth.uid())
    RETURNING id INTO v_id;
    PERFORM sg_apply_patch('public.sg_capas'::regclass, v_id, p - ARRAY['id', 'reason', 'source_type', 'description'],
      ARRAY['finding_id', 'fv_case_id', 'tv_case_id', 'br_id', 'alert_id', 'correction', 'root_cause',
            'corrective_action', 'preventive_action', 'responsible_user', 'due_date', 'effectiveness_criteria']);
    SELECT * INTO v FROM sg_capas WHERE id = v_id;
    -- Vínculos deben pertenecer a la misma cuenta.
    IF (v.finding_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sg_findings WHERE id = v.finding_id AND account_id = p_account))
       OR (v.fv_case_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fv_cases WHERE id = v.fv_case_id AND account_id = p_account))
       OR (v.tv_case_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tv_cases WHERE id = v.tv_case_id AND account_id = p_account))
       OR (v.br_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fv_br_evaluations WHERE id = v.br_id AND account_id = p_account))
       OR (v.alert_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tv_alerts WHERE id = v.alert_id AND account_id = p_account)) THEN
      RAISE EXCEPTION 'Registro de origen no válido' USING ERRCODE = '22023';
    END IF;
    IF v.finding_id IS NOT NULL THEN
      UPDATE sg_findings SET status = 'en_tratamiento' WHERE id = v.finding_id AND status = 'abierto';
    END IF;
  ELSE
    SELECT * INTO v FROM sg_capas WHERE id = v_id AND account_id = p_account FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'CAPA no encontrada' USING ERRCODE = 'P0002';
    END IF;
    IF v.status IN ('cerrada', 'cancelada') THEN
      RAISE EXCEPTION 'La CAPA está %', v.status USING ERRCODE = '55000';
    END IF;
    PERFORM sg_apply_patch('public.sg_capas'::regclass, v_id, p - ARRAY['id', 'reason'], ARRAY[
      'description', 'correction', 'root_cause', 'corrective_action', 'preventive_action', 'responsible_user',
      'due_date', 'effectiveness_criteria']);
    SELECT * INTO v FROM sg_capas WHERE id = v_id;
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_set_capa_status(p_id uuid, p_status text, p_note text)
RETURNS sg_capas
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v sg_capas;
BEGIN
  SELECT * INTO v FROM sg_capas WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CAPA no encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(v.account_id, v.system,
    CASE WHEN p_status = 'implementada' THEN ARRAY['rfv', 'suplente', 'tecnico'] ELSE ARRAY['rfv', 'suplente'] END);
  IF v.status IN ('cerrada', 'cancelada') THEN
    RAISE EXCEPTION 'La CAPA está %', v.status USING ERRCODE = '55000';
  END IF;
  IF coalesce(trim(p_note), '') = '' THEN
    RAISE EXCEPTION 'Describe la acción' USING ERRCODE = '22023';
  END IF;
  IF p_status = 'implementada' THEN
    IF coalesce(trim(v.root_cause), '') = '' OR coalesce(trim(v.corrective_action), '') = ''
       OR v.responsible_user IS NULL OR v.due_date IS NULL OR coalesce(trim(v.effectiveness_criteria), '') = '' THEN
      RAISE EXCEPTION 'Completa causa raíz, acción correctiva, responsable, plazo y criterio de eficacia' USING ERRCODE = '22023';
    END IF;
    IF NOT sg_has_attachment('capa', p_id, 'evidencia_capa') THEN
      RAISE EXCEPTION 'Adjunta la evidencia de implementación' USING ERRCODE = '22023';
    END IF;
  ELSIF p_status = 'cerrada' THEN
    IF v.status <> 'implementada' THEN
      RAISE EXCEPTION 'La CAPA debe estar implementada antes de verificar su eficacia' USING ERRCODE = '55000';
    END IF;
    IF NOT sg_has_attachment('capa', p_id, 'evidencia_eficacia') THEN
      RAISE EXCEPTION 'No se cierra una CAPA sin evidencia de eficacia' USING ERRCODE = '22023';
    END IF;
  ELSIF p_status <> 'cancelada' THEN
    RAISE EXCEPTION 'Estado no válido' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_note);
  UPDATE sg_capas SET
    status = p_status,
    implementation_note = CASE WHEN p_status = 'implementada' THEN p_note ELSE implementation_note END,
    implemented_at = CASE WHEN p_status = 'implementada' THEN now() ELSE implemented_at END,
    effectiveness_result = CASE WHEN p_status = 'cerrada' THEN p_note ELSE effectiveness_result END,
    effectiveness_verified_by = CASE WHEN p_status = 'cerrada' THEN auth.uid() ELSE effectiveness_verified_by END,
    effectiveness_verified_at = CASE WHEN p_status = 'cerrada' THEN now() ELSE effectiveness_verified_at END,
    cancel_reason = CASE WHEN p_status = 'cancelada' THEN p_note ELSE cancel_reason END
  WHERE id = p_id RETURNING * INTO v;
  RETURN v;
END;
$$;

-- ============================================================
-- Capacitación e inducción (PFV-009, PTV-005)
-- ============================================================
CREATE OR REPLACE FUNCTION public.sg_save_training(p_account uuid, p_system text, p jsonb)
RETURNS sg_trainings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v sg_trainings;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
BEGIN
  PERFORM sg_require(p_account, p_system, ARRAY['rfv', 'suplente', 'tecnico']);
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Registro de capacitación'));
  IF v_id IS NULL THEN
    PERFORM sg_need(p, ARRAY['topic', 'cycle_year']);
    INSERT INTO sg_trainings (account_id, system, topic, cycle_year, created_by)
    VALUES (p_account, p_system, p ->> 'topic', (p ->> 'cycle_year')::int, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v FROM sg_trainings WHERE id = v_id AND account_id = p_account AND system = p_system FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Capacitación no encontrada' USING ERRCODE = 'P0002';
    END IF;
    IF v.status <> 'planificada' AND (p ? 'topic' OR p ? 'planned_date' OR p ? 'kind') THEN
      RAISE EXCEPTION 'Una capacitación ejecutada o cancelada no cambia su tema, tipo ni fecha' USING ERRCODE = '55000';
    END IF;
  END IF;
  PERFORM sg_apply_patch('public.sg_trainings'::regclass, v_id, p - ARRAY['id', 'reason'], ARRAY[
    'kind', 'cycle_year', 'topic', 'objective', 'audience', 'modality', 'instructor', 'planned_date',
    'duration_hours', 'evaluation_method', 'effectiveness', 'notes']);
  SELECT * INTO v FROM sg_trainings WHERE id = v_id;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_add_attendance(p_training uuid, p jsonb)
RETURNS sg_training_attendance
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t sg_trainings;
  a sg_training_attendance;
  v_name text := nullif(trim(p ->> 'person_name'), '');
  v_user uuid := nullif(p ->> 'user_id', '')::uuid;
BEGIN
  SELECT * INTO t FROM sg_trainings WHERE id = p_training;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Capacitación no encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(t.account_id, t.system, ARRAY['rfv', 'suplente', 'tecnico']);
  IF t.status = 'cancelada' THEN
    RAISE EXCEPTION 'La capacitación está cancelada' USING ERRCODE = '55000';
  END IF;
  IF v_user IS NOT NULL THEN
    SELECT coalesce(v_name, nullif(trim(full_name), ''), email) INTO v_name FROM profiles
     WHERE user_id = v_user AND account_id = t.account_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'La persona no pertenece a la cuenta' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Indica el nombre del participante' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Registro de asistencia');
  INSERT INTO sg_training_attendance (account_id, system, training_id, user_id, person_name, role_area, attended,
                                      evaluation_result, passed, needs_reinforcement, notes, created_by)
  VALUES (t.account_id, t.system, p_training, v_user, v_name, nullif(p ->> 'role_area', ''),
          coalesce((p ->> 'attended')::boolean, true), nullif(p ->> 'evaluation_result', ''),
          (p ->> 'passed')::boolean, coalesce((p ->> 'needs_reinforcement')::boolean, false),
          nullif(p ->> 'notes', ''), auth.uid())
  RETURNING * INTO a;
  RETURN a;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_set_training_status(p_id uuid, p jsonb)
RETURNS sg_trainings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t sg_trainings;
  v_status text := p ->> 'status';
BEGIN
  SELECT * INTO t FROM sg_trainings WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Capacitación no encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(t.account_id, t.system, ARRAY['rfv', 'suplente']);
  IF t.status <> 'planificada' THEN
    RAISE EXCEPTION 'La capacitación ya está %', t.status USING ERRCODE = '55000';
  END IF;
  IF v_status = 'ejecutada' THEN
    IF nullif(p ->> 'executed_date', '') IS NULL THEN
      RAISE EXCEPTION 'Indica la fecha de ejecución' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM sg_training_attendance WHERE training_id = p_id AND attended) THEN
      RAISE EXCEPTION 'Registra la asistencia antes de marcarla ejecutada' USING ERRCODE = '22023';
    END IF;
    IF NOT sg_has_attachment('training', p_id) THEN
      RAISE EXCEPTION 'Adjunta la evidencia: registro de asistencia firmado, material o certificado' USING ERRCODE = '22023';
    END IF;
  ELSIF v_status = 'cancelada' THEN
    IF coalesce(trim(p ->> 'reason'), '') = '' THEN
      RAISE EXCEPTION 'Indica el motivo de la cancelación' USING ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'Estado no válido' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Capacitación ejecutada'));
  UPDATE sg_trainings SET status = v_status,
    executed_date = CASE WHEN v_status = 'ejecutada' THEN (p ->> 'executed_date')::date END,
    effectiveness = coalesce(nullif(p ->> 'effectiveness', ''), effectiveness)
  WHERE id = p_id RETURNING * INTO t;
  RETURN t;
END;
$$;

-- ============================================================
-- Control documental (EV-FV-007, FTV-004)
-- ============================================================
CREATE OR REPLACE FUNCTION public.sg_save_document(p_account uuid, p_system text, p jsonb)
RETURNS sg_documents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v sg_documents;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
BEGIN
  PERFORM sg_require(p_account, p_system, ARRAY['rfv', 'suplente']);
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Registro documental'));
  IF v_id IS NULL THEN
    PERFORM sg_need(p, ARRAY['code', 'title', 'doc_type', 'version']);
    INSERT INTO sg_documents (account_id, system, code, title, doc_type, version, created_by)
    VALUES (p_account, p_system, upper(trim(p ->> 'code')), p ->> 'title', p ->> 'doc_type', p ->> 'version', auth.uid())
    RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v FROM sg_documents WHERE id = v_id AND account_id = p_account AND system = p_system FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Documento no encontrado' USING ERRCODE = 'P0002';
    END IF;
    IF v.status IN ('vigente', 'obsoleto') THEN
      RAISE EXCEPTION 'Un documento vigente u obsoleto no se modifica: registra una nueva versión' USING ERRCODE = '55000';
    END IF;
  END IF;
  PERFORM sg_apply_patch('public.sg_documents'::regclass, v_id, p - ARRAY['id', 'reason', 'code', 'version'], ARRAY[
    'title', 'doc_type', 'is_reconstruction', 'effective_date', 'notes']);
  SELECT * INTO v FROM sg_documents WHERE id = v_id;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_set_document_status(p_id uuid, p_status text, p_reason text)
RETURNS sg_documents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v sg_documents;
BEGIN
  SELECT * INTO v FROM sg_documents WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Documento no encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(v.account_id, v.system, ARRAY['rfv', 'suplente']);
  IF v.status = 'obsoleto' THEN
    RAISE EXCEPTION 'Un documento obsoleto no cambia de estado' USING ERRCODE = '55000';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Justifica el cambio de estado' USING ERRCODE = '22023';
  END IF;
  IF p_status = 'vigente' THEN
    IF NOT sg_has_attachment('document', p_id) THEN
      RAISE EXCEPTION 'Adjunta el documento antes de declararlo vigente' USING ERRCODE = '22023';
    END IF;
    PERFORM fv_set_reason(p_reason);
    -- La versión anterior pasa a obsoleta; nunca se borra.
    UPDATE sg_documents SET status = 'obsoleto', obsoleted_at = now()
     WHERE account_id = v.account_id AND system = v.system AND code = v.code AND status = 'vigente' AND id <> p_id;
    UPDATE sg_documents SET status = 'vigente', effective_date = coalesce(effective_date, current_date)
     WHERE id = p_id RETURNING * INTO v;
  ELSIF p_status IN ('borrador', 'obsoleto') THEN
    PERFORM fv_set_reason(p_reason);
    UPDATE sg_documents SET status = p_status, obsoleted_at = CASE WHEN p_status = 'obsoleto' THEN now() END
     WHERE id = p_id RETURNING * INTO v;
  ELSE
    RAISE EXCEPTION 'Estado no válido' USING ERRCODE = '22023';
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_add_distribution(p_document uuid, p jsonb)
RETURNS sg_document_distribution
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d sg_documents;
  r sg_document_distribution;
  v_user uuid := nullif(p ->> 'user_id', '')::uuid;
  v_name text := nullif(trim(p ->> 'person_name'), '');
BEGIN
  SELECT * INTO d FROM sg_documents WHERE id = p_document;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Documento no encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(d.account_id, d.system, ARRAY['rfv', 'suplente']);
  IF d.status <> 'vigente' THEN
    RAISE EXCEPTION 'Solo se distribuyen documentos vigentes' USING ERRCODE = '55000';
  END IF;
  IF v_user IS NOT NULL THEN
    SELECT coalesce(v_name, nullif(trim(full_name), ''), email) INTO v_name FROM profiles
     WHERE user_id = v_user AND account_id = d.account_id;
  END IF;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Indica a quién se entrega' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Distribución documental');
  INSERT INTO sg_document_distribution (account_id, system, document_id, user_id, person_name, delivered_at,
                                        acknowledged_at, created_by)
  VALUES (d.account_id, d.system, p_document, v_user, v_name,
          coalesce(nullif(p ->> 'delivered_at', '')::timestamptz, now()),
          nullif(p ->> 'acknowledged_at', '')::timestamptz, auth.uid())
  RETURNING * INTO r;
  RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_revoke_distribution(p_id uuid, p_reason text)
RETURNS sg_document_distribution
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r sg_document_distribution;
BEGIN
  SELECT * INTO r FROM sg_document_distribution WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Entrega no encontrada o ya retirada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(r.account_id, r.system, ARRAY['rfv', 'suplente']);
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Indica el motivo del retiro' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_reason);
  UPDATE sg_document_distribution SET revoked_at = now(), revoke_reason = p_reason WHERE id = p_id RETURNING * INTO r;
  RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION public.sg_seed_documents(p_account uuid, p_system text)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n int;
BEGIN
  PERFORM sg_require(p_account, p_system, ARRAY['rfv', 'suplente']);
  PERFORM fv_set_reason('Carga del listado maestro de documentos');
  INSERT INTO sg_documents (account_id, system, code, title, doc_type, version, is_reconstruction, created_by, notes)
  SELECT p_account, p_system, x.code, x.title, x.doc_type, x.version, x.recon, auth.uid(),
         CASE WHEN x.recon THEN 'Reconstrucción de trabajo: comparar con la copia firmada antes de declararla vigente' END
  FROM (VALUES
    ('fv', 'SGFV-001', 'Archivo Maestro del Sistema de Gestión de Farmacovigilancia', 'manual', '1.0', false),
    ('fv', 'POL-FV-001', 'Política Institucional de Farmacovigilancia', 'politica', '1.0', false),
    ('fv', 'PFV-001', 'Recepción y registro de sospechas de eventos adversos', 'procedimiento', '1.0', false),
    ('fv', 'PFV-002', 'Evaluación e investigación de casos', 'procedimiento', '1.0', true),
    ('fv', 'PFV-003', 'Notificación de sospechas de eventos adversos a ARCSA', 'procedimiento', '1.0', true),
    ('fv', 'PFV-006', 'Elaboración de Informes Periódicos de Seguridad (PSUR/PBRER)', 'procedimiento', '1.0', true),
    ('fv', 'PFV-007', 'Comunicación de cambios en la relación beneficio-riesgo', 'procedimiento', '1.0', true),
    ('fv', 'PFV-008', 'Auditorías internas del Sistema de Farmacovigilancia', 'procedimiento', '1.0', true),
    ('fv', 'PFV-009', 'Capacitación e inducción en Farmacovigilancia', 'procedimiento', '1.0', true),
    ('fv', 'FFV-001', 'Registro interno de recepción y gestión inicial', 'formulario', '1.0', false),
    ('fv', 'FFV-008', 'Informe de evaluación beneficio-riesgo', 'formulario', '1.0', false),
    ('fv', 'RFV-001', 'Registro Maestro de Casos', 'registro', '1.0', false),
    ('fv', 'ACT-FV-003', 'Acta de no aplicabilidad de PSUR/PBRER', 'acta', '1.0', false),
    ('tv', 'SGTV-001', 'Manual del Sistema de Gestión de Tecnovigilancia', 'manual', '1.0', false),
    ('tv', 'POL-TV-001', 'Política Institucional de Tecnovigilancia', 'politica', '1.0', false),
    ('tv', 'PLAN-TV-001', 'Plan Anual del SGTV', 'plan', '1.0', false),
    ('tv', 'PTV-001', 'Recepción, registro y evaluación inicial', 'procedimiento', '1.0', false),
    ('tv', 'PTV-002', 'Investigación, notificación, seguimiento y cierre', 'procedimiento', '1.0', false),
    ('tv', 'PTV-003', 'Alertas, acciones de campo y retiro de mercado', 'procedimiento', '1.0', false),
    ('tv', 'PTV-004', 'Auditorías internas y mejora continua', 'procedimiento', '1.0', false),
    ('tv', 'PTV-005', 'Capacitación e inducción', 'procedimiento', '1.0', false),
    ('tv', 'FTV-001', 'Registro interno de reporte de Tecnovigilancia', 'formulario', '1.0', false),
    ('tv', 'FTV-002', 'Informe interno de investigación y evaluación del riesgo', 'formulario', '1.0', false),
    ('tv', 'FTV-003', 'Registro de capacitación', 'formulario', '1.0', false),
    ('tv', 'FTV-004', 'Matriz de distribución y control documental', 'formulario', '1.0', false),
    ('tv', 'RTV-001', 'Registro Maestro de Casos', 'registro', '1.0', false),
    ('tv', 'RTV-002', 'Registro de alertas, acciones de campo y retiros', 'registro', '1.0', false)
  ) AS x(sys, code, title, doc_type, version, recon)
  WHERE x.sys = p_system
  ON CONFLICT (account_id, system, code, version) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- ============================================================
-- Tecnovigilancia: casos
-- ============================================================
CREATE OR REPLACE FUNCTION public.tv_lock_case(p_case uuid, p_roles text[])
RETURNS tv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases;
BEGIN
  SELECT * INTO v FROM tv_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caso no encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(v.account_id, 'tv', p_roles);
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_open_task(
  p_case tv_cases, p_kind text, p_title text, p_due timestamptz, p_assignee uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO tv_tasks (account_id, case_id, kind, title, due_at, assigned_to, created_by)
  VALUES (p_case.account_id, p_case.id, p_kind, p_title, p_due, coalesce(p_assignee, p_case.assigned_to), auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_create_case(p_account uuid, p jsonb)
RETURNS tv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases;
  v_received timestamptz := coalesce(nullif(p ->> 'received_at', '')::timestamptz, now());
  v_assignee uuid := sg_responsible(p_account, 'tv');
  v_serious boolean := p ->> 'consequence' IN ('muerte', 'deterioro_grave', 'amenaza_salud_publica');
BEGIN
  IF auth.uid() IS NULL OR NOT (is_account_member(p_account, 'agent') OR sg_has_role(p_account, NULL)) THEN
    RAISE EXCEPTION 'No tienes permiso para registrar reportes en esta cuenta' USING ERRCODE = '42501';
  END IF;
  PERFORM sg_need(p, ARRAY['channel', 'device_name', 'event_description']);
  IF v_received > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'La fecha de recepción no puede estar en el futuro' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Registro inicial del reporte (PTV-001)');
  INSERT INTO fv_settings (account_id) VALUES (p_account) ON CONFLICT DO NOTHING;
  INSERT INTO tv_cases (account_id, code, received_at, register_due_at, initial_eval_due_at, channel,
                        device_name, event_description, received_by, assigned_to, assigned_at, created_by,
                        escalated_at)
  VALUES (p_account, sg_next_code(p_account, 'TV'), v_received, fv_add_business_days(v_received, 1),
          CASE WHEN v_serious THEN v_received ELSE fv_add_business_days(v_received, 1) END,
          p ->> 'channel', p ->> 'device_name', p ->> 'event_description', auth.uid(),
          v_assignee, CASE WHEN v_assignee IS NOT NULL THEN now() END, auth.uid(),
          CASE WHEN v_serious THEN now() END)
  RETURNING * INTO v;
  PERFORM sg_apply_patch('public.tv_cases'::regclass, v.id,
    p - ARRAY['channel', 'device_name', 'event_description', 'received_at'], ARRAY[
    'channel_detail', 'reporter_name', 'reporter_institution', 'reporter_profession', 'reporter_contact',
    'reporter_relation', 'patient_code', 'patient_age', 'patient_sex', 'patient_condition', 'brand', 'model',
    'sanitary_registration', 'lot_number', 'serial_number', 'udi', 'software_version', 'accessories',
    'manufacturer', 'supplier', 'event_date', 'event_place', 'consequences', 'actions_taken', 'current_status',
    'intended_use', 'operator', 'operator_training', 'installation', 'configuration', 'consumables',
    'maintenance', 'environment', 'immediate_actions', 'use_suspended', 'device_preserved', 'origin',
    'event_kind', 'consequence', 'device_status', 'urgency', 'info_status']);
  SELECT * INTO v FROM tv_cases WHERE id = v.id;
  PERFORM tv_open_task(v, 'evaluacion_inicial',
    CASE WHEN v_serious THEN 'Evaluación inicial INMEDIATA (caso grave)' ELSE 'Evaluación inicial (PTV-001 §11)' END,
    v.initial_eval_due_at);
  IF coalesce(trim(v.reporter_contact), '') <> '' THEN
    PERFORM tv_open_task(v, 'confirmacion_recepcion', 'Confirmar recepción al notificador', fv_add_business_days(v.registered_at, 3));
  END IF;
  IF v.info_status IN ('incompleta', 'insuficiente') THEN
    PERFORM tv_open_task(v, 'informacion_faltante', 'Solicitar información adicional', fv_add_business_days(v.registered_at, 2));
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_update_case(p_case uuid, p jsonb, p_reason text)
RETURNS tv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases := tv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
BEGIN
  IF v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El caso está % y no admite cambios', v.status USING ERRCODE = '55000';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Todo cambio debe justificarse' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_reason);
  PERFORM sg_apply_patch('public.tv_cases'::regclass, p_case, p, ARRAY[
    'received_at', 'channel', 'channel_detail', 'reporter_name', 'reporter_institution', 'reporter_profession',
    'reporter_contact', 'reporter_relation', 'patient_code', 'patient_age', 'patient_sex', 'patient_condition',
    'device_name', 'brand', 'model', 'sanitary_registration', 'lot_number', 'serial_number', 'udi',
    'software_version', 'accessories', 'manufacturer', 'supplier', 'event_description', 'event_date',
    'event_place', 'consequences', 'actions_taken', 'current_status', 'intended_use', 'operator',
    'operator_training', 'installation', 'configuration', 'consumables', 'maintenance', 'environment',
    'immediate_actions', 'use_suspended', 'device_preserved', 'origin', 'event_kind', 'consequence',
    'device_status', 'urgency', 'info_status', 'assigned_to']);
  SELECT * INTO v FROM tv_cases WHERE id = p_case;
  IF coalesce(trim(v.event_description), '') = '' OR coalesce(trim(v.device_name), '') = '' THEN
    RAISE EXCEPTION 'El dispositivo y la descripción del evento no pueden quedar vacíos' USING ERRCODE = '22023';
  END IF;
  IF v.consequence IN ('muerte', 'deterioro_grave', 'amenaza_salud_publica') AND v.escalated_at IS NULL THEN
    UPDATE tv_cases SET escalated_at = now() WHERE id = p_case RETURNING * INTO v;
  END IF;
  RETURN v;
END;
$$;

-- Evaluación inicial (PTV-001 §11): pasa a investigación (PTV-002).
CREATE OR REPLACE FUNCTION public.tv_save_initial_evaluation(p_case uuid, p jsonb)
RETURNS tv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases := tv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
BEGIN
  IF v.status NOT IN ('nuevo', 'en_investigacion') OR v.decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'La evaluación inicial se registra antes de decidir la reportabilidad' USING ERRCODE = '55000';
  END IF;
  IF NOT (p ? 'ie_event_occurred' AND p ? 'ie_possible_relation' AND p ? 'ie_serious_potential' AND p ? 'ie_channel_identified') THEN
    RAISE EXCEPTION 'Responde los cuatro criterios de la evaluación inicial' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Evaluación inicial (PTV-001 §11)'));
  PERFORM sg_apply_patch('public.tv_cases'::regclass, p_case, p - ARRAY['reason'], ARRAY[
    'ie_event_occurred', 'ie_possible_relation', 'ie_serious_potential', 'ie_channel_identified', 'ie_notes',
    'origin', 'event_kind', 'consequence', 'device_status', 'urgency', 'info_status']);
  UPDATE tv_cases SET
    ie_possibly_reportable = coalesce(ie_event_occurred, false) AND coalesce(ie_possible_relation, false)
                             AND coalesce(ie_serious_potential, false),
    initial_evaluated_by = auth.uid(), initial_evaluated_at = now(), status = 'en_investigacion'
  WHERE id = p_case RETURNING * INTO v;
  UPDATE tv_tasks SET status = 'completada', completed_by = auth.uid(), completed_at = now(),
                      completion_note = 'Evaluación inicial registrada'
   WHERE case_id = p_case AND kind = 'evaluacion_inicial' AND status = 'abierta';
  RETURN v;
END;
$$;

-- Queja sin relación con seguridad: se canaliza a calidad / servicio técnico (PTV-001 §13).
CREATE OR REPLACE FUNCTION public.tv_channel_case(p_case uuid, p_reason text)
RETURNS tv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases := tv_lock_case(p_case, ARRAY['rfv', 'suplente']);
BEGIN
  IF v.status NOT IN ('nuevo', 'en_investigacion') OR v.initial_evaluated_at IS NULL THEN
    RAISE EXCEPTION 'Solo se canaliza un caso con evaluación inicial y sin decisión de reportabilidad' USING ERRCODE = '55000';
  END IF;
  IF v.ie_possibly_reportable THEN
    RAISE EXCEPTION 'Un caso posiblemente reportable no se canaliza: continúa la investigación (PTV-002)' USING ERRCODE = '55000';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Justifica por qué no es un caso de seguridad e indica la referencia de calidad/servicio técnico' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_reason);
  UPDATE tv_tasks SET status = 'cancelada', completed_by = auth.uid(), completed_at = now(),
                      completion_note = 'Caso canalizado a calidad / servicio técnico'
   WHERE case_id = p_case AND status = 'abierta';
  UPDATE tv_cases SET status = 'canalizado', channeled_reason = p_reason, closed_by = auth.uid(), closed_at = now()
   WHERE id = p_case RETURNING * INTO v;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_save_investigation(p_case uuid, p jsonb, p_reason text DEFAULT NULL)
RETURNS tv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases := tv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
BEGIN
  IF v.initial_evaluated_at IS NULL THEN
    RAISE EXCEPTION 'Registra la evaluación inicial antes de investigar' USING ERRCODE = '55000';
  END IF;
  IF v.status IN ('cerrado', 'anulado', 'canalizado') THEN
    RAISE EXCEPTION 'El caso está % y no admite cambios', v.status USING ERRCODE = '55000';
  END IF;
  IF v.investigated_at IS NOT NULL AND coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Justifica la actualización de la investigación' USING ERRCODE = '22023';
  END IF;
  PERFORM sg_need(p, ARRAY['causality', 'causality_justification', 'risk_severity', 'residual_risk']);
  PERFORM fv_set_reason(coalesce(nullif(trim(p_reason), ''), 'Investigación y evaluación del riesgo (FTV-002)'));
  PERFORM sg_apply_patch('public.tv_cases'::regclass, p_case, p, ARRAY[
    'inv_questions', 'inv_identification', 'inv_use', 'inv_installation_service', 'inv_chronology',
    'inv_technical_analysis', 'inv_background', 'inv_distribution', 'immobilization_needed', 'causality',
    'causality_justification', 'risk_severity', 'risk_probability', 'risk_detectability', 'risk_exposure',
    'risk_controls', 'residual_risk', 'root_cause', 'investigation_conclusion', 'investigation_limitations']);
  UPDATE tv_cases SET investigated_by = auth.uid(), investigated_at = now(),
                      investigation_version = investigation_version + 1
   WHERE id = p_case RETURNING * INTO v;
  RETURN v;
END;
$$;

-- Reportabilidad (PTV-002 §10–§12). Plazos desde la confirmación.
CREATE OR REPLACE FUNCTION public.tv_decide_reportability(p_case uuid, p jsonb)
RETURNS tv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases := tv_lock_case(p_case, ARRAY['rfv', 'suplente']);
  s fv_settings;
  v_decision text := p ->> 'report_decision';
  v_cat text := nullif(p ->> 'report_category', '');
  v_confirmed timestamptz := coalesce(nullif(p ->> 'confirmed_at', '')::timestamptz, now());
  v_deadline timestamptz;
  v_basis text;
BEGIN
  IF v.status NOT IN ('en_investigacion', 'notificacion_pendiente', 'no_reportable') THEN
    RAISE EXCEPTION 'La reportabilidad se decide con el caso en investigación' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM tv_reports WHERE case_id = p_case) THEN
    RAISE EXCEPTION 'El caso ya fue notificado' USING ERRCODE = '55000';
  END IF;
  IF v.initial_evaluated_at IS NULL THEN
    RAISE EXCEPTION 'Registra la evaluación inicial antes de decidir' USING ERRCODE = '55000';
  END IF;
  IF v_decision NOT IN ('si', 'no', 'consulta') THEN
    RAISE EXCEPTION 'Indica si el evento es reportable' USING ERRCODE = '22023';
  END IF;
  IF coalesce(trim(p ->> 'report_justification'), '') = '' THEN
    RAISE EXCEPTION 'Documenta la justificación de la decisión (FTV-002)' USING ERRCODE = '22023';
  END IF;
  IF v_confirmed > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'La fecha de confirmación no puede estar en el futuro' USING ERRCODE = '22023';
  END IF;
  -- Sin investigación documentada solo se puede notificar (la investigación no retrasa el reporte inicial).
  IF v_decision = 'no' AND v.investigated_at IS NULL THEN
    RAISE EXCEPTION 'Para decidir que no es reportable documenta antes la investigación y el riesgo' USING ERRCODE = '55000';
  END IF;
  IF v_decision = 'no' AND v.ie_possibly_reportable AND coalesce(trim(p ->> 'exemption_basis'), '') = '' THEN
    RAISE EXCEPTION 'La evaluación inicial lo marcó como posiblemente reportable: indica la exención y la evidencia que la sustenta' USING ERRCODE = '22023';
  END IF;

  IF v_decision = 'si' THEN
    IF v_cat IS NULL THEN
      RAISE EXCEPTION 'Indica la categoría del evento reportable para calcular el plazo' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO s FROM fv_settings WHERE account_id = v.account_id;
    v_deadline := CASE v_cat
      WHEN 'amenaza_salud_publica' THEN v_confirmed + make_interval(hours => s.tv_public_health_hours)
      WHEN 'muerte_deterioro_grave' THEN v_confirmed + make_interval(days => s.tv_serious_days)
      ELSE v_confirmed + make_interval(days => s.tv_other_days) END;
    v_basis := CASE v_cat
      WHEN 'amenaza_salud_publica' THEN format('%s horas desde la confirmación (amenaza grave para la salud pública)', s.tv_public_health_hours)
      WHEN 'muerte_deterioro_grave' THEN format('%s días desde la confirmación (muerte o deterioro grave)', s.tv_serious_days)
      ELSE format('%s días desde la confirmación (otro evento reportable)', s.tv_other_days) END;
  END IF;

  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Decisión de reportabilidad (PTV-002 §10)'));
  UPDATE tv_cases SET
    confirmed_at = v_confirmed,
    report_category = CASE WHEN v_decision = 'si' THEN v_cat END,
    report_decision = v_decision,
    report_justification = p ->> 'report_justification',
    exemption_basis = nullif(p ->> 'exemption_basis', ''),
    report_deadline = v_deadline,
    deadline_basis = v_basis,
    technical_reviewer = nullif(p ->> 'technical_reviewer', '')::uuid,
    decided_by = auth.uid(),
    decided_at = now(),
    status = CASE v_decision WHEN 'si' THEN 'notificacion_pendiente' WHEN 'no' THEN 'no_reportable' ELSE 'en_investigacion' END
  WHERE id = p_case RETURNING * INTO v;

  UPDATE tv_tasks SET status = 'cancelada', completed_by = auth.uid(), completed_at = now(),
                      completion_note = 'Reemplazada por nueva decisión'
   WHERE case_id = p_case AND kind = 'regulatoria' AND status = 'abierta';
  IF v_decision = 'si' THEN
    PERFORM tv_open_task(v, 'regulatoria', 'Reporte inicial a ARCSA (CNTV/UZTV) por el canal oficial', v.report_deadline);
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_register_report(p_case uuid, p jsonb)
RETURNS tv_reports
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases := tv_lock_case(p_case, ARRAY['rfv', 'suplente']);
  r tv_reports;
  s fv_settings;
  v_type text := coalesce(nullif(p ->> 'report_type', ''), 'inicial');
  v_evidence uuid := nullif(p ->> 'evidence_attachment_id', '')::uuid;
BEGIN
  IF v.report_decision IS DISTINCT FROM 'si' OR v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'Solo se registran reportes oficiales en casos reportables abiertos' USING ERRCODE = '55000';
  END IF;
  PERFORM sg_need(p, ARRAY['destination', 'channel', 'sent_at']);
  IF (p ->> 'sent_at')::timestamptz > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'La fecha de envío no puede estar en el futuro' USING ERRCODE = '22023';
  END IF;
  IF v_type <> 'inicial' AND NOT EXISTS (SELECT 1 FROM tv_reports WHERE case_id = p_case AND report_type = 'inicial') THEN
    RAISE EXCEPTION 'Registra primero el reporte inicial' USING ERRCODE = '55000';
  END IF;
  IF v_evidence IS NULL OR NOT EXISTS (SELECT 1 FROM fv_attachments WHERE id = v_evidence AND tv_case_id = p_case) THEN
    RAISE EXCEPTION 'Adjunta la evidencia de envío o recepción' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Registro de reporte oficial ' || v_type || ' (PTV-002 §11)');
  INSERT INTO tv_reports (account_id, case_id, report_type, destination, channel, sent_at, official_reference,
                          notes, evidence_attachment_id, notified_by)
  VALUES (v.account_id, p_case, v_type, p ->> 'destination', p ->> 'channel', (p ->> 'sent_at')::timestamptz,
          nullif(p ->> 'official_reference', ''), nullif(p ->> 'notes', ''), v_evidence, auth.uid())
  RETURNING * INTO r;

  IF v_type = 'inicial' AND v.status = 'notificacion_pendiente' THEN
    SELECT * INTO s FROM fv_settings WHERE account_id = v.account_id;
    UPDATE tv_cases SET status = 'notificado',
      final_report_due_at = r.sent_at + make_interval(months => s.tv_final_report_months)
     WHERE id = p_case RETURNING * INTO v;
    UPDATE tv_tasks SET status = 'completada', completed_by = auth.uid(), completed_at = now(),
                        completion_note = 'Reporte inicial registrado con evidencia'
     WHERE case_id = p_case AND kind = 'regulatoria' AND status = 'abierta';
    PERFORM tv_open_task(v, 'reporte_final', 'Reporte de seguimiento final a ARCSA', v.final_report_due_at);
  ELSIF v_type = 'final' THEN
    UPDATE tv_tasks SET status = 'completada', completed_by = auth.uid(), completed_at = now(),
                        completion_note = 'Reporte final registrado con evidencia'
     WHERE case_id = p_case AND kind = 'reporte_final' AND status = 'abierta';
  END IF;
  RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_update_report_status(p_report uuid, p_status text, p_reason text)
RETURNS tv_reports
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r tv_reports;
  v tv_cases;
BEGIN
  SELECT * INTO r FROM tv_reports WHERE id = p_report;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reporte no encontrado' USING ERRCODE = 'P0002';
  END IF;
  v := tv_lock_case(r.case_id, ARRAY['rfv', 'suplente']);
  IF v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El caso está %', v.status USING ERRCODE = '55000';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Justifica el cambio' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_reason);
  UPDATE tv_reports SET status = p_status WHERE id = p_report RETURNING * INTO r;
  IF p_status IN ('observado', 'complementacion') THEN
    PERFORM tv_open_task(v, 'regulatoria', 'Atender requerimiento de ARCSA', NULL);
  END IF;
  RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_add_followup(p_case uuid, p jsonb)
RETURNS tv_followups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases := tv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
  f tv_followups;
BEGIN
  IF v.status IN ('cerrado', 'anulado', 'canalizado') THEN
    RAISE EXCEPTION 'El caso está % y no admite seguimientos', v.status USING ERRCODE = '55000';
  END IF;
  PERFORM sg_need(p, ARRAY['medium', 'counterpart']);
  IF coalesce(trim(p ->> 'info_requested'), '') = '' AND coalesce(trim(p ->> 'response'), '') = ''
     AND coalesce(trim(p ->> 'notes'), '') = '' THEN
    RAISE EXCEPTION 'Describe el seguimiento' USING ERRCODE = '22023';
  END IF;
  IF coalesce((p ->> 'requires_followup')::boolean, false) AND nullif(p ->> 'next_due_at', '') IS NULL THEN
    RAISE EXCEPTION 'Indica la fecha del próximo seguimiento' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Registro de seguimiento');
  INSERT INTO tv_followups (account_id, case_id, contact_at, medium, counterpart, info_requested, response,
                            new_events, notes, requires_followup, next_due_at, created_by)
  VALUES (v.account_id, p_case, coalesce(nullif(p ->> 'contact_at', '')::timestamptz, now()), p ->> 'medium',
          p ->> 'counterpart', nullif(p ->> 'info_requested', ''), nullif(p ->> 'response', ''),
          nullif(p ->> 'new_events', ''), nullif(p ->> 'notes', ''),
          coalesce((p ->> 'requires_followup')::boolean, false), nullif(p ->> 'next_due_at', '')::timestamptz, auth.uid())
  RETURNING * INTO f;
  IF f.requires_followup THEN
    PERFORM tv_open_task(v, 'seguimiento', 'Próximo seguimiento del caso', f.next_due_at);
  END IF;
  IF v.status IN ('notificado', 'no_reportable') THEN
    UPDATE tv_cases SET status = 'en_seguimiento' WHERE id = p_case;
  END IF;
  RETURN f;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_add_custody(p_case uuid, p jsonb)
RETURNS tv_custody
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases := tv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
  c tv_custody;
BEGIN
  IF v.status IN ('anulado') THEN
    RAISE EXCEPTION 'El caso está anulado' USING ERRCODE = '55000';
  END IF;
  PERFORM sg_need(p, ARRAY['event', 'occurred_at', 'item']);
  -- PTV-002 §7: una reparación antes del análisis exige razón documentada.
  IF p ->> 'event' = 'reparacion' AND coalesce(trim(p ->> 'justification'), '') = '' THEN
    RAISE EXCEPTION 'Una reparación exige justificación, condición previa y autorización documentadas' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Registro de custodia de evidencia');
  INSERT INTO tv_custody (account_id, case_id, event, occurred_at, delivered_by, received_by, item, condition,
                          seals, location, intervention, justification, created_by)
  VALUES (v.account_id, p_case, p ->> 'event', (p ->> 'occurred_at')::timestamptz, nullif(p ->> 'delivered_by', ''),
          nullif(p ->> 'received_by', ''), p ->> 'item', nullif(p ->> 'condition', ''), nullif(p ->> 'seals', ''),
          nullif(p ->> 'location', ''), nullif(p ->> 'intervention', ''), nullif(p ->> 'justification', ''), auth.uid())
  RETURNING * INTO c;
  RETURN c;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_add_task(p_case uuid, p jsonb)
RETURNS tv_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases := tv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
  t tv_tasks;
  v_kind text := coalesce(nullif(p ->> 'kind', ''), 'otra');
BEGIN
  IF v.status IN ('cerrado', 'anulado', 'canalizado') THEN
    RAISE EXCEPTION 'El caso está % y no admite tareas', v.status USING ERRCODE = '55000';
  END IF;
  IF v_kind IN ('regulatoria', 'reporte_final', 'evaluacion_inicial') THEN
    RAISE EXCEPTION 'Esa tarea la crea el sistema' USING ERRCODE = '22023';
  END IF;
  PERFORM sg_need(p, ARRAY['title']);
  PERFORM fv_set_reason('Nueva tarea');
  SELECT * INTO t FROM tv_tasks WHERE id = tv_open_task(v, v_kind, p ->> 'title',
    nullif(p ->> 'due_at', '')::timestamptz, nullif(p ->> 'assigned_to', '')::uuid);
  RETURN t;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_complete_task(p_task uuid, p_note text, p_cancel boolean DEFAULT false)
RETURNS tv_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t tv_tasks;
  v tv_cases;
BEGIN
  SELECT * INTO t FROM tv_tasks WHERE id = p_task;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tarea no encontrada' USING ERRCODE = 'P0002';
  END IF;
  v := tv_lock_case(t.case_id, ARRAY['rfv', 'suplente', 'tecnico']);
  IF t.status <> 'abierta' THEN
    RAISE EXCEPTION 'La tarea ya está %', t.status USING ERRCODE = '55000';
  END IF;
  IF t.kind = 'regulatoria' AND v.status = 'notificacion_pendiente' THEN
    RAISE EXCEPTION 'La tarea regulatoria se completa al registrar el reporte oficial con evidencia' USING ERRCODE = '55000';
  END IF;
  IF t.kind = 'evaluacion_inicial' AND NOT p_cancel THEN
    RAISE EXCEPTION 'Se completa al guardar la evaluación inicial' USING ERRCODE = '55000';
  END IF;
  IF t.kind IN ('regulatoria', 'reporte_final') AND NOT sg_has_role(v.account_id, 'tv', ARRAY['rfv', 'suplente']) THEN
    RAISE EXCEPTION 'Solo el Responsable o su suplente cierran tareas regulatorias' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(p_note), '') = '' THEN
    RAISE EXCEPTION 'Describe cómo se resolvió la tarea' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_note);
  UPDATE tv_tasks SET status = CASE WHEN p_cancel THEN 'cancelada' ELSE 'completada' END,
                      completion_note = p_note, completed_by = auth.uid(), completed_at = now()
   WHERE id = p_task RETURNING * INTO t;
  IF t.kind = 'confirmacion_recepcion' AND NOT p_cancel THEN
    UPDATE tv_cases SET receipt_confirmed_at = now() WHERE id = t.case_id AND receipt_confirmed_at IS NULL;
  END IF;
  RETURN t;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_close_checklist(p_case uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases;
  v_open int;
  v_initial int;
  v_final int;
  v_capa_unassigned int;
BEGIN
  SELECT * INTO v FROM tv_cases WHERE id = p_case;
  IF NOT FOUND OR NOT sg_has_role(v.account_id, 'tv') THEN
    RAISE EXCEPTION 'Caso no encontrado' USING ERRCODE = 'P0002';
  END IF;
  SELECT count(*) INTO v_open FROM tv_tasks WHERE case_id = p_case AND status = 'abierta' AND kind <> 'reporte_final';
  SELECT count(*) INTO v_initial FROM tv_reports WHERE case_id = p_case AND report_type = 'inicial';
  SELECT count(*) INTO v_final FROM tv_reports WHERE case_id = p_case AND report_type = 'final';
  -- PTV-002 §16: CAPA ejecutadas o transferidas con seguimiento definido (responsable y plazo).
  SELECT count(*) INTO v_capa_unassigned FROM sg_capas
   WHERE tv_case_id = p_case AND status IN ('abierta', 'implementada') AND (responsible_user IS NULL OR due_date IS NULL);
  RETURN jsonb_build_object(
    'investigacion', v.investigated_at IS NOT NULL,
    'reportabilidad', v.report_decision IN ('si', 'no'),
    'reporte_inicial', CASE WHEN v.report_decision = 'si' THEN v_initial > 0 ELSE true END,
    'reporte_final', CASE WHEN v.report_decision = 'si' THEN v_final > 0 OR v.final_report_waiver IS NOT NULL ELSE true END,
    'sin_tareas_abiertas', v_open = 0,
    'tareas_abiertas', v_open,
    'capa_con_seguimiento', v_capa_unassigned = 0
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_close_case(p_case uuid, p jsonb)
RETURNS tv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases := tv_lock_case(p_case, ARRAY['rfv', 'suplente']);
  c jsonb;
BEGIN
  IF v.status IN ('cerrado', 'anulado', 'canalizado') THEN
    RAISE EXCEPTION 'El caso ya está %', v.status USING ERRCODE = '55000';
  END IF;
  IF v.report_decision = 'si' AND coalesce(trim(p ->> 'final_report_waiver'), '') <> '' THEN
    UPDATE tv_cases SET final_report_waiver = p ->> 'final_report_waiver' WHERE id = p_case RETURNING * INTO v;
    UPDATE tv_tasks SET status = 'cancelada', completed_by = auth.uid(), completed_at = now(),
                        completion_note = 'Sin reporte final: ' || (p ->> 'final_report_waiver')
     WHERE case_id = p_case AND kind = 'reporte_final' AND status = 'abierta';
  END IF;
  c := tv_close_checklist(p_case);
  IF NOT (c ->> 'investigacion')::boolean THEN
    RAISE EXCEPTION 'No se puede cerrar: falta la investigación (FTV-002)' USING ERRCODE = '55000';
  END IF;
  IF NOT (c ->> 'reportabilidad')::boolean THEN
    RAISE EXCEPTION 'No se puede cerrar: la reportabilidad no está definida' USING ERRCODE = '55000';
  END IF;
  IF NOT (c ->> 'reporte_inicial')::boolean THEN
    RAISE EXCEPTION 'No se puede cerrar: falta la evidencia del reporte oficial a ARCSA' USING ERRCODE = '55000';
  END IF;
  IF NOT (c ->> 'reporte_final')::boolean THEN
    RAISE EXCEPTION 'No se puede cerrar: falta el reporte final o la justificación de por qué no aplica' USING ERRCODE = '55000';
  END IF;
  IF NOT (c ->> 'sin_tareas_abiertas')::boolean THEN
    RAISE EXCEPTION 'No se puede cerrar: hay % tarea(s) abierta(s)', c ->> 'tareas_abiertas' USING ERRCODE = '55000';
  END IF;
  IF NOT (c ->> 'capa_con_seguimiento')::boolean THEN
    RAISE EXCEPTION 'No se puede cerrar: hay CAPA sin responsable o plazo de seguimiento' USING ERRCODE = '55000';
  END IF;
  PERFORM sg_need(p, ARRAY['closure_conclusion', 'closure_residual_risk']);
  PERFORM fv_set_reason('Cierre del caso (PTV-002 §16)');
  UPDATE tv_cases SET closure_conclusion = p ->> 'closure_conclusion',
    closure_residual_risk = p ->> 'closure_residual_risk',
    closure_parties_informed = nullif(p ->> 'closure_parties_informed', ''),
    closed_by = auth.uid(), closed_at = now(), status = 'cerrado'
  WHERE id = p_case RETURNING * INTO v;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_void_case(p_case uuid, p_reason text, p_duplicate_of uuid DEFAULT NULL)
RETURNS tv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases := tv_lock_case(p_case, ARRAY['rfv', 'suplente']);
BEGIN
  IF v.status IN ('cerrado', 'anulado', 'canalizado') THEN
    RAISE EXCEPTION 'El caso ya está %', v.status USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM tv_reports WHERE case_id = p_case) THEN
    RAISE EXCEPTION 'Un caso notificado a ARCSA no se anula' USING ERRCODE = '55000';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Indica el motivo de la anulación' USING ERRCODE = '22023';
  END IF;
  IF p_duplicate_of IS NOT NULL AND (p_duplicate_of = p_case OR NOT EXISTS (
       SELECT 1 FROM tv_cases WHERE id = p_duplicate_of AND account_id = v.account_id)) THEN
    RAISE EXCEPTION 'Caso original no válido' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_reason);
  UPDATE tv_tasks SET status = 'cancelada', completed_by = auth.uid(), completed_at = now(),
                      completion_note = 'Caso anulado: ' || p_reason
   WHERE case_id = p_case AND status = 'abierta';
  UPDATE tv_cases SET status = 'anulado', voided_reason = p_reason, duplicate_of = p_duplicate_of,
                      voided_by = auth.uid(), voided_at = now()
   WHERE id = p_case RETURNING * INTO v;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_possible_duplicates(p_case uuid)
RETURNS TABLE (id uuid, code text, status text, received_at timestamptz, device_name text, serial_number text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_cases;
BEGIN
  SELECT * INTO v FROM tv_cases c WHERE c.id = p_case;
  IF NOT FOUND OR NOT sg_has_role(v.account_id, 'tv') THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT c.id, c.code, c.status, c.received_at, c.device_name, c.serial_number
  FROM tv_cases c
  WHERE c.account_id = v.account_id AND c.id <> v.id AND c.status <> 'anulado'
    AND ((v.serial_number IS NOT NULL AND lower(c.serial_number) = lower(v.serial_number))
         OR (v.lot_number IS NOT NULL AND lower(c.lot_number) = lower(v.lot_number)
             AND lower(coalesce(c.model, '')) = lower(coalesce(v.model, ''))))
    AND abs(extract(epoch FROM coalesce(c.event_date::timestamptz, c.received_at)
                              - coalesce(v.event_date::timestamptz, v.received_at))) <= 60 * 60 * 24 * 30
  ORDER BY c.received_at DESC LIMIT 10;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_indicators(p_account uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r jsonb;
BEGIN
  PERFORM sg_require(p_account, 'tv', NULL);
  SELECT jsonb_build_object(
    'total', count(*) FILTER (WHERE status <> 'anulado'),
    'abiertos', count(*) FILTER (WHERE status NOT IN ('cerrado', 'anulado', 'canalizado')),
    'cerrados', count(*) FILTER (WHERE status IN ('cerrado', 'canalizado')),
    'graves', count(*) FILTER (WHERE consequence IN ('muerte', 'deterioro_grave', 'amenaza_salud_publica') AND status <> 'anulado'),
    'graves_escalados', count(*) FILTER (WHERE consequence IN ('muerte', 'deterioro_grave', 'amenaza_salud_publica')
                                         AND escalated_at IS NOT NULL AND status <> 'anulado'),
    'registrados_en_plazo', count(*) FILTER (WHERE registered_at <= register_due_at AND status <> 'anulado'),
    'evaluacion_inicial_en_plazo', count(*) FILTER (WHERE initial_evaluated_at <= initial_eval_due_at),
    'evaluados', count(*) FILTER (WHERE initial_evaluated_at IS NOT NULL),
    'notificacion_pendiente', count(*) FILTER (WHERE status = 'notificacion_pendiente'),
    'notificacion_vencida', count(*) FILTER (WHERE status = 'notificacion_pendiente' AND report_deadline < now()),
    'con_investigacion', count(*) FILTER (WHERE investigated_at IS NOT NULL),
    'con_decision', count(*) FILTER (WHERE report_decision IN ('si', 'no'))
  ) INTO r
  FROM tv_cases WHERE account_id = p_account;
  r := r || jsonb_build_object(
    'notificados_en_plazo', (SELECT count(DISTINCT c.id) FROM tv_cases c
       JOIN tv_reports t ON t.case_id = c.id AND t.report_type = 'inicial'
       WHERE c.account_id = p_account AND t.sent_at <= c.report_deadline),
    'notificados', (SELECT count(DISTINCT case_id) FROM tv_reports WHERE account_id = p_account AND report_type = 'inicial'),
    'tareas_vencidas', (SELECT count(*) FROM tv_tasks WHERE account_id = p_account AND status = 'abierta' AND due_at < now()),
    'alertas_abiertas', (SELECT count(*) FROM tv_alerts WHERE account_id = p_account AND status IN ('registrada', 'en_ejecucion')),
    'capas_abiertas', (SELECT count(*) FROM sg_capas WHERE account_id = p_account AND system = 'tv' AND status IN ('abierta', 'implementada'))
  );
  RETURN r;
END;
$$;

-- ============================================================
-- Alertas, FSCA y retiros (PTV-003)
-- ============================================================
CREATE OR REPLACE FUNCTION public.tv_save_alert(p_account uuid, p jsonb)
RETURNS tv_alerts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_alerts;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
BEGIN
  PERFORM sg_require(p_account, 'tv', ARRAY['rfv', 'suplente', 'tecnico']);
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Registro de alerta (RTV-002)'));
  IF v_id IS NULL THEN
    PERFORM sg_need(p, ARRAY['source', 'title', 'received_at']);
    INSERT INTO tv_alerts (account_id, code, source, title, received_at, created_by)
    VALUES (p_account, sg_next_code(p_account, 'AL'), p ->> 'source', p ->> 'title',
            (p ->> 'received_at')::timestamptz, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    SELECT * INTO v FROM tv_alerts WHERE id = v_id AND account_id = p_account FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Alerta no encontrada' USING ERRCODE = 'P0002';
    END IF;
    IF v.status IN ('cerrada', 'no_aplica') THEN
      RAISE EXCEPTION 'La alerta está %', v.status USING ERRCODE = '55000';
    END IF;
  END IF;
  PERFORM sg_apply_patch('public.tv_alerts'::regclass, v_id, p - ARRAY['id', 'reason'], ARRAY[
    'source', 'source_reference', 'received_at', 'title', 'description', 'device', 'manufacturer', 'models',
    'lots_serials', 'software', 'countries', 'action_type', 'authenticity_verified', 'verification_notes',
    'applicability', 'applicability_justification', 'sources_consulted', 'priority', 'plan_scope',
    'plan_immediate_measure', 'plan_definitive_action', 'plan_communication', 'plan_followup',
    'effectiveness_criteria', 'arcsa_notification_required', 'tv_case_id']);
  SELECT * INTO v FROM tv_alerts WHERE id = v_id;
  IF v.tv_case_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tv_cases WHERE id = v.tv_case_id AND account_id = p_account) THEN
    RAISE EXCEPTION 'Caso vinculado no válido' USING ERRCODE = '22023';
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_alert_reconciliation(p_alert uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'unidades', coalesce(sum(quantity), 0),
    'pendientes', coalesce(sum(quantity) FILTER (WHERE unit_status IN ('pendiente', 'localizada', 'inmovilizada')), 0),
    'resueltas', coalesce(sum(quantity) FILTER (WHERE unit_status IN ('corregida', 'recuperada', 'devuelta', 'destruida')), 0),
    'no_localizadas', coalesce(sum(quantity) FILTER (WHERE unit_status = 'no_localizada'), 0),
    'comunicadas', coalesce(sum(quantity) FILTER (WHERE communicated_at IS NOT NULL), 0),
    'confirmadas', coalesce(sum(quantity) FILTER (WHERE acknowledged_at IS NOT NULL), 0),
    'por_estado', coalesce((SELECT jsonb_object_agg(unit_status, n) FROM (
        SELECT unit_status, sum(quantity) n FROM tv_alert_units WHERE alert_id = p_alert GROUP BY unit_status) s), '{}'::jsonb)
  )
  FROM tv_alert_units WHERE alert_id = p_alert
    AND sg_has_role((SELECT account_id FROM tv_alerts WHERE id = p_alert), 'tv');
$$;

CREATE OR REPLACE FUNCTION public.tv_set_alert_status(p_alert uuid, p jsonb)
RETURNS tv_alerts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_alerts;
  v_status text := p ->> 'status';
  rec jsonb;
BEGIN
  SELECT * INTO v FROM tv_alerts WHERE id = p_alert FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Alerta no encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(v.account_id, 'tv', ARRAY['rfv', 'suplente']);
  IF v.status IN ('cerrada', 'no_aplica') THEN
    RAISE EXCEPTION 'La alerta está %', v.status USING ERRCODE = '55000';
  END IF;
  IF v.authenticity_verified IS NOT TRUE THEN
    RAISE EXCEPTION 'Verifica primero la autenticidad y fuente de la alerta (PTV-003 §7)' USING ERRCODE = '55000';
  END IF;

  IF v_status = 'no_aplica' THEN
    IF coalesce(trim(v.applicability_justification), '') = '' OR coalesce(trim(v.sources_consulted), '') = '' THEN
      RAISE EXCEPTION 'Documenta la justificación de no aplicabilidad y las fuentes consultadas' USING ERRCODE = '22023';
    END IF;
    PERFORM fv_set_reason('Alerta no aplicable: ' || v.applicability_justification);
    UPDATE tv_alerts SET status = 'no_aplica', applicability = 'no_aplica', closed_by = auth.uid(), closed_at = now()
     WHERE id = p_alert RETURNING * INTO v;
  ELSIF v_status = 'en_ejecucion' THEN
    IF v.applicability <> 'aplica' OR v.priority IS NULL OR coalesce(trim(v.plan_scope), '') = ''
       OR coalesce(trim(v.plan_immediate_measure), '') = '' OR coalesce(trim(v.effectiveness_criteria), '') = '' THEN
      RAISE EXCEPTION 'Completa aplicabilidad, prioridad, alcance, medida inmediata y criterio de eficacia (PTV-003 §9)' USING ERRCODE = '22023';
    END IF;
    PERFORM fv_set_reason('Plan de acción aprobado');
    UPDATE tv_alerts SET status = 'en_ejecucion' WHERE id = p_alert RETURNING * INTO v;
  ELSIF v_status = 'cerrada' THEN
    IF v.status <> 'en_ejecucion' THEN
      RAISE EXCEPTION 'Aprueba y ejecuta el plan antes de cerrar' USING ERRCODE = '55000';
    END IF;
    rec := tv_alert_reconciliation(p_alert);
    IF v.action_type IN ('fsca', 'correccion_campo', 'inmovilizacion', 'retiro') THEN
      IF (rec ->> 'unidades')::int = 0 THEN
        RAISE EXCEPTION 'Registra las unidades afectadas para conciliar' USING ERRCODE = '22023';
      END IF;
      IF (rec ->> 'pendientes')::int > 0 THEN
        RAISE EXCEPTION 'No se cierra sin conciliación: quedan % unidad(es) pendientes', rec ->> 'pendientes' USING ERRCODE = '55000';
      END IF;
      IF EXISTS (SELECT 1 FROM tv_alert_units WHERE alert_id = p_alert AND unit_status = 'no_localizada'
                   AND coalesce(trim(note), '') = '') THEN
        RAISE EXCEPTION 'Justifica cada unidad no localizada' USING ERRCODE = '22023';
      END IF;
      IF NOT sg_has_attachment('alert', p_alert, 'conciliacion') THEN
        RAISE EXCEPTION 'Adjunta el resumen de conciliación' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF v.arcsa_notification_required AND v.arcsa_notified_at IS NULL THEN
      RAISE EXCEPTION 'Registra la comunicación a ARCSA con su evidencia' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM sg_capas WHERE alert_id = p_alert AND status IN ('abierta', 'implementada')) THEN
      RAISE EXCEPTION 'Hay CAPA de la alerta sin eficacia verificada' USING ERRCODE = '55000';
    END IF;
    PERFORM sg_need(p, ARRAY['effectiveness_result', 'closure_conclusion']);
    PERFORM fv_set_reason('Cierre de alerta / acción de campo (PTV-003 §15)');
    UPDATE tv_alerts SET status = 'cerrada', effectiveness_result = p ->> 'effectiveness_result',
      closure_conclusion = p ->> 'closure_conclusion', closed_by = auth.uid(), closed_at = now()
     WHERE id = p_alert RETURNING * INTO v;
  ELSE
    RAISE EXCEPTION 'Estado no válido' USING ERRCODE = '22023';
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_register_alert_arcsa(p_alert uuid, p jsonb)
RETURNS tv_alerts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v tv_alerts;
BEGIN
  SELECT * INTO v FROM tv_alerts WHERE id = p_alert FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Alerta no encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(v.account_id, 'tv', ARRAY['rfv', 'suplente']);
  PERFORM sg_need(p, ARRAY['arcsa_notified_at']);
  IF NOT sg_has_attachment('alert', p_alert, 'evidencia_comunicacion') THEN
    RAISE EXCEPTION 'Adjunta la evidencia de la comunicación a ARCSA' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Comunicación a ARCSA de alerta / acción de campo');
  UPDATE tv_alerts SET arcsa_notified_at = (p ->> 'arcsa_notified_at')::timestamptz,
    arcsa_reference = nullif(p ->> 'arcsa_reference', '')
  WHERE id = p_alert RETURNING * INTO v;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.tv_save_alert_unit(p_alert uuid, p jsonb)
RETURNS tv_alert_units
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  a tv_alerts;
  u tv_alert_units;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
BEGIN
  SELECT * INTO a FROM tv_alerts WHERE id = p_alert;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Alerta no encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_require(a.account_id, 'tv', ARRAY['rfv', 'suplente', 'tecnico']);
  IF a.status IN ('cerrada', 'no_aplica') THEN
    RAISE EXCEPTION 'La alerta está %', a.status USING ERRCODE = '55000';
  END IF;
  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Unidad afectada'));
  IF v_id IS NULL THEN
    IF coalesce(trim(p ->> 'serial_number'), '') = '' AND coalesce(trim(p ->> 'lot_number'), '') = ''
       AND coalesce(trim(p ->> 'client_name'), '') = '' THEN
      RAISE EXCEPTION 'Identifica la unidad (serie, lote o cliente)' USING ERRCODE = '22023';
    END IF;
    INSERT INTO tv_alert_units (account_id, alert_id, created_by) VALUES (a.account_id, p_alert, auth.uid())
    RETURNING id INTO v_id;
  ELSIF NOT EXISTS (SELECT 1 FROM tv_alert_units WHERE id = v_id AND alert_id = p_alert) THEN
    RAISE EXCEPTION 'Unidad no encontrada' USING ERRCODE = 'P0002';
  END IF;
  PERFORM sg_apply_patch('public.tv_alert_units'::regclass, v_id, p - ARRAY['id', 'reason'], ARRAY[
    'client_name', 'location', 'model', 'lot_number', 'serial_number', 'quantity', 'unit_status',
    'communicated_at', 'acknowledged_at', 'executed_at', 'note']);
  SELECT * INTO u FROM tv_alert_units WHERE id = v_id;
  IF u.unit_status IN ('corregida', 'recuperada', 'devuelta', 'destruida') AND u.executed_at IS NULL THEN
    UPDATE tv_alert_units SET executed_at = now() WHERE id = v_id RETURNING * INTO u;
  END IF;
  RETURN u;
END;
$$;

-- ============================================================
-- Permisos
-- ============================================================
REVOKE ALL ON FUNCTION public.sg_apply_patch(regclass, uuid, jsonb, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sg_next_code(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sg_require(uuid, text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sg_need(jsonb, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sg_ref_owner(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sg_responsible(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tv_lock_case(uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tv_open_task(tv_cases, text, text, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fv_apply_patch(uuid, jsonb, text[]) FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.sg_need(jsonb, text[]) SET search_path = public;

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'sg_has_role(uuid, text, text[])', 'sg_has_attachment(text, uuid, text)',
    'fv_set_member(uuid, uuid, text, text, text)', 'fv_update_settings(uuid, jsonb)',
    'fv_create_case(uuid, jsonb)', 'fv_save_evaluation(uuid, jsonb, text)', 'fv_decide_reportability(uuid, jsonb)',
    'fv_register_official_report(uuid, jsonb)', 'fv_close_checklist(uuid)', 'fv_close_case(uuid, jsonb)',
    'fv_add_attachment(jsonb)',
    'fv_save_product(uuid, jsonb)', 'fv_save_psur(uuid, jsonb)', 'fv_set_psur_status(uuid, jsonb)',
    'fv_save_br(uuid, jsonb)', 'fv_register_br_communication(uuid, jsonb)', 'fv_close_br(uuid, text)',
    'sg_save_audit(uuid, text, jsonb)', 'sg_set_audit_status(uuid, text, text)', 'sg_add_finding(uuid, jsonb)',
    'sg_close_finding(uuid, text)', 'sg_save_capa(uuid, text, jsonb)', 'sg_set_capa_status(uuid, text, text)',
    'sg_save_training(uuid, text, jsonb)', 'sg_add_attendance(uuid, jsonb)', 'sg_set_training_status(uuid, jsonb)',
    'sg_save_document(uuid, text, jsonb)', 'sg_set_document_status(uuid, text, text)',
    'sg_add_distribution(uuid, jsonb)', 'sg_revoke_distribution(uuid, text)', 'sg_seed_documents(uuid, text)',
    'tv_create_case(uuid, jsonb)', 'tv_update_case(uuid, jsonb, text)', 'tv_save_initial_evaluation(uuid, jsonb)',
    'tv_channel_case(uuid, text)', 'tv_save_investigation(uuid, jsonb, text)', 'tv_decide_reportability(uuid, jsonb)',
    'tv_register_report(uuid, jsonb)', 'tv_update_report_status(uuid, text, text)', 'tv_add_followup(uuid, jsonb)',
    'tv_add_custody(uuid, jsonb)', 'tv_add_task(uuid, jsonb)', 'tv_complete_task(uuid, text, boolean)',
    'tv_close_checklist(uuid)', 'tv_close_case(uuid, jsonb)', 'tv_void_case(uuid, text, uuid)',
    'tv_possible_duplicates(uuid)', 'tv_indicators(uuid)', 'tv_save_alert(uuid, jsonb)',
    'tv_alert_reconciliation(uuid)', 'tv_set_alert_status(uuid, jsonb)', 'tv_register_alert_arcsa(uuid, jsonb)',
    'tv_save_alert_unit(uuid, jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END;
$$;

-- ============================================================
-- redeem_invitation: re-declarada (cuerpo de 062) para que la
-- verificación de datos incluya las tablas nuevas del SGFV y SGTV.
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
