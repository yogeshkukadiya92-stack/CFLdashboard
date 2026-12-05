import test from "node:test";
import assert from "node:assert/strict";
import { registrationCrmLabel } from "../lib/registration-crm-label.ts";

test("a matching phone alone does not imply this registration assigned a lead", () => {
  assert.equal(registrationCrmLabel("Diksha", {}), "Existing CRM owner · Diksha");
  assert.equal(registrationCrmLabel("Diksha", { crmLeadId: "lead-1", crmAssignmentStatus: "pending" }), "Existing CRM owner · Diksha");
  assert.equal(registrationCrmLabel("Diksha", { crmLeadId: "lead-1", crmAssignmentStatus: "assigned" }), "Assigned · Diksha");
});

test("missing, unassigned and duplicate CRM records retain their status", () => {
  assert.equal(registrationCrmLabel(undefined, {}), "No CRM lead");
  assert.equal(registrationCrmLabel("", {}), "Unassigned");
  assert.equal(registrationCrmLabel(null, {}), "Duplicate CRM leads");
});
