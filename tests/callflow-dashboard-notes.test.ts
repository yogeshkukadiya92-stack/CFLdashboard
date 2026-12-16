import { test } from "node:test";
import assert from "node:assert/strict";
import { dashboardBackupNotes, withDashboardNotes } from "../lib/callflow-dashboard-notes.ts";
import { tagView } from "../lib/tag-view.ts";
import type { Lead } from "../lib/types";

const users = [{ id: "sales-akshata", name: "Akshata Sonwane" }];
const at = Date.parse("2026-12-14T16:38:38+05:30");
const record = (id: string, leadId = "allowed") => ({ user_id: users[0].id, row_data: { id, leadId, body: "Status: Hot details send", createdBy: "Akshata Sonwane", createdAt: at } });

test("backed-up notes keep original authors and timestamps and reject unrelated leads/accounts", () => {
  const notes = dashboardBackupNotes([
    record("one"), record("one"), record("private", "hidden"),
    { ...record("foreign"), user_id: "other-tenant-user" },
    { ...record("mapped", "device-local-id"), server_lead_id: "allowed" },
    { ...record("unknown-date"), row_data: { ...record("unknown-date").row_data, createdAt: 0, createdBy: "local-user" } },
  ], ["allowed"], users);
  assert.equal(notes.length, 3);
  assert.equal(notes[0].activity.createdBy, "Akshata Sonwane");
  assert.equal(notes[0].activity.createdAt, "2026-12-14T11:08:38.000Z");
  assert.equal(notes[1].leadId, "allowed");
  assert.equal(notes[2].activity.createdAt, "");
  assert.equal(notes[2].activity.createdBy, "Akshata Sonwane");
});

test("55 restored notes reach tag report and timeline without duplicates or private records", () => {
  const notes = dashboardBackupNotes(Array.from({ length: 55 }, (_, i) => record(`note-${i}`)), ["allowed"], users);
  const lead = { id: "allowed", name: "Participant", interest: "Visible", assignedTo: "Akshata Sonwane", activities: [notes[0].activity] } as Lead;
  assert.equal(withDashboardNotes([lead], notes)[0].activities?.length, 55);
  assert.equal(lead.activities?.length, 1);
  const state = { salesPeople: [{ id: "akshata", name: "Akshata Sonwane", tag: "LP" }], workshops: [{ id: "visible", name: "Visible", tag: "LP" }], leads: [lead], registrations: [], attendanceSessions: [], attendanceEntries: [] } as unknown as Parameters<typeof tagView>[0];
  const view = tagView(state, "LP", undefined, { notes });
  assert.equal(view.tables["Call notes"].length, 55);
  assert.equal(view.tables["Salesperson report"][0]["Notes added"], 55);
  assert.equal(view.monitoring.leads[0].timeline.filter((a) => a.type === "note").length, 55);
  assert.equal(tagView(state, "PRIVATE", undefined, { notes }).tables["Call notes"].length, 0);
});
