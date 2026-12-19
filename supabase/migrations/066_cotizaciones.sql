-- ============================================================
-- 066_cotizaciones.sql — Motor de cotizaciones (EBIA)
--
-- ops_products         price catalogue (CSV-importable), unique code per account
-- ops_quote_settings   per-account defaults copied into every new quote
-- ops_quotes           header, numbered COT-<year>-<seq> per account,
--                      totals kept by trigger, VAT applied to the whole quote
-- ops_quote_items      lines (free text or from the catalogue)
-- ops_quote_counters   yearly sequence per account
--
-- Workflow: borrador → pendiente_aprobacion → aprobada → enviada →
-- aceptada | rechazada (anulada from any open state). Only the account
-- owner approves (or sends back to borrador); only the server (service
-- role, after the owner's approval) marks a quote enviada. Content is
-- editable only while borrador or pendiente_aprobacion.
--
-- notifications gains `link` and three quote types so the bell can
-- point at a quote.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ---- catalogue -----------------------------------------------
CREATE TABLE IF NOT EXISTS ops_products (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  code         text NOT NULL CHECK (length(btrim(code)) > 0),
  name         text NOT NULL CHECK (length(btrim(name)) > 0),
  description  text,
  line         text,
  unit         text NOT NULL DEFAULT 'unidad',
  price        numeric(12,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, code)
);
CREATE INDEX IF NOT EXISTS idx_ops_products_account ON ops_products(account_id, active);

DROP TRIGGER IF EXISTS set_updated_at ON ops_products;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON ops_products
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---- settings ------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_quote_settings (
  account_id         uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  validity_days      integer NOT NULL DEFAULT 30 CHECK (validity_days BETWEEN 1 AND 365),
  iva_rate           numeric(5,2) NOT NULL DEFAULT 15 CHECK (iva_rate BETWEEN 0 AND 100),
  payment_terms      text,
  delivery_terms     text,
  warranty_terms     text,
  import_note        text,
  whatsapp_template  text,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- ---- quotes --------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_quote_counters (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  year       integer NOT NULL,
  last_seq   integer NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, year)
);

CREATE TABLE IF NOT EXISTS ops_quotes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  number          text,
  status          text NOT NULL DEFAULT 'borrador'
                    CHECK (status IN ('borrador', 'pendiente_aprobacion', 'aprobada', 'enviada',
                                      'aceptada', 'rechazada', 'anulada')),
  contact_id      uuid REFERENCES contacts(id) ON DELETE SET NULL,
  ops_account_id  uuid REFERENCES ops_accounts(id) ON DELETE SET NULL,
  deal_id         uuid REFERENCES deals(id) ON DELETE SET NULL,
  client_name     text NOT NULL DEFAULT '',
  client_ruc      text,
  client_email    text,
  client_phone    text,
  client_address  text,
  attention       text,
  title           text,
  issue_date      date NOT NULL DEFAULT current_date,
  valid_until     date,
  currency        text NOT NULL DEFAULT 'USD',
  iva_rate        numeric(5,2) NOT NULL DEFAULT 15 CHECK (iva_rate BETWEEN 0 AND 100),
  subtotal        numeric(14,2) NOT NULL DEFAULT 0,
  discount_total  numeric(14,2) NOT NULL DEFAULT 0,
  iva             numeric(14,2) NOT NULL DEFAULT 0,
  total           numeric(14,2) NOT NULL DEFAULT 0,
  payment_terms   text,
  delivery_terms  text,
  warranty_terms  text,
  import_note     text,
  notes           text,
  review_note     text,
  created_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  approved_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at     timestamptz,
  sent_at         timestamptz,
  sent_to         text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, number)
);
CREATE INDEX IF NOT EXISTS idx_ops_quotes_account ON ops_quotes(account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ops_quotes_deal ON ops_quotes(deal_id) WHERE deal_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS ops_quote_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  quote_id      uuid NOT NULL REFERENCES ops_quotes(id) ON DELETE CASCADE,
  position      integer NOT NULL DEFAULT 0,
  product_id    uuid REFERENCES ops_products(id) ON DELETE SET NULL,
  code          text,
  description   text NOT NULL CHECK (length(btrim(description)) > 0),
  quantity      numeric(12,2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price    numeric(12,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  discount_pct  numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  line_total    numeric(14,2) GENERATED ALWAYS AS
                  (round(quantity * unit_price * (1 - discount_pct / 100), 2)) STORED,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ops_quote_items_quote ON ops_quote_items(quote_id, position);

-- ---- numbering ------------------------------------------------
CREATE OR REPLACE FUNCTION public.ops_quotes_assign_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_year integer := extract(year FROM COALESCE(NEW.issue_date, current_date))::integer;
  v_seq  integer;
BEGIN
  IF NEW.number IS NOT NULL THEN
    RETURN NEW;
  END IF;
  INSERT INTO ops_quote_counters (account_id, year, last_seq)
  VALUES (NEW.account_id, v_year, 1)
  ON CONFLICT (account_id, year) DO UPDATE SET last_seq = ops_quote_counters.last_seq + 1
  RETURNING last_seq INTO v_seq;
  NEW.number := 'COT-' || v_year || '-' || lpad(v_seq::text, 4, '0');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ops_quotes_assign_number ON ops_quotes;
CREATE TRIGGER ops_quotes_assign_number BEFORE INSERT ON ops_quotes
  FOR EACH ROW EXECUTE FUNCTION public.ops_quotes_assign_number();

-- ---- workflow guard ------------------------------------------
CREATE OR REPLACE FUNCTION public.ops_quotes_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_owner boolean := v_uid IS NOT NULL AND is_account_member(NEW.account_id, 'owner');
  v_content_changed boolean;
BEGIN
  NEW.updated_at := now();
  NEW.number := OLD.number;
  NEW.account_id := OLD.account_id;
  NEW.created_by := OLD.created_by;

  v_content_changed := (
    NEW.contact_id, NEW.ops_account_id, NEW.client_name, NEW.client_ruc, NEW.client_email,
    NEW.client_phone, NEW.client_address, NEW.attention, NEW.title, NEW.issue_date, NEW.valid_until,
    NEW.currency, NEW.iva_rate, NEW.payment_terms, NEW.delivery_terms, NEW.warranty_terms,
    NEW.import_note, NEW.notes
  ) IS DISTINCT FROM (
    OLD.contact_id, OLD.ops_account_id, OLD.client_name, OLD.client_ruc, OLD.client_email,
    OLD.client_phone, OLD.client_address, OLD.attention, OLD.title, OLD.issue_date, OLD.valid_until,
    OLD.currency, OLD.iva_rate, OLD.payment_terms, OLD.delivery_terms, OLD.warranty_terms,
    OLD.import_note, OLD.notes
  );

  IF v_content_changed AND OLD.status NOT IN ('borrador', 'pendiente_aprobacion') THEN
    RAISE EXCEPTION 'La cotización % ya no se puede editar (estado: %).', OLD.number, OLD.status
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    -- Allowed transitions; service role (v_uid NULL) is the server route.
    IF NOT (
      (OLD.status = 'borrador' AND NEW.status IN ('pendiente_aprobacion', 'anulada'))
      OR (OLD.status = 'borrador' AND NEW.status = 'aprobada' AND v_is_owner)
      OR (OLD.status = 'pendiente_aprobacion' AND NEW.status IN ('aprobada', 'borrador') AND v_is_owner)
      OR (OLD.status = 'pendiente_aprobacion' AND NEW.status IN ('borrador', 'anulada') AND v_uid = OLD.created_by)
      OR (OLD.status = 'aprobada' AND NEW.status = 'enviada' AND v_uid IS NULL)
      OR (OLD.status = 'aprobada' AND NEW.status IN ('borrador', 'anulada') AND v_is_owner)
      OR (OLD.status = 'enviada' AND NEW.status IN ('aceptada', 'rechazada', 'anulada'))
    ) THEN
      RAISE EXCEPTION 'Cambio de estado no permitido: % → %.', OLD.status, NEW.status
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'aprobada' THEN
      NEW.approved_by := v_uid;
      NEW.approved_at := now();
    ELSIF NEW.status = 'borrador' THEN
      NEW.approved_by := NULL;
      NEW.approved_at := NULL;
    END IF;
  ELSE
    NEW.approved_by := OLD.approved_by;
    NEW.approved_at := OLD.approved_at;
  END IF;

  IF v_uid IS NOT NULL THEN
    -- Only the server stamps sending.
    NEW.sent_at := OLD.sent_at;
    NEW.sent_to := OLD.sent_to;
  END IF;
  -- Totals belong to ops_quotes_recalc (it sets ops.recalc to this id);
  -- the server (service role) may write them too.
  IF v_uid IS NOT NULL AND current_setting('ops.recalc', true) IS DISTINCT FROM NEW.id::text THEN
    NEW.subtotal := OLD.subtotal;
    NEW.discount_total := OLD.discount_total;
    NEW.iva := OLD.iva;
    NEW.total := OLD.total;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ops_quotes_guard ON ops_quotes;
CREATE TRIGGER ops_quotes_guard BEFORE UPDATE ON ops_quotes
  FOR EACH ROW EXECUTE FUNCTION public.ops_quotes_guard();

-- New quotes always start as borrador with server-owned fields empty.
CREATE OR REPLACE FUNCTION public.ops_quotes_insert_defaults()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.status := 'borrador';
    NEW.created_by := auth.uid();
    NEW.approved_by := NULL;
    NEW.approved_at := NULL;
    NEW.sent_at := NULL;
    NEW.sent_to := NULL;
    NEW.subtotal := 0;
    NEW.discount_total := 0;
    NEW.iva := 0;
    NEW.total := 0;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ops_quotes_insert_defaults ON ops_quotes;
CREATE TRIGGER ops_quotes_insert_defaults BEFORE INSERT ON ops_quotes
  FOR EACH ROW EXECUTE FUNCTION public.ops_quotes_insert_defaults();

-- ---- items: editable only on open quotes; totals --------------
CREATE OR REPLACE FUNCTION public.ops_quote_items_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_quote uuid := COALESCE(NEW.quote_id, OLD.quote_id);
  v_status text;
  v_account uuid;
BEGIN
  SELECT status, account_id INTO v_status, v_account FROM ops_quotes WHERE id = v_quote;
  IF v_status IS NULL THEN
    RETURN COALESCE(NEW, OLD);  -- parent being deleted (cascade)
  END IF;
  IF v_status NOT IN ('borrador', 'pendiente_aprobacion') THEN
    RAISE EXCEPTION 'La cotización ya no se puede editar (estado: %).', v_status USING ERRCODE = '42501';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    NEW.account_id := v_account;
    IF TG_OP = 'UPDATE' THEN
      NEW.quote_id := OLD.quote_id;
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS ops_quote_items_guard ON ops_quote_items;
CREATE TRIGGER ops_quote_items_guard BEFORE INSERT OR UPDATE OR DELETE ON ops_quote_items
  FOR EACH ROW EXECUTE FUNCTION public.ops_quote_items_guard();

CREATE OR REPLACE FUNCTION public.ops_quotes_recalc(p_quote uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_gross numeric(14,2);
  v_net   numeric(14,2);
  v_rate  numeric(5,2);
BEGIN
  SELECT COALESCE(sum(round(quantity * unit_price, 2)), 0), COALESCE(sum(line_total), 0)
    INTO v_gross, v_net
    FROM ops_quote_items WHERE quote_id = p_quote;
  SELECT iva_rate INTO v_rate FROM ops_quotes WHERE id = p_quote;
  IF v_rate IS NULL THEN RETURN; END IF;
  -- auth.uid() is still the caller inside SECURITY DEFINER, so the
  -- guard recognises this write through a transaction-local flag.
  PERFORM set_config('ops.recalc', p_quote::text, true);
  UPDATE ops_quotes
     SET subtotal = v_net,
         discount_total = v_gross - v_net,
         iva = round(v_net * v_rate / 100, 2),
         total = v_net + round(v_net * v_rate / 100, 2)
   WHERE id = p_quote;
  PERFORM set_config('ops.recalc', '', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.ops_quote_items_after()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM ops_quotes_recalc(COALESCE(NEW.quote_id, OLD.quote_id));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS ops_quote_items_after ON ops_quote_items;
CREATE TRIGGER ops_quote_items_after AFTER INSERT OR UPDATE OR DELETE ON ops_quote_items
  FOR EACH ROW EXECUTE FUNCTION public.ops_quote_items_after();

CREATE OR REPLACE FUNCTION public.ops_quotes_after_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner uuid;
BEGIN
  IF NEW.iva_rate IS DISTINCT FROM OLD.iva_rate THEN
    PERFORM ops_quotes_recalc(NEW.id);
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT owner_user_id INTO v_owner FROM accounts WHERE id = NEW.account_id;
    IF NEW.status = 'pendiente_aprobacion' AND v_owner IS NOT NULL AND v_owner IS DISTINCT FROM auth.uid() THEN
      INSERT INTO notifications (account_id, user_id, type, contact_id, actor_user_id, title, body, link)
      VALUES (NEW.account_id, v_owner, 'quote_pending_approval', NEW.contact_id, auth.uid(),
              'Cotización ' || NEW.number || ' por aprobar',
              NULLIF(btrim(COALESCE(NEW.client_name, '') || ' · USD ' || to_char(NEW.total, 'FM999G999G990D00')), '·'),
              '/cotizaciones/' || NEW.id);
    ELSIF NEW.status IN ('aprobada', 'borrador') AND OLD.status = 'pendiente_aprobacion'
          AND NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM auth.uid() THEN
      INSERT INTO notifications (account_id, user_id, type, contact_id, actor_user_id, title, body, link)
      VALUES (NEW.account_id, NEW.created_by,
              CASE WHEN NEW.status = 'aprobada' THEN 'quote_approved' ELSE 'quote_returned' END,
              NEW.contact_id, auth.uid(),
              'Cotización ' || NEW.number || CASE WHEN NEW.status = 'aprobada' THEN ' aprobada: lista para enviar' ELSE ' devuelta para corregir' END,
              NEW.review_note, '/cotizaciones/' || NEW.id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS ops_quotes_after_update ON ops_quotes;
CREATE TRIGGER ops_quotes_after_update AFTER UPDATE ON ops_quotes
  FOR EACH ROW EXECUTE FUNCTION public.ops_quotes_after_update();

-- ---- notifications: quote types + deep link --------------------
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS link text
  CHECK (link IS NULL OR (link ~ '^/[A-Za-z0-9/_?=&.-]*$' AND link !~ '^//'));
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'quote_pending_approval', 'quote_approved', 'quote_returned'));

-- ---- RLS -----------------------------------------------------
ALTER TABLE ops_products       ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_quote_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_quote_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_quotes         ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops_quote_items    ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ops_products_select ON ops_products;
DROP POLICY IF EXISTS ops_products_write ON ops_products;
CREATE POLICY ops_products_select ON ops_products FOR SELECT USING (is_account_member(account_id));
CREATE POLICY ops_products_write ON ops_products FOR ALL
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS ops_quote_settings_select ON ops_quote_settings;
DROP POLICY IF EXISTS ops_quote_settings_write ON ops_quote_settings;
CREATE POLICY ops_quote_settings_select ON ops_quote_settings FOR SELECT USING (is_account_member(account_id));
CREATE POLICY ops_quote_settings_write ON ops_quote_settings FOR ALL
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));

-- Counters are written only by the SECURITY DEFINER numbering trigger.
DROP POLICY IF EXISTS ops_quote_counters_select ON ops_quote_counters;
CREATE POLICY ops_quote_counters_select ON ops_quote_counters FOR SELECT USING (is_account_member(account_id));

DROP POLICY IF EXISTS ops_quotes_select ON ops_quotes;
DROP POLICY IF EXISTS ops_quotes_insert ON ops_quotes;
DROP POLICY IF EXISTS ops_quotes_update ON ops_quotes;
DROP POLICY IF EXISTS ops_quotes_delete ON ops_quotes;
CREATE POLICY ops_quotes_select ON ops_quotes FOR SELECT USING (is_account_member(account_id));
CREATE POLICY ops_quotes_insert ON ops_quotes FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY ops_quotes_update ON ops_quotes FOR UPDATE
  USING (is_account_member(account_id, 'agent') AND (created_by = auth.uid() OR is_account_member(account_id, 'owner')))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY ops_quotes_delete ON ops_quotes FOR DELETE
  USING (
    is_account_member(account_id, 'owner')
    OR (created_by = auth.uid() AND status = 'borrador' AND is_account_member(account_id, 'agent'))
  );

DROP POLICY IF EXISTS ops_quote_items_select ON ops_quote_items;
DROP POLICY IF EXISTS ops_quote_items_write ON ops_quote_items;
CREATE POLICY ops_quote_items_select ON ops_quote_items FOR SELECT USING (is_account_member(account_id));
CREATE POLICY ops_quote_items_write ON ops_quote_items FOR ALL
  USING (
    is_account_member(account_id, 'agent')
    AND EXISTS (SELECT 1 FROM ops_quotes q WHERE q.id = quote_id
                AND (q.created_by = auth.uid() OR is_account_member(q.account_id, 'owner')))
  )
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND EXISTS (SELECT 1 FROM ops_quotes q WHERE q.id = quote_id AND q.account_id = ops_quote_items.account_id
                AND (q.created_by = auth.uid() OR is_account_member(q.account_id, 'owner')))
  );

REVOKE ALL ON FUNCTION public.ops_quotes_assign_number() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ops_quotes_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ops_quotes_insert_defaults() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ops_quote_items_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ops_quote_items_after() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ops_quotes_recalc(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ops_quotes_after_update() FROM PUBLIC, anon, authenticated;
