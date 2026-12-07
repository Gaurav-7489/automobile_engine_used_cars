BEGIN;

-- Additive. Two new ways for customers to reach a dealership (PRD 7.2, 10, 21):
--   1. AI phone calls. A dealership's voice agent is a 'phone' channel whose external_id is the agent's id at the voice
--      provider. Each call is logged as a conversation on the 'phone' channel and linked to the lead it created or updated.
--   2. A lead inbox for marketplace enquiry emails (OLX, CarDekho, CarWale, Quikr...). The 'email' channel's external_id is the
--      dealership's private inbox token (the local part of its inbox address). Every email received is recorded with what was
--      done with it, so nothing a marketplace sent is lost silently.

ALTER TABLE intelligence_ai_channels DROP CONSTRAINT IF EXISTS intelligence_ai_channels_channel_check;
ALTER TABLE intelligence_ai_channels ADD CONSTRAINT intelligence_ai_channels_channel_check CHECK (channel IN ('website', 'whatsapp', 'instagram', 'phone', 'email'));
ALTER TABLE intelligence_conversations DROP CONSTRAINT IF EXISTS intelligence_conversations_channel_check;
ALTER TABLE intelligence_conversations ADD CONSTRAINT intelligence_conversations_channel_check CHECK (channel IN ('website', 'whatsapp', 'instagram', 'phone'));

CREATE TABLE intelligence_inbound_emails (
  tenant_id uuid NOT NULL REFERENCES organizations(id),
  message_id text NOT NULL,                 -- the email's Message-ID, or a hash of it; a redelivery is recognised and ignored
  received_at timestamptz NOT NULL DEFAULT now(),
  from_address text NOT NULL DEFAULT '',
  subject text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT '',          -- the marketplace the email came from, as recognised
  outcome text NOT NULL CHECK (outcome IN ('lead', 'unparsed', 'ignored')),
  lead_id text,
  detail text NOT NULL DEFAULT '',          -- what was found, or why no lead was made
  excerpt text NOT NULL DEFAULT '',         -- the start of the email body, for the team to review an unparsed email
  PRIMARY KEY (tenant_id, message_id)
);
CREATE INDEX intelligence_inbound_emails_recent ON intelligence_inbound_emails (tenant_id, received_at DESC);
ALTER TABLE intelligence_inbound_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE intelligence_inbound_emails FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON intelligence_inbound_emails USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['vandlabs_app', 'vandlabs_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON intelligence_inbound_emails TO %I', r);
    END IF;
  END LOOP;
END $$;

COMMIT;
