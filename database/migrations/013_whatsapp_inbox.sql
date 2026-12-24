-- Separate from legacy CFL registration notifications. A disconnected number
-- retains its history and tenant reservation, never its credentials.
CREATE TABLE callflow_wa_numbers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES callflow_companies(id) ON DELETE CASCADE,
  phone_id text NOT NULL UNIQUE CHECK (phone_id ~ '^[1-9][0-9]{4,23}$'),
  waba_id text NOT NULL CHECK (waba_id ~ '^[1-9][0-9]{4,23}$'),
  display_phone text NOT NULL,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  active boolean NOT NULL DEFAULT true,
  connected_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX callflow_wa_lines ON callflow_wa_numbers (tenant_id,label);
CREATE TABLE callflow_wa_credentials (
  tenant_id uuid NOT NULL,
  number_id uuid PRIMARY KEY,
  ciphertext text NOT NULL,
  FOREIGN KEY (tenant_id,number_id) REFERENCES callflow_wa_numbers(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE callflow_wa_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  number_id uuid NOT NULL,
  customer text NOT NULL CHECK (customer ~ '^[1-9][0-9]{5,14}$'),
  name text NOT NULL DEFAULT '',
  inbound_at timestamptz(3) NOT NULL,
  last_at timestamptz(3) NOT NULL,
  stopped boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id,number_id,customer),
  UNIQUE (tenant_id,number_id,id),
  FOREIGN KEY (tenant_id,number_id) REFERENCES callflow_wa_numbers(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX callflow_wa_all ON callflow_wa_threads (tenant_id,last_at DESC,id DESC);
CREATE INDEX callflow_wa_by_line ON callflow_wa_threads (tenant_id,number_id,last_at DESC,id DESC);
CREATE INDEX callflow_wa_stops ON callflow_wa_threads (tenant_id,customer) WHERE stopped;

CREATE TABLE callflow_wa_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL,
  number_id uuid NOT NULL,
  thread_id uuid NOT NULL,
  direction text NOT NULL CHECK (direction IN ('in','out')),
  provider_id text,
  request_id uuid,
  author_id uuid,
  body text NOT NULL,
  sent_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL CHECK (status IN ('received','sending','unknown','accepted','sent','delivered','read','failed')),
  UNIQUE (tenant_id,number_id,provider_id),
  UNIQUE (tenant_id,request_id),
  CHECK ((direction='in' AND provider_id IS NOT NULL AND request_id IS NULL AND author_id IS NULL AND status='received')
      OR (direction='out' AND request_id IS NOT NULL AND author_id IS NOT NULL AND status<>'received')),
  FOREIGN KEY (tenant_id,number_id,thread_id) REFERENCES callflow_wa_threads(tenant_id,number_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,author_id) REFERENCES callflow_memberships(tenant_id,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX callflow_wa_history ON callflow_wa_messages (tenant_id,thread_id,sent_at DESC,id DESC);
CREATE INDEX callflow_wa_replies ON callflow_wa_messages (tenant_id,thread_id,sent_at DESC)
 WHERE direction='out' AND status IN ('accepted','sent','delivered','read');
CREATE INDEX callflow_wa_limit ON callflow_wa_messages (tenant_id,number_id,sent_at) WHERE direction='out';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['callflow_wa_numbers','callflow_wa_credentials','callflow_wa_threads','callflow_wa_messages']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY tenant_only ON %I FOR ALL USING (tenant_id=callflow_current_tenant_id()) WITH CHECK (tenant_id=callflow_current_tenant_id())',t);
  END LOOP;
END $$;

-- Only signed webhook handlers set these transaction-local selectors. Never
-- expose credentials or conversation rows to the cross-tenant routing lookup.
CREATE POLICY signed_route ON callflow_wa_numbers FOR SELECT USING (
  callflow_current_tenant_id() IS NULL AND active AND
  phone_id=current_setting('callflow.wa_phone',true) AND waba_id=current_setting('callflow.wa_account',true)
);

CREATE INDEX callflow_wa_period ON callflow_wa_messages (tenant_id,sent_at)
  INCLUDE (number_id,thread_id,direction,status);
