import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTagMonitoring, monitorStatus } from "../lib/tag-monitoring.ts";
import type { Lead, RegistrationEntry } from "../lib/types";
const now = Date.parse("2026-12-16T12:00:00Z");
const hours = (n: number) => new Date(now - n * 3_600_000).toISOString();
const lead = (overrides: Partial<Lead> = {}) => ({ id: "l1", name: "Participant", assignedTo: "Owner", mobile: "DEMO-1", stage: "New Leads", createdAt: hours(30), ...overrides } as Lead);
const reg = (overrides: Partial<RegistrationEntry> = {}) => ({ id: "r1", workshopId: "w1", fullName: "Participant", crmLeadId: "l1", createdAt: hours(30), ...overrides } as RegistrationEntry);
const run = (leads: Lead[], registrations: RegistrationEntry[] = [], calls: Parameters<typeof buildTagMonitoring>[0]["calls"] = []) => buildTagMonitoring({ leads, registrations, calls, workshopNames: new Map([["w1", "Workshop"]]), now }).leads;
const activity = (message: string, at: string) => ({ id: message, type: "call" as const, message, createdAt: at });

test("every unlinked form remains visible, unassigned and overdue", () => {
  const [item] = run([], [reg()]);
  assert.equal(item.name, "Participant");
  assert.equal(item.sla, "Overdue");
  assert.equal(item.unassigned, true);
  assert.ok(item.advice.some((s) => s.includes("CRM link")));
});
test("SLA starts at submission even after lead creation or reassignment", () => {
  const [item] = run([lead({ createdAt: hours(2), activities: [{ id: "assign", type: "assignment", message: "Reassigned", createdAt: hours(1) }] })], [reg()]);
  assert.equal(item.sla, "Overdue");
  assert.equal(item.deadline, hours(6));
});
test("earliest genuine post-submission conversation decides on-time versus late", () => {
  const events = [activity("Call outcome: Connected", hours(1)), activity("Call outcome: No Response", hours(29)), activity("Call outcome: Connected", hours(28))];
  const [onTime] = run([lead({ activities: events })], [reg()]);
  assert.equal(onTime.sla, "On time");
  assert.equal(onTime.firstContactAt, hours(28));
  const [late] = run([lead({ activities: [events[0]] })], [reg()]);
  assert.equal(late.sla, "Contacted late");
});
test("attempts, future conversations and conversations before a new form do not fulfil SLA", () => {
  for (const activities of [[activity("Not connected", hours(1))], [activity("Connected", hours(-1))], [activity("Connected", hours(40))], [{ ...activity("We should call this interested person", hours(1)), type: "note" as const }]]) {
    const [item] = run([lead({ activities })], [reg()]);
    assert.equal(item.sla, "Overdue");
    assert.equal(item.probability, "Unknown");
  }
});
test("deadline boundaries, missing dates and undated contact are explicit", () => {
  assert.equal(run([lead({ createdAt: hours(20) })])[0].sla, "Due soon");
  assert.equal(run([lead({ createdAt: hours(24) })])[0].sla, "Overdue");
  assert.equal(run([lead({ createdAt: "invalid" })])[0].sla, "Unknown");
  assert.equal(run([lead({ callHistory: ["Connected: interested"] })])[0].contact, "Date unknown");
  assert.equal(run([lead({ callHistory: ["Connected: interested"] })])[0].sla, "Unknown");
});
test("completed tasks do not become overdue and missing next actions are flagged", () => {
  const [item] = run([lead({ nextFollowUp: hours(1), followUps: [{ id: "task", dueAt: hours(1), completed: true, type: "Call" }] as Lead["followUps"] })]);
  assert.equal(item.followUpOverdue, false);
  assert.equal(item.missingNextAction, true);
  assert.equal(run([lead({ nextFollowUp: hours(1) })])[0].followUpOverdue, true);
  assert.equal(run([lead({ stage: "Won", nextFollowUp: hours(1) })])[0].followUpOverdue, false);
});
test("imported/native connected calls qualify and stay isolated by lead", () => {
  const calls = [{ id: "c1", leadId: "l1", startedAt: hours(28), connected: true, salespersonName: "Owner", note: "Discussed fees" }, { id: "other", leadId: "hidden", startedAt: hours(28), connected: true, note: "PRIVATE" }];
  const [item] = run([lead()], [reg()], [...calls, calls[0]]);
  assert.equal(item.sla, "On time");
  assert.equal(item.timeline.filter((e) => e.id === "call-c1").length, 1);
  assert.equal(JSON.stringify(item).includes("PRIVATE"), false);
});
test("status labels cover unsuccessful and conversational outcomes without invented probability", () => {
  assert.equal(monitorStatus("Call outcome: Not Interested", ""), "Not Interested");
  assert.equal(monitorStatus("Call result: WRONG_NUMBER", ""), "Wrong Number");
  assert.equal(monitorStatus("Call Back Later", ""), "Call Back Requested");
  assert.equal(monitorStatus("Partner discussion requested", ""), "Family / Partner Discussion");
  const [item] = run([lead({ activities: [activity("Interested: Wants a session", hours(28))] })]);
  assert.equal(item.probability, "High");
  assert.ok(!item.probabilityReason.includes("%"));
});

test("missing submission dates are never replaced with CRM creation dates", () => {
  const [item] = run([lead()], [reg({ createdAt: "" })]);
  assert.equal(item.sla, "Unknown");
  assert.equal(item.deadline, "");
});
