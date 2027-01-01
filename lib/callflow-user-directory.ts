import "server-only";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";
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

type Tables = { crm: boolean; users: boolean; logins: boolean; backups: boolean };
type DirectoryRow = Omit<CallFlowDirectoryUser, "lastSeenAt"> & {
  seen: Date | string | null;
  saved?: Date | null;
};

// pg returns one result per statement for simple queries, or a single result
// for a lone COMMIT. Only fixed server-side SQL goes into these batches.
async function batchRows<T extends QueryResultRow>(client: PoolClient, statements: string[]) {
  const result = await client.query<T>(statements.join(";\n"));
  const results: QueryResult<T>[] = Array.isArray(result) ? result : [result];
  return results.flatMap(part => part.rows);
}

// The CRM can run independently from the central schema. Query only the fields
// needed here. Neither the full account objects nor call/backup payloads leave SQL.
function legacyDirectorySql(tables: Tables) {
  return `
    WITH state AS MATERIALIZED (
      SELECT sales_team_users, integrations->'callflow' AS app FROM app_state WHERE id = 1
    ), accounts AS (
      SELECT DISTINCT ON (u->>'id') u->>'id' AS id, u->>'salesPersonId' AS person,
        trim(u->>'name') AS name, nullif(trim(u->>'mobile'), '') AS mobile,
        nullif(trim(u->>'email'), '') AS email, u->'active' = 'true'::jsonb AS active
      FROM state, jsonb_array_elements(CASE WHEN jsonb_typeof(sales_team_users) = 'array'
        THEN sales_team_users ELSE '[]'::jsonb END) u
      WHERE nullif(trim(u->>'id'), '') IS NOT NULL AND u->'callFlow' IS NULL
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
  `;
}

function centralDirectorySql(tables: Tables) {
  return `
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
  `;
}

export async function readCallFlowUsers() {
  const client = await requirePlatformPool().connect();
  try {
    const [tables] = await batchRows<Tables>(client, [
      "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
      "SET LOCAL callflow.owner_admin = 'true'",
      "SET LOCAL statement_timeout = '5s'",
      // These small result sets do not warrant compiling the joins on each refresh.
      "SET LOCAL jit = off",
      `SELECT to_regclass('public.app_state') IS NOT NULL AS crm,
              to_regclass('public.callflow_users') IS NOT NULL AS users,
              to_regclass('public.cfl_callflow_logins') IS NOT NULL AS logins,
              to_regclass('public.callflow_account_backup_records') IS NOT NULL AS backups`,
    ]);
    // Keep separate statements so each source retains its own timeout and
    // timestamp type. Commit in the same round trip as the reads.
    const statements: string[] = [];
    if (tables.crm) statements.push(legacyDirectorySql(tables));
    if (tables.users) statements.push(centralDirectorySql(tables));
    statements.push("COMMIT");
    const rows = await batchRows<DirectoryRow>(client, statements);
    const users = new Map<string, CallFlowDirectoryUser>();
    for (const { id, name, mobile, email, active, seen, saved } of rows) {
      // Imported call timestamps prove a sync happened, but only server times
      // from the directory queries can establish when the app was used.
      users.set(id, { id, name: name || "", mobile, email, active: active === true,
        lastSeenAt: latest(seen, saved ?? null) });
    }
    return [...users.values()].sort((a, b) => a.id.localeCompare(b.id));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
