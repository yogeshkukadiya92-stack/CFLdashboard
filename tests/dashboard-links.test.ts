import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";

const hooks = registerHooks({
  resolve(name, ctx, next) {
    if (name === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    if (name.startsWith("@/lib/"))
      return { url: new URL("../" + name.slice(2) + ".ts", import.meta.url).href, shortCircuit: true };
    return next(name === "next/server" ? "next/server.js" : name, ctx);
  },
});
const { POST } = await import("../app/api/callflow/dashboard/route.ts");
const { changeDashboardLink, readDashboardLinks } = await import("../lib/dashboard-links.ts");
const { DashboardError } = await import("../lib/dashboard-reports.ts");
const { requirePlatformPool, withTenantTransaction } = await import("../lib/platform/database.ts");
hooks.deregister();

const key = () => randomBytes(32).toString("base64url");
const owner = randomUUID() + "@test.invalid";
const grant = (value: object) =>
  changeDashboardLink({ action: "connectDashboard", name: "Gym", ...value }, owner);
const revoke = (id: string) => changeDashboardLink({ action: "disconnectDashboard", id }, owner);
const day = { from: "2026-12-21", to: "2026-12-21" };
const start = "2026-12-20T18:30:00.000Z",
  end = "2026-12-21T18:30:00.000Z";
const read = (body: object, token: string, headers: Record<string, string> = {}) =>
  POST(
    new Request("https://dashboard.test/api/callflow/dashboard", {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
type RecordRow = {
  kind: string;
  externalId: string;
  name: string;
  notes: string;
  outcome: string;
  followUpAt: string | null;
};
const preview = async (destination: object, token: string, includeTimeline = false) => {
  const response = await read({ ...destination, action: "preview", ...day, includeTimeline }, token);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  return (await response.json()) as { tenantId: string; companyName: string; records: RecordRow[] };
};

test("dashboard preview is a server-only protocol with strict body validation", async () => {
  for (const token of ["", "short", "x".repeat(44)]) assert.equal((await read({}, token)).status, 401);
  assert.equal((await read({}, key(), { origin: "https://dashboard.test" })).status, 401);
  assert.equal((await read({}, key(), { cookie: "example=ignored" })).status, 401);
  assert.equal((await read({ action: "import" }, key())).status, 400);
  assert.equal((await read({ data: "x".repeat(8193) }, key())).status, 413);
  assert.equal((await read({}, key(), { "content-type": "text/plain" })).status, 415);
});

const db = process.env.CALLFLOW_TEAM_TEST_DATABASE_URL;
test(
  "dashboard grants scope team and legacy previews, keep stable identities and never import",
  { skip: !db },
  async (t) => {
    const target = new URL(db!);
    assert.ok(
      ["localhost", "127.0.0.1"].includes(target.hostname) && /test|^\/cf_team$/.test(target.pathname),
    );
    const ptKey = key();
    // One isolated connection lets temporary tables shadow the real legacy
    // tables across transactions. No live app_state rows are read or written.
    Object.assign(process.env, { DATABASE_URL: db, DB_POOL_MAX: "1", CALLFLOW_DASHBOARD_KEY: ptKey });
    const pool = requirePlatformPool();
    const a = randomUUID(),
      b = randomUUID(),
      personal = randomUUID();
    const pt = { dashboard: "pt-workspace", workspaceId: randomUUID() };
    const ext = { dashboard: "external", workspaceId: randomUUID() };
    const second = { dashboard: "external", workspaceId: randomUUID() };
    const legacy = { dashboard: "external", workspaceId: randomUUID() };
    const targets = [pt, ext, second, legacy].map((v) => v.workspaceId);
    t.after(async () => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('callflow.owner_admin','true',true)");
        await client.query(
          `DELETE FROM callflow_owner_audit_logs WHERE entity_type='dashboard' AND
        entity_id IN (SELECT id::text FROM callflow_dashboard_links WHERE workspace_id=ANY($1::uuid[]))`,
          [targets],
        );
        await client.query("DELETE FROM callflow_dashboard_links WHERE workspace_id=ANY($1::uuid[])", [
          targets,
        ]);
        await client.query("DELETE FROM callflow_companies WHERE id=ANY($1::uuid[])", [[a, b, personal]]);
        await client.query("COMMIT");
      } finally {
        client.release();
        await pool.end();
      }
    });
    // legacyReport checks for the presence of these optional tables explicitly in public.
    if (!(await pool.query("SELECT to_regclass('public.app_state') AS present")).rows[0].present) {
      const { ensurePersistenceTable } = await import("../lib/db.ts");
      await ensurePersistenceTable();
    }
    await pool.query(`CREATE TABLE IF NOT EXISTS public.cfl_imported_calls (
      id text PRIMARY KEY, salesperson_id text NOT NULL, imported_at timestamptz NOT NULL DEFAULT clock_timestamp(), payload jsonb NOT NULL);
    CREATE TEMP TABLE app_state(id int, integrations jsonb, leads jsonb);
    CREATE TEMP TABLE cfl_imported_calls(payload jsonb)`);
    const native = {
      id: "same-call-id",
      eventUuid: randomUUID(),
      leadName: "CFL native",
      phone: "9000000000",
      salespersonName: "Sales",
      campaign: "Legacy",
      direction: "INCOMING",
      startedAt: start,
      endedAt: "2026-12-20T18:30:20.000Z",
      connected: true,
      durationSeconds: 20,
      source: "android_call_log",
      note: "Private call note",
      outcome: "Connected",
    };
    const lead = {
      id: randomUUID(),
      name: "CFL native",
      mobile: native.phone,
      source: "Legacy",
      otherField: "private-raw",
      activities: [
        { id: "a", type: "note", createdAt: start, message: "Private lead note" },
        { id: "c", type: "call", createdAt: start, message: "private-raw" },
      ],
      followUps: [
        { id: "b", dueAt: start, note: "Please call", completed: true, completedAt: end },
        { id: "late", dueAt: end, note: "private-raw" },
      ],
    };
    await pool.query("INSERT INTO pg_temp.app_state VALUES(1,$1,$2)", [
      JSON.stringify({
        callflow: { callRecords: [native, { ...native, id: "midnight", startedAt: end }] },
        apiKey: "private-raw",
      }),
      JSON.stringify([lead, { ...lead, id: randomUUID(), blocked: true }]),
    ]);
    await pool.query("INSERT INTO pg_temp.cfl_imported_calls VALUES($1)", [
      JSON.stringify({
        ...native,
        leadName: "CFL import",
        source: "External call history",
        outcome: "NO_ANSWER",
        connected: false,
        durationSeconds: 0,
      }),
    ]);
    const leadId = randomUUID();
    for (const tenant of [a, b, personal]) {
      await pool.query("INSERT INTO callflow_companies(id,slug,name) VALUES($1,$2,$3)", [
        tenant,
        (tenant === personal ? "personal-" : "team-") + tenant,
        tenant === a ? "North" : "South",
      ]);
      await withTenantTransaction(tenant, async (c) => {
        const id = tenant === a ? leadId : randomUUID();
        await c.query(
          `INSERT INTO callflow_leads(id,tenant_id,name,mobile_normalized)
        VALUES ($1,$2,$3,'9000000000')`,
          [id, tenant, tenant === a ? "North lead" : "South lead"],
        );
        await c.query(
          `INSERT INTO callflow_call_events(tenant_id,event_key,lead_id,direction,result,phone_normalized,started_at)
        VALUES ($1,'call',$2,'outgoing','missed','9000000000',$3),
               ($1,'after',$2,'incoming','missed','9000000000',$4)`,
          [tenant, id, start, end],
        );
        await c.query(
          "INSERT INTO callflow_lead_notes(tenant_id,lead_id,body,created_at) VALUES ($1,$2,'Internal note',$3)",
          [tenant, id, start],
        );
        await c.query(
          "INSERT INTO callflow_follow_ups(tenant_id,lead_id,note,due_at) VALUES ($1,$2,'Reminder',$3)",
          [tenant, id, start],
        );
      });
    }
    const snapshot = async () => {
      const state = await pool.query("SELECT * FROM pg_temp.app_state");
      const imported = await pool.query("SELECT * FROM pg_temp.cfl_imported_calls");
      const rows = [];
      for (const tenant of [a, b, personal]) {
        rows.push(
          await withTenantTransaction(
            tenant,
            async (c) =>
              (
                await c.query(
                  `SELECT
        (SELECT jsonb_agg(l ORDER BY l.id) FROM callflow_leads l WHERE l.tenant_id=$1) AS leads,
        (SELECT jsonb_agg(e ORDER BY e.id) FROM callflow_call_events e WHERE e.tenant_id=$1) AS calls,
        (SELECT jsonb_agg(n ORDER BY n.id) FROM callflow_lead_notes n WHERE n.tenant_id=$1) AS notes,
        (SELECT jsonb_agg(f ORDER BY f.id) FROM callflow_follow_ups f WHERE f.tenant_id=$1) AS tasks`,
                  [tenant],
                )
              ).rows[0],
          ),
        );
      }
      return { rows, state: state.rows, imported: imported.rows };
    };
    const before = await snapshot();
    const error = (status: number) => (e: unknown) => e instanceof DashboardError && e.status === status;
    assert.deepEqual(await (await read({ ...pt, action: "status" }, ptKey)).json(), { connected: false });
    await assert.rejects(grant({ ...ext, companyId: personal, timeline: true }), error(409));
    await assert.rejects(grant({ ...legacy, companyId: "cfl", timeline: true }), error(400));
    const gym = await grant({ ...pt, companyId: a, timeline: false });
    assert.ok(!("token" in gym));
    await assert.rejects(grant({ ...pt, companyId: b, timeline: true }), error(409));
    const north = await grant({ ...ext, companyId: a, timeline: true });
    const south = await grant({ ...second, companyId: b, timeline: true });
    const crm = await grant({ ...legacy, companyId: "cfl", timeline: true, confirmLegacy: true });
    assert.ok(
      "token" in north && north.token && "token" in south && south.token && "token" in crm && crm.token,
    );
    const publicState = await readDashboardLinks();
    for (const token of [ptKey, north.token, south.token, crm.token])
      assert.ok(!JSON.stringify(publicState).includes(token));
    assert.equal(
      (await withTenantTransaction(a, (c) => c.query("SELECT id FROM callflow_dashboard_links"))).rowCount,
      0,
    );
    for (const token of [key(), ptKey, south.token, crm.token]) {
      assert.equal((await read({ ...ext, action: "preview", ...day }, token)).status, 403);
    }
    for (const token of [key(), north.token])
      assert.equal((await read({ ...pt, action: "status" }, token)).status, 403);
    assert.equal(
      (await read({ ...pt, action: "preview", ...day, includeTimeline: true }, ptKey)).status,
      403,
    );
    assert.equal((await read({ ...ext, action: "preview", ...day, companyId: b }, north.token)).status, 400);
    assert.equal(
      (await read({ ...ext, action: "preview", ...day, to: "2026-02-30" }, north.token)).status,
      400,
    );
    assert.equal((await read({ ...pt, action: "preview", ...day, to: "2028-12-21" }, ptKey)).status, 400);

    const calls = await preview(pt, ptKey);
    assert.equal(calls.tenantId, a);
    assert.deepEqual(
      calls.records.map((r) => [r.kind, r.name, r.notes]),
      [["call", "North lead", ""]],
    );
    const full = await preview(ext, north.token, true);
    assert.deepEqual(full.records.map((r) => r.kind).sort(), ["call", "follow_up", "note"]);
    assert.equal(full.records.find((r) => r.kind === "call")!.externalId, calls.records[0].externalId);
    assert.ok(full.records.every((r) => r.name === "North lead"));
    assert.equal(full.records.find((r) => r.kind === "follow_up")!.followUpAt, start);
    assert.equal((await preview(second, south.token)).records[0].name, "South lead");
    const justCalls = await preview(legacy, crm.token);
    assert.equal(justCalls.records.length, 2);
    assert.ok(justCalls.records.every((r) => r.kind === "call" && r.notes === ""));
    const legacyFull = await preview(legacy, crm.token, true);
    assert.deepEqual(legacyFull.records.map((r) => r.kind).sort(), ["call", "call", "follow_up", "note"]);
    assert.equal(new Set(legacyFull.records.map((r) => r.externalId)).size, 4);
    assert.equal(legacyFull.records.find((r) => r.kind === "follow_up")?.outcome, "completed");
    assert.ok(!JSON.stringify(legacyFull).includes("private-raw"));
    assert.ok(legacyFull.records.some((r) => r.notes === "Private lead note"));
    assert.ok(legacyFull.records.some((r) => r.notes === "Private call note"));
    assert.ok(legacyFull.records.some((r) => r.outcome === "No answer"));
    assert.deepEqual(
      legacyFull.records.filter((r) => r.kind === "call").map((r) => r.externalId),
      justCalls.records.map((r) => r.externalId),
    );
    await pool.query("UPDATE callflow_companies SET status='suspended' WHERE id=$1", [b]);
    assert.equal((await read({ ...second, action: "status" }, south.token)).status, 403);
    await revoke(gym.id);
    await revoke(north.id);
    await revoke(crm.id);
    assert.equal((await read({ ...pt, action: "preview", ...day }, ptKey)).status, 403);
    assert.deepEqual(await (await read({ ...pt, action: "status" }, ptKey)).json(), { connected: false });
    assert.equal((await read({ ...ext, action: "preview", ...day }, north.token)).status, 403);
    await assert.rejects(revoke(north.id), error(409));
    await assert.rejects(grant({ ...ext, companyId: b, timeline: false }), error(409));
    const replacement = await grant({ ...ext, companyId: a, timeline: false });
    assert.ok("token" in replacement && replacement.token && replacement.token !== north.token);
    assert.equal((await read({ ...ext, action: "status" }, north.token)).status, 403);
    assert.equal((await preview(ext, replacement.token)).tenantId, a);
    const { events } = await readDashboardLinks();
    assert.ok(events.some((e) => e.action === "dashboard.preview"));
    assert.ok(events.some((e) => e.action === "dashboard.disconnect"));
    assert.deepEqual(await snapshot(), before);
  },
);
