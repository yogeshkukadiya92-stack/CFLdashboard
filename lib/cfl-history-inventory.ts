import { demoLead, historyScope } from "./cfl-roster.ts";
import "server-only";
import { readCallFlowUsers } from "./callflow-user-directory.ts";
import { requirePlatformPool } from "./platform/database.ts";
import { callFlowMobile } from "./callflow-mobile.ts";
import type { SalesTeamUser, Lead } from "./types.ts";
import { dashboardAssignee } from "./callflow-linked-sync.ts";
import { ownsAttendanceLead } from "./callflow-attendance.ts";

type Profile = { name: string; id: string; mobile: string };
type Call = { salespersonId: string; leadId?: string; id: string };
export async function historyInventory() {
  const users = await readCallFlowUsers();
  const db = requirePlatformPool();
  const {
    rows: [state],
  } =
    await db.query(`SELECT sales_team_users,sales_people,leads,integrations#>'{callflow,callRecords}' AS calls,
 to_regclass('public.cfl_imported_calls') IS NOT NULL AS imported,
 to_regclass('public.callflow_account_backup_records') IS NOT NULL AS backup,
 to_regclass('public.callflow_users') IS NOT NULL AS central
 FROM app_state WHERE id=1`);
  const accounts: SalesTeamUser[] = state.sales_team_users;
  const profiles: Profile[] = state.sales_people;
  const calls: Call[] = [...(state.calls ?? [])];
  if (state.imported)
    for (const r of (
      await db.query(
        "select payload->>'id' id,salesperson_id owner,payload->>'leadId' lead from cfl_imported_calls",
      )
    ).rows)
      calls.push({ id: r.id, salespersonId: r.owner, leadId: r.lead });
  const backups = state.backup
    ? (
        await db.query(
          "SELECT user_id,table_name,count(*) n FROM callflow_account_backup_records WHERE table_name IN ('calls','leads','follow_ups') GROUP BY user_id,table_name",
        )
      ).rows
    : [];
  const client = await db.connect();
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SET LOCAL callflow.owner_admin='true'");
    const central = state.central
      ? (
          await client.query(`SELECT m.user_id,m.tenant_id,m.role,
 (SELECT count(*) FROM callflow_leads l WHERE l.assigned_membership_id=m.id AND l.deleted_at IS NULL) leads,
 (SELECT count(*) FROM callflow_call_events e WHERE e.salesperson_membership_id=m.id) calls,
 (SELECT count(*) FROM callflow_follow_ups f JOIN callflow_leads l ON l.id=f.lead_id WHERE l.assigned_membership_id=m.id) tasks
 FROM callflow_memberships m WHERE m.status='active'`)
        ).rows
      : [];
    return users.map((u) => {
      const matches = accounts.filter(
        (a) => a.active && (a.callFlow?.userId ?? a.id) === u.id,
      );
      const a = matches.length === 1 ? matches[0] : undefined;
      const person = profiles.filter((p) => p.id === a?.salesPersonId && p.id);
      const verified =
        !!a &&
        person.length === 1 &&
        !!callFlowMobile(u.mobile ?? "") &&
        callFlowMobile(person[0].mobile) === callFlowMobile(u.mobile ?? "") &&
        accounts.filter((x) => x.active && x.salesPersonId === a.salesPersonId)
          .length === 1;
      const name = a ? dashboardAssignee(profiles, a) : "";
      const leads: Lead[] = a
        ? (state.leads as Lead[]).filter((l) =>
            ownsAttendanceLead(l, a.salesPersonId, name),
          )
        : [];
      const demo = a && historyScope(u.id, a.salesPersonId) === "test";
      const eligible = demo
        ? leads.filter((l) =>
            demoLead(l.id, a.salesPersonId, l.assignedSalesPersonId),
          )
        : leads;
      const ids = new Set(eligible.map((l) => l.id));
      const history = a
        ? calls.filter((c) => c.salespersonId === a.salesPersonId)
        : [];
      const teams = central.filter((t) => t.user_id === u.id);
      return {
        name: u.name,
        id: u.id,
        active: u.active,
        profile: a?.salesPersonId,
        verified,
        linked: !!a?.callFlow,
        leads: leads.length,
        eligible:
          a && historyScope(u.id, a.salesPersonId) === "test"
            ? leads.filter((l) =>
                demoLead(l.id, a.salesPersonId, l.assignedSalesPersonId),
              ).length
            : verified
              ? leads.length
              : 0,
        byName: leads.filter((l) => !l.assignedSalesPersonId).length,
        tasks: eligible.reduce((n, l) => n + (l.followUps?.length ?? 0), 0),
        calls: history.filter((c) => c.leadId && ids.has(c.leadId)).length,
        standalone: demo ? 0 : history.filter((c) => !c.leadId).length,
        unmatched: history.filter((c) => c.leadId && !ids.has(c.leadId)).length,
        teams: teams
          .map((t) => [t.role, t.calls, t.leads, t.tasks].join("/"))
          .join(", "),
        backup: backups
          .filter((r) => r.user_id === u.id)
          .map((r) => r.table_name + "=" + r.n)
          .join(", "),
      };
    });
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}
