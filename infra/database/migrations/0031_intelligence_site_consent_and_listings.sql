BEGIN;

-- Additive. A dealership can let VandLabs read its own public website (PRD 7.2, 9, 15). Nothing is read until the dealership's
-- owner has accepted the consent text, and every reading is recorded.
--   1. intelligence_site_consents: one row per dealership and website. Who accepted, when, and which consent text they saw.
--      Revoking sets revoked_at; reading stops at once. The row is kept as the record of what was agreed.
--   2. intelligence_site_listings: car listings found on that website. Each one is either ready (every detail read cleanly)
--      or held for review, with the reason. A listing that disappears from the website is marked gone. Nothing here is a stock
--      record: stock is changed only by the dealer, so no car is added, sold or deleted by reading a website.
--   3. intelligence_knowledge_sync may now say no_consent (reading is off until the owner accepts).

CREATE TABLE intelligence_site_consents (
  tenant_id uuid NOT NULL REFERENCES organizations(id),
  site_origin text NOT NULL,
  consented_by text NOT NULL,
  consented_at timestamptz NOT NULL DEFAULT now(),
  consent_version text NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (tenant_id, site_origin)
);

CREATE TABLE intelligence_site_listings (
  tenant_id uuid NOT NULL REFERENCES organizations(id),
  listing_url text NOT NULL,
  site_origin text NOT NULL,
  title text NOT NULL DEFAULT '',
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  state text NOT NULL CHECK (state IN ('ready', 'review', 'gone', 'added')),
  reasons text[] NOT NULL DEFAULT '{}',
  stock_id text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, listing_url)
);
CREATE INDEX intelligence_site_listings_state ON intelligence_site_listings (tenant_id, state);

ALTER TABLE intelligence_knowledge_sync DROP CONSTRAINT IF EXISTS intelligence_knowledge_sync_status_check;
ALTER TABLE intelligence_knowledge_sync ADD CONSTRAINT intelligence_knowledge_sync_status_check CHECK (status IN ('never', 'ok', 'failed', 'no_website', 'no_consent'));

ALTER TABLE intelligence_site_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE intelligence_site_consents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON intelligence_site_consents USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE intelligence_site_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE intelligence_site_listings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON intelligence_site_listings USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['vandlabs_app', 'vandlabs_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON intelligence_site_consents, intelligence_site_listings TO %I', r);
    END IF;
  END LOOP;
END $$;

COMMIT;
