import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomInt, randomUUID } from "node:crypto";
import test from "node:test";
import type { NextRequest } from "next/server";

const hooks = registerHooks({
  resolve(name, ctx, next) {
    if (name === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    if (name.startsWith("@/lib/"))
      return { url: new URL("../" + name.slice(2) + ".ts", import.meta.url).href, shortCircuit: true };
    return next(name === "next/server" ? "next/server.js" : name, ctx);
  },
});
const { POST: signup } = await import("../app/api/callflow/signup/route.ts");
const { POST: login } = await import("../app/api/callflow/auth/login/route.ts");
const { changeTeamAccess, readTeamAccess, TeamAccessError } = await import("../lib/team-access.ts");
const { authenticateCompanyUser, readCompanySession, COMPANY_SESSION_COOKIE } =
  await import("../lib/company-auth.ts");
const { readCallFlowToken } = await import("../lib/callflow-auth.ts");
const { centralSessionIsActive, refreshCentralSession } = await import("../lib/callflow-central-session.ts");
const { centralChanges } = await import("../lib/central-app-sync.ts");
const { requirePlatformPool, withTenantTransaction } = await import("../lib/platform/database.ts");
hooks.deregister();

const origin = "https://team.test";
const request = (body: unknown) =>
  new Request(origin, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body),
  });
const phone = () => "9" + randomInt(100000000, 999999999);
const account = { name: "Team request", phone: phone(), password: randomUUID() };
const owner = randomUUID() + "@test.invalid";
const write = (input: object) => changeTeamAccess(input, owner);
const mobile = (identity: string, password = account.password as string) =>
  login(request({ identity, password, installId: "test-install" }) as NextRequest);
const isConflict = (e: unknown) => e instanceof TeamAccessError && e.status === 409;

test("public team requests cannot specify a tenant, role or invalid credentials", async () => {
  for (const value of [
    null,
    {},
    { role: "company_manager" },
    { tenantId: randomUUID() },
    { name: " " },
    { phone: "1234" },
    { password: "short" },
    { password: " ".repeat(10) },
  ]) {
    const response = await signup(
      request(value && Object.keys(value).length ? { ...account, ...value } : value),
    );
    assert.equal(response.status, 400);
    assert.match(response.headers.get("cache-control")!, /no-store/);
  }
  assert.equal((await signup(request({ ...account, name: "x".repeat(4096) }))).status, 413);
  assert.equal((await signup(new Request(origin, { method: "POST", body: "{}" }))).status, 415);
  await assert.rejects(write({ ...account, action: "createUser", companyId: randomUUID(), role: "owner" }), {
    status: 400,
  });
});

// Explicit opt-in only. Isolated local PostgreSQL with migrations up through 015.
const db = process.env.CALLFLOW_TEAM_TEST_DATABASE_URL;
test(
  "team approval, duplicate handling, mobile and company sessions, tenant isolation and revocation",
  { skip: !db },
  async (t) => {
    const target = new URL(db!);
    assert.ok(
      ["localhost", "127.0.0.1"].includes(target.hostname) && /test|^\/cf_team$/.test(target.pathname),
    );
    Object.assign(process.env, { DATABASE_URL: db, CALLFLOW_COMPANY_ORIGIN: origin });
    const pool = requirePlatformPool();
    const name = "Team " + randomUUID();
    const companyId = (await write({ action: "createCompany", name })).id;
    const personal = randomUUID(),
      another = randomUUID();
    const manager = { ...account, name: "Manager", phone: phone(), email: randomUUID() + "@test.invalid" };
    const rejected = { ...account, phone: phone() },
      other = { ...account, phone: phone() };
    const legacy = { ...account, phone: phone(), email: randomUUID() + "@test.invalid", id: randomUUID() };
    const numbers = [account.phone, manager.phone, rejected.phone, other.phone, legacy.phone];
    t.after(async () => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('callflow.owner_admin','true',true)");
        if ((await client.query("SELECT to_regclass('public.app_state') AS present")).rows[0].present) {
          await client.query(
            `UPDATE app_state SET sales_team_users=COALESCE(
          (SELECT jsonb_agg(e) FROM jsonb_array_elements(sales_team_users) e WHERE (e->>'id') IS DISTINCT FROM $1),'[]'::jsonb)
          WHERE id=1`,
            [legacy.id],
          );
        }
        await client.query("DELETE FROM callflow_owner_audit_logs WHERE owner_email=$1", [owner]);
        await client.query("DELETE FROM callflow_team_requests WHERE phone=ANY($1::text[])", [numbers]);
        await client.query("DELETE FROM callflow_companies WHERE id=ANY($1::uuid[])", [
          [companyId, personal, another],
        ]);
        await client.query("DELETE FROM callflow_users WHERE mobile_normalized=ANY($1::text[])", [numbers]);
        await client.query("COMMIT");
      } finally {
        client.release();
        await pool.end();
      }
    });
    await assert.rejects(write({ action: "createCompany", name: name.toUpperCase() }), isConflict);
    await pool.query(
      "INSERT INTO callflow_companies(id,slug,name) VALUES($1,$2,'Personal'),($3,$4,'Independent')",
      [personal, "personal-" + personal, another, "team-" + another],
    );
    const first = await signup(request({ ...account, phone: "+91 " + account.phone }));
    assert.equal(first.status, 202);
    assert.deepEqual(await first.json(), { status: "pending" });
    assert.equal((await signup(request({ ...account, password: randomUUID() }))).status, 202);
    const snapshot = await readTeamAccess();
    assert.ok(!snapshot.companies.some((c) => c.id === personal));
    assert.ok(!JSON.stringify(snapshot).includes("scrypt:"));
    const pending = snapshot.users.filter((u) => u.phone === account.phone);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].status, "pending");
    assert.equal(pending[0].companyId, "");
    assert.equal(
      (await withTenantTransaction(another, (c) => c.query("SELECT * FROM callflow_team_requests"))).rowCount,
      0,
    );
    assert.equal(
      (await pool.query("SELECT id FROM callflow_users WHERE mobile_normalized=$1", [account.phone]))
        .rowCount,
      0,
    );
    const waiting = await mobile(account.phone);
    assert.equal(waiting.status, 403);
    assert.equal((await waiting.json()).code, "access_pending");
    assert.equal((await mobile(account.phone, randomUUID())).status, 401);
    await assert.rejects(
      write({ ...account, action: "createUser", role: "salesperson", companyId }),
      isConflict,
    );

    const approve = { action: "approve", id: pending[0].id, companyId, role: "salesperson" };
    await assert.rejects(write({ ...approve, companyId: personal }), isConflict);
    await assert.rejects(write({ ...approve, role: "owner" }), { status: 400 });
    const race = await Promise.allSettled([write(approve), write(approve)]);
    assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
    const user = (await readTeamAccess()).users.find((u) => u.phone === account.phone)!;
    assert.equal(user.companyId, companyId);
    assert.equal(user.status, "active");
    assert.equal((await signup(request(account))).status, 202);
    assert.equal((await readTeamAccess()).users.filter((u) => u.phone === account.phone).length, 1);
    const response = await mobile(account.phone);
    assert.equal(response.status, 200);
    const token = await response.json();
    const identity = readCallFlowToken(token.accessToken, "access")!;
    assert.equal(identity.tenantId, companyId);
    const changes = await centralChanges(identity, null);
    assert.equal(changes.leadStages.length, 6);
    assert.equal(changes.dispositions.length, 9);
    assert.equal(await authenticateCompanyUser(account.phone, account.password, request({})), null);
    assert.equal(
      (
        await withTenantTransaction(another, (c) =>
          c.query("SELECT * FROM callflow_memberships WHERE id=$1", [user.id]),
        )
      ).rowCount,
      0,
    );
    await write({ action: "suspend", id: user.id });
    assert.equal(await centralSessionIsActive(identity), false);
    assert.equal((await mobile(account.phone)).status, 401);
    await write({ action: "activate", id: user.id });
    assert.equal(await refreshCentralSession(token.refreshToken), null);
    assert.equal(await centralSessionIsActive(identity), false);
    assert.equal((await mobile(account.phone)).status, 200);

    const action = { action: "createUser", role: "company_manager", companyId };
    const created = await write({ ...action, ...manager });
    await assert.rejects(write({ ...action, ...manager, companyId: another }), isConflict);
    await assert.rejects(write({ ...action, ...other, email: manager.email.toUpperCase() }), isConflict);
    const dashboard = await authenticateCompanyUser(manager.phone, manager.password, request({}));
    assert.equal(dashboard?.session.tenantId, companyId);
    assert.equal((await mobile(manager.phone)).status, 401);
    const browser = new Request(origin, {
      headers: { cookie: COMPANY_SESSION_COOKIE + "=" + dashboard!.token },
    });
    assert.equal((await readCompanySession(browser))?.role, "company_manager");
    await write({ action: "suspend", id: created.id });
    assert.equal(await readCompanySession(browser), null);
    await write({ action: "activate", id: created.id });
    assert.equal(await readCompanySession(browser), null);
    assert.ok(await authenticateCompanyUser(manager.email, manager.password, request({})));

    await signup(request(rejected));
    const id = (await readTeamAccess()).users.find((u) => u.phone === rejected.phone)!.id;
    await write({ action: "reject", id });
    await assert.rejects(write({ ...approve, id }), isConflict);
    assert.equal((await mobile(rejected.phone)).status, 401);
    assert.equal((await readTeamAccess()).users.find((u) => u.id === id)?.status, "rejected");

    // Older sales accounts also use last-10-digit matching. Neither public
    // signup nor a direct creation may shadow an older account.
    await pool.query("UPDATE app_state SET sales_team_users=sales_team_users || $1::jsonb WHERE id=1", [
      JSON.stringify([{ id: legacy.id, email: legacy.email, mobile: "+91 " + legacy.phone }]),
    ]);
    assert.equal(
      (await signup(request({ name: legacy.name, phone: legacy.phone, password: legacy.password }))).status,
      202,
    );
    assert.equal(
      (await readTeamAccess()).users.some((u) => u.phone === legacy.phone),
      false,
    );
    await assert.rejects(write({ ...action, ...other, phone: legacy.phone }), isConflict);
    await assert.rejects(write({ ...action, ...other, email: legacy.email.toUpperCase() }), isConflict);

    await withTenantTransaction(companyId, (c) =>
      c.query("UPDATE callflow_company_settings SET purchased_seats=1 WHERE tenant_id=$1", [companyId]),
    );
    await assert.rejects(write({ ...action, role: "salesperson", ...other }), isConflict);
    assert.ok(
      (await pool.query("SELECT action FROM callflow_owner_audit_logs WHERE owner_email=$1", [owner]))
        .rowCount! >= 8,
    );
  },
);
