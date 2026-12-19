-- ============================================================
-- 068_facturacion.sql — Facturación electrónica SRI (EBIA)
--
-- fe_settings       emisor (RUC, razón social, establecimiento, punto de
--                   emisión, ambiente) + metadatos del certificado
-- fe_certificates   el .p12 y su clave, cifrados por la app
--                   (ENCRYPTION_KEY). Sin políticas: solo service role.
-- fe_counters       secuencial por establecimiento/punto de emisión
-- fe_invoices       cabecera de la factura + XML firmado/autorizado
-- fe_invoice_items  detalle
--
-- Flujo: borrador → (servidor) recibida → autorizada | no_autorizada,
-- o devuelta si el SRI la rechaza en recepción. devuelta / no_autorizada
-- vuelven a ser editables y conservan su secuencial. Solo el servidor
-- (service role) cambia el estado de emisión; un usuario solo puede
-- marcar como anulada una factura autorizada (tras anularla en el portal
-- del SRI) o anular un borrador.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ---- emisor ---------------------------------------------------
CREATE TABLE IF NOT EXISTS fe_settings (
  account_id              uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  ambiente                smallint NOT NULL DEFAULT 1 CHECK (ambiente IN (1, 2)),
  ruc                     text CHECK (ruc IS NULL OR ruc ~ '^[0-9]{13}$'),
  razon_social            text,
  nombre_comercial        text,
  dir_matriz              text,
  dir_establecimiento     text,
  estab                   text NOT NULL DEFAULT '001' CHECK (estab ~ '^[0-9]{3}$'),
  pto_emi                 text NOT NULL DEFAULT '001' CHECK (pto_emi ~ '^[0-9]{3}$'),
  secuencial_inicial      integer NOT NULL DEFAULT 1 CHECK (secuencial_inicial BETWEEN 1 AND 999999999),
  obligado_contabilidad   boolean NOT NULL DEFAULT true,
  contribuyente_especial  text,
  agente_retencion        text,
  contribuyente_rimpe     text,
  telefono                text,
  email                   text,
  whatsapp_template       text,
  cert_subject            text,
  cert_valid_to           timestamptz,
  cert_uploaded_at        timestamptz,
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- Certificate metadata is written only by the server.
CREATE OR REPLACE FUNCTION public.fe_settings_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF auth.uid() IS NOT NULL THEN
    IF TG_OP = 'UPDATE' THEN
      NEW.cert_subject := OLD.cert_subject;
      NEW.cert_valid_to := OLD.cert_valid_to;
      NEW.cert_uploaded_at := OLD.cert_uploaded_at;
    ELSE
      NEW.cert_subject := NULL;
      NEW.cert_valid_to := NULL;
      NEW.cert_uploaded_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fe_settings_guard ON fe_settings;
CREATE TRIGGER fe_settings_guard BEFORE INSERT OR UPDATE ON fe_settings
  FOR EACH ROW EXECUTE FUNCTION public.fe_settings_guard();

CREATE TABLE IF NOT EXISTS fe_certificates (
  account_id    uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  p12_enc       text NOT NULL,
  password_enc  text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- ---- secuencial -----------------------------------------------
CREATE TABLE IF NOT EXISTS fe_counters (
  account_id  uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ambiente    smallint NOT NULL CHECK (ambiente IN (1, 2)),
  estab       text NOT NULL,
  pto_emi     text NOT NULL,
  last_seq    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, ambiente, estab, pto_emi)
);

-- Next number for a point of emission. Pruebas (1) has its own count
-- from 1; producción (2) never goes below secuencial_inicial, so EBIA
-- continues the sequence of its previous invoicing system.
CREATE OR REPLACE FUNCTION public.fe_next_secuencial(p_account uuid, p_ambiente smallint, p_estab text, p_pto text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_start integer := 1;
  v_seq   integer;
BEGIN
  IF p_ambiente = 2 THEN
    SELECT secuencial_inicial INTO v_start FROM fe_settings WHERE account_id = p_account;
    v_start := COALESCE(v_start, 1);
  END IF;
  INSERT INTO fe_counters (account_id, ambiente, estab, pto_emi, last_seq)
  VALUES (p_account, p_ambiente, p_estab, p_pto, v_start)
  ON CONFLICT (account_id, ambiente, estab, pto_emi)
    DO UPDATE SET last_seq = GREATEST(fe_counters.last_seq + 1, v_start)
  RETURNING last_seq INTO v_seq;
  RETURN v_seq;
END;
$$;

-- ---- facturas -------------------------------------------------
CREATE TABLE IF NOT EXISTS fe_invoices (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id               uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status                   text NOT NULL DEFAULT 'borrador'
                             CHECK (status IN ('borrador', 'recibida', 'autorizada', 'devuelta',
                                               'no_autorizada', 'anulada')),
  ambiente                 smallint,
  estab                    text,
  pto_emi                  text,
  secuencial               text,
  clave_acceso             text UNIQUE,
  quote_id                 uuid REFERENCES ops_quotes(id) ON DELETE SET NULL,
  contact_id               uuid REFERENCES contacts(id) ON DELETE SET NULL,
  comprador_tipo_id        text NOT NULL DEFAULT '04'
                             CHECK (comprador_tipo_id IN ('04', '05', '06', '07', '08')),
  comprador_id             text NOT NULL DEFAULT '',
  comprador_razon_social   text NOT NULL DEFAULT '',
  comprador_direccion      text,
  comprador_email          text,
  comprador_telefono       text,
  fecha_emision            date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Guayaquil')::date,
  forma_pago               text NOT NULL DEFAULT '20',
  plazo_dias               integer CHECK (plazo_dias IS NULL OR plazo_dias BETWEEN 0 AND 3650),
  observaciones            text,
  subtotal                 numeric(14,2) NOT NULL DEFAULT 0,
  descuento                numeric(14,2) NOT NULL DEFAULT 0,
  iva                      numeric(14,2) NOT NULL DEFAULT 0,
  total                    numeric(14,2) NOT NULL DEFAULT 0,
  xml_firmado              text,
  xml_autorizado           text,
  numero_autorizacion      text,
  fecha_autorizacion       timestamptz,
  sri_mensajes             jsonb,
  emitting_at              timestamptz,
  sent_at                  timestamptz,
  sent_to                  text,
  created_by               uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  emitted_by               uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, ambiente, estab, pto_emi, secuencial)
);
CREATE INDEX IF NOT EXISTS idx_fe_invoices_account ON fe_invoices(account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fe_invoices_quote ON fe_invoices(quote_id) WHERE quote_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS fe_invoice_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  invoice_id       uuid NOT NULL REFERENCES fe_invoices(id) ON DELETE CASCADE,
  position         integer NOT NULL DEFAULT 0,
  codigo           text,
  descripcion      text NOT NULL CHECK (length(btrim(descripcion)) > 0),
  cantidad         numeric(14,2) NOT NULL DEFAULT 1 CHECK (cantidad > 0),
  precio_unitario  numeric(14,4) NOT NULL DEFAULT 0 CHECK (precio_unitario >= 0),
  descuento        numeric(14,2) NOT NULL DEFAULT 0 CHECK (descuento >= 0),
  iva_codigo       text NOT NULL DEFAULT '4' CHECK (iva_codigo IN ('0', '4', '5', '6', '7', '8', '10')),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fe_invoice_items_invoice ON fe_invoice_items(invoice_id, position);

-- ---- guards ----------------------------------------------------
CREATE OR REPLACE FUNCTION public.fe_invoices_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  NEW.updated_at := now();
  IF v_uid IS NULL THEN
    RETURN NEW;  -- server (service role)
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.status := 'borrador';
    NEW.created_by := v_uid;
    NEW.ambiente := NULL; NEW.estab := NULL; NEW.pto_emi := NULL; NEW.secuencial := NULL;
    NEW.clave_acceso := NULL; NEW.xml_firmado := NULL; NEW.xml_autorizado := NULL;
    NEW.numero_autorizacion := NULL; NEW.fecha_autorizacion := NULL; NEW.sri_mensajes := NULL;
    NEW.emitting_at := NULL; NEW.sent_at := NULL; NEW.sent_to := NULL; NEW.emitted_by := NULL;
    RETURN NEW;
  END IF;

  -- Server-owned columns never change from a user session.
  NEW.account_id := OLD.account_id;
  NEW.created_by := OLD.created_by;
  NEW.ambiente := OLD.ambiente; NEW.estab := OLD.estab; NEW.pto_emi := OLD.pto_emi;
  NEW.secuencial := OLD.secuencial; NEW.clave_acceso := OLD.clave_acceso;
  NEW.xml_firmado := OLD.xml_firmado; NEW.xml_autorizado := OLD.xml_autorizado;
  NEW.numero_autorizacion := OLD.numero_autorizacion; NEW.fecha_autorizacion := OLD.fecha_autorizacion;
  NEW.sri_mensajes := OLD.sri_mensajes; NEW.emitting_at := OLD.emitting_at;
  NEW.sent_at := OLD.sent_at; NEW.sent_to := OLD.sent_to; NEW.emitted_by := OLD.emitted_by;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'borrador' AND NEW.status = 'anulada' AND OLD.secuencial IS NULL)
      OR (OLD.status = 'autorizada' AND NEW.status = 'anulada' AND is_account_member(OLD.account_id, 'admin'))
    ) THEN
      RAISE EXCEPTION 'Cambio de estado no permitido: % → %.', OLD.status, NEW.status
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status NOT IN ('borrador', 'devuelta', 'no_autorizada') OR OLD.emitting_at IS NOT NULL THEN
    RAISE EXCEPTION 'La factura ya no se puede editar (estado: %).', OLD.status USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fe_invoices_guard ON fe_invoices;
CREATE TRIGGER fe_invoices_guard BEFORE INSERT OR UPDATE ON fe_invoices
  FOR EACH ROW EXECUTE FUNCTION public.fe_invoices_guard();

CREATE OR REPLACE FUNCTION public.fe_invoice_items_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_inv uuid := COALESCE(NEW.invoice_id, OLD.invoice_id);
  v_status text;
  v_account uuid;
  v_emitting timestamptz;
BEGIN
  SELECT status, account_id, emitting_at INTO v_status, v_account, v_emitting FROM fe_invoices WHERE id = v_inv;
  IF v_status IS NULL THEN
    RETURN COALESCE(NEW, OLD);  -- parent being deleted (cascade)
  END IF;
  IF auth.uid() IS NOT NULL AND (v_status NOT IN ('borrador', 'devuelta', 'no_autorizada') OR v_emitting IS NOT NULL) THEN
    RAISE EXCEPTION 'La factura ya no se puede editar (estado: %).', v_status USING ERRCODE = '42501';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    NEW.account_id := v_account;
    IF TG_OP = 'UPDATE' THEN
      NEW.invoice_id := OLD.invoice_id;
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS fe_invoice_items_guard ON fe_invoice_items;
CREATE TRIGGER fe_invoice_items_guard BEFORE INSERT OR UPDATE OR DELETE ON fe_invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.fe_invoice_items_guard();

-- ---- RLS -----------------------------------------------------
ALTER TABLE fe_settings      ENABLE ROW LEVEL SECURITY;
ALTER TABLE fe_certificates  ENABLE ROW LEVEL SECURITY;
ALTER TABLE fe_counters      ENABLE ROW LEVEL SECURITY;
ALTER TABLE fe_invoices      ENABLE ROW LEVEL SECURITY;
ALTER TABLE fe_invoice_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fe_settings_select ON fe_settings;
DROP POLICY IF EXISTS fe_settings_write ON fe_settings;
CREATE POLICY fe_settings_select ON fe_settings FOR SELECT USING (is_account_member(account_id));
CREATE POLICY fe_settings_write ON fe_settings FOR ALL
  USING (is_account_member(account_id, 'owner')) WITH CHECK (is_account_member(account_id, 'owner'));

-- fe_certificates: no policies on purpose (service role only).

DROP POLICY IF EXISTS fe_counters_select ON fe_counters;
CREATE POLICY fe_counters_select ON fe_counters FOR SELECT USING (is_account_member(account_id));

DROP POLICY IF EXISTS fe_invoices_select ON fe_invoices;
DROP POLICY IF EXISTS fe_invoices_insert ON fe_invoices;
DROP POLICY IF EXISTS fe_invoices_update ON fe_invoices;
DROP POLICY IF EXISTS fe_invoices_delete ON fe_invoices;
CREATE POLICY fe_invoices_select ON fe_invoices FOR SELECT USING (is_account_member(account_id));
CREATE POLICY fe_invoices_insert ON fe_invoices FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY fe_invoices_update ON fe_invoices FOR UPDATE
  USING (is_account_member(account_id, 'agent')) WITH CHECK (is_account_member(account_id, 'agent'));
-- Only drafts that never got a number can be deleted.
CREATE POLICY fe_invoices_delete ON fe_invoices FOR DELETE
  USING (is_account_member(account_id, 'agent') AND status = 'borrador' AND secuencial IS NULL);

DROP POLICY IF EXISTS fe_invoice_items_select ON fe_invoice_items;
DROP POLICY IF EXISTS fe_invoice_items_write ON fe_invoice_items;
CREATE POLICY fe_invoice_items_select ON fe_invoice_items FOR SELECT USING (is_account_member(account_id));
CREATE POLICY fe_invoice_items_write ON fe_invoice_items FOR ALL
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND EXISTS (SELECT 1 FROM fe_invoices i WHERE i.id = invoice_id AND i.account_id = fe_invoice_items.account_id)
  );

REVOKE ALL ON FUNCTION public.fe_settings_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fe_next_secuencial(uuid, smallint, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fe_invoices_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fe_invoice_items_guard() FROM PUBLIC, anon, authenticated;
