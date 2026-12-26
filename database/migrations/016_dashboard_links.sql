-- A grant is issued by the owner for exactly one backend and destination.
-- The CFL master data set has no SaaS tenancy and must be selected explicitly.
CREATE TABLE IF NOT EXISTS callflow_dashboard_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 100),
  dashboard text NOT NULL CHECK (dashboard IN ('pt-workspace','external')),
  workspace_id uuid NOT NULL,
  tenant_id uuid REFERENCES callflow_companies(id) ON DELETE RESTRICT,
  legacy_cfl boolean NOT NULL DEFAULT false,
  timeline boolean NOT NULL DEFAULT false,
  key_hash text CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_preview_at timestamptz,
  CHECK (legacy_cfl = (tenant_id IS NULL)),
  CHECK ((dashboard='external') = (key_hash IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS callflow_dashboard_destination
 ON callflow_dashboard_links(dashboard, workspace_id) WHERE revoked_at IS NULL;
ALTER TABLE callflow_dashboard_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE callflow_dashboard_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS callflow_dashboard_owner ON callflow_dashboard_links;
CREATE POLICY callflow_dashboard_owner ON callflow_dashboard_links
 FOR ALL USING (callflow_is_owner_admin()) WITH CHECK (callflow_is_owner_admin());
