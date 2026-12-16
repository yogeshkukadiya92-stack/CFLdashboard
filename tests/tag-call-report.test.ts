import { test } from "node:test";
import assert from "node:assert/strict";
import { contactOutcome, tagCallNotes, tagContactStats } from "../lib/tag-call-report.ts";
import type { Lead } from "../lib/types";

test("unsuccessful attempts and plain notes do not count as contact", () => {
  for (const message of ["Not connected", "Not Interested: Wrong Number", "No Response", "Busy", "Not Reachable", "Switched Off"])
    assert.equal(contactOutcome(message), "No");
  assert.equal(contactOutcome("Call outcome: Not Interested · Too expensive"), "Yes");
  assert.equal(contactOutcome("Call result: CALL_BACK_LATER"), "Yes");
  assert.equal(contactOutcome("Shared workshop details"), "Unknown");
});

test("notes preserve author/date, mirrored history is excluded and people are counted once", () => {
  const leads = [{ id: "one", name: "One", mobile: "DEMO-1", assignedTo: "Current owner",
    activities: [
      { id: "c1", type: "call", createdBy: "Original salesperson", createdAt: "2026-12-15T10:00:00Z", message: "Connected · Discussed fees" },
      { id: "c2", type: "call", createdBy: "Original salesperson", createdAt: "2026-12-16T10:00:00Z", message: "Connected · Follow up" },
      { id: "n1", type: "note", createdBy: "Original salesperson", createdAt: "2026-12-16T11:00:00Z", message: "Asked for details" },
    ], callHistory: ["Connected · Discussed fees", "Connected · Follow up"], notes: ["Asked for details", "Legacy note"] },
    { id: "two", name: "Two", mobile: "DEMO-2", assignedTo: "Current owner", activities: [{ type: "call", message: "Not connected", createdAt: "2026-12-16T10:00:00Z" }] },
  ] as unknown as Lead[];
  const rows = tagCallNotes(leads);
  assert.equal(rows.length, 5);
  assert.equal(rows.find((r) => r.Notes === "Legacy note")?.Date, "");
  assert.equal(rows.find((r) => r.Notes === "Connected · Follow up")?.Owner, "Original salesperson");
  assert.deepEqual(tagContactStats(rows), { "Call records": 3, "People called": 2, "People contacted": 1, "Notes added": 2 });
  assert.equal(tagContactStats(rows.filter((r) => r.Date.startsWith("2026-12-15")))["People contacted"], 1);
});

test("imported calls expose notes only for permitted leads and deduplicate event IDs", () => {
  const leads = [{ id: "one", name: "One", assignedTo: "Current owner", mobile: "DEMO-1", activities: [{ id: "evt", type: "call", message: "Connected", createdAt: "2026-12-15T10:00:00Z" }] }] as unknown as Lead[];
  const calls = [
    { id: "call1", eventUuid: "evt", leadId: "one", connected: true, startedAt: "2026-12-15T10:00:00Z", note: "Mirror" },
    { id: "call2", leadId: "one", connected: false, startedAt: "2026-12-16T10:00:00Z", note: "Try tomorrow", salespersonName: "Previous owner" },
    { id: "secret", leadId: "other", connected: true, startedAt: "2026-12-16T10:00:00Z", note: "PRIVATE" },
  ];
  const rows = tagCallNotes(leads, [...calls, calls[1]]);
  assert.equal(rows.length, 2);
  assert.ok(rows.some((r) => r.Notes.includes("Try tomorrow") && r.Owner === "Previous owner"));
  assert.ok(!JSON.stringify(rows).includes("PRIVATE"));
});
