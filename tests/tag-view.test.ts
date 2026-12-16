import { test } from "node:test";
import assert from "node:assert/strict";
import { tagView } from "../lib/tag-view.ts";

const state = {
  workshops: [
    { id: "a", name: "Growth", tag: "LP, Team" },
    { id: "b", name: "Hidden", tag: "LPP" },
    { id: "c", name: "Shared", tag: "LP" },
    { id: "d", name: "Shared", tag: "LPP" },
  ],
  registrations: [
    { workshopId: "a", fullName: "Alice", crmLeadId: "linked" },
    { workshopId: "b", fullName: "Hidden", crmLeadId: "mixed" },
  ],
  attendanceSessions: [
    { id: "1", workshopId: "a" },
    { id: "2", workshopId: "b" },
  ],
  attendanceEntries: [
    { sessionId: "1", workshopId: "a", attendeeName: "Alice" },
    { sessionId: "2", workshopId: "a", attendeeName: "Hidden" },
  ],
  leads: [
    {
      id: "linked",
      name: "Alice",
      notes: ["Hidden"],
      followUps: [{ type: "Call", note: "Hidden" }],
    },
    { id: "manual", interest: "growth" },
    { id: "mixed", interest: "Growth" },
    { id: "other", interest: "Hidden" },
    { id: "unknown", tags: ["LP"] },
    { id: "ambiguous", interest: "Shared" },
    { id: "merged", interest: "Growth", sourceDetails: ["Manual: Hidden"] },
  ],
} as unknown as Parameters<typeof tagView>[0];
test("tag isolates related records and omits private fields", () => {
  const view = tagView(state, " lp ");
  assert.deepEqual(view.leadIds, ["linked", "manual"]);
  assert.equal(view.tables.Attendance.length, 1);
  assert.equal(view.tables["Follow-ups"].length, 1);
  assert.equal(view.tables.Workshops.length, 2);
  assert.equal(JSON.stringify(view).includes("Hidden"), false);
  assert.equal(tagView(state, "Team").tables.Workshops.length, 1);
});
test("removed or blank tag returns no records", () => {
  for (const tag of ["", "gone"])
    assert.ok(
      Object.values(tagView(state, tag).tables).every((rows) => !rows.length),
    );
});
