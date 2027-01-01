import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import { callFlowMobile } from "../lib/callflow-mobile.ts";
import { normalizeLead } from "../lib/lead-utils.ts";

const hooks = registerHooks({
  resolve(name, ctx, next) {
    if (name === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    if (name.startsWith("@/lib/")) return { url: new URL("../" + name.slice(2) + ".ts", import.meta.url).href, shortCircuit: true };
    return next(name === "next/server" ? "next/server.js" : name, ctx);
  },
});
const { NextRequest } = await import("next/server");
const { createAuthToken, AUTH_COOKIE_NAME, getAdminEmail } = await import("../lib/auth.ts");
const sales = await import("../app/api/admin/sales-people/route.ts");
const { POST: signup } = await import("../app/api/callflow/signup/route.ts");
const { POST: login } = await import("../app/api/callflow/auth/login/route.ts");
const { POST: web } = await import("../app/api/sales-auth/login/route.ts");
const { GET: state } = await import("../app/api/state/route.ts");
const { GET: attendance } = await import("../app/api/callflow/workshop-attendance/route.ts");
const availability = await import("../app/api/callflow/availability/route.ts");
const { GET: changes } = await import("../app/api/callflow/sync/changes/route.ts");
const { POST: batch } = await import("../app/api/callflow/sync/batch/route.ts");
const { changeTeamAccess, readTeamAccess, teamTransaction } = await import("../lib/team-access.ts");
const { ensurePersistenceTable, getDbPool } = await import("../lib/db.ts");
const { readCallFlowToken } = await import("../lib/callflow-auth.ts");
const { findSalesLogin } = await import("../lib/sales-login.ts");
hooks.deregister();

const origin = "https://dashboard.test";
const request = (body?: unknown, cookie = "", token = "", path = "/") => new NextRequest(origin + path, {
  method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
  headers: { cookie, origin, "content-type": "application/json", authorization: "Bearer " + token },
});

test("CallFlow mobile keys reject unrelated numbers and ambiguous logins", () => {
  for (const input of ["9876543210", "09876543210", "+91 (98765) 43210", "9198765-43210"])
    assert.equal(callFlowMobile(input), "9876543210");
  for (const input of ["9876543210@example.org", "+44 9876543210", "12345", "1234567890", {}, null])
    assert.equal(callFlowMobile(input), null);
  const user = { mobile: "+91 98765 43210", email: "sales@test.invalid" } as Parameters<typeof findSalesLogin>[0][number];
  assert.equal(findSalesLogin([user], "9876543210"), user);
  assert.equal(findSalesLogin([user], "9876543210@test.invalid"), undefined);
  assert.equal(findSalesLogin([user, user], "9876543210"), undefined);
});

test("only the owner on the dashboard origin can check or link an account", async () => {
  const body = { action: "checkMobile", mobile: "9876543210" };
  assert.equal((await sales.POST(request(body))).status, 401);
  const foreign = request(body, AUTH_COOKIE_NAME + "=" + await createAuthToken(getAdminEmail()));
  foreign.headers.set("origin", "https://different.test");
  assert.equal((await sales.POST(foreign)).status, 403);
});

// Dedicated empty local database only. Apply the CallFlow platform migrations first.
const db = process.env.SALES_LINK_TEST_DATABASE_URL;
test("one mobile login serves the owner directory, dashboard and CallFlow sync", { skip: !db }, async t => {
  const target = new URL(db!);
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname) && target.pathname === "/cfl_link_test" && !target.search);
  Object.assign(process.env, { DATABASE_URL: db, CALLFLOW_AUTH_PROVIDER: "local", CALLFLOW_COMPANY_ORIGIN: origin });
  const pool = getDbPool()!;
  await ensurePersistenceTable();
  const empty = await pool.query(`SELECT sales_team_users, sales_people, leads, integrations,
    (SELECT count(*)::int FROM callflow_users) AS users, (SELECT count(*)::int FROM callflow_companies) AS teams
    FROM app_state WHERE id=1`);
  assert.deepEqual(empty.rows[0], { sales_team_users: [], sales_people: [], leads: [], integrations: {}, users: 0, teams: 0 });
  const owner = getAdminEmail();
  const cookie = AUTH_COOKIE_NAME + "=" + await createAuthToken(owner);
  const post = (body: object) => sales.POST(request(body, cookie));
  const lookup = async (mobile: string, salesPersonId?: string) => {
    const result = await post({ action: "checkMobile", mobile, salesPersonId });
    assert.equal(result.status, 200);
    const detail = await result.json();
    assert.doesNotMatch(JSON.stringify(detail), /password|hash|tenantId|userId/i);
    return detail.callFlow;
  };
  const password = randomUUID();
  const installId = randomUUID();
  const signIn = (identity: string, pass: string = password) => login(request({ identity, password: pass, installId }));
  const pull = async (token: string, cursor = "") => {
    const response = await changes(request(undefined, "", token, "/?cursor=" + cursor));
    assert.equal(response.status, 200);
    return response.json();
  };
  const person = { id: randomUUID(), name: "Dashboard Rep", mobile: "9876543210", email: "rep@example.org" };
  const pending = { ...person, id: randomUUID(), mobile: "9876543211", email: "pending@example.org" };
  const prior = { ...person, id: randomUUID(), mobile: "9876543212", email: "prior@example.org" };
  const managerPhone = "9876543213";
  t.after(async () => {
    await teamTransaction(async client => {
      await client.query("UPDATE app_state SET sales_people='[]',sales_team_users='[]',leads='[]',integrations='{}' WHERE id=1");
      await client.query("DELETE FROM callflow_owner_audit_logs WHERE owner_email=$1", [owner]);
      await client.query("DELETE FROM callflow_team_requests WHERE phone=$1", [pending.mobile]);
      await client.query("DELETE FROM callflow_companies WHERE slug='cfl-dashboard' OR name='Test Sales Team'");
      await client.query("DELETE FROM callflow_users WHERE mobile_normalized=ANY($1)", [[person.mobile, pending.mobile, prior.mobile, "0" + prior.mobile, managerPhone]]);
    });
  });

  t.after(async () => { await pool.end(); });
  assert.equal((await lookup(person.mobile)).status, "new");
  assert.equal((await post({ salesPerson: person })).status, 400);
  const results = await Promise.all([person, { ...person, id: randomUUID(), mobile: "+91 " + person.mobile }].map(
    salesPerson => post({ salesPerson, password })));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const saved = await results.find(r => r.ok)!.json();
  person.id = saved.user.salesPersonId;
  assert.doesNotMatch(JSON.stringify(saved), /passwordHash|scrypt:|membershipId/);
  assert.equal((await lookup(person.mobile, person.id)).status, "linked");
  assert.equal((await post({ salesPerson: { ...person, mobile: "9876543299" }, password })).status, 409);
  assert.equal((await signIn("+91 " + person.mobile)).status, 200);
  assert.equal((await web(request({ identifier: person.email, password }))).status, 200);
  assert.equal((await readTeamAccess()).users.filter(u => u.phone === person.mobile).length, 1);

  assert.equal((await signup(request({ phone: "+91 " + pending.mobile, name: "Signup Rep", password }))).status, 202);
  const review = await lookup(pending.mobile);
  assert.equal(review.status, "pending");
  assert.equal((await post({ salesPerson: pending, password })).status, 409);
  assert.equal((await post({ salesPerson: pending, confirmationId: randomUUID() })).status, 409);
  assert.equal((await signIn(pending.mobile)).status, 403);
  const replacement = randomUUID();
  assert.equal((await post({ salesPerson: pending, confirmationId: review.confirmationId, password: replacement })).status, 200);
  assert.equal((await signIn(pending.mobile, replacement)).status, 401);
  const approved = await signIn(pending.mobile);
  assert.equal(approved.status, 200);
  const approvedToken = (await approved.json()).accessToken;
  assert.equal((await availability.POST(request({ acceptingLeads: false, latitude: 23, longitude: 72 }, "", approvedToken))).status, 200);
  assert.equal((await (await availability.GET(request(undefined, "", approvedToken))).json()).acceptingLeads, false);
  assert.equal((await readTeamAccess()).users.filter(u => u.phone === pending.mobile).length, 1);

  const companyId = (await changeTeamAccess({ action: "createCompany", name: "Test Sales Team" }, owner)).id;
  const { id: membership } = await changeTeamAccess({
    action: "createUser", role: "salesperson", companyId, phone: prior.mobile, name: "Prior Name", password,
  }, owner);
  await changeTeamAccess({
    action: "createUser", role: "company_manager", companyId, phone: managerPhone, name: "Manager", password,
  }, owner);
  assert.equal((await post({ action: "checkMobile", mobile: managerPhone })).status, 409);
  // Old imports sometimes used the national trunk prefix.
  await pool.query("UPDATE callflow_users SET mobile_normalized='0'||mobile_normalized WHERE mobile_normalized=$1", [prior.mobile]);
  const session = await (await signIn(prior.mobile)).json();
  assert.equal(readCallFlowToken(session.accessToken, "access")?.tenantId, companyId);
  const initial = await pull(session.accessToken);
  const existing = await lookup("91" + prior.mobile);
  assert.equal(existing.status, "existing");
  assert.equal(existing.confirmationId, membership);
  assert.equal((await post({ salesPerson: prior, confirmationId: membership, password: replacement })).status, 200);
  assert.equal((await web(request({ identifier: prior.mobile, password: replacement }))).status, 401);
  const browser = await web(request({ identifier: prior.mobile, password }));
  assert.equal(browser.status, 200);
  assert.equal((await readTeamAccess()).users.filter(u => callFlowMobile(u.phone) === prior.mobile).length, 1);
  const own = normalizeLead({ id: "dashboard-lead", assignedSalesPersonId: prior.id, assignedTo: prior.name,
    createdAt: "2025-01-01T00:00:00Z", name: "First", mobile: "9999999990" });
  const other = { ...own, id: "other-lead", assignedSalesPersonId: pending.id, mobile: "9999999991" };
  await pool.query("UPDATE app_state SET leads=$1 WHERE id=1", [JSON.stringify([own, other])]);
  const teamLead = await teamTransaction(async client => (await client.query(
    "INSERT INTO callflow_leads(tenant_id, assigned_membership_id, name) VALUES($1,$2,'Team lead') RETURNING id",
    [companyId, membership])).rows[0].id);
  const snapshot = await pull(session.accessToken, initial.nextCursor);
  assert.deepEqual(snapshot.leads.map((lead: { id: string }) => lead.id), [teamLead, own.id]);
  assert.equal(snapshot.leads[1].assignedUserId, session.accountId);
  assert.deepEqual((await pull(approvedToken)).leads.map((lead: { id: string }) => lead.id), [other.id]);
  const workshop = await attendance(request(undefined, "", approvedToken));
  assert.equal(workshop.status, 200);
  assert.deepEqual((await workshop.json()).leads.map((lead: { id: string }) => lead.id), [other.id]);
  assert.equal((await pull(session.accessToken, snapshot.nextCursor)).leads.length, 0);
  const browserCookie = browser.cookies.getAll().map(c => c.name + "=" + c.value).join("; ");
  const dashboard = await state(request(undefined, browserCookie, "", "/?scope=crm-today"));
  assert.deepEqual((await dashboard.json()).leads.map((lead: { id: string }) => lead.id), [own.id]);
  const events = [own, other].map(lead => ({
    entityType: "NOTE", operation: "CREATE", entityId: randomUUID(), eventUuid: randomUUID(),
    payload: { leadId: lead.id, body: "Follow up" },
  }));
  assert.equal((await batch(request({ deviceId: "wrong", events }, "", session.accessToken))).status, 403);
  const write = await batch(request({ deviceId: installId, events }, "", session.accessToken));
  const outcome = await write.json();
  assert.deepEqual(outcome.acceptedEventIds, [events[0].eventUuid]);
  assert.deepEqual(outcome.failedEventIds, [events[1].eventUuid]);
  assert.deepEqual((await pool.query("SELECT leads->0->'notes' AS notes FROM app_state WHERE id=1")).rows[0].notes, ["Follow up"]);
  await pool.query("UPDATE app_state SET leads=$1 WHERE id=1", [JSON.stringify([{ ...own, assignedSalesPersonId: pending.id }])]);
  assert.ok((await pull(session.accessToken, snapshot.nextCursor)).deletedLeadIds.includes(own.id));

  await changeTeamAccess({ action: "suspend", id: membership }, owner);
  assert.equal((await signIn(prior.mobile)).status, 401);
  assert.equal((await web(request({ identifier: prior.mobile, password }))).status, 401);
  assert.equal((await state(request(undefined, browserCookie))).status, 401);
  assert.equal((await attendance(request(undefined, browserCookie))).status, 401);
  assert.equal((await changes(request(undefined, "", session.accessToken))).status, 401);
  assert.equal((await post({ salesPerson: { ...person, isActive: false } })).status, 200);
  assert.equal((await signIn(person.mobile)).status, 401);
  assert.equal((await post({ salesPerson: person, password: replacement })).status, 200);
  assert.equal((await signIn(person.mobile)).status, 401);
  assert.equal((await signIn(person.mobile, replacement)).status, 200);
  assert.equal((await sales.DELETE(request({ id: person.id }, cookie))).status, 200);
  assert.equal((await signIn(person.mobile, replacement)).status, 401);
});
