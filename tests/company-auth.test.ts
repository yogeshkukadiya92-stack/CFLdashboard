import assert from "node:assert/strict";
import { randomUUID, randomInt } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import type { NextRequest } from "next/server";
import { hashPassword } from "../lib/owner-crypto.ts";

const hooks = registerHooks({
  resolve(name, ctx, next) {
    if (name === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    if (name.startsWith("@/lib/")) return { url: new URL("../" + name.slice(2) + ".ts", import.meta.url).href, shortCircuit: true };
    return next(name === "next/server" ? "next/server.js" : name, ctx);
  }
});
const { companyRequestIsSameOrigin, readCompanySession } = await import("../lib/company-auth.ts");
const { requireCompany } = await import("../lib/company-api.ts");
const { requirePlatformPool, withTenantTransaction } = await import("../lib/platform/database.ts");
const login = await import("../app/api/company/auth/login/route.ts");
const logout = await import("../app/api/company/auth/logout/route.ts");
hooks.deregister();

const origin = "https://dashboard.test";
const request = (originHeader = origin, cookie = "", body?: unknown, url = "http://internal:3000") =>
  new Request(url, { method: "POST", headers: { origin: originHeader, cookie, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body) });

test("company writes require the canonical public origin, also behind TLS termination", async () => {
  Object.assign(process.env, { NODE_ENV: "production", NEXT_PUBLIC_APP_URL: "https://legacy.test" });
  delete process.env.CALLFLOW_COMPANY_ORIGIN;
  assert.ok(companyRequestIsSameOrigin(request("https://dashboard.coachforlife.in")));
  assert.equal(companyRequestIsSameOrigin(request("https://legacy.test")), false);
  process.env.CALLFLOW_COMPANY_ORIGIN = origin + "/";
  assert.ok(companyRequestIsSameOrigin(request()));
  for (const invalid of ["", "null", "http://dashboard.test", origin + ":8443", "https://foreign.test", origin + "/path"]) {
    assert.equal((await login.POST(request(invalid))).status, 403);
    assert.equal((await logout.POST(request(invalid))).status, 403);
  }
  const forged = request("https://untrusted.test");
  forged.headers.set("x-forwarded-host", "untrusted.test");
  assert.equal(companyRequestIsSameOrigin(forged), false);
  const crossSite = request();
  crossSite.headers.set("sec-fetch-site", "cross-site");
  assert.equal(companyRequestIsSameOrigin(crossSite), false);
  assert.equal((await login.POST(request(origin, "", { password: "a".repeat(4100) }))).status, 413);
  assert.equal((await login.POST(request(origin, "", { password: [], identity: 1 }))).status, 400);
  assert.equal((await login.POST(request(origin, "", { password: "x", identity: "123" }))).status, 401);
  const local = "http://localhost:3000";
  process.env.CALLFLOW_COMPANY_ORIGIN = local;
  assert.equal(companyRequestIsSameOrigin(request(local, "", undefined, local)), false);
  Object.assign(process.env, { NODE_ENV: "test", CALLFLOW_COMPANY_ORIGIN: origin });
  assert.ok(companyRequestIsSameOrigin(request(local, "", undefined, local)));
});

// Explicit opt-in only. Requires an isolated local database migrated through 014.
const url = process.env.COMPANY_AUTH_TEST_DATABASE_URL;
test("company login, tenant isolation, role changes, revocation and concurrent limits", { skip: !url }, async t => {
  const target = new URL(url!);
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname) && /test/i.test(target.pathname));
  Object.assign(process.env, { DATABASE_URL: url, CALLFLOW_COMPANY_ORIGIN: origin });
  const pool = requirePlatformPool();
  const a = randomUUID(), b = randomUUID(), user = randomUUID();
  const email = user + "@test.invalid", phone = "919" + randomInt(100000000, 999999999);
  const password = randomUUID();
  const signIn = (identity = email, value: string = password) => login.POST(request(origin, "", { identity, password: value, tenantId: b, role: "company_manager" }));
  t.after(async () => {
    try {
      await pool.query("DELETE FROM callflow_companies WHERE id=ANY($1::uuid[])", [[a, b]]);
      await pool.query("DELETE FROM callflow_users WHERE id=$1", [user]);
    } finally { await pool.end(); }
  });
  for (const tenant of [a, b])
    await pool.query("INSERT INTO callflow_companies(id,name,slug) VALUES ($1,'QA company',$2)", [tenant, "qa-" + tenant]);
  await pool.query("INSERT INTO callflow_users(id,display_name,email_normalized,mobile_normalized,password_hash) VALUES ($1,'QA user',$2,$3,$4)", [user, email, phone, hashPassword(password)]);
  const membership = (tenant: string, role: string) => withTenantTransaction(tenant, client => client.query(`
    INSERT INTO callflow_memberships(tenant_id,user_id,role) VALUES ($1,$2,$3)
    ON CONFLICT (tenant_id,user_id) DO UPDATE SET role=excluded.role`, [tenant, user, role]));
  await membership(a, "salesperson");
  assert.equal((await signIn()).status, 401);
  await membership(a, "viewer");
  assert.equal((await signIn(email, "incorrect")).status, 401);
  assert.equal((await signIn(phone.slice(-10))).status, 401);
  assert.equal((await signIn(phone + "@other.invalid")).status, 401);
  const viewer = await signIn(email.toUpperCase());
  assert.equal(viewer.status, 200);
  const body = await viewer.json();
  assert.equal(body.user.role, "viewer");
  assert.equal(body.user.tenantId, a);
  assert.equal(body.user.passwordHash, undefined);
  const setCookie = viewer.headers.get("set-cookie")!;
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  const cookie = request(origin, setCookie.split(";")[0]);
  assert.equal((await requireCompany(cookie as NextRequest, true)).response?.status, 403);
  await pool.query("UPDATE callflow_users SET status='suspended' WHERE id=$1", [user]);
  assert.equal(await readCompanySession(cookie), null);
  assert.equal((await signIn()).status, 401);
  await pool.query("UPDATE callflow_users SET status='active' WHERE id=$1", [user]);
  await membership(a, "company_manager");
  assert.equal(await readCompanySession(cookie), null, "viewer cookie cannot gain manager privileges");
  const manager = await signIn("+" + phone);
  assert.equal(manager.status, 200);
  const managerRequest = request(origin, manager.headers.get("set-cookie")!.split(";")[0]);
  assert.equal((await readCompanySession(managerRequest))?.role, "company_manager");
  assert.equal((await logout.POST(managerRequest)).status, 200);
  assert.equal(await readCompanySession(managerRequest), null);
  await membership(b, "viewer");
  assert.equal((await signIn()).status, 401);
  const unknown = randomUUID() + "@example.invalid";
  const attempts = await Promise.all(Array.from({length: 10}, (_, n) => signIn(n % 2 ? unknown : unknown.toUpperCase())));
  assert.equal(attempts.filter(r => r.status === 401).length, 8);
  assert.equal(attempts.filter(r => r.status === 429).length, 2);
});
