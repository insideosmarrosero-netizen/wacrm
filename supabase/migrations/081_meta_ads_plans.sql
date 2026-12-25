-- ============================================================
-- 081_meta_ads_plans.sql — Meta Ads (Salud Digna): planificar campañas.
--
-- meta_ads_plans  campañas escritas en el CRM. Un borrador vive solo aquí.
--                 Al enviarla, el servidor la crea en Meta en pausa y
--                 guarda los identificadores que devuelve Meta.
--
-- status:  draft    borrador
--          sending  el servidor la está creando en Meta
--          sent     está en Meta (su estado real se lee de Meta)
--          error    Meta no la aceptó; el motivo queda en `error`
--
-- RLS: todos los miembros leen. Solo el servidor escribe, después de
-- comprobar que quien lo pide es admin o propietario.
--
-- Idempotente — se puede ejecutar varias veces.
-- ============================================================

CREATE TABLE IF NOT EXISTS meta_ads_plans (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name                text NOT NULL,
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sending', 'sent', 'error')),
  objective           text NOT NULL CHECK (objective IN ('whatsapp', 'web', 'awareness')),
  service             text NOT NULL,
  headline            text NOT NULL,
  body                text NOT NULL,
  image_path          text,
  custom_image        boolean NOT NULL DEFAULT false,
  daily_budget_cents  integer NOT NULL CHECK (daily_budget_cents > 0),
  starts_on           date NOT NULL,
  ends_on             date NOT NULL,
  city                text NOT NULL,
  radius_km           smallint NOT NULL CHECK (radius_km BETWEEN 1 AND 80),
  age_min             smallint NOT NULL CHECK (age_min >= 18),
  age_max             smallint NOT NULL CHECK (age_max <= 65),
  meta_campaign_id    text,
  meta_adset_id       text,
  meta_creative_id    text,
  meta_ad_id          text,
  error               text,
  created_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meta_ads_plans_dates CHECK (ends_on >= starts_on),
  CONSTRAINT meta_ads_plans_ages CHECK (age_max >= age_min)
);

CREATE INDEX IF NOT EXISTS idx_meta_ads_plans_account ON meta_ads_plans(account_id, starts_on);

ALTER TABLE meta_ads_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meta_ads_plans_select ON meta_ads_plans;
CREATE POLICY meta_ads_plans_select ON meta_ads_plans FOR SELECT USING (is_account_member(account_id));
