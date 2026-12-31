-- ============================================================
-- 087_carruseles_y_workcare.sql — Carruseles y tope de gasto (Salud Digna).
--
-- social_posts.media_paths        láminas del carrusel, en orden (2 a 10 al
--                                 programar). Vacío en los demás formatos.
-- social_posts.ai_generated       declara a Meta que la imagen o el video se hizo
--                                 con IA.
-- social_posts.fb_ai_labeled      Facebook ya recibió esa etiqueta: en las fotos
--                                 se pone después de publicar.
-- meta_ads_plans.total_cap_cents  tope de gasto de toda la campaña; Meta la
--                                 detiene al llegar. NULL = sin tope.
-- meta_ads_plans.variant          distingue versiones del mismo anuncio (A, B).
--
-- Solo agrega: el CRM anterior sigue funcionando con esto aplicado, pero el
-- nuevo no funciona sin esto. Aplícala antes de publicar el CRM.
--
-- Requiere 081 y 082. Idempotente — se puede ejecutar varias veces.
-- ============================================================

ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS media_paths text[] NOT NULL DEFAULT '{}';
ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS ai_generated boolean NOT NULL DEFAULT false;
ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS fb_ai_labeled boolean NOT NULL DEFAULT false;
ALTER TABLE social_posts DROP CONSTRAINT IF EXISTS social_posts_format_check;
ALTER TABLE social_posts ADD CONSTRAINT social_posts_format_check CHECK (format IN ('post', 'carousel', 'story', 'reel'));

ALTER TABLE meta_ads_plans ADD COLUMN IF NOT EXISTS total_cap_cents integer;
ALTER TABLE meta_ads_plans DROP CONSTRAINT IF EXISTS meta_ads_plans_total_cap_check;
ALTER TABLE meta_ads_plans ADD CONSTRAINT meta_ads_plans_total_cap_check CHECK (total_cap_cents > 0);
ALTER TABLE meta_ads_plans ADD COLUMN IF NOT EXISTS variant text NOT NULL DEFAULT '';
