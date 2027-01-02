import assert from "node:assert/strict";
import test from "node:test";
import { callFlowLeadScope } from "../lib/callflow-lead-scope.ts";
import { assignRegistrationLeads } from "../lib/registration-sales-assignment.ts";
import { normalizeLead } from "../lib/lead-utils.ts";

test("A to B to C transfers remove cached leads and follow-ups without owner history", () => {
  const people = ["A", "B", "C"].map(name => ({ id: `sales-${name}`, name }));
  let leads = [normalizeLead({ id: "lead", mobile: "9876543210", assignedSalesPersonId: people[0].id,
    assignedTo: "A", followUps: [{ id: "follow", type: "Call", dueAt: "2026-12-17T10:00:00Z", completed: false }] })];
  for (const person of people.slice(1)) {
    leads = assignRegistrationLeads(leads, [{ id: "reg", mobile: "9876543210", fullName: "Test", workshopId: "workshop" } as Parameters<typeof assignRegistrationLeads>[1][number]], person).leads;
  }
  assert.deepEqual(leads[0].previousSalesPersonIds, []);
  for (const person of people) {
    const result = callFlowLeadScope(leads, person.id, person.name);
    const cachedLeads = new Set(["lead"]);
    const cachedFollowUps = new Set(["follow"]);
    // Removals must be replayable even if the previous sync response was lost.
    for (let sync = 0; sync < 2; sync++) {
      for (const id of result.deletedLeadIds) cachedLeads.delete(id);
      for (const id of result.deletedFollowUpIds) cachedFollowUps.delete(id);
    }
    assert.equal(cachedLeads.has("lead"), person.name === "C");
    assert.equal(cachedFollowUps.has("follow"), person.name === "C");
    assert.equal(result.assignedLeads.length, person.name === "C" ? 1 : 0);
  }
});

test("current ownership overrides history, including reassignment back to an old owner", () => {
  const lead = normalizeLead({ id: "lead", assignedSalesPersonId: "A", assignedTo: "Same name", previousSalesPersonIds: ["A", "B"] });
  assert.deepEqual(callFlowLeadScope([lead], "A", "Same name").deletedLeadIds, []);
  assert.deepEqual(callFlowLeadScope([lead], "B", "Same name").deletedLeadIds, ["lead"]);
});

test("legacy name ownership and clearing assignment reconcile stale copies", () => {
  const lead = normalizeLead({ id: "lead", assignedTo: "A" });
  assert.equal(callFlowLeadScope([lead], "sales-A", "A").assignedLeads.length, 1);
  assert.deepEqual(callFlowLeadScope([{ ...lead, assignedTo: "" }], "sales-A", "A").deletedLeadIds, ["lead"]);
});

test("LP scope requires both owner and eligible workshop, other accounts keep original scope",()=>{
  const leads=["lp","bjs","other"].map(id=>normalizeLead({id,assignedSalesPersonId:id==="other"?"B":"A",mobile:"9876543210"}));
  const scoped=callFlowLeadScope(leads,"A","Seller",new Set(["lp","other"]));
  assert.deepEqual(scoped.assignedLeads.map(l=>l.id),["lp"]);
  assert.deepEqual(scoped.deletedLeadIds,["bjs","other"]);
  assert.equal(callFlowLeadScope(leads,"A","Seller").assignedLeads.length,2);
});
