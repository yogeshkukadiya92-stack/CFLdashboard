import test from "node:test";
import assert from "node:assert/strict";
import { restoredCalls } from "../lib/lead-identity.ts";
import type { CallFlowCallRecord } from "../lib/callflow-connector.ts";
test("only a verified login replays its own standalone calls without admitting transferred leads", () => {
  const c = {
    id: "call",
    salespersonId: "a",
    leadId: "",
    startedAt: "2026-12-01T00:00:00Z",
    endedAt: "2026-12-01T00:01:00Z",
    durationSeconds: 50,
  } as CallFlowCallRecord;
  const calls = [
    c,
    c,
    { ...c, id: "other", salespersonId: "b" },
    { ...c, id: "lost", leadId: "unassigned" },
  ];
  assert.deepEqual(restoredCalls([], calls, "a", "user", 0), []);
  const result = restoredCalls([], calls, "a", "user", 0, true);
  assert.deepEqual(
    result.map((x) => [x.id, x.employeeId, x.leadId]),
    [["call", "user", null]],
  );
  assert.deepEqual(
    restoredCalls([], calls, "a", "user", result[0].endedAt, true),
    [],
  );
});
import {
  historyPosition,
  markHistory,
  legacyTime,
  tagOwnedLead,
} from "../lib/cfl-replay.ts";
test("each login replays once, preserving central pagination and CRM tags", () => {
  const binding = {
    userId: "one",
    profile: "p",
    tag: "BJS",
    test: false,
    epoch: 100,
  } as const;
  for (const central of [false, true]) {
    const raw = central ? '{"v":1,"leads":["date","id"]}' : "120|calls1";
    const old = Buffer.from(raw).toString("base64url");
    assert.equal(historyPosition(old, binding), null);
    const next = markHistory(old, binding, central);
    assert.equal(historyPosition(next, binding), next);
    assert.equal(historyPosition(next, { ...binding, userId: "two" }), null);
    if (central)
      assert.deepEqual(
        JSON.parse(Buffer.from(next, "base64url").toString()).leads,
        ["date", "id"],
      );
    else assert.equal(legacyTime(next), 120);
  }
  const lead = {
    assignedUserId: "p",
    version: 10,
    updatedAt: 10,
    tags: ["Hot", "Do Not Call"],
  };
  assert.deepEqual(tagOwnedLead(lead, binding), {
    assignedUserId: "one",
    version: 100,
    updatedAt: 100,
    tags: [...lead.tags, "BJS"],
  });
});
import { historyScope, demoLead, testLogin } from "../lib/cfl-roster.ts";
test("unreviewed accounts, matching display names and transferred demo rows grant nothing", () => {
  assert.equal(historyScope("Akshata Sonwane", "LP"), undefined);
  assert.equal(testLogin({ userId: "test", salesPersonId: "BJS" }), false);
  assert.equal(demoLead("live-lead", "play-review-p", "play-review-p"), false);
  assert.equal(demoLead("play-review-lead", "play-review-p", "another"), false);
  assert.equal(
    demoLead("play-review-lead", "play-review-p", "play-review-p"),
    true,
  );
});
