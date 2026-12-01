import assert from "node:assert/strict";
import test from "node:test";
import { readDashboardJson } from "../lib/dashboard-read.ts";

test("dashboard navigation reuses validated data and refreshes after edits or account changes", async () => {
  const previous = globalThis.fetch;
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const doc = { cookie: "cfl_crm_cache_session=admin-a" };
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  let version = "one";
  const checks: Array<string | null> = [];
  globalThis.fetch = async (_url, options) => {
    const supplied = new Headers(options?.headers).get("if-none-match");
    checks.push(supplied);
    if (supplied === version) return new Response(null, { status: 304 });
    return Response.json({ version }, { headers: { etag: version } });
  };
  try {
    const read = () => readDashboardJson("/api/state");
    const initial = await read();
    assert.equal(await read(), initial);
    version = "two";
    assert.deepEqual(await read(), { version });
    doc.cookie = "cfl_crm_cache_session=admin-b";
    await read();
    assert.deepEqual(checks, [null, "one", "one", null]);
    globalThis.fetch = async () => new Response(null, { status: 401 });
    await assert.rejects(read());
  } finally {
    globalThis.fetch = previous;
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("CRM list validation sends an empty response until a row changes", async () => {
  const { dashboardJson } = await import("../lib/dashboard-response.ts");
  const request = new Request("https://dashboard.example/api/crm/clients");
  const first = dashboardJson(request, [{ id: 1 }]);
  const revisit = new Request(request, { headers: { "If-None-Match": first.headers.get("etag")! } });
  const unchanged = dashboardJson(revisit, [{ id: 1 }]);
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), "");
  assert.deepEqual(await dashboardJson(revisit, [{ id: 2 }]).json(), [{ id: 2 }]);
});
