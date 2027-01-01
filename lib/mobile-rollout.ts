// Temporary release verification, invoked once on the first worker only.
// No HTTP trigger or user input. All writes use one rollback-only transaction
// with an empty session-local schema and no public relations on the search path.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { Pool } from "pg";
import { getDbPool, rolloutDatabase } from "./db.ts";
import { checkSalesMobile, saveSalesPerson } from "./sales-provisioning.ts";
import { changeTeamAccess, TeamAccessError } from "./team-access.ts";
import { POST as signup } from "../app/api/callflow/signup/route";
import { POST as login } from "../app/api/callflow/auth/login/route";
import { POST as webLogin } from "../app/api/sales-auth/login/route";
import { PATCH as assign } from "../app/api/admin/registration-sales-assignment/route";
import { GET as sync } from "../app/api/callflow/sync/changes/route";

const tables = [
  "app_state", "cfl_registration_records", "callflow_users", "callflow_companies", "callflow_memberships",
  "callflow_user_sessions", "callflow_team_requests", "callflow_company_login_limits", "callflow_seats",
  "callflow_company_settings", "callflow_billing_profiles", "callflow_workflow_settings", "callflow_audit_logs",
  "callflow_owner_audit_logs", "callflow_lead_stages", "callflow_dispositions", "callflow_leads",
  "callflow_call_events", "callflow_lead_notes", "callflow_follow_ups", "callflow_sync_tombstones",
  "callflow_assignment_changes",
];

export async function verifyMobileRollout() {
  const client = await getDbPool()!.connect();
  let stage = "schema";
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL search_path = pg_temp, pg_catalog; SET LOCAL lock_timeout = '1s'; SET LOCAL statement_timeout = '4s'");
    await client.query(tables.map(table => `CREATE TEMP TABLE ${table}
      (LIKE public.${table} INCLUDING DEFAULTS INCLUDING IDENTITY INCLUDING CONSTRAINTS INCLUDING INDEXES) ON COMMIT DROP`).join(";"));
    // Identity columns get private sequences. Reject shared serial defaults before inserting.
    assert.equal((await client.query(`SELECT 1 FROM pg_attrdef d JOIN pg_class c ON c.oid=d.adrelid
      WHERE c.relnamespace=pg_my_temp_schema() AND pg_get_expr(d.adbin,d.adrelid) ILIKE '%nextval(%'`)).rowCount, 0);
    await client.query(`CREATE TEMP TABLE cfl_form_analytics (form_id text PRIMARY KEY, payload jsonb) ON COMMIT DROP;
      CREATE TEMP TABLE cfl_imported_calls (payload jsonb, salesperson_id text, imported_at timestamptz) ON COMMIT DROP;
      INSERT INTO pg_temp.app_state(id) VALUES(1)`);
    assert.equal((await client.query("SELECT 'app_state'::regclass = 'pg_temp.app_state'::regclass AS isolated")).rows[0].isolated, true);
    // Application transactions are nested savepoints. Never commit the outer transaction.
    const query = (sql: string, args?: unknown[]) => {
      if (sql === "BEGIN") return client.query("SAVEPOINT operation");
      if (sql === "COMMIT") return client.query("RELEASE SAVEPOINT operation");
      if (sql === "ROLLBACK") return client.query("ROLLBACK TO SAVEPOINT operation; RELEASE SAVEPOINT operation");
      assert.doesNotMatch(sql.replaceAll(/to_regclass\('public\.\w+'\)/gi, ""), /\b(?:commit|end transaction|public\s*\.)/i);
      return client.query(sql, args);
    };
    const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
    await rolloutDatabase.run(db, async () => {
      assert.equal(getDbPool(), db);
      const password = randomUUID();
      const owner = "rollout@example.invalid";
      const request = (body: object) => new NextRequest("https://dashboard.coachforlife.in/", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      const person = (mobile: string) => ({ id: randomUUID(), mobile, name: "Test Salesperson",
        email: randomUUID() + "@example.invalid", acceptingLeads: false });
      const before = person("9876543218"), pending = person("9876543217");
      const signIn = async (identity: string) => {
        const res = await login(request({ identity, password, installId: randomUUID() }));
        assert.equal(res.status, 200);
        const session = await res.json();
        assert.ok(session.accountId && session.accessToken);
        return session;
      };
      const pull = async (accessToken: string, cursor = "") => {
        const res = await sync(new NextRequest("https://dashboard.coachforlife.in/?cursor=" + encodeURIComponent(cursor), {
          headers: { authorization: "Bearer " + accessToken },
        }));
        assert.equal(res.status, 200);
        return res.json();
      };
      stage = "existing";
      const companyId = (await changeTeamAccess({ action: "createCompany", name: "Temporary rollout team" }, owner)).id;
      const member = await changeTeamAccess({ action: "createUser", role: "salesperson", companyId,
        phone: "+91 " + before.mobile, name: "Existing CallFlow user", password }, owner);
      const session = await signIn(before.mobile);
      const initial = await pull(session.accessToken);
      assert.equal(initial.leads.length, 0);
      stage = "link";
      const match = await checkSalesMobile("91" + before.mobile);
      assert.equal(match.status, "existing");
      assert.equal(match.confirmationId, member.id);
      await saveSalesPerson({ salesPerson: before, confirmationId: member.id });
      assert.equal((await webLogin(request({ mobile: "+91 " + before.mobile, password }))).status, 200);
      await assert.rejects(saveSalesPerson({ salesPerson: person("+91 " + before.mobile), password }),
        (error: unknown) => error instanceof TeamAccessError && error.status === 409);
      stage = "signup";
      assert.equal((await signup(request({ phone: "+91 " + pending.mobile, name: "Signup test", password }))).status, 202);
      const review = await checkSalesMobile(pending.mobile);
      assert.equal(review.status, "pending");
      await saveSalesPerson({ salesPerson: pending, confirmationId: review.confirmationId });
      const other = await signIn("91" + pending.mobile);
      assert.notEqual(other.accountId, session.accountId);
      stage = "new";
      const fresh = person("9876543216");
      assert.equal((await checkSalesMobile(fresh.mobile)).status, "new");
      await saveSalesPerson({ salesPerson: fresh, password });
      const created = await signIn("+91 " + fresh.mobile);
      assert.equal(new Set([created.accountId, other.accountId, session.accountId]).size, 3);
      assert.equal((await query("SELECT count(*)::int AS n FROM callflow_users")).rows[0].n, 3);
      stage = "assignment";
      const workshopId = randomUUID();
      const addLead = async (mobile: string, salesPersonId: string) => {
        const id = randomUUID();
        const payload = { id, workshopId, fullName: "Test lead", mobile, createdAt: new Date().toISOString(), source: "manual" };
        await query(`INSERT INTO cfl_registration_records(external_id, workshop_id, mobile_normalized, created_at, payload)
          VALUES ($1,$2,$3,now(),$4)`, [id, workshopId, mobile, JSON.stringify(payload)]);
        const response = await assign(request({ workshopId, salesPersonId, registrationIds: [id] }));
        assert.equal(response.status, 200);
        assert.equal((await response.json()).assigned, 1);
        const lead = (await query("SELECT payload FROM cfl_registration_records WHERE external_id=$1", [id])).rows[0].payload;
        assert.equal(lead.crmSalesPersonId, salesPersonId);
        assert.ok(lead.crmLeadId);
        return lead.crmLeadId;
      };
      const a = await addLead("+12025550101", before.id);
      const b = await addLead("+12025550102", pending.id);
      const c = await addLead("+12025550103", fresh.id);
      assert.equal(new Set([a, b, c]).size, 3);
      stage = "sync";
      const first = await pull(session.accessToken, initial.nextCursor);
      const second = await pull(other.accessToken);
      assert.equal(first.leads.length, 1);
      assert.equal(first.leads[0].id, a);
      assert.equal(first.leads[0].assignedUserId, session.accountId);
      assert.equal(second.leads.length, 1);
      assert.equal(second.leads[0].id, b);
      assert.equal(second.leads[0].assignedUserId, other.accountId);
      const third = await pull(created.accessToken);
      assert.equal(third.leads.length, 1);
      assert.equal(third.leads[0].id, c);
      assert.equal(third.leads[0].assignedUserId, created.accountId);
      assert.equal((await pull(session.accessToken, first.nextCursor)).leads.length, 0);
    });
    return "passed";
  } catch (error) {
    if (process.env.NODE_ENV !== "production") console.error(error);
    return "failed-" + stage;
  } finally {
    try { await client.query("ROLLBACK"); } finally { client.release(true); }
  }
}
