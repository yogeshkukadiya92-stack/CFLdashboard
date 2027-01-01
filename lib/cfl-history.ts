import "server-only";
import { requirePlatformPool } from "./platform/database.ts";
import { historyScope } from "./cfl-roster.ts";
import type { HistoryBinding } from "./cfl-replay.ts";
import type { CallFlowIdentity } from "./callflow-auth.ts";
import type { Lead, SalesTeamUser } from "./types.ts";
import { callFlowMobile } from "./callflow-mobile.ts";
import { readCallFlowUsers } from "./callflow-user-directory.ts";

export async function historyLinks() {
  const db = requirePlatformPool();
  if (
    !(
      await db.query(
        "SELECT to_regclass('public.cfl_history_links') AS present",
      )
    ).rows[0].present
  )
    return [];
  return (
    await db.query<HistoryBinding & { scope: string; firstPull: Date | null }>(
      `SELECT user_id AS "userId",scope,profile,tag,test,epoch::float8,first_pull AS "firstPull" FROM cfl_history_links`,
    )
  ).rows;
}

export async function readBinding(identity: CallFlowIdentity) {
  const profile = identity.sessionId ? null : identity.salesPersonId;
  const plan = historyScope(identity.userId, profile);
  if (!plan) return;
  const row = (await historyLinks()).find((r) => r.userId === identity.userId);
  if (!row) return;
  if (
    row.scope !== (identity.tenantId || "legacy") ||
    row.profile !== profile ||
    row.test !== (plan === "test") ||
    row.tag !== (plan === "LP" ? "LP" : "BJS")
  )
    throw Error("Login scope changed");
  return row;
}

export async function connectHistory() {
  const users = await readCallFlowUsers();
  const db = requirePlatformPool();
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL callflow.owner_admin='true'");
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query(`CREATE TABLE IF NOT EXISTS cfl_history_links (
 user_id text PRIMARY KEY, scope text NOT NULL, profile text UNIQUE, tag text NOT NULL CHECK(tag IN ('LP','BJS')),
 first_pull timestamptz, test boolean NOT NULL, epoch bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
 )`);
    const {
      rows: [state],
    } = await client.query(
      "SELECT sales_team_users,sales_people,leads FROM app_state WHERE id=1 FOR UPDATE",
    );
    const accounts: SalesTeamUser[] = state.sales_team_users;
    const people: {
      id: string;
      name: string;
      mobile: string;
      tag?: string;
      tags?: string[];
    }[] = state.sales_people;
    const leads: Lead[] = state.leads;
    const existing = await client.query(
      "SELECT count(*)::int n FROM cfl_history_links",
    );
    if (existing.rows[0].n) throw Error("Already linked");
    const epoch = Date.now();
    let count = 0;
    for (const u of users) {
      const matches = accounts.filter((a) => a.id === u.id);
      const a = matches[0];
      const plan = historyScope(u.id, a?.salesPersonId);
      if (!plan) continue;
      if (!u.active || matches.length > 1)
        throw Error("Account status changed");
      let scope = "legacy";
      const tag = plan === "LP" ? "LP" : "BJS";
      if (a) {
        const profiles = people.filter((p) => p.id === a.salesPersonId);
        if (
          !a.active ||
          a.callFlow ||
          profiles.length !== 1 ||
          accounts.filter(
            (x) => x.active && x.salesPersonId === a.salesPersonId,
          ).length !== 1
        )
          throw Error("Ambiguous profile");
        const p = profiles[0];
        if (plan === "test" && !p.tag?.trim() && !p.tags?.length) {
          p.tag = tag;
          p.tags = [tag];
        }
        if (plan !== "test") {
          const phone = callFlowMobile(p.mobile);
          if (
            !phone ||
            phone !== callFlowMobile(a.mobile) ||
            phone !== callFlowMobile(u.mobile) ||
            p.name.trim() !== u.name.trim()
          )
            throw Error("Changed salesperson");
          if (!p.tag?.trim() && !p.tags?.length) {
            p.tag = tag;
            p.tags = [tag];
          }
          if (
            p.name &&
            people.filter((other) => other.name === p.name).length === 1
          ) {
            for (const l of leads)
              if (!l.assignedSalesPersonId && l.assignedTo === p.name)
                l.assignedSalesPersonId = p.id;
          }
        }
      } else {
        if (plan !== "test") throw Error("Missing profile");
        const memberships = await client.query(
          "SELECT tenant_id FROM callflow_memberships WHERE user_id=$1 AND role='salesperson' AND status='active' FOR SHARE",
          [u.id],
        );
        if (memberships.rowCount !== 1) throw Error("Ambiguous test workspace");
        scope = memberships.rows[0].tenant_id;
      }
      await client.query(
        "INSERT INTO cfl_history_links(user_id,scope,profile,tag,test,epoch) VALUES($1,$2,$3,$4,$5,$6) ",
        [u.id, scope, a?.salesPersonId ?? null, tag, plan === "test", epoch],
      );
      count++;
    }
    if (count !== 12) throw Error("Roster changed");
    await client.query(
      "UPDATE app_state SET sales_people=$1::jsonb, leads=$2::jsonb,updated_at=now() WHERE id=1",
      [JSON.stringify(people), JSON.stringify(leads)],
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function notePull(
  row: HistoryBinding & { firstPull: Date | null },
) {
  if (!row.firstPull)
    await requirePlatformPool().query(
      "UPDATE cfl_history_links SET first_pull=now() WHERE user_id=$1 AND first_pull IS NULL",
      [row.userId],
    );
}
