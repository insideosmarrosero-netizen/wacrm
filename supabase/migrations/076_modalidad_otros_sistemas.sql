-- ============================================================
-- 076_modalidad_otros_sistemas.sql
--
-- Maintenance lines can also be for equipment outside radiology
-- (ultrasound and others): modality 'otros_sistemas', which still
-- asks for marca, modelo y serie.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ops_quote_items DROP CONSTRAINT IF EXISTS ops_quote_items_modality_check;
ALTER TABLE ops_quote_items ADD CONSTRAINT ops_quote_items_modality_check
  CHECK (modality IS NULL OR modality IN (
    'radiodiagnostico_medico',
    'radiodiagnostico_odontologico',
    'radiodiagnostico_veterinario',
    'radiologia_intervencionista',
    'otros_sistemas'
  ));
