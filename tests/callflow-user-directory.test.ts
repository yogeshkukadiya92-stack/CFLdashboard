import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import type { NextRequest } from "next/server";
import type { CallFlowDirectoryUser } from "../lib/callflow-user-directory.ts";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    if (name.startsWith("@/lib/")) {
      return { url: new URL("../" + name.slice(2) + ".ts", import.meta.url).href, shortCircuit: true };
    }
    return next(name === "next/server" ? "next/server.js" : name, context);
  },
});
const { GET } = await import("../app/api/callflow/user-directory/route.ts");
const { POST: login } = await import("../app/api/callflow/auth/login/route.ts");
const { ensurePersistenceTable, getDbPool } = await import("../lib/db.ts");
const { hashSalesPassword } = await import("../lib/sales-auth.ts");
const { writeAccountBackup } = await import("../lib/callflow-account-backup.ts");
hooks.deregister();

const token = randomUUID();
const request = (authorization = "") => GET(new Request("https://cfl.test/api/callflow/user-directory", {
  headers: { authorization, cookie: "cfl_session=admin; callflow_owner_session=owner" },
}));

test("directory requires a dedicated server bearer, fails closed and never caches", async () => {
  delete process.env.DATABASE_URL;
  delete process.env.CALLFLOW_DIRECTORY_TOKEN;
  process.env.CALLFLOW_AUTH_SECRET = token;
  assert.equal((await request("Bearer " + token)).status, 401);
  process.env.CALLFLOW_DIRECTORY_TOKEN = " " + token.slice(0, 31) + " ";
  assert.equal((await request("Bearer " + token.slice(0, 31))).status, 401);
  process.env.CALLFLOW_DIRECTORY_TOKEN = "  " + token + "  ";
  for (const header of ["", "Basic " + token, "Bearer " + randomUUID(), "Bearer " + token + ", other"]) {
    const response = await request(header);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  const response = await request("Bearer " + token);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { error: "Directory unavailable" });
});

// Dedicated empty local database with the platform migrations applied.
const db = process.env.CALLFLOW_DIRECTORY_TEST_DATABASE_URL;
test("one safe row per app user across both schemas, including legacy logins after device rollover", {
  skip: !db,
}, async t => {
  const url = new URL(db!);
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname) && /test/i.test(url.pathname));
  assert.ok(!url.searchParams.has("host") || url.searchParams.get("host")!.startsWith("/"));
  Object.assign(process.env, {
    DATABASE_URL: db, DB_POOL_MAX: "1", CALLFLOW_DIRECTORY_TOKEN: token, CALLFLOW_AUTH_SECRET: randomUUID(),
    SALES_AUTH_SECRET: randomUUID(), CALLFLOW_AUTH_PROVIDER: "local",
  });
  const pool = getDbPool()!;
  const company = randomUUID();
  const [app, audit, sync, web, removed, backup] = Array.from({ length: 6 }, () => randomUUID());
  const ids = [app, audit, sync, web, removed, backup];
  const account = randomUUID();
  const password = randomUUID();
  const mobile = "9000000001";
  const date = "2022-08-22T12:00:00.000Z";
  await ensurePersistenceTable();
  const initial = (await pool.query("SELECT sales_team_users, integrations FROM app_state WHERE id=1")).rows[0];
  assert.deepEqual(initial, { sales_team_users: [], integrations: {} });
  t.after(async () => {
    await pool.query("UPDATE app_state SET sales_team_users='[]', integrations='{}' WHERE id=1");
    await pool.query("DELETE FROM cfl_callflow_logins WHERE user_id=$1", [account]);
    await pool.query("DELETE FROM callflow_companies WHERE id=$1", [company]);
    await pool.query("DELETE FROM callflow_users WHERE id=ANY($1::uuid[])", [ids]);
    if ((await pool.query("SELECT to_regclass('public.callflow_account_backup_records') AS table")).rows[0].table) {
      await pool.query("DELETE FROM callflow_account_backup_records WHERE user_id=ANY($1)", [[backup, "restored"]]);
    }
    await pool.end();
  });
  const read = async () => {
    const response = await request("Bearer " + token);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const { users } = await response.json() as { users: CallFlowDirectoryUser[] };
    for (const row of users) {
      assert.deepEqual(Object.keys(row).sort(), ["active", "email", "id", "lastSeenAt", "mobile", "name"]);
      if (row.lastSeenAt) assert.equal(new Date(row.lastSeenAt).toISOString(), row.lastSeenAt);
    }
    return users;
  };
  assert.deepEqual(await read(), []);
  await pool.query("UPDATE app_state SET sales_team_users='null'::jsonb WHERE id=1");
  assert.deepEqual(await read(), []);
  const crm = [
    { id: account, salesPersonId: "person", name: "Mobile", active: true, mobile, email: "", loginCount: 0,
      passwordHash: hashSalesPassword(password, mobile) },
    { id: "web", active: true, name: "Web", lastLoginAt: date, loginCount: 50 },
    { id: "device", active: false, name: "Device" },
    { id: "restored", active: true, name: "Restored" },
    { id: "history", active: true, salesPersonId: "agent", name: "History" },
    { id: "shift", active: true, salesPersonId: "worker", name: "Shift" },
    { id: "ambiguous1", active: true, salesPersonId: "shared" },
    { id: "ambiguous2", active: true, salesPersonId: "shared" },
  ];
  const callflow = {
    devices: Array.from({length: 500}, () => ({ userId: "device", registeredAt: date })),
    shiftEvents: [{ salespersonId: "worker", at: date }],
    callRecords: [{ salespersonId: "agent", endedAt: date, note: "private" }, { salespersonId: "shared" }],
    lastSuccessfulSyncAt: new Date().toISOString(),
  };
  await pool.query("UPDATE app_state SET sales_team_users=$1, integrations=$2 WHERE id=1",
    [JSON.stringify(crm), JSON.stringify({ callflow })]);
  const signIn = (value: string) => login(new Request("https://cfl.test/api/callflow/auth/login", {
    method: "POST", body: JSON.stringify({ identity: mobile, password: value, installId: "testing" }),
  }) as NextRequest);
  assert.equal((await signIn(randomUUID())).status, 401);
  assert.equal((await read()).some(u => u.id === account), false);
  const warning = t.mock.method(console, "warn", () => undefined);
  await pool.query("ALTER TABLE cfl_callflow_logins RENAME TO hidden_login_fixture");
  try {
    assert.equal((await signIn(password)).status, 200);
    assert.deepEqual(warning.mock.calls[0].arguments, ["CallFlow directory login activity could not be recorded."]);
    assert.equal((await read()).some(u => u.id === account), false);
  } finally {
    await pool.query("ALTER TABLE hidden_login_fixture RENAME TO cfl_callflow_logins");
    warning.mock.restore();
  }
  const signedIn = await signIn(password);
  assert.equal(signedIn.status, 200);
  assert.equal((await request("Bearer " + (await signedIn.json()).accessToken)).status, 401);
  await pool.query("INSERT INTO callflow_companies(id, name, slug) VALUES($1,'Example',$1::uuid::text)", [company]);
  for (const id of ids) {
    await pool.query("INSERT INTO callflow_users (id,display_name,email_normalized) VALUES($1,'Central',$2)",
      [id, id + "@example.invalid"]);
    await pool.query("INSERT INTO callflow_memberships(tenant_id,user_id,role) VALUES($1,$2,'salesperson')",
      [company, id]);
  }
  await pool.query("UPDATE callflow_users SET status='deleted' WHERE id=$1", [removed]);
  await pool.query("UPDATE callflow_memberships SET status='suspended' WHERE user_id=$1", [sync]);
  for (const id of [app, removed]) {
    await pool.query(`INSERT INTO callflow_user_sessions
      (user_id,tenant_id,token_hash,device_id,last_seen_at,expires_at,revoked_at)
      VALUES ($1,$2,$3,'device',$4,now(),now())`, [id, company, randomUUID(), date]);
  }
  await pool.query(`INSERT INTO callflow_company_sessions (user_id,tenant_id,token_hash,expires_at)
    VALUES ($1,$2,$3,now())`, [web, company, randomUUID()]);
  await pool.query(`INSERT INTO callflow_audit_logs (tenant_id,actor_user_id,action,entity_type)
    VALUES ($1,$2,'mobile.login','session')`, [company, audit]);
  await pool.query(`INSERT INTO callflow_sync_receipts (tenant_id,event_uuid,user_id,device_id,entity_type,entity_id)
    VALUES ($1,$2,$3,'device','CALL','call')`, [company, randomUUID(), sync]);
  for (const [id, tenantId] of [["restored", undefined], [backup, company]] as const) {
    await writeAccountBackup({ userId: id, name: "Example", salesPersonId: id, tenantId },
      [{ table: "calls", id, updatedAt: 1, row: { id, note: "private" } }]);
  }
  // DB_POOL_MAX=1 ensures the route borrows this same physical connection.
  const client = await pool.connect();
  const queries = t.mock.method(client, "query");
  client.release();
  const users = await read();
  assert.equal(queries.mock.callCount(), 2);
  queries.mock.restore();
  const find = (id: string) => users.find(user => user.id === id)!;
  assert.deepEqual(users.map(u => u.id).sort(),
    [app, audit, sync, backup, account, "device", "history", "shift", "restored"].sort());
  assert.equal(find(sync).active, false);
  assert.equal(find(app).lastSeenAt, date);
  assert.equal(find("history").lastSeenAt, null);
  assert.equal(find("device").lastSeenAt, date);
  assert.equal(find("device").active, false);
  assert.equal(find(account).email, null);
  assert.ok(find(account).lastSeenAt);
  assert.equal((await pool.query("SELECT current_setting('callflow.owner_admin',true) AS flag")).rows[0].flag, "");
});
