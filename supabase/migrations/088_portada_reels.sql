-- ============================================================
-- 088_portada_reels.sql — Portada de los reels (Salud Digna).
--
-- social_posts.cover_path      imagen que se ve en el perfil; el video empieza
--                              sin ella. NULL = Meta usa el primer cuadro.
-- social_posts.fb_cover_set    Facebook ya la recibió: allí se pone después de
--                              publicar el reel.
-- social_posts.fb_cover_error  por qué Facebook no la aceptó. El reel sale igual.
--
-- Solo agrega. Aplícala antes de publicar el CRM que la usa.
--
-- Requiere 087. Idempotente — se puede ejecutar varias veces.
-- ============================================================

ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS cover_path text;
ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS fb_cover_set boolean NOT NULL DEFAULT false;
ALTER TABLE social_posts ADD COLUMN IF NOT EXISTS fb_cover_error text;
