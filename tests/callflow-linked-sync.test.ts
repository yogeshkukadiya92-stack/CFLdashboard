import assert from "node:assert/strict";
import test from "node:test";
import { callFlowLeadScope } from "../lib/callflow-lead-scope.ts";
import { dashboardAssignee, dashboardCursor, partitionSyncEvents, withDashboardCursor } from "../lib/callflow-linked-sync.ts";
import { normalizeLead } from "../lib/lead-utils.ts";

const user = { id: "dashboard-login", salesPersonId: "person-a", name: "Sales Rep" };

test("linking an already synced phone pulls dashboard history without restarting company pagination", () => {
  const original = { v: 1, leads: ["2026-01-01T00:00:00.000Z", "last-row"], assignments: ["2026-01-01T00:00:00.000Z", "9"] };
  const raw = JSON.stringify(original);
  assert.equal(dashboardCursor(raw, user), 0);
  assert.equal(dashboardCursor("123|calls1", user), 0);
  const next = withDashboardCursor(Buffer.from(raw).toString("base64url"), user, 123);
  const decoded = Buffer.from(next, "base64url").toString("utf8");
  assert.equal(dashboardCursor(decoded, user), 123);
  assert.equal(dashboardCursor(decoded, { ...user, salesPersonId: "person-b" }), 0);
  assert.equal(dashboardCursor(decoded, { ...user, id: "different-login" }), 0);
  const { dashboard, ...marks } = JSON.parse(decoded);
  assert.equal(dashboard.at, 123);
  assert.deepEqual(marks, original);
});

test("a duplicate name grants no name-only leads while an explicit assignment still works", () => {
  const people = [{ id: user.salesPersonId, name: user.name }];
  assert.equal(dashboardAssignee(people, user), user.name);
  people.push({ id: "person-b", name: user.name });
  const rows = ["person-a", "person-b", ""].map(id =>
    normalizeLead({ id: id || "unknown", assignedSalesPersonId: id, assignedTo: user.name }));
  const scope = callFlowLeadScope(rows, user.salesPersonId, dashboardAssignee(people, user));
  assert.deepEqual(scope.assignedLeads.map(row => row.id), ["person-a"]);
  assert.deepEqual(scope.deletedLeadIds, ["person-b", "unknown"]);
});

test("mixed batches keep unrelated and personal calls in CallFlow, including raw phone payloads", () => {
  const call = { eventUuid: "e1", entityType: "CALL", entityId: "c1", operation: "CREATE", payload: { phone: "9876543210", endedAt: 123 } };
  const tenant = { ...call, eventUuid: "e2", payload: { ...call.payload, leadId: "tenant" } };
  const work = { ...call, eventUuid: "e3", payload: { ...call.payload, leadId: "dashboard" } };
  const note = { ...call, eventUuid: "e4", entityType: "NOTE", payload: { raw: JSON.stringify({ leadId: "dashboard", body: "hello" }) } };
  const lead = { ...call, eventUuid: "e5", entityType: "LEAD", entityId: "dashboard", operation: "UPDATE" };
  const ids = new Set(["dashboard"]);
  assert.deepEqual(partitionSyncEvents([call, tenant, work, note, lead], ids, false),
    { central: [call, tenant], dashboard: [work, note, lead] });
  assert.deepEqual(partitionSyncEvents([call, tenant, work], ids, true),
    { central: [tenant], dashboard: [call, work] });
});
