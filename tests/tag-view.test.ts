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
      notes: ["Visible call note"],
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

test("tag salespeople expose assigned leads and recorded assignment dates", () => {
  const input = {
    ...state,
    salesPeople: [{ id: "sp", name: "LP Sales", tag: "LP" }],
    leads: [...state.leads, { id: "owned", name: "Owned", assignedTo: "LP Sales", assignedSalesPersonId: "sp", activities: [{ type: "assignment", createdAt: "2026-12-15T10:00:00Z" }] }],
  } as unknown as Parameters<typeof tagView>[0];
  const result = tagView(input, "LP");
  assert.ok(result.leadIds.includes("owned"));
  const row = result.tables["Assigned leads"].find((r) => r.Name === "Owned");
  assert.equal(row?.Date, "2026-12-15T10:00:00Z");
  assert.equal(result.tables["Salesperson report"].find((r) => r.Owner === "LP Sales")?.Leads, 1);
  assert.ok(!tagView(input, "LP", "a").leadIds.includes("owned"));
});

test("workshop drilldown cannot access workshops outside the tag", () => {
  assert.ok(Object.values(tagView(state, "LP", "b").tables).every((rows) => !rows.length));
  const result = tagView(state, "LP", "a");
  assert.equal(result.tables.Workshops.length, 1);
  assert.equal(result.tables.Workshops[0]["Workshop ID"], "a");
  assert.equal(result.tables.Registrations.length, 1);
});

test("salesperson roster only lists explicitly matching profile tags, including people without leads", () => {
  const input = {
    ...state,
    salesPeople: [
      { id: "lp", name: "LP Sales", tags: [" lp ", "Other"] },
      { id: "idle", name: "LP No Leads", tag: "LP" },
      { id: "other", name: "Other Sales", tag: "LPP" },
      { id: "legacy", name: "Legacy Sales" },
    ],
    leads: [
      { id: "one", name: "One", interest: "Growth", assignedTo: "Other Sales" },
      { id: "two", name: "Two", interest: "Growth", assignedTo: "Legacy Sales" },
      { id: "three", name: "Three", interest: "Growth", assignedTo: "LP Sales" },
    ],
    registrations: [],
  } as unknown as Parameters<typeof tagView>[0];
  for (const workshopId of [undefined, "a"]) {
    const result = tagView(input, "LP", workshopId);
    assert.deepEqual(result.tables["Salesperson report"].map((r) => r.Owner), ["LP Sales", "LP No Leads"]);
    assert.equal(result.monitoring.leads.length, 3, "tagging the roster must not hide workshop leads");
  }
  input.salesPeople![0].tags = ["LPP"];
  assert.deepEqual(tagView(input, "LP").tables["Salesperson report"].map((r) => r.Owner), ["LP No Leads"]);
});

test("legacy form titles resolve by workshop ID while ambiguous unlinked leads remain private", () => {
  const input = { ...state,
    forms: [{ workshopId: "a", title: "Previous inquiry form" }, { workshopId: "a", title: "Registration" }, { workshopId: "b", title: "Registration" }],
    leads: [
      { id: "old-title", name: "Old form", interest: "Previous inquiry form", notes: ["Saved note"] },
      { id: "linked", name: "Linked", interest: "Registration", notes: ["Linked note"] },
      { id: "unlinked", name: "Private", interest: "Registration", notes: ["PRIVATE"] },
      { id: "other", name: "Other", interest: "Hidden", notes: ["PRIVATE"] },
      { id: "unresolved", interest: "Previous inquiry form", sourceDetails: ["Manual: Unknown workshop"], notes: ["PRIVATE"] },
    ],
  } as unknown as Parameters<typeof tagView>[0];
  const result = tagView(input, "LP", "a");
  assert.deepEqual(result.leadIds, ["old-title", "linked"]);
  assert.equal(result.tables["Call notes"].length, 2);
  assert.equal(result.monitoring.leads.find((l) => l.leadId === "old-title")?.workshop, "Growth");
  assert.equal(JSON.stringify(result).includes("PRIVATE"), false);
});
