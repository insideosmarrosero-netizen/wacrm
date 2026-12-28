-- ============================================================
-- 082_social_posts.sql — Publicaciones de Instagram y Facebook (Salud Digna).
--
-- social_posts  publicaciones sin pauta, escritas y programadas en el CRM.
--               El reloj (/api/automations/cron) reclama las vencidas con
--               social_posts_claim_due() y las publica en Meta.
--
-- status:  draft       borrador
--          scheduled   sale sola en publish_at
--          publishing  el servidor la está publicando (locked_until evita
--                      que dos relojes tomen la misma)
--          published   salió en todos los lugares elegidos
--          error       no salió en alguno; ig_error / fb_error dicen por qué
--
-- Bucket social-media: imágenes y videos de las publicaciones, público para
-- que Meta pueda leerlos. Solo admin y propietario suben archivos, dentro
-- de la carpeta de su cuenta.
--
-- RLS: todos los miembros leen. Solo el servidor escribe la tabla.
--
-- Idempotente — se puede ejecutar varias veces.
-- ============================================================

CREATE TABLE IF NOT EXISTS social_posts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status           text NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'scheduled', 'publishing', 'published', 'error')),
  format           text NOT NULL CHECK (format IN ('post', 'story', 'reel')),
  to_instagram     boolean NOT NULL,
  to_facebook      boolean NOT NULL,
  caption          text NOT NULL DEFAULT '',
  headline         text NOT NULL DEFAULT '',
  media_path       text,
  custom_media     boolean NOT NULL DEFAULT false,
  publish_at       timestamptz NOT NULL,
  started_at       timestamptz,
  locked_until     timestamptz,
  ig_container_id  text,
  ig_media_id      text,
  ig_error         text,
  fb_attempted     boolean NOT NULL DEFAULT false,
  fb_post_id       text,
  fb_error         text,
  created_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT social_posts_somewhere CHECK (to_instagram OR to_facebook)
);

CREATE INDEX IF NOT EXISTS idx_social_posts_account ON social_posts(account_id, publish_at);
CREATE INDEX IF NOT EXISTS idx_social_posts_due ON social_posts(publish_at) WHERE status IN ('scheduled', 'publishing');

-- Toma una publicación vencida, o una a medias cuyo turno ya caducó.
CREATE OR REPLACE FUNCTION public.social_posts_claim_due()
RETURNS SETOF social_posts
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE social_posts p
     SET status = 'publishing',
         started_at = COALESCE(p.started_at, now()),
         locked_until = now() + interval '5 minutes',
         updated_at = now()
   WHERE p.id = (
     SELECT id FROM social_posts
      WHERE (status = 'scheduled' AND publish_at <= now())
         OR (status = 'publishing' AND locked_until <= now())
      ORDER BY publish_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED
   )
  RETURNING p.*;
$$;

REVOKE ALL ON FUNCTION public.social_posts_claim_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.social_posts_claim_due() TO service_role;

ALTER TABLE social_posts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS social_posts_select ON social_posts;
CREATE POLICY social_posts_select ON social_posts FOR SELECT USING (is_account_member(account_id));

-- ---- Archivos -------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('social-media', 'social-media', TRUE, 52428800, ARRAY['image/jpeg', 'video/mp4', 'video/quicktime'])
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Admins can upload social media" ON storage.objects;
CREATE POLICY "Admins can upload social media"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'social-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND p.account_role IN ('owner', 'admin')
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );
