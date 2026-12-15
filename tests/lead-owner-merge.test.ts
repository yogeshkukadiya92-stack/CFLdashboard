import assert from "node:assert/strict";
import test from "node:test";
import { preserveLeadOwners } from "../lib/lead-owner-merge.ts";
import { normalizeLead, createLeadActivity } from "../lib/lead-utils.ts";

const owner = (name: string, day: number) => normalizeLead({
  id: "lead", assignedTo: name, assignedSalesPersonId: name, assignedSalesPersonCode: "SP-" + name,
  activities: [createLeadActivity("assignment", name, "Admin", new Date(2026,11,day).toISOString())]
});

test("a stale CRM save with a newer note cannot reverse a workshop transfer", () => {
  const saved = owner("Diksha", 15);
  const stale = owner("Nitish", 14);
  stale.activities!.unshift(createLeadActivity("note", "Keep", "Admin", "2026-12-16T10:00:00Z"));
  const [result] = preserveLeadOwners([saved], [stale]);
  assert.equal(result.assignedTo, "Diksha");
  assert.equal(result.assignedSalesPersonId, "Diksha");
  assert.equal(result.assignedSalesPersonCode, "SP-Diksha");
  assert.ok(result.activities?.some(a => a.message === "Keep"));
  assert.deepEqual(preserveLeadOwners([result], [result]), [result]);
});

test("a later explicit transfer or unassignment still wins", () => {
  for (const next of [owner("Prakash", 16), owner("", 16)]) {
    assert.deepEqual(preserveLeadOwners([owner("Diksha", 15)], [next]), [next]);
  }
});
