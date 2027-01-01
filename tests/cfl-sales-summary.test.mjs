import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize } from "../lib/cfl-sales-summary.ts";
test("aggregate by ID, include unlinked calls, omit demo sales and preserve live tags", () => {
  const date = "2027-01-01T10:00:00Z",
    t = Date.parse(date);
  const state = {
    workshops: [{ tag: "LP, PAW" }],
    sales_people: [
      { name: "Akshata Sonwane", id: "a" },
      { name: "Nitish Chaurasiya", id: "b" },
      { name: "Play Review Demo", id: "d" },
      { name: "Other", id: "x", tags: ["TAG"] },
    ],
    leads: [
      {
        id: "l",
        assignedSalesPersonId: "a",
        createdAt: date,
        priority: "Hot",
        followUps: [{ dueAt: date, completed: true }],
      },
    ],
  };
  const calls = ["a", "b", "d"].map((id) => ({
    id,
    startedAt: date,
    salespersonId: id,
    durationSeconds: 45,
    connected: true,
    leadId: id === "a" ? "l" : "",
  }));
  const { people, tags } = summarize(
    state,
    [...calls, ...calls],
    [{ crmLeadId: "l", createdAt: date, amountPaid: 45 }],
    t,
    t + 1,
  );
  assert.deepEqual(tags, ["BJS", "LP", "PAW", "TAG"]);
  assert.deepEqual(
    people.map((p) => p.tags),
    [["LP"], ["BJS"], ["TAG"]],
  );
  assert.deepEqual(
    people.map((p) => p.talkSeconds),
    [45, 45, 0],
  );
  assert.equal(people[0].followUpsDone, 1);
  assert.equal(people[0].receivedPaise, 4500);
  assert.equal(people[0].contactedLeads, 1);
  assert.equal(summarize(state, calls, [], t - 1, t).people[0].newLeads, 0);
});
