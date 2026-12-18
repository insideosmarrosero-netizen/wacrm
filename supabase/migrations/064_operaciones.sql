-- ============================================================
-- 064_operaciones.sql — Centro de operaciones (EBIA): clientes y tareas
--
-- ops_accounts         institutions served by the account, by phase
--                      (validation → onboarding → implementation → recurring),
--                      with renewal date and an optional link to a contact.
-- ops_account_records  dated notes per institution and area
--                      (equipment, monthly studies, referring doctors...).
-- ops_tasks            typed tasks with a due date and an assignee, linked to
--                      a contact, conversation, deal or institution.
--
-- Opportunities live in the existing pipelines/deals tables.
--
-- RLS: every member reads. Agents and above write institutions.
-- Tasks: anyone (agent+) creates tasks for themselves; only the owner
-- assigns tasks to other people or reassigns them. A task is edited by its
-- assignee, its creator or the owner, and deleted by its creator or the
-- owner.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS ops_accounts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name             text NOT NULL CHECK (length(btrim(name)) > 0),
  phase            text NOT NULL DEFAULT 'validacion'
                     CHECK (phase IN ('validacion', 'onboarding', 'implementacion', 'operacion')),
  city             text,
  contact_id       uuid REFERENCES contacts(id) ON DELETE SET NULL,
  modules          text[] NOT NULL DEFAULT '{}',
  monthly_studies  integer CHECK (monthly_studies IS NULL OR monthly_studies >= 0),
  renewal_date     date,
  renewal_kind     text,
  notes            text,
  excluded         boolean NOT NULL DEFAULT false,
  created_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ops_accounts_account ON ops_accounts(account_id);
CREATE INDEX IF NOT EXISTS idx_ops_accounts_renewal ON ops_accounts(account_id, renewal_date) WHERE renewal_date IS NOT NULL;

CREATE TABLE IF NOT EXISTS ops_account_records (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ops_account_id uuid NOT NULL REFERENCES ops_accounts(id) ON DELETE CASCADE,
  area           text NOT NULL,
  detail         text NOT NULL CHECK (length(btrim(detail)) > 0),
  status         text NOT NULL DEFAULT 'pendiente'
                   CHECK (status IN ('pendiente', 'confirmado', 'bloqueado')),
  created_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ops_account_records_parent ON ops_account_records(ops_account_id);

CREATE TABLE IF NOT EXISTS ops_tasks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  type             text NOT NULL
                     CHECK (type IN ('atencion', 'cotizacion', 'seguimiento', 'reunion',
                                     'correo', 'compras', 'soporte', 'implementacion')),
  title            text NOT NULL CHECK (length(btrim(title)) > 0),
  notes            text,
  due_at           timestamptz,
  status           text NOT NULL DEFAULT 'pendiente'
                     CHECK (status IN ('pendiente', 'en_curso', 'hecha')),
  assignee_id      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  contact_id       uuid REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id  uuid REFERENCES conversations(id) ON DELETE SET NULL,
  deal_id          uuid REFERENCES deals(id) ON DELETE SET NULL,
  ops_account_id   uuid REFERENCES ops_accounts(id) ON DELETE SET NULL,
  done_at          timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ops_tasks_account_status ON ops_tasks(account_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_ops_tasks_assignee ON ops_tasks(assignee_id) WHERE status <> 'hecha';

-- updated_at + done_at bookkeeping
DROP TRIGGER IF EXISTS set_updated_at ON ops_accounts;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON ops_accounts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE OR REPLACE FUNCTION public.ops_tasks_touch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.status = 'hecha' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'hecha') THEN
    NEW.done_at := now();
  ELSIF NEW.status <> 'hecha' THEN
    NEW.done_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ops_tasks_touch ON ops_tasks;
CREATE TRIGGER ops_tasks_touch BEFORE INSERT OR UPDATE ON ops_tasks
  FOR EACH ROW EXECUTE FUNCTION public.ops_tasks_touch();

-- ---- RLS ----------------------------------------------------
ALTER TABLE ops_accounts        ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_account_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_tasks           ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ops_accounts_select ON ops_accounts;
DROP POLICY IF EXISTS ops_accounts_insert ON ops_accounts;
DROP POLICY IF EXISTS ops_accounts_update ON ops_accounts;
DROP POLICY IF EXISTS ops_accounts_delete ON ops_accounts;
CREATE POLICY ops_accounts_select ON ops_accounts FOR SELECT USING (is_account_member(account_id));
CREATE POLICY ops_accounts_insert ON ops_accounts FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY ops_accounts_update ON ops_accounts FOR UPDATE USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY ops_accounts_delete ON ops_accounts FOR DELETE USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ops_account_records_select ON ops_account_records;
DROP POLICY IF EXISTS ops_account_records_insert ON ops_account_records;
DROP POLICY IF EXISTS ops_account_records_update ON ops_account_records;
DROP POLICY IF EXISTS ops_account_records_delete ON ops_account_records;
CREATE POLICY ops_account_records_select ON ops_account_records FOR SELECT USING (is_account_member(account_id));
CREATE POLICY ops_account_records_insert ON ops_account_records FOR INSERT WITH CHECK (
  is_account_member(account_id, 'agent')
  AND EXISTS (SELECT 1 FROM ops_accounts a WHERE a.id = ops_account_id AND a.account_id = ops_account_records.account_id)
);
CREATE POLICY ops_account_records_update ON ops_account_records FOR UPDATE USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY ops_account_records_delete ON ops_account_records FOR DELETE USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ops_tasks_select ON ops_tasks;
DROP POLICY IF EXISTS ops_tasks_insert ON ops_tasks;
DROP POLICY IF EXISTS ops_tasks_update ON ops_tasks;
DROP POLICY IF EXISTS ops_tasks_delete ON ops_tasks;
CREATE POLICY ops_tasks_select ON ops_tasks FOR SELECT USING (is_account_member(account_id));
CREATE POLICY ops_tasks_insert ON ops_tasks FOR INSERT WITH CHECK (
  is_account_member(account_id, 'agent')
  AND created_by = auth.uid()
  AND (assignee_id IS NULL OR assignee_id = auth.uid() OR is_account_member(account_id, 'owner'))
);
CREATE POLICY ops_tasks_update ON ops_tasks FOR UPDATE USING (
  is_account_member(account_id, 'agent')
  AND (assignee_id = auth.uid() OR created_by = auth.uid() OR is_account_member(account_id, 'owner'))
) WITH CHECK (
  is_account_member(account_id, 'agent')
  AND (assignee_id IS NULL OR assignee_id = auth.uid() OR is_account_member(account_id, 'owner'))
);
CREATE POLICY ops_tasks_delete ON ops_tasks FOR DELETE USING (
  is_account_member(account_id, 'agent')
  AND (created_by = auth.uid() OR is_account_member(account_id, 'owner'))
);

REVOKE ALL ON FUNCTION public.ops_tasks_touch() FROM PUBLIC, anon, authenticated;
