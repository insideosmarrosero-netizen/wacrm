-- ============================================================
-- 062_farmacovigilancia.sql — Módulo de Farmacovigilancia (SGFV)
--
-- Fuente: PFV-001 (Recepción y registro de sospechas de eventos
-- adversos) de EBIA, flujo funcional aprobado del módulo CRM y el
-- Instructivo externo de Buenas Prácticas de Farmacovigilancia de
-- ARCSA (IE-B.5.1.3-FCV-01) con su guía de verificación (Anexo 1).
--
-- Principios:
--   * El CRM registra y da trazabilidad; NO sustituye Tarjeta
--     Amarilla, ARCSA MED ni E-reporting Industry.
--   * Código único e irrepetible FV-AAAA-#### por cuenta y año.
--   * Toda escritura pasa por funciones (RPC) que validan rol,
--     estado y reglas de bloqueo. Los clientes solo pueden leer.
--   * Audit log inmutable: autor, fecha/hora, valor anterior,
--     valor nuevo y justificación de cada cambio.
--   * Los registros regulatorios no se borran: los casos se anulan
--     con motivo, los seguimientos son de solo inserción y la
--     cuenta no puede eliminarse mientras tenga datos de FV.
--
-- Idempotente — puede ejecutarse varias veces.
-- ============================================================

-- ------------------------------------------------------------
-- Utilidades
-- ------------------------------------------------------------

-- Suma días hábiles (lunes a viernes, hora de Ecuador). No descuenta
-- feriados: el plazo calculado es el máximo, no el exacto.
CREATE OR REPLACE FUNCTION public.fv_add_business_days(p_from timestamptz, p_days int)
RETURNS timestamptz
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  d timestamptz := p_from;
  n int := 0;
BEGIN
  IF p_from IS NULL OR p_days IS NULL OR p_days <= 0 THEN
    RETURN p_from;
  END IF;
  WHILE n < p_days LOOP
    d := d + interval '1 day';
    IF extract(isodow FROM d AT TIME ZONE 'America/Guayaquil') < 6 THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN d;
END;
$$;

-- ------------------------------------------------------------
-- Organización del SGFV: personas autorizadas y su rol
-- (EV-FV-002 designaciones, EV-FV-008 accesos). Nunca se borra una
-- fila: retirar un acceso llena revoked_at, así queda el historial de
-- fecha de asignación y retiro.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fv_members (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  user_id       uuid NOT NULL,
  fv_role       text NOT NULL CHECK (fv_role IN ('rfv', 'suplente', 'tecnico', 'consulta')),
  notes         text,
  designated_at timestamptz NOT NULL DEFAULT now(),
  designated_by uuid,
  revoked_at    timestamptz,
  revoked_by    uuid,
  revoke_reason text
);

CREATE UNIQUE INDEX IF NOT EXISTS fv_members_active_user_uidx
  ON fv_members (account_id, user_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS fv_members_active_rfv_uidx
  ON fv_members (account_id) WHERE revoked_at IS NULL AND fv_role = 'rfv';
CREATE UNIQUE INDEX IF NOT EXISTS fv_members_active_suplente_uidx
  ON fv_members (account_id) WHERE revoked_at IS NULL AND fv_role = 'suplente';

CREATE OR REPLACE FUNCTION public.fv_has_role(p_account uuid, p_roles text[] DEFAULT NULL)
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
         AND (p_roles IS NULL OR m.fv_role = ANY (p_roles))
     );
$$;

-- ------------------------------------------------------------
-- Parámetros por cuenta
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fv_settings (
  account_id               uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE RESTRICT,
  -- Plazo para notificar a ARCSA casos graves desde que EBIA tuvo
  -- conocimiento (fecha de recepción). Por defecto 15 días calendario,
  -- la lectura más conservadora del instructivo vigente; ajustar si
  -- PFV-003 fija otro cómputo.
  serious_deadline_days    int  NOT NULL DEFAULT 15 CHECK (serious_deadline_days > 0),
  serious_deadline_kind    text NOT NULL DEFAULT 'calendario' CHECK (serious_deadline_kind IN ('calendario', 'habiles')),
  -- Casos no graves: sin valor por defecto. Mientras sea NULL, la fecha
  -- límite se ingresa manualmente en cada decisión de reportabilidad.
  nonserious_deadline_days int CHECK (nonserious_deadline_days > 0),
  nonserious_deadline_kind text NOT NULL DEFAULT 'calendario' CHECK (nonserious_deadline_kind IN ('calendario', 'habiles')),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  updated_by               uuid
);

-- ------------------------------------------------------------
-- Consecutivo del código FV-AAAA-####
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fv_counters (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  year       int  NOT NULL,
  last_seq   int  NOT NULL,
  PRIMARY KEY (account_id, year)
);

-- ------------------------------------------------------------
-- Casos (Registro Maestro RFV-001 / expediente)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fv_cases (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id                  uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  code                        text NOT NULL,
  code_year                   int  NOT NULL,
  code_seq                    int  NOT NULL,
  status                      text NOT NULL DEFAULT 'nuevo' CHECK (status IN (
                                'nuevo', 'pendiente_informacion', 'en_evaluacion',
                                'notificacion_pendiente', 'no_reportable', 'notificado',
                                'en_seguimiento', 'cerrado', 'anulado')),

  -- 01 · Recepción (PFV-001 §6–§8)
  received_at                 timestamptz NOT NULL,
  registered_at               timestamptz NOT NULL DEFAULT now(),
  register_due_at             timestamptz NOT NULL,
  channel                     text NOT NULL CHECK (channel IN (
                                'correo', 'formulario', 'telefono', 'presencial', 'web',
                                'whatsapp', 'comercial', 'servicio_tecnico', 'servicio_cliente',
                                'fabricante', 'autoridad_sanitaria', 'otro')),
  channel_detail              text,
  received_by                 uuid,
  reporter_name               text,
  reporter_profession         text,
  reporter_institution        text,
  reporter_contact            text,
  reporter_relation           text,
  patient_initials            text,
  patient_age                 text,
  patient_sex                 text CHECK (patient_sex IN ('F', 'M', 'desconocido')),
  product_name                text,
  active_ingredient           text,
  concentration               text,
  presentation                text,
  lot_number                  text,
  expiry_date                 date,
  sanitary_registration       text,
  event_description           text NOT NULL,
  event_onset_date            date,
  event_current_status        text,
  event_evolution             text,

  -- Clasificación inicial (PFV-001 §9)
  event_type                  text CHECK (event_type IN ('ram', 'error_medicacion', 'falla_terapeutica', 'esavi', 'otro')),
  initial_severity            text NOT NULL DEFAULT 'por_determinar' CHECK (initial_severity IN ('grave', 'no_grave', 'por_determinar')),
  patient_status              text,
  needs_immediate_action      boolean NOT NULL DEFAULT false,
  initial_classification_notes text,
  assigned_to                 uuid,
  assigned_at                 timestamptz,
  receipt_confirmed_at        timestamptz,

  -- 02 · Validación mínima
  v_patient                   boolean,
  v_reporter                  boolean,
  v_product                   boolean,
  v_event                     boolean,
  missing_info                text,
  validated_by                uuid,
  validated_at                timestamptz,

  -- 03 · Evaluación (PFV-002)
  seriousness                 text CHECK (seriousness IN ('grave', 'no_grave')),
  severity                    text CHECK (severity IN ('leve', 'moderada', 'grave')),
  seriousness_criteria        text[],
  outcome                     text CHECK (outcome IN ('recuperado', 'en_recuperacion', 'no_recuperado',
                                'recuperado_con_secuelas', 'muerte', 'desconocido')),
  expectedness                text CHECK (expectedness IN ('esperado', 'no_esperado')),
  causality                   text CHECK (causality IN ('cierta', 'probable', 'posible', 'improbable',
                                'condicional', 'inclasificable')),
  causality_method            text,
  causality_justification     text,
  concomitant_meds            text,
  relevant_history            text,
  chronology                  text,
  meddra_pt                   text,
  meddra_llt                  text,
  meddra_version              text,
  drug_coding_system          text CHECK (drug_coding_system IN ('atc', 'whodrug')),
  drug_code                   text,
  benefit_risk                text CHECK (benefit_risk IN ('sin_cambio', 'requiere_revision')),
  evaluation_conclusion       text,
  evaluated_by                uuid,
  evaluated_at                timestamptz,
  evaluation_version          int NOT NULL DEFAULT 0,

  -- 04 · Reportabilidad (PFV-003)
  is_valid                    boolean,
  report_decision             text CHECK (report_decision IN ('si', 'no', 'consulta')),
  report_justification        text,
  report_deadline             timestamptz,
  deadline_basis              text,
  planned_channel             text CHECK (planned_channel IN ('tarjeta_amarilla', 'arcsa_med', 'e_reporting_industry', 'otro')),
  decided_by                  uuid,
  decided_at                  timestamptz,

  -- 07 · Cierre
  final_conclusion            text,
  final_outcome               text,
  final_classification        text,
  final_reportability         text CHECK (final_reportability IN ('reportado', 'no_reportable')),
  final_benefit_risk          text CHECK (final_benefit_risk IN ('sin_cambio', 'senal', 'escalamiento')),
  signal_detected             boolean,
  capa_status                 text CHECK (capa_status IN ('no_aplica', 'abierta', 'cerrada')),
  capa_reference              text,
  closed_by                   uuid,
  closed_at                   timestamptz,

  -- Anulación (duplicados o notificaciones no válidas)
  voided_reason               text,
  duplicate_of                uuid REFERENCES fv_cases(id) ON DELETE RESTRICT,
  voided_by                   uuid,
  voided_at                   timestamptz,

  created_by                  uuid,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT fv_cases_code_format CHECK (code ~ '^FV-[0-9]{4}-[0-9]{4,}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS fv_cases_account_code_uidx ON fv_cases (account_id, code);
CREATE UNIQUE INDEX IF NOT EXISTS fv_cases_account_seq_uidx ON fv_cases (account_id, code_year, code_seq);
CREATE INDEX IF NOT EXISTS fv_cases_account_status_idx ON fv_cases (account_id, status, received_at DESC);

-- ------------------------------------------------------------
-- Tareas (información faltante, regulatorias, seguimiento…)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fv_tasks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  case_id         uuid NOT NULL REFERENCES fv_cases(id) ON DELETE RESTRICT,
  kind            text NOT NULL CHECK (kind IN ('confirmacion_recepcion', 'informacion_faltante', 'regulatoria',
                    'consulta_tecnica', 'seguimiento', 'beneficio_riesgo', 'otra')),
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
CREATE INDEX IF NOT EXISTS fv_tasks_case_idx ON fv_tasks (case_id, status);
CREATE INDEX IF NOT EXISTS fv_tasks_account_open_idx ON fv_tasks (account_id, due_at) WHERE status = 'abierta';

-- ------------------------------------------------------------
-- Adjuntos y evidencias (bucket privado fv-evidencias)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fv_compliance_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  item_code    text NOT NULL,
  section      text NOT NULL,
  question     text NOT NULL,
  criterion    text NOT NULL CHECK (criterion IN ('critico', 'mayor', 'menor', 'informativo')),
  related_docs text,
  status       text NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'completo', 'no_disponible', 'no_aplica')),
  notes        text,
  sort         int NOT NULL DEFAULT 0,
  updated_by   uuid,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, item_code)
);

CREATE TABLE IF NOT EXISTS fv_attachments (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  case_id            uuid REFERENCES fv_cases(id) ON DELETE RESTRICT,
  compliance_item_id uuid REFERENCES fv_compliance_items(id) ON DELETE RESTRICT,
  kind               text NOT NULL CHECK (kind IN ('reporte_original', 'evidencia', 'comunicacion', 'investigacion',
                       'evidencia_notificacion', 'cierre', 'cumplimiento', 'otro')),
  storage_path       text NOT NULL UNIQUE,
  file_name          text NOT NULL,
  mime_type          text,
  size_bytes         bigint,
  description        text,
  uploaded_by        uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fv_attachments_owner CHECK (case_id IS NOT NULL OR compliance_item_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS fv_attachments_case_idx ON fv_attachments (case_id);
CREATE INDEX IF NOT EXISTS fv_attachments_item_idx ON fv_attachments (compliance_item_id);

-- ------------------------------------------------------------
-- 05 · Notificación oficial (registro, no sustitución)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fv_official_reports (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id             uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  case_id                uuid NOT NULL REFERENCES fv_cases(id) ON DELETE RESTRICT,
  channel                text NOT NULL CHECK (channel IN ('tarjeta_amarilla', 'arcsa_med', 'e_reporting_industry', 'otro')),
  report_type            text NOT NULL DEFAULT 'inicial' CHECK (report_type IN ('inicial', 'complementaria', 'seguimiento')),
  sent_at                timestamptz NOT NULL,
  official_code          text,
  status                 text NOT NULL DEFAULT 'enviado' CHECK (status IN ('enviado', 'observado', 'complementacion')),
  notes                  text,
  evidence_attachment_id uuid NOT NULL REFERENCES fv_attachments(id) ON DELETE RESTRICT,
  notified_by            uuid NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fv_official_reports_case_idx ON fv_official_reports (case_id);

-- ------------------------------------------------------------
-- 06 · Seguimiento (solo inserción)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fv_followups (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  case_id            uuid NOT NULL REFERENCES fv_cases(id) ON DELETE RESTRICT,
  contact_at         timestamptz NOT NULL DEFAULT now(),
  medium             text NOT NULL CHECK (medium IN ('telefono', 'correo', 'whatsapp', 'presencial', 'oficio', 'otro')),
  counterpart        text NOT NULL CHECK (counterpart IN ('notificador', 'paciente', 'fabricante', 'arcsa', 'interno', 'otro')),
  is_contact_attempt boolean NOT NULL DEFAULT false,
  contact_successful boolean,
  info_requested     text,
  response           text,
  outcome_update     text,
  evaluation_change  text,
  notes              text,
  requires_followup  boolean NOT NULL DEFAULT false,
  next_due_at        timestamptz,
  created_by         uuid NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fv_followups_case_idx ON fv_followups (case_id, contact_at);

-- ------------------------------------------------------------
-- Audit log inmutable
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fv_audit_log (
  id             bigserial PRIMARY KEY,
  account_id     uuid NOT NULL,
  case_id        uuid,
  table_name     text NOT NULL,
  row_id         text,
  action         text NOT NULL,
  changed_fields text[],
  old_data       jsonb,
  new_data       jsonb,
  actor_user_id  uuid,
  reason         text,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS fv_audit_log_case_idx ON fv_audit_log (case_id, created_at);
CREATE INDEX IF NOT EXISTS fv_audit_log_account_idx ON fv_audit_log (account_id, created_at DESC);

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
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT array_agg(n.key ORDER BY n.key) INTO v_changed
    FROM jsonb_each(v_new) n
    WHERE n.key NOT IN ('updated_at')
      AND n.value IS DISTINCT FROM v_old -> n.key;
    IF v_changed IS NULL THEN
      RETURN NEW;  -- nada cambió: no ensuciar el historial
    END IF;
  END IF;

  v_case := CASE
              WHEN TG_TABLE_NAME = 'fv_cases' THEN (v_rec ->> 'id')::uuid
              ELSE nullif(v_rec ->> 'case_id', '')::uuid
            END;

  INSERT INTO fv_audit_log (account_id, case_id, table_name, row_id, action,
                            changed_fields, old_data, new_data, actor_user_id, reason)
  VALUES ((v_rec ->> 'account_id')::uuid, v_case, TG_TABLE_NAME,
          coalesce(v_rec ->> 'id', v_rec ->> 'account_id'), TG_OP,
          v_changed, v_old, v_new, auth.uid(),
          nullif(current_setting('fv.reason', true), ''));
  RETURN coalesce(NEW, OLD);
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_block_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Registro de farmacovigilancia inmutable: % no permitido en %', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- El código, la cuenta y el consecutivo de un caso no cambian nunca.
CREATE OR REPLACE FUNCTION public.fv_cases_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.code IS DISTINCT FROM OLD.code
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.code_year IS DISTINCT FROM OLD.code_year
     OR NEW.code_seq IS DISTINCT FROM OLD.code_seq
     OR NEW.registered_at IS DISTINCT FROM OLD.registered_at THEN
    RAISE EXCEPTION 'El código y la fecha de registro de un caso no pueden modificarse'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  -- Auditoría en todas las tablas con datos de FV.
  FOREACH t IN ARRAY ARRAY['fv_members', 'fv_settings', 'fv_cases', 'fv_tasks', 'fv_attachments',
                           'fv_official_reports', 'fv_followups', 'fv_compliance_items'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_audit', t);
    EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION fv_audit_trigger()', t || '_audit', t);
  END LOOP;

  -- Nada de FV se borra.
  FOREACH t IN ARRAY ARRAY['fv_members', 'fv_cases', 'fv_tasks', 'fv_attachments',
                           'fv_official_reports', 'fv_followups', 'fv_compliance_items', 'fv_audit_log'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION fv_block_change()', t || '_no_delete', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_truncate', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I
                    FOR EACH STATEMENT EXECUTE FUNCTION fv_block_change()', t || '_no_truncate', t);
  END LOOP;

  -- Solo inserción: audit log, seguimientos y adjuntos.
  FOREACH t IN ARRAY ARRAY['fv_audit_log', 'fv_followups', 'fv_attachments'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_update', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION fv_block_change()', t || '_no_update', t);
  END LOOP;
END;
$$;

DROP TRIGGER IF EXISTS fv_cases_guard ON fv_cases;
CREATE TRIGGER fv_cases_guard BEFORE UPDATE ON fv_cases
  FOR EACH ROW EXECUTE FUNCTION fv_cases_guard();
DROP TRIGGER IF EXISTS fv_cases_touch ON fv_cases;
CREATE TRIGGER fv_cases_touch BEFORE UPDATE ON fv_cases
  FOR EACH ROW EXECUTE FUNCTION fv_touch_updated_at();
DROP TRIGGER IF EXISTS fv_compliance_touch ON fv_compliance_items;
CREATE TRIGGER fv_compliance_touch BEFORE UPDATE ON fv_compliance_items
  FOR EACH ROW EXECUTE FUNCTION fv_touch_updated_at();

-- ------------------------------------------------------------
-- RLS: lectura solo para personas autorizadas en el SGFV
-- (confidencialidad del paciente y del notificador). Sin políticas
-- de escritura: todo cambio pasa por las funciones de abajo.
-- ------------------------------------------------------------
ALTER TABLE fv_members          ENABLE ROW LEVEL SECURITY;
ALTER TABLE fv_settings         ENABLE ROW LEVEL SECURITY;
ALTER TABLE fv_counters         ENABLE ROW LEVEL SECURITY;
ALTER TABLE fv_cases            ENABLE ROW LEVEL SECURITY;
ALTER TABLE fv_tasks            ENABLE ROW LEVEL SECURITY;
ALTER TABLE fv_attachments      ENABLE ROW LEVEL SECURITY;
ALTER TABLE fv_official_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE fv_followups        ENABLE ROW LEVEL SECURITY;
ALTER TABLE fv_audit_log        ENABLE ROW LEVEL SECURITY;
ALTER TABLE fv_compliance_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fv_members_select ON fv_members;
CREATE POLICY fv_members_select ON fv_members FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS fv_settings_select ON fv_settings;
CREATE POLICY fv_settings_select ON fv_settings FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS fv_cases_select ON fv_cases;
CREATE POLICY fv_cases_select ON fv_cases FOR SELECT USING (fv_has_role(account_id));
DROP POLICY IF EXISTS fv_tasks_select ON fv_tasks;
CREATE POLICY fv_tasks_select ON fv_tasks FOR SELECT USING (fv_has_role(account_id));
DROP POLICY IF EXISTS fv_attachments_select ON fv_attachments;
CREATE POLICY fv_attachments_select ON fv_attachments FOR SELECT USING (fv_has_role(account_id));
DROP POLICY IF EXISTS fv_official_reports_select ON fv_official_reports;
CREATE POLICY fv_official_reports_select ON fv_official_reports FOR SELECT USING (fv_has_role(account_id));
DROP POLICY IF EXISTS fv_followups_select ON fv_followups;
CREATE POLICY fv_followups_select ON fv_followups FOR SELECT USING (fv_has_role(account_id));
DROP POLICY IF EXISTS fv_audit_log_select ON fv_audit_log;
CREATE POLICY fv_audit_log_select ON fv_audit_log FOR SELECT USING (fv_has_role(account_id));
DROP POLICY IF EXISTS fv_compliance_items_select ON fv_compliance_items;
CREATE POLICY fv_compliance_items_select ON fv_compliance_items FOR SELECT
  USING (fv_has_role(account_id) OR is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- Storage: bucket privado. Ruta obligatoria {account_id}/...
-- Subir y leer solo personas del SGFV; nadie modifica ni borra.
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('fv-evidencias', 'fv-evidencias', false)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.fv_storage_account(p_name text)
RETURNS uuid
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  RETURN split_part(p_name, '/', 1)::uuid;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

DROP POLICY IF EXISTS "FV members can read evidence" ON storage.objects;
CREATE POLICY "FV members can read evidence"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'fv-evidencias' AND fv_has_role(fv_storage_account(name)));

DROP POLICY IF EXISTS "FV members can upload evidence" ON storage.objects;
CREATE POLICY "FV members can upload evidence"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'fv-evidencias'
    AND fv_has_role(fv_storage_account(name), ARRAY['rfv', 'suplente', 'tecnico'])
  );

-- ============================================================
-- Funciones de negocio (RPC)
-- ============================================================

CREATE OR REPLACE FUNCTION public.fv_require(p_account uuid, p_roles text[], p_message text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT fv_has_role(p_account, p_roles) THEN
    RAISE EXCEPTION '%', coalesce(p_message, 'No tienes permiso para esta acción de farmacovigilancia')
      USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_set_reason(p_reason text)
RETURNS void
LANGUAGE sql
AS $$
  SELECT set_config('fv.reason', coalesce(p_reason, ''), true);
$$;

-- Bloquea la fila del caso y verifica rol. Devuelve la fila.
CREATE OR REPLACE FUNCTION public.fv_lock_case(p_case uuid, p_roles text[])
RETURNS fv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases;
BEGIN
  SELECT * INTO v FROM fv_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Caso no encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM fv_require(v.account_id, p_roles);
  RETURN v;
END;
$$;

-- Actualiza columnas permitidas de fv_cases desde un jsonb en un solo
-- UPDATE ("" se guarda como NULL).
CREATE OR REPLACE FUNCTION public.fv_apply_patch(p_case uuid, p jsonb, p_allowed text[])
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
               format('%I = CASE WHEN jsonb_typeof($1->%L) = ''array'' THEN ARRAY(SELECT jsonb_array_elements_text($1->%L)) ELSE NULL END',
                      k, k, k)
             ELSE
               format('%I = nullif($1->>%L, '''')::%s', k, k, format_type(a.atttypid, a.atttypmod))
           END, ', ')
    INTO v_sets
  FROM jsonb_object_keys(p) k
  JOIN pg_attribute a
    ON a.attrelid = 'public.fv_cases'::regclass AND a.attname = k AND NOT a.attisdropped;

  EXECUTE format('UPDATE public.fv_cases SET %s WHERE id = $2', v_sets) USING p, p_case;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_open_task(
  p_case fv_cases, p_kind text, p_title text, p_due timestamptz, p_assignee uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO fv_tasks (account_id, case_id, kind, title, due_at, assigned_to, created_by)
  VALUES (p_case.account_id, p_case.id, p_kind, p_title, p_due,
          coalesce(p_assignee, p_case.assigned_to), auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- ------------------------------------------------------------
-- Organización
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fv_set_member(
  p_account uuid, p_user uuid, p_role text, p_notes text DEFAULT NULL)
RETURNS fv_members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_members;
BEGIN
  IF NOT is_account_member(p_account, 'admin') THEN
    RAISE EXCEPTION 'Solo un administrador de la cuenta puede designar personal de farmacovigilancia'
      USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE user_id = p_user AND account_id = p_account) THEN
    RAISE EXCEPTION 'La persona no pertenece a esta cuenta' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Designación ' || p_role);

  -- Retira el rol anterior de esta persona y, si el rol es único
  -- (RFV / suplente), a quien lo ocupaba.
  UPDATE fv_members
     SET revoked_at = now(), revoked_by = auth.uid(), revoke_reason = 'Reemplazado por nueva designación'
   WHERE account_id = p_account AND revoked_at IS NULL
     AND (user_id = p_user OR (p_role IN ('rfv', 'suplente') AND fv_role = p_role));

  INSERT INTO fv_members (account_id, user_id, fv_role, notes, designated_by)
  VALUES (p_account, p_user, p_role, p_notes, auth.uid())
  RETURNING * INTO v;

  INSERT INTO fv_settings (account_id) VALUES (p_account) ON CONFLICT DO NOTHING;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_revoke_member(p_member uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_members;
BEGIN
  SELECT * INTO v FROM fv_members WHERE id = p_member AND revoked_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Designación no encontrada o ya retirada' USING ERRCODE = 'P0002';
  END IF;
  IF NOT is_account_member(v.account_id, 'admin') THEN
    RAISE EXCEPTION 'Solo un administrador de la cuenta puede retirar accesos' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Indica el motivo del retiro de acceso' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_reason);
  UPDATE fv_members SET revoked_at = now(), revoked_by = auth.uid(), revoke_reason = p_reason
   WHERE id = p_member;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_update_settings(p_account uuid, p jsonb)
RETURNS fv_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_settings;
BEGIN
  IF NOT (is_account_member(p_account, 'admin') OR fv_has_role(p_account, ARRAY['rfv'])) THEN
    RAISE EXCEPTION 'Solo el RFV o un administrador pueden cambiar los plazos' USING ERRCODE = '42501';
  END IF;
  PERFORM fv_set_reason(coalesce(p ->> 'reason', 'Actualización de plazos'));
  INSERT INTO fv_settings (account_id) VALUES (p_account) ON CONFLICT DO NOTHING;
  UPDATE fv_settings SET
    serious_deadline_days    = coalesce((p ->> 'serious_deadline_days')::int, serious_deadline_days),
    serious_deadline_kind    = coalesce(p ->> 'serious_deadline_kind', serious_deadline_kind),
    nonserious_deadline_days = CASE WHEN p ? 'nonserious_deadline_days'
                                    THEN nullif(p ->> 'nonserious_deadline_days', '')::int
                                    ELSE nonserious_deadline_days END,
    nonserious_deadline_kind = coalesce(p ->> 'nonserious_deadline_kind', nonserious_deadline_kind),
    updated_at = now(), updated_by = auth.uid()
  WHERE account_id = p_account
  RETURNING * INTO v;
  RETURN v;
END;
$$;

-- ------------------------------------------------------------
-- 01 · Apertura del caso (PFV-001)
-- Cualquier colaborador de la cuenta (agente o superior) puede
-- recibir y registrar una sospecha: PFV-001 obliga a todo el
-- personal a comunicarla de inmediato. Solo el SGFV puede verla luego.
-- ------------------------------------------------------------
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
  v_assignee uuid;
  v_allowed text[] := ARRAY[
    'channel_detail', 'reporter_name', 'reporter_profession', 'reporter_institution', 'reporter_contact',
    'reporter_relation', 'patient_initials', 'patient_age', 'patient_sex', 'product_name', 'active_ingredient',
    'concentration', 'presentation', 'lot_number', 'expiry_date', 'sanitary_registration',
    'event_onset_date', 'event_current_status', 'event_evolution', 'event_type', 'initial_severity',
    'patient_status', 'needs_immediate_action', 'initial_classification_notes'];
  v_patch jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT (is_account_member(p_account, 'agent') OR fv_has_role(p_account)) THEN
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

  -- Asignación al Responsable FV el mismo día del registro; si no hay
  -- RFV activo, al suplente.
  SELECT user_id INTO v_assignee FROM fv_members
   WHERE account_id = p_account AND revoked_at IS NULL AND fv_role IN ('rfv', 'suplente')
   ORDER BY (fv_role = 'rfv') DESC LIMIT 1;

  PERFORM fv_set_reason('Registro inicial del caso (PFV-001)');
  INSERT INTO fv_settings (account_id) VALUES (p_account) ON CONFLICT DO NOTHING;

  INSERT INTO fv_cases (account_id, code, code_year, code_seq, received_at, register_due_at,
                        channel, event_description, received_by, assigned_to, assigned_at, created_by)
  VALUES (p_account, format('FV-%s-%s', v_year, lpad(v_seq::text, 4, '0')), v_year, v_seq,
          v_received, fv_add_business_days(v_received, 1),
          p ->> 'channel', p ->> 'event_description', auth.uid(),
          v_assignee, CASE WHEN v_assignee IS NOT NULL THEN now() END, auth.uid())
  RETURNING * INTO v;

  v_patch := p - ARRAY['channel', 'event_description', 'received_at'];
  PERFORM fv_apply_patch(v.id, v_patch, v_allowed);
  SELECT * INTO v FROM fv_cases WHERE id = v.id;

  IF coalesce(trim(v.reporter_contact), '') <> '' THEN
    PERFORM fv_open_task(v, 'confirmacion_recepcion', 'Confirmar recepción al notificador',
                         fv_add_business_days(v.registered_at, 3));
  END IF;
  RETURN v;
END;
$$;

-- Edición de datos de recepción, clasificación inicial y codificación,
-- siempre con justificación.
CREATE OR REPLACE FUNCTION public.fv_update_case(p_case uuid, p jsonb, p_reason text)
RETURNS fv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases := fv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
BEGIN
  IF v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El caso está % y no admite cambios', v.status USING ERRCODE = '55000';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Todo cambio debe justificarse' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_reason);
  PERFORM fv_apply_patch(p_case, p, ARRAY[
    'received_at', 'channel', 'channel_detail', 'reporter_name', 'reporter_profession', 'reporter_institution',
    'reporter_contact', 'reporter_relation', 'patient_initials', 'patient_age', 'patient_sex', 'product_name',
    'active_ingredient', 'concentration', 'presentation', 'lot_number', 'expiry_date', 'sanitary_registration',
    'event_description', 'event_onset_date', 'event_current_status', 'event_evolution', 'event_type',
    'initial_severity', 'patient_status', 'needs_immediate_action', 'initial_classification_notes',
    'meddra_pt', 'meddra_llt', 'meddra_version', 'drug_coding_system', 'drug_code', 'assigned_to']);
  SELECT * INTO v FROM fv_cases WHERE id = p_case;
  IF coalesce(trim(v.event_description), '') = '' THEN
    RAISE EXCEPTION 'La descripción del evento no puede quedar vacía' USING ERRCODE = '22023';
  END IF;
  IF p ? 'assigned_to' THEN
    UPDATE fv_cases SET assigned_at = now() WHERE id = p_case RETURNING * INTO v;
  END IF;
  RETURN v;
END;
$$;

-- ------------------------------------------------------------
-- 02 · Validación mínima
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fv_save_validation(p_case uuid, p jsonb)
RETURNS fv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases := fv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
  v_complete boolean;
BEGIN
  IF v.status NOT IN ('nuevo', 'pendiente_informacion', 'en_evaluacion') THEN
    RAISE EXCEPTION 'La validación solo se registra antes de decidir la reportabilidad' USING ERRCODE = '55000';
  END IF;
  IF NOT (p ? 'v_patient' AND p ? 'v_reporter' AND p ? 'v_product' AND p ? 'v_event') THEN
    RAISE EXCEPTION 'Responde los cuatro criterios de validación' USING ERRCODE = '22023';
  END IF;
  v_complete := (p ->> 'v_patient')::boolean AND (p ->> 'v_reporter')::boolean
            AND (p ->> 'v_product')::boolean AND (p ->> 'v_event')::boolean;
  IF NOT v_complete AND coalesce(trim(p ->> 'missing_info'), '') = '' THEN
    RAISE EXCEPTION 'Detalla la información faltante' USING ERRCODE = '22023';
  END IF;

  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Validación mínima'));
  UPDATE fv_cases SET
    v_patient = (p ->> 'v_patient')::boolean,
    v_reporter = (p ->> 'v_reporter')::boolean,
    v_product = (p ->> 'v_product')::boolean,
    v_event = (p ->> 'v_event')::boolean,
    missing_info = nullif(p ->> 'missing_info', ''),
    validated_by = auth.uid(),
    validated_at = now(),
    status = CASE WHEN v_complete THEN 'en_evaluacion' ELSE 'pendiente_informacion' END
  WHERE id = p_case
  RETURNING * INTO v;

  IF v_complete THEN
    UPDATE fv_tasks SET status = 'completada', completed_by = auth.uid(), completed_at = now(),
                        completion_note = 'Información mínima completa en la validación'
     WHERE case_id = p_case AND kind = 'informacion_faltante' AND status = 'abierta';
  ELSIF NOT EXISTS (SELECT 1 FROM fv_tasks WHERE case_id = p_case AND kind = 'informacion_faltante' AND status = 'abierta') THEN
    PERFORM fv_open_task(v, 'informacion_faltante', 'Solicitar información faltante: ' || left(v.missing_info, 120),
                         nullif(p ->> 'due_at', '')::timestamptz);
  END IF;
  RETURN v;
END;
$$;

-- ------------------------------------------------------------
-- 03 · Evaluación (PFV-002). Versionada: cada guardado sube la
-- versión y queda en el audit log con su justificación.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fv_save_evaluation(p_case uuid, p jsonb, p_reason text DEFAULT NULL)
RETURNS fv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases := fv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
  v_field text;
BEGIN
  IF v.status IN ('nuevo', 'pendiente_informacion') THEN
    RAISE EXCEPTION 'Completa la validación mínima antes de evaluar' USING ERRCODE = '55000';
  END IF;
  IF v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El caso está % y no admite cambios', v.status USING ERRCODE = '55000';
  END IF;
  IF v.evaluated_at IS NOT NULL AND coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Justifica el cambio de evaluación' USING ERRCODE = '22023';
  END IF;
  FOREACH v_field IN ARRAY ARRAY['seriousness', 'outcome', 'expectedness', 'causality', 'causality_justification'] LOOP
    IF coalesce(trim(p ->> v_field), '') = '' THEN
      RAISE EXCEPTION 'Falta completar: %', v_field USING ERRCODE = '22023';
    END IF;
  END LOOP;
  -- Instructivo BPFV: toda falla terapéutica es un evento adverso grave.
  IF coalesce(p ->> 'event_type', v.event_type) = 'falla_terapeutica' AND p ->> 'seriousness' <> 'grave' THEN
    RAISE EXCEPTION 'Toda falla terapéutica se clasifica como grave (Instructivo BPFV ARCSA)' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'seriousness' = 'grave' AND jsonb_array_length(coalesce(p -> 'seriousness_criteria', '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Indica el criterio de gravedad' USING ERRCODE = '22023';
  END IF;

  PERFORM fv_set_reason(coalesce(nullif(trim(p_reason), ''), 'Evaluación inicial (PFV-002)'));
  PERFORM fv_apply_patch(p_case, p, ARRAY[
    'event_type', 'seriousness', 'severity', 'seriousness_criteria', 'outcome', 'expectedness', 'causality',
    'causality_method', 'causality_justification', 'concomitant_meds', 'relevant_history', 'chronology',
    'meddra_pt', 'meddra_llt', 'meddra_version', 'drug_coding_system', 'drug_code', 'benefit_risk',
    'evaluation_conclusion']);
  UPDATE fv_cases SET evaluated_by = auth.uid(), evaluated_at = now(),
                      evaluation_version = evaluation_version + 1
   WHERE id = p_case RETURNING * INTO v;

  -- Escalamiento al Responsable FV ante posible cambio beneficio-riesgo.
  IF v.benefit_risk = 'requiere_revision'
     AND NOT EXISTS (SELECT 1 FROM fv_tasks WHERE case_id = p_case AND kind = 'beneficio_riesgo' AND status = 'abierta') THEN
    PERFORM fv_open_task(v, 'beneficio_riesgo', 'Revisar posible cambio en la relación beneficio-riesgo (PFV-007)', NULL,
      (SELECT user_id FROM fv_members WHERE account_id = v.account_id AND revoked_at IS NULL AND fv_role = 'rfv' LIMIT 1));
  END IF;
  RETURN v;
END;
$$;

-- ------------------------------------------------------------
-- 04 · Reportabilidad (PFV-003). Solo RFV o suplente deciden.
-- ------------------------------------------------------------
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
  IF v.status NOT IN ('en_evaluacion', 'notificacion_pendiente', 'no_reportable') THEN
    RAISE EXCEPTION 'La reportabilidad se decide con el caso en evaluación' USING ERRCODE = '55000';
  END IF;
  IF v.status = 'notificacion_pendiente' AND EXISTS (SELECT 1 FROM fv_official_reports WHERE case_id = p_case) THEN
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

  PERFORM fv_set_reason(coalesce(nullif(p ->> 'reason', ''), 'Decisión de reportabilidad'));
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
                             ELSE 'en_evaluacion' END
  WHERE id = p_case
  RETURNING * INTO v;

  -- Una decisión nueva cancela la tarea regulatoria anterior.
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

-- ------------------------------------------------------------
-- Adjuntos: el archivo ya fue subido al bucket por el cliente.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fv_add_attachment(p jsonb)
RETURNS fv_attachments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_attachments;
  v_account uuid;
  v_case uuid := nullif(p ->> 'case_id', '')::uuid;
  v_item uuid := nullif(p ->> 'compliance_item_id', '')::uuid;
  v_path text := p ->> 'storage_path';
BEGIN
  IF v_case IS NOT NULL THEN
    SELECT account_id INTO v_account FROM fv_cases WHERE id = v_case;
  ELSIF v_item IS NOT NULL THEN
    SELECT account_id INTO v_account FROM fv_compliance_items WHERE id = v_item;
  END IF;
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'Adjunto sin caso ni ítem de cumplimiento' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_require(v_account, ARRAY['rfv', 'suplente', 'tecnico']);
  IF v_path IS NULL OR split_part(v_path, '/', 1) <> v_account::text THEN
    RAISE EXCEPTION 'Ruta de archivo inválida' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'fv-evidencias' AND name = v_path) THEN
    RAISE EXCEPTION 'El archivo no se encuentra en el almacenamiento' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Carga de adjunto');
  INSERT INTO fv_attachments (account_id, case_id, compliance_item_id, kind, storage_path, file_name,
                              mime_type, size_bytes, description, uploaded_by)
  VALUES (v_account, v_case, v_item, coalesce(p ->> 'kind', 'otro'), v_path, p ->> 'file_name',
          p ->> 'mime_type', nullif(p ->> 'size_bytes', '')::bigint, nullif(p ->> 'description', ''), auth.uid())
  RETURNING * INTO v;
  RETURN v;
END;
$$;

-- ------------------------------------------------------------
-- 05 · Registro de la notificación oficial (con evidencia)
-- ------------------------------------------------------------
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
  v_type text := coalesce(nullif(p ->> 'report_type', ''), 'inicial');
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
  IF v_evidence IS NULL OR NOT EXISTS (
       SELECT 1 FROM fv_attachments WHERE id = v_evidence AND case_id = p_case) THEN
    RAISE EXCEPTION 'Adjunta la evidencia del envío (acuse, PDF, captura o correo)' USING ERRCODE = '22023';
  END IF;

  PERFORM fv_set_reason('Registro de notificación oficial a ARCSA');
  INSERT INTO fv_official_reports (account_id, case_id, channel, report_type, sent_at, official_code,
                                   notes, evidence_attachment_id, notified_by)
  VALUES (v.account_id, p_case, p ->> 'channel', v_type, (p ->> 'sent_at')::timestamptz,
          nullif(p ->> 'official_code', ''), nullif(p ->> 'notes', ''), v_evidence, auth.uid())
  RETURNING * INTO r;

  IF v.status = 'notificacion_pendiente' THEN
    UPDATE fv_cases SET status = 'notificado' WHERE id = p_case;
    UPDATE fv_tasks SET status = 'completada', completed_by = auth.uid(), completed_at = now(),
                        completion_note = 'Notificación oficial registrada con evidencia'
     WHERE case_id = p_case AND kind = 'regulatoria' AND status = 'abierta';
  END IF;
  RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_update_official_report_status(p_report uuid, p_status text, p_reason text)
RETURNS fv_official_reports
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r fv_official_reports;
  v fv_cases;
BEGIN
  SELECT * INTO r FROM fv_official_reports WHERE id = p_report;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Notificación no encontrada' USING ERRCODE = 'P0002';
  END IF;
  v := fv_lock_case(r.case_id, ARRAY['rfv', 'suplente']);
  IF v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El caso está % y no admite cambios', v.status USING ERRCODE = '55000';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Justifica el cambio de estado' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_reason);
  UPDATE fv_official_reports SET status = p_status WHERE id = p_report RETURNING * INTO r;
  IF p_status IN ('observado', 'complementacion')
     AND NOT EXISTS (SELECT 1 FROM fv_tasks WHERE case_id = r.case_id AND kind = 'regulatoria' AND status = 'abierta') THEN
    PERFORM fv_open_task(v, 'regulatoria', 'Atender observación/complementación de ARCSA', NULL);
  END IF;
  RETURN r;
END;
$$;

-- ------------------------------------------------------------
-- 06 · Seguimiento (incluye intentos de contacto con el notificador)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fv_add_followup(p_case uuid, p jsonb)
RETURNS fv_followups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases := fv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
  f fv_followups;
BEGIN
  IF v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El caso está % y no admite seguimientos', v.status USING ERRCODE = '55000';
  END IF;
  IF coalesce(p ->> 'medium', '') = '' OR coalesce(p ->> 'counterpart', '') = '' THEN
    RAISE EXCEPTION 'Indica el medio y con quién fue el contacto' USING ERRCODE = '22023';
  END IF;
  IF coalesce(trim(p ->> 'info_requested'), '') = '' AND coalesce(trim(p ->> 'response'), '') = ''
     AND coalesce(trim(p ->> 'notes'), '') = '' THEN
    RAISE EXCEPTION 'Describe el seguimiento' USING ERRCODE = '22023';
  END IF;
  IF coalesce((p ->> 'requires_followup')::boolean, false) AND nullif(p ->> 'next_due_at', '') IS NULL THEN
    RAISE EXCEPTION 'Indica la fecha del próximo seguimiento' USING ERRCODE = '22023';
  END IF;

  PERFORM fv_set_reason('Registro de seguimiento');
  INSERT INTO fv_followups (account_id, case_id, contact_at, medium, counterpart, is_contact_attempt,
                            contact_successful, info_requested, response, outcome_update, evaluation_change,
                            notes, requires_followup, next_due_at, created_by)
  VALUES (v.account_id, p_case, coalesce(nullif(p ->> 'contact_at', '')::timestamptz, now()),
          p ->> 'medium', p ->> 'counterpart', coalesce((p ->> 'is_contact_attempt')::boolean, false),
          (p ->> 'contact_successful')::boolean, nullif(p ->> 'info_requested', ''), nullif(p ->> 'response', ''),
          nullif(p ->> 'outcome_update', ''), nullif(p ->> 'evaluation_change', ''), nullif(p ->> 'notes', ''),
          coalesce((p ->> 'requires_followup')::boolean, false), nullif(p ->> 'next_due_at', '')::timestamptz,
          auth.uid())
  RETURNING * INTO f;

  IF f.requires_followup THEN
    PERFORM fv_open_task(v, 'seguimiento', 'Próximo seguimiento del caso', f.next_due_at);
  END IF;
  IF v.status IN ('notificado', 'no_reportable') THEN
    UPDATE fv_cases SET status = 'en_seguimiento' WHERE id = p_case;
  END IF;
  RETURN f;
END;
$$;

-- ------------------------------------------------------------
-- Tareas
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fv_add_task(p_case uuid, p jsonb)
RETURNS fv_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases := fv_lock_case(p_case, ARRAY['rfv', 'suplente', 'tecnico']);
  t fv_tasks;
  v_kind text := coalesce(nullif(p ->> 'kind', ''), 'otra');
BEGIN
  IF v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El caso está % y no admite tareas', v.status USING ERRCODE = '55000';
  END IF;
  IF v_kind = 'regulatoria' THEN
    RAISE EXCEPTION 'Las tareas regulatorias se crean desde la decisión de reportabilidad' USING ERRCODE = '22023';
  END IF;
  IF coalesce(trim(p ->> 'title'), '') = '' THEN
    RAISE EXCEPTION 'Describe la tarea' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Nueva tarea');
  SELECT * INTO t FROM fv_tasks WHERE id = fv_open_task(v, v_kind, p ->> 'title',
    nullif(p ->> 'due_at', '')::timestamptz, nullif(p ->> 'assigned_to', '')::uuid);
  RETURN t;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_complete_task(p_task uuid, p_note text, p_cancel boolean DEFAULT false)
RETURNS fv_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t fv_tasks;
  v fv_cases;
BEGIN
  SELECT * INTO t FROM fv_tasks WHERE id = p_task;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tarea no encontrada' USING ERRCODE = 'P0002';
  END IF;
  v := fv_lock_case(t.case_id, ARRAY['rfv', 'suplente', 'tecnico']);
  IF t.status <> 'abierta' THEN
    RAISE EXCEPTION 'La tarea ya está %', t.status USING ERRCODE = '55000';
  END IF;
  IF t.kind = 'regulatoria' AND v.status = 'notificacion_pendiente' THEN
    RAISE EXCEPTION 'La tarea regulatoria se completa al registrar la notificación oficial con evidencia'
      USING ERRCODE = '55000';
  END IF;
  IF t.kind = 'regulatoria' AND NOT fv_has_role(v.account_id, ARRAY['rfv', 'suplente']) THEN
    RAISE EXCEPTION 'Solo el RFV o su suplente cierran tareas regulatorias' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(p_note), '') = '' THEN
    RAISE EXCEPTION 'Describe cómo se resolvió la tarea' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_note);
  UPDATE fv_tasks SET status = CASE WHEN p_cancel THEN 'cancelada' ELSE 'completada' END,
                      completion_note = p_note, completed_by = auth.uid(), completed_at = now()
   WHERE id = p_task RETURNING * INTO t;
  IF t.kind = 'confirmacion_recepcion' AND NOT p_cancel THEN
    UPDATE fv_cases SET receipt_confirmed_at = now() WHERE id = t.case_id AND receipt_confirmed_at IS NULL;
  END IF;
  RETURN t;
END;
$$;

-- ------------------------------------------------------------
-- 07 · Cierre con checklist bloqueante
-- ------------------------------------------------------------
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
BEGIN
  SELECT * INTO v FROM fv_cases WHERE id = p_case;
  IF NOT FOUND OR NOT fv_has_role(v.account_id) THEN
    RAISE EXCEPTION 'Caso no encontrado' USING ERRCODE = 'P0002';
  END IF;
  SELECT count(*) INTO v_open FROM fv_tasks WHERE case_id = p_case AND status = 'abierta';
  SELECT count(*) INTO v_reports FROM fv_official_reports WHERE case_id = p_case;
  RETURN jsonb_build_object(
    'evaluacion_completa', v.evaluated_at IS NOT NULL,
    'reportabilidad_definida', v.report_decision IN ('si', 'no'),
    'evidencia_arcsa', CASE WHEN v.report_decision = 'si' THEN v_reports > 0 ELSE true END,
    'sin_tareas_abiertas', v_open = 0,
    'tareas_abiertas', v_open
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
  v_field text;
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
  FOREACH v_field IN ARRAY ARRAY['final_conclusion', 'final_outcome', 'final_classification',
                                 'final_benefit_risk', 'capa_status'] LOOP
    IF coalesce(trim(p ->> v_field), '') = '' THEN
      RAISE EXCEPTION 'Falta completar: %', v_field USING ERRCODE = '22023';
    END IF;
  END LOOP;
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

-- Anulación (duplicado o notificación no válida). Nunca borra.
CREATE OR REPLACE FUNCTION public.fv_void_case(p_case uuid, p_reason text, p_duplicate_of uuid DEFAULT NULL)
RETURNS fv_cases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases := fv_lock_case(p_case, ARRAY['rfv', 'suplente']);
BEGIN
  IF v.status IN ('cerrado', 'anulado') THEN
    RAISE EXCEPTION 'El caso ya está %', v.status USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM fv_official_reports WHERE case_id = p_case) THEN
    RAISE EXCEPTION 'Un caso ya notificado a ARCSA no se anula: ciérralo documentando la conclusión'
      USING ERRCODE = '55000';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Indica el motivo de la anulación' USING ERRCODE = '22023';
  END IF;
  IF p_duplicate_of IS NOT NULL AND (p_duplicate_of = p_case OR NOT EXISTS (
       SELECT 1 FROM fv_cases WHERE id = p_duplicate_of AND account_id = v.account_id)) THEN
    RAISE EXCEPTION 'Caso original no válido' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason(p_reason);
  UPDATE fv_tasks SET status = 'cancelada', completed_by = auth.uid(), completed_at = now(),
                      completion_note = 'Caso anulado: ' || p_reason
   WHERE case_id = p_case AND status = 'abierta';
  UPDATE fv_cases SET status = 'anulado', voided_reason = p_reason, duplicate_of = p_duplicate_of,
                      voided_by = auth.uid(), voided_at = now()
   WHERE id = p_case RETURNING * INTO v;
  RETURN v;
END;
$$;

-- Posibles duplicados: mismo medicamento y mismo paciente (iniciales,
-- o sexo + edad) con eventos cercanos en el tiempo.
CREATE OR REPLACE FUNCTION public.fv_possible_duplicates(p_case uuid)
RETURNS TABLE (id uuid, code text, status text, received_at timestamptz, product_name text,
               active_ingredient text, patient_initials text, event_description text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v fv_cases;
BEGIN
  SELECT * INTO v FROM fv_cases c WHERE c.id = p_case;
  IF NOT FOUND OR NOT fv_has_role(v.account_id) THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT c.id, c.code, c.status, c.received_at, c.product_name, c.active_ingredient,
         c.patient_initials, c.event_description
  FROM fv_cases c
  WHERE c.account_id = v.account_id
    AND c.id <> v.id
    AND c.status <> 'anulado'
    AND (
      (v.product_name IS NOT NULL AND lower(c.product_name) = lower(v.product_name))
      OR (v.active_ingredient IS NOT NULL AND lower(c.active_ingredient) = lower(v.active_ingredient))
    )
    AND (
      (v.patient_initials IS NOT NULL AND lower(replace(c.patient_initials, '.', '')) = lower(replace(v.patient_initials, '.', '')))
      OR (v.patient_sex IS NOT NULL AND c.patient_sex = v.patient_sex
          AND v.patient_age IS NOT NULL AND c.patient_age = v.patient_age)
    )
    AND abs(extract(epoch FROM (coalesce(c.event_onset_date::timestamptz, c.received_at)
                                - coalesce(v.event_onset_date::timestamptz, v.received_at)))) <= 60 * 60 * 24 * 30
  ORDER BY c.received_at DESC
  LIMIT 10;
END;
$$;

-- ------------------------------------------------------------
-- Indicadores (PFV-001 §13 y tablero)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fv_indicators(p_account uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r jsonb;
BEGIN
  PERFORM fv_require(p_account, NULL);
  SELECT jsonb_build_object(
    'total', count(*) FILTER (WHERE status <> 'anulado'),
    'anulados', count(*) FILTER (WHERE status = 'anulado'),
    'abiertos', count(*) FILTER (WHERE status NOT IN ('cerrado', 'anulado')),
    'cerrados', count(*) FILTER (WHERE status = 'cerrado'),
    'pendiente_informacion', count(*) FILTER (WHERE status = 'pendiente_informacion'),
    'reportables', count(*) FILTER (WHERE report_decision = 'si' AND status <> 'anulado'),
    'notificacion_pendiente', count(*) FILTER (WHERE status = 'notificacion_pendiente'),
    'notificacion_vencida', count(*) FILTER (WHERE status = 'notificacion_pendiente' AND report_deadline < now()),
    'graves', count(*) FILTER (WHERE seriousness = 'grave' AND status <> 'anulado'),
    'registrados_en_plazo', count(*) FILTER (WHERE registered_at <= register_due_at AND status <> 'anulado'),
    'con_codigo', count(*) FILTER (WHERE code IS NOT NULL AND status <> 'anulado'),
    'confirmacion_en_plazo', count(*) FILTER (WHERE receipt_confirmed_at <= fv_add_business_days(registered_at, 3)),
    'confirmacion_requerida', count(*) FILTER (WHERE reporter_contact IS NOT NULL AND status <> 'anulado'),
    'capa_abiertas', count(*) FILTER (WHERE capa_status = 'abierta'),
    'dias_promedio_cierre', round(avg(extract(epoch FROM closed_at - received_at) / 86400)
                                  FILTER (WHERE status = 'cerrado')::numeric, 1)
  ) INTO r
  FROM fv_cases WHERE account_id = p_account;

  r := r || jsonb_build_object(
    'notificados_en_plazo', (
      SELECT count(DISTINCT c.id) FROM fv_cases c
      JOIN fv_official_reports o ON o.case_id = c.id AND o.report_type = 'inicial'
      WHERE c.account_id = p_account AND o.sent_at <= c.report_deadline),
    'notificados', (
      SELECT count(DISTINCT case_id) FROM fv_official_reports WHERE account_id = p_account),
    'tareas_vencidas', (
      SELECT count(*) FROM fv_tasks WHERE account_id = p_account AND status = 'abierta' AND due_at < now())
  );
  RETURN r;
END;
$$;

-- ------------------------------------------------------------
-- Cumplimiento / Reinspección: guía de verificación ARCSA
-- (GE-B.5.1.3-FCV-01-01, Anexo 1) + subsanaciones solicitadas.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fv_seed_compliance(p_account uuid)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count int;
BEGIN
  IF NOT (is_account_member(p_account, 'admin') OR fv_has_role(p_account, ARRAY['rfv', 'suplente'])) THEN
    RAISE EXCEPTION 'Solo el RFV, su suplente o un administrador pueden preparar la lista' USING ERRCODE = '42501';
  END IF;
  PERFORM fv_set_reason('Carga de la guía de verificación ARCSA');
  INSERT INTO fv_compliance_items (account_id, item_code, section, question, criterion, related_docs, sort)
  SELECT p_account, x.code, x.section, x.question, x.criterion, x.docs, x.sort
  FROM (VALUES
    ('1.1',  '1. Organización y personal', '¿El organigrama refleja los niveles jerárquicos de la empresa?', 'menor', 'EV-FV-001', 101),
    ('1.2',  '1. Organización y personal', '¿El establecimiento cuenta con un profesional Responsable de Farmacovigilancia?', 'critico', 'EV-FV-002', 102),
    ('1.3',  '1. Organización y personal', '¿El Responsable de Farmacovigilancia es un profesional de la salud?', 'mayor', 'EV-FV-003', 103),
    ('1.4',  '1. Organización y personal', '¿Cuenta con un suplente en ausencia del Responsable de Farmacovigilancia?', 'mayor', 'EV-FV-002', 104),
    ('1.5',  '1. Organización y personal', '¿Cuenta con el personal necesario para las actividades de Farmacovigilancia?', 'critico', 'EV-FV-001, EV-FV-002', 105),
    ('1.6',  '1. Organización y personal', '¿El personal involucrado conoce Farmacovigilancia y la normativa vigente?', 'critico', 'EV-FV-003, PFV-009', 106),
    ('2.1',  '2. Capacitación', '¿Está capacitado el personal en las funciones y actividades de Farmacovigilancia?', 'mayor', 'PFV-009, EV-FV-006, EV-FV-009', 201),
    ('2.2',  '2. Capacitación', '¿Las capacitaciones contemplan otros temas relacionados con Farmacovigilancia?', 'menor', 'EV-FV-004', 202),
    ('2.3',  '2. Capacitación', '¿Se realiza inducción al personal nuevo?', 'menor', 'EV-FV-005', 203),
    ('2.4',  '2. Capacitación', '¿Existen registros de las capacitaciones?', 'mayor', 'EV-FV-006, EV-FV-009', 204),
    ('3.1',  '3. Documentación', '¿Existe un procedimiento maestro para la elaboración de los documentos?', 'critico', 'Procedimiento maestro de documentos', 301),
    ('3.2',  '3. Documentación', '¿Está documentado el programa de Farmacovigilancia?', 'critico', 'SGFV-001, POL-FV-001', 302),
    ('3.3',  '3. Documentación', '¿Están definidos los responsables de elaborar, revisar y aprobar documentos?', 'mayor', 'Procedimiento maestro de documentos', 303),
    ('3.4',  '3. Documentación', '¿Hay registros de la distribución de la documentación?', 'mayor', 'EV-FV-007', 304),
    ('3.5',  '3. Documentación', '¿Existen medios sistematizados para manejar la documentación?', 'mayor', 'Módulo FV del CRM, EV-FV-008', 305),
    ('3.6',  '3. Documentación', '¿Está definido el procedimiento de recepción y archivo de notificaciones?', 'mayor', 'PFV-001', 306),
    ('3.7',  '3. Documentación', '¿Los procedimientos detallan claramente cada actividad?', 'mayor', 'PFV-001 a PFV-009', 307),
    ('3.8',  '3. Documentación', '¿Existe un listado de los documentos del establecimiento?', 'mayor', 'Listado maestro de documentos', 308),
    ('3.9',  '3. Documentación', '¿Están descritas las funciones y responsabilidades del personal de Farmacovigilancia?', 'critico', 'EV-FV-002, EV-FV-003', 309),
    ('3.10', '3. Documentación', '¿Está descrita la metodología de recepción, registro, validación, codificación y evaluación?', 'critico', 'PFV-001, PFV-002', 310),
    ('3.11', '3. Documentación', '¿Existen procedimientos para elaborar Informes Periódicos de Seguridad?', 'mayor', 'PFV-006', 311),
    ('3.12', '3. Documentación', '¿Existen registros de los IPS presentados a la ARCSA?', 'mayor', 'PFV-006, ACT-FV-003', 312),
    ('3.13', '3. Documentación', '¿Se elaboran Planes de manejo de riesgos de los productos?', 'mayor', 'Plan de Gestión de Riesgos', 313),
    ('3.14', '3. Documentación', '¿Hay registros de la evaluación beneficio-riesgo de los productos?', 'menor', 'PFV-007, FFV-008', 314),
    ('3.15', '3. Documentación', '¿Hay procedimiento para comunicar a ARCSA cambios en la relación beneficio-riesgo?', 'menor', 'PFV-007', 315),
    ('3.16', '3. Documentación', '¿Hay registros de comunicación entre departamentos ante problemas de seguridad?', 'mayor', 'Actas internas', 316),
    ('3.17', '3. Documentación', '¿Existen procedimientos para llevar a cabo las auditorías?', 'critico', 'PFV-008', 317),
    ('3.17.1','3. Documentación', '¿Existen registros de las auditorías realizadas?', 'mayor', 'PFV-008', 318),
    ('3.18', '3. Documentación', '¿Cuenta con un programa de capacitación en Farmacovigilancia?', 'mayor', 'EV-FV-004', 319),
    ('3.19', '3. Documentación', '¿Existen procedimientos para las capacitaciones?', 'mayor', 'PFV-009', 320),
    ('3.20', '3. Documentación', '¿Existe procedimiento para el almacenamiento de la documentación?', 'mayor', 'Procedimiento de archivo', 321),
    ('4.1',  '4. Sistema de registro sistemático', '¿El sistema de registro puede llevar a cabo las actividades del establecimiento?', 'critico', 'Módulo FV del CRM', 401),
    ('4.1.1','4. Sistema de registro sistemático', '¿Hay medidas que impidan el acceso de personal no autorizado?', 'mayor', 'EV-FV-008', 402),
    ('4.2',  '4. Sistema de registro sistemático', '¿Los datos están identificados por autor, fecha y hora?', 'mayor', 'Audit log del módulo FV', 403),
    ('4.2.1','4. Sistema de registro sistemático', '¿Existen los registros correspondientes?', 'mayor', 'Audit log del módulo FV', 404),
    ('4.3',  '4. Sistema de registro sistemático', '¿El sistema se encuentra validado?', 'mayor', 'Protocolo e informe de validación', 405),
    ('4.3.1','4. Sistema de registro sistemático', '¿Existen registros de la validación del sistema?', 'mayor', 'Informe de validación', 406),
    ('4.4',  '4. Sistema de registro sistemático', '¿Hay procedimientos en caso de fallo del sistema?', 'critico', 'Procedimiento de contingencia y recuperación', 407),
    ('5.1',  '5. Gestión de notificaciones', '¿Se registran todas las notificaciones recibidas?', 'mayor', 'RFV-001', 501),
    ('5.2',  '5. Gestión de notificaciones', '¿Se verifica el contenido de la notificación?', 'mayor', 'Validación mínima del módulo', 502),
    ('5.3',  '5. Gestión de notificaciones', '¿Se usa terminología MedDRA para codificar las reacciones adversas?', 'critico', 'Licencia MedDRA, PFV-002', 503),
    ('5.4',  '5. Gestión de notificaciones', '¿Los medicamentos se codifican con el diccionario de la OMS o ATC?', 'critico', 'PFV-002', 504),
    ('5.5',  '5. Gestión de notificaciones', '¿Se revisa sistemáticamente la literatura científica?', 'mayor', 'Registro de revisión bibliográfica', 505),
    ('5.6',  '5. Gestión de notificaciones', '¿Se notifica a ARCSA de alertas o medidas sanitarias de sus productos aquí o en otros países?', 'mayor', 'PFV-003, PFV-007', 506),
    ('5.7',  '5. Gestión de notificaciones', '¿Se elaboran Informes Periódicos de Seguridad?', 'critico', 'PFV-006, ACT-FV-003', 507),
    ('5.7.1','5. Gestión de notificaciones', '¿Se notifican a ARCSA en los tiempos establecidos?', 'critico', 'PFV-006', 508),
    ('5.8',  '5. Gestión de notificaciones', '¿Se elaboran Planes de Gestión de Riesgos de los productos?', 'critico', 'Plan de Gestión de Riesgos', 509),
    ('5.8.1','5. Gestión de notificaciones', '¿Las notificaciones se realizan en los tiempos de la normativa vigente?', 'critico', 'PFV-003, indicadores del módulo', 510),
    ('6.1',  '6. Archivo', '¿Se conserva la información del personal involucrado en Farmacovigilancia?', 'mayor', 'EV-FV-003', 601),
    ('6.2',  '6. Archivo', '¿Se toman medidas de seguridad para proteger los archivos?', 'mayor', 'Procedimiento de archivo', 602),
    ('6.3',  '6. Archivo', '¿El acceso a los archivos está restringido?', 'mayor', 'EV-FV-008', 603),
    ('6.4',  '6. Archivo', '¿Existen registros del personal que accede a los archivos?', 'mayor', 'EV-FV-008, audit log', 604),
    ('7.1',  '7. Auditorías', '¿Se realizan auditorías a las áreas involucradas en Farmacovigilancia?', 'critico', 'PFV-008', 701),
    ('7.1.1','7. Auditorías', '¿Existe una guía de auditoría con todos los aspectos a evaluar?', 'mayor', 'PFV-008', 702),
    ('7.1.2','7. Auditorías', '¿Están definidos los criterios de evaluación?', 'mayor', 'PFV-008', 703),
    ('7.1.4','7. Auditorías', '¿Se presenta un informe de auditoría y de las acciones correctivas?', 'mayor', 'PFV-008', 704),
    ('7.1.5','7. Auditorías', '¿Se da seguimiento a las acciones correctivas?', 'mayor', 'PFV-008', 705),
    ('S-01', 'Subsanaciones ARCSA', 'Organigrama con Responsable de Farmacovigilancia y Suplente', 'critico', 'EV-FV-001', 901),
    ('S-02', 'Subsanaciones ARCSA', 'Evidencia de capacitación del Responsable de Farmacovigilancia', 'mayor', 'EV-FV-009', 902),
    ('S-03', 'Subsanaciones ARCSA', 'Registros de inducción de personal nuevo que incluyan Farmacovigilancia', 'menor', 'EV-FV-005', 903),
    ('S-04', 'Subsanaciones ARCSA', 'Cronograma de capacitación 2026 con al menos dos temas de Farmacovigilancia', 'mayor', 'EV-FV-004', 904),
    ('S-05', 'Subsanaciones ARCSA', 'Control de distribución documental (puede ser asignación digital de accesos)', 'mayor', 'EV-FV-007, EV-FV-008', 905),
    ('S-06', 'Subsanaciones ARCSA', 'Procedimiento para PSUR/PBRER con referencia al instructivo ARCSA', 'mayor', 'PFV-006', 906),
    ('S-07', 'Subsanaciones ARCSA', 'Procedimiento para comunicar a ARCSA cambios en la relación beneficio-riesgo', 'menor', 'PFV-007', 907),
    ('S-08', 'Subsanaciones ARCSA', 'Procedimiento de auditoría interna más guía o lista de verificación', 'critico', 'PFV-008', 908),
    ('S-09', 'Subsanaciones ARCSA', 'Procedimiento de capacitación e inducción', 'mayor', 'PFV-009', 909)
  ) AS x(code, section, question, criterion, docs, sort)
  ON CONFLICT (account_id, item_code) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.fv_set_compliance(p_item uuid, p_status text, p_notes text)
RETURNS fv_compliance_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  i fv_compliance_items;
BEGIN
  SELECT * INTO i FROM fv_compliance_items WHERE id = p_item FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ítem no encontrado' USING ERRCODE = 'P0002';
  END IF;
  PERFORM fv_require(i.account_id, ARRAY['rfv', 'suplente']);
  -- Nunca marcar "completo" sin evidencia real adjunta.
  IF p_status = 'completo' AND NOT EXISTS (SELECT 1 FROM fv_attachments WHERE compliance_item_id = p_item) THEN
    RAISE EXCEPTION 'Adjunta la evidencia antes de marcar el ítem como completo' USING ERRCODE = '22023';
  END IF;
  IF p_status IN ('no_disponible', 'no_aplica') AND coalesce(trim(p_notes), '') = '' THEN
    RAISE EXCEPTION 'Explica por qué no está disponible o no aplica' USING ERRCODE = '22023';
  END IF;
  PERFORM fv_set_reason('Actualización de cumplimiento ' || i.item_code);
  UPDATE fv_compliance_items SET status = p_status, notes = nullif(p_notes, ''), updated_by = auth.uid()
   WHERE id = p_item RETURNING * INTO i;
  RETURN i;
END;
$$;

-- ------------------------------------------------------------
-- Permisos de ejecución: solo usuarios autenticados. Las funciones
-- internas no se exponen.
-- ------------------------------------------------------------
REVOKE ALL ON FUNCTION public.fv_apply_patch(uuid, jsonb, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fv_open_task(fv_cases, text, text, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fv_lock_case(uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fv_set_reason(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fv_require(uuid, text[], text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fv_audit_trigger() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'fv_has_role(uuid, text[])', 'fv_add_business_days(timestamptz, int)',
    'fv_set_member(uuid, uuid, text, text)', 'fv_revoke_member(uuid, text)',
    'fv_update_settings(uuid, jsonb)', 'fv_create_case(uuid, jsonb)', 'fv_update_case(uuid, jsonb, text)',
    'fv_save_validation(uuid, jsonb)', 'fv_save_evaluation(uuid, jsonb, text)',
    'fv_decide_reportability(uuid, jsonb)', 'fv_add_attachment(jsonb)',
    'fv_register_official_report(uuid, jsonb)', 'fv_update_official_report_status(uuid, text, text)',
    'fv_add_followup(uuid, jsonb)', 'fv_add_task(uuid, jsonb)', 'fv_complete_task(uuid, text, boolean)',
    'fv_close_checklist(uuid)', 'fv_close_case(uuid, jsonb)', 'fv_void_case(uuid, text, uuid)',
    'fv_possible_duplicates(uuid)', 'fv_indicators(uuid)', 'fv_seed_compliance(uuid)',
    'fv_set_compliance(uuid, text, text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END;
$$;

-- search_path fijo también en las funciones auxiliares (linter de Supabase).
ALTER FUNCTION public.fv_block_change() SET search_path = public;
ALTER FUNCTION public.fv_touch_updated_at() SET search_path = public;
ALTER FUNCTION public.fv_cases_guard() SET search_path = public;
ALTER FUNCTION public.fv_storage_account(text) SET search_path = public;
ALTER FUNCTION public.fv_set_reason(text) SET search_path = public;

-- ============================================================
-- redeem_invitation: re-declarada (cuerpo copiado de 061) para que la
-- verificación "¿la cuenta anterior tiene datos?" incluya las tablas de
-- farmacovigilancia. Sin esto, unirse a otro equipo podría intentar
-- borrar una cuenta con registros regulatorios (que además no se
-- pueden borrar: las FK son ON DELETE RESTRICT).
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
