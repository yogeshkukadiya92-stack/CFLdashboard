-- Pending credentials must never be usable for tenant queries, sessions or sync.
-- Approval moves the hash to callflow_users. Rejection discards it.
CREATE TABLE IF NOT EXISTS callflow_team_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (length(trim(display_name)) BETWEEN 2 AND 80),
  phone text NOT NULL UNIQUE CHECK (phone ~ '^[6-9][0-9]{9}$'),
  password_hash text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  rejected_at timestamptz,
  CHECK ((status = 'pending' AND password_hash IS NOT NULL AND rejected_at IS NULL)
      OR (status = 'rejected' AND password_hash IS NULL AND rejected_at IS NOT NULL))
);
ALTER TABLE callflow_team_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE callflow_team_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS callflow_team_requests_admin ON callflow_team_requests;
CREATE POLICY callflow_team_requests_admin ON callflow_team_requests
  FOR ALL USING (callflow_is_owner_admin()) WITH CHECK (callflow_is_owner_admin());
