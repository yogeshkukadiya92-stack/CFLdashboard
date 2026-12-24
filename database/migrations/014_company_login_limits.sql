-- Shared by every web worker. Contains hashes of identifiers, never credentials.
CREATE TABLE callflow_company_login_limits (
  bucket text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0)
);
CREATE INDEX callflow_company_login_expiry ON callflow_company_login_limits(window_start);
