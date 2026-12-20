-- ============================================================
-- 069_cotizaciones_imagenes.sql — product pictures for quotes
--
-- * Private storage bucket `ops-media`, files under <account_id>/…
--   (products/<product_id>/<file>.jpg, brand/<file>.png). Members read,
--   owner/admin write. Images only, 5 MB max.
-- * ops_products.images        storage paths, shown on the quote PDF
-- * ops_quote_items.show_images print the product pictures under the line
-- * ops_quote_settings.logo_path optional replacement for the bundled logo
-- Idempotent.
-- ============================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('ops-media', 'ops-media', false, 5242880, ARRAY['image/jpeg', 'image/png'])
ON CONFLICT (id) DO UPDATE
  SET public = false, file_size_limit = 5242880, allowed_mime_types = ARRAY['image/jpeg', 'image/png'];

CREATE OR REPLACE FUNCTION public.ops_media_account(p_name text)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE WHEN split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN split_part(p_name, '/', 1)::uuid END
$$;

DROP POLICY IF EXISTS ops_media_select ON storage.objects;
DROP POLICY IF EXISTS ops_media_insert ON storage.objects;
DROP POLICY IF EXISTS ops_media_update ON storage.objects;
DROP POLICY IF EXISTS ops_media_delete ON storage.objects;
CREATE POLICY ops_media_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'ops-media' AND COALESCE(is_account_member(ops_media_account(name)), false));
CREATE POLICY ops_media_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'ops-media' AND COALESCE(is_account_member(ops_media_account(name), 'admin'), false));
CREATE POLICY ops_media_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'ops-media' AND COALESCE(is_account_member(ops_media_account(name), 'admin'), false))
  WITH CHECK (bucket_id = 'ops-media' AND COALESCE(is_account_member(ops_media_account(name), 'admin'), false));
CREATE POLICY ops_media_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'ops-media' AND COALESCE(is_account_member(ops_media_account(name), 'admin'), false));

ALTER TABLE ops_products ADD COLUMN IF NOT EXISTS images text[] NOT NULL DEFAULT '{}';
ALTER TABLE ops_products DROP CONSTRAINT IF EXISTS ops_products_images_max;
ALTER TABLE ops_products ADD CONSTRAINT ops_products_images_max CHECK (cardinality(images) <= 6);

ALTER TABLE ops_quote_items ADD COLUMN IF NOT EXISTS show_images boolean NOT NULL DEFAULT true;
ALTER TABLE ops_quote_settings ADD COLUMN IF NOT EXISTS logo_path text;
