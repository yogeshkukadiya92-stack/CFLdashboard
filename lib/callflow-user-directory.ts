import "server-only";
import type { PoolClient } from "pg";
import { requirePlatformPool } from "./platform/database.ts";

export type CallFlowDirectoryUser = {
  id: string;
  name: string;
  mobile: string | null;
  email: string | null;
  active: boolean;
  lastSeenAt: string | null;
};

function latest(...dates: (Date | string | null)[]) {
  let result = 0;
  const now = Date.now();
  for (const date of dates) {
    const value = date instanceof Date ? date.getTime() : Date.parse(date ?? "");
    if (value > result && value <= now) result = value;
  }
  return result ? new Date(result).toISOString() : null;
}

// The CRM can run independently from the central schema. Query only the fields
// needed here. Neither the full account objects nor call/backup payloads leave SQL.
export async function readLegacyCallFlowUsers(client: PoolClient): Promise<CallFlowDirectoryUser[]> {
  const { rows: [tables] } = await client.query(`SELECT
    to_regclass('public.app_state') AS crm,
    to_regclass('public.cfl_callflow_logins') AS logins,
    to_regclass('public.callflow_account_backup_records') AS backups`);
  if (!tables.crm) return [];

  const { rows } = await client.query(`
    WITH state AS MATERIALIZED (
      SELECT sales_team_users, integrations->'callflow' AS app FROM app_state WHERE id = 1
    ), accounts AS (
      SELECT DISTINCT ON (u->>'id') u->>'id' AS id, u->>'salesPersonId' AS person,
        trim(u->>'name') AS name, nullif(trim(u->>'mobile'), '') AS mobile,
        nullif(trim(u->>'email'), '') AS email, u->'active' = 'true'::jsonb AS active
      FROM state, jsonb_array_elements(sales_team_users) u
      WHERE nullif(trim(u->>'id'), '') IS NOT NULL
    ), history AS (
      SELECT CASE WHEN kind = 'devices' THEN item->>'userId' END AS id,
        CASE WHEN kind <> 'devices' THEN item->>'salespersonId' END AS person,
        CASE kind WHEN 'devices' THEN item->>'registeredAt'
                  WHEN 'locationCheckIns' THEN item->>'checkedInAt'
                  WHEN 'shiftEvents' THEN item->>'at' END AS seen
      FROM state, (VALUES ('devices'), ('shiftEvents'), ('locationCheckIns'),
                          ('callRecords'), ('callOutcomes')) AS kinds(kind),
        LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(app->kind) = 'array'
          THEN app->kind ELSE '[]'::jsonb END) item
    ), activity AS (
      SELECT id, max(seen) AS seen, null::timestamptz AS saved FROM history WHERE id IS NOT NULL GROUP BY id
      UNION ALL
      SELECT a.id, max(h.seen), null FROM history h
        JOIN (SELECT person, min(id) AS id FROM accounts WHERE person <> '' GROUP BY person HAVING count(*) = 1) a
          ON h.person = a.person GROUP BY a.id
      ${tables.logins ? "UNION ALL SELECT user_id, null, last_login_at FROM cfl_callflow_logins" : ""}
      ${tables.backups ? `UNION ALL SELECT user_id, null, max(saved_at) FROM callflow_account_backup_records
        WHERE account_scope = 'legacy' GROUP BY user_id` : ""}
    )
    SELECT a.id, a.name, a.mobile, a.email, a.active, b.seen, b.saved FROM accounts a
    JOIN (SELECT id, max(seen) AS seen, max(saved) AS saved FROM activity GROUP BY id) b USING (id)
  `);
  // Device, shift and check-in times are written by the server. Imported call
  // timestamps prove a sync happened, but cannot tell us when the app was used.
  return rows.map(({ id, name, mobile, email, active, seen, saved }) => ({
    id, name: name || "", mobile, email, active: active === true, lastSeenAt: latest(seen, saved),
  }));
}

async function readCentralCallFlowUsers(client: PoolClient): Promise<CallFlowDirectoryUser[]> {
  const { rows: [tables] } = await client.query(`SELECT
    to_regclass('public.callflow_users') AS users,
    to_regclass('public.callflow_account_backup_records') AS backups`);
  if (!tables.users) return [];
  const { rows } = await client.query(`
    WITH evidence AS (
      SELECT user_id, last_seen_at AS seen FROM callflow_user_sessions
      UNION ALL SELECT actor_user_id, created_at FROM callflow_audit_logs WHERE action = 'mobile.login'
      UNION ALL SELECT user_id, received_at FROM callflow_sync_receipts
      ${tables.backups ? `UNION ALL SELECT u.id, max(b.saved_at) FROM callflow_account_backup_records b
        JOIN callflow_users u ON u.id::text = b.user_id WHERE b.account_scope <> 'legacy' GROUP BY u.id` : ""}
    )
    SELECT u.id, u.display_name AS name, u.mobile_normalized AS mobile, u.email_normalized AS email,
      u.status = 'active' AND EXISTS (
        SELECT 1 FROM callflow_memberships m JOIN callflow_companies c ON c.id = m.tenant_id
        WHERE m.user_id = u.id AND m.status = 'active' AND c.status = 'active'
      ) AS active, e.seen
    FROM callflow_users u JOIN (
      SELECT user_id, max(seen) FILTER (WHERE seen <= now()) AS seen FROM evidence GROUP BY user_id
    ) e ON e.user_id = u.id WHERE u.status <> 'deleted'
  `);
  return rows.map(({ id, name, mobile, email, active, seen }) => ({
    id, name, mobile, email, active, lastSeenAt: latest(seen),
  }));
}

export async function readCallFlowUsers() {
  const client = await requirePlatformPool().connect();
  try {
    await client.query(`
      BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
      SET LOCAL callflow.owner_admin = 'true';
      SET LOCAL statement_timeout = '5s';
    `);
    const legacy = await readLegacyCallFlowUsers(client);
    const central = await readCentralCallFlowUsers(client);
    await client.query("COMMIT");
    const users = new Map([...legacy, ...central].map(user => [user.id, user]));
    return [...users.values()].sort((a, b) => a.id.localeCompare(b.id));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
