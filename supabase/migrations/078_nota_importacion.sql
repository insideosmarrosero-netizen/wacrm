-- ============================================================
-- 078_nota_importacion.sql
--
-- The import / regulatory note belongs only on quotes for equipment
-- sales and regulatory advisory, not on maintenance. ops_quotes gains
-- show_import_note (a box in the editor); the PDF prints the note only
-- when it is on. Like the rest of a quote, it changes only while the
-- quote is still editable.
--
-- Existing drafts made only of maintenance lines get the box off.
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ops_quotes ADD COLUMN IF NOT EXISTS show_import_note boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.ops_quotes_import_note_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.show_import_note IS DISTINCT FROM OLD.show_import_note
     AND OLD.status NOT IN ('borrador', 'pendiente_aprobacion') THEN
    RAISE EXCEPTION 'La cotización % ya no se puede editar (estado: %).', OLD.number, OLD.status
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ops_quotes_import_note_guard ON ops_quotes;
CREATE TRIGGER ops_quotes_import_note_guard BEFORE UPDATE ON ops_quotes
  FOR EACH ROW EXECUTE FUNCTION public.ops_quotes_import_note_guard();
REVOKE ALL ON FUNCTION public.ops_quotes_import_note_guard() FROM PUBLIC, anon, authenticated;

UPDATE ops_quotes q SET show_import_note = false
 WHERE q.status = 'borrador' AND q.show_import_note
   AND EXISTS (SELECT 1 FROM ops_quote_items i WHERE i.quote_id = q.id)
   AND NOT EXISTS (SELECT 1 FROM ops_quote_items i WHERE i.quote_id = q.id
                   AND (COALESCE(i.description, '') || ' ' || COALESCE(i.code, '')) !~* 'mantenimiento');

-- New wording (sales and regulatory advisory) where the old default is still in place.
UPDATE ops_quote_settings SET import_note = 'Si esta cotización es para la importación de equipos o para un proceso de asesoría regulatoria, los tiempos que determine el ente regulador no están en manos de EBIA: dependen de los plazos de cumplimiento y de envío de entregables del Ministerio del Ambiente y de la Subsecretaría de Aplicaciones Nucleares. Esos plazos no forman parte de los tiempos de entrega ofrecidos.'
 WHERE import_note = 'El proceso de importación de equipos emisores de radiación ionizante se realiza conforme a los requisitos de la Subsecretaría de Aplicaciones Nucleares. Los plazos de autorización de dicha entidad son independientes de EBIA y no forman parte de los tiempos de entrega ofrecidos.';
UPDATE ops_quotes SET import_note = 'Si esta cotización es para la importación de equipos o para un proceso de asesoría regulatoria, los tiempos que determine el ente regulador no están en manos de EBIA: dependen de los plazos de cumplimiento y de envío de entregables del Ministerio del Ambiente y de la Subsecretaría de Aplicaciones Nucleares. Esos plazos no forman parte de los tiempos de entrega ofrecidos.'
 WHERE status IN ('borrador', 'pendiente_aprobacion') AND import_note = 'El proceso de importación de equipos emisores de radiación ionizante se realiza conforme a los requisitos de la Subsecretaría de Aplicaciones Nucleares. Los plazos de autorización de dicha entidad son independientes de EBIA y no forman parte de los tiempos de entrega ofrecidos.';
