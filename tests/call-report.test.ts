import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";
import * as XLSX from "xlsx";
import {
  callReportBounds, callReportCells, callReportHeaders, callReportStatusCounts,
  filterCallReportRows, importedCallReportQuery, nativeCallReportQuery,
} from "../lib/call-report.ts";
import type { CallFlowCallRecord } from "../lib/callflow-connector.ts";

test("report validates dates and sends inclusive IST calendar dates as half-open timestamp bounds", () => {
  assert.deepEqual(callReportBounds("2026-08-22", "2026-08-22"), {
    start: "2026-08-21T18:30:00.000Z", end: "2026-08-22T18:30:00.000Z",
  });
  assert.equal(callReportBounds("2026-02-30", "2026-03-01"), null);
  assert.equal(callReportBounds("2026-08-23", "2026-08-22"), null);
  assert.equal(callReportBounds("", "2026-08-22"), null);
});

const raw = [
  ["before", "2026-08-21T18:29:59.999Z", "a", "Busy"],
  ["start", "2026-08-21T18:30:00Z", "a", "Connected"],
  ["busy", "2026-08-22T00:00:00Z", "b", "BUSY"],
  ["last", "2026-08-22T18:29:59.999999Z", "a", "NO_ANSWER"],
  ["midnight", "2026-08-22T18:30:00Z", "a", "Not connected"],
  ["imported", "2026-08-24T01:00:00Z", "b", "No Answer"],
  ["week-end", "2026-08-28T23:59:59+05:30", "b", "Missed"],
  ["week-after", "2026-08-29T00:00:00+05:30", "a", "Connected"],
].map(([id, startedAt, salespersonId, outcome]): CallFlowCallRecord => ({
  id, startedAt, salespersonId, outcome, eventUuid: id, leadId: id, leadName: id,
  salespersonName: "Same Name", campaign: "Campaign", phone: "0123456789",
  direction: "OUTGOING", endedAt: "", durationSeconds: outcome === "Connected" ? 15 : 0,
  connected: outcome === "Connected",
  source: ["busy", "imported", "week-after"].includes(id) ? "External call history" : "android_call_log",
}));

const dbUrl = process.env.CALL_REPORT_TEST_DATABASE_URL;
test("one day and one week reconcile PostgreSQL call rows, separate statuses and Excel", { skip: !dbUrl }, async () => {
  const db = new pg.Client({ connectionString: dbUrl });
  await db.connect();
  try {
    await db.query("SET TIME ZONE 'America/Los_Angeles'");
    await db.query("CREATE TEMP TABLE app_state (id int, integrations jsonb)");
    await db.query("CREATE TEMP TABLE cfl_imported_calls (payload jsonb, imported_at timestamptz DEFAULT now())");
    await db.query("INSERT INTO app_state VALUES (1, $1)", [
      JSON.stringify({ callflow: { callRecords: raw.filter((row) => row.source !== "External call history") } }),
    ]);
    await db.query("INSERT INTO cfl_imported_calls (payload) SELECT * FROM jsonb_array_elements($1::jsonb)", [
      JSON.stringify(raw.filter((row) => row.source === "External call history")),
    ]);

    const filters = { salesperson: "", campaign: "", status: "" };
    for (const { to, ids, counts } of [
      { to: "2026-08-22", ids: ["last", "busy", "start"], counts: { Busy: 1, Connected: 1, "No answer": 1 } },
      { to: "2026-08-28", ids: ["week-end", "imported", "midnight", "last", "busy", "start"],
        counts: { Busy: 1, Connected: 1, Missed: 1, "No answer": 2, "Not connected": 1 } },
    ]) {
      const bounds = callReportBounds("2026-08-22", to)!;
      const values = [bounds.start, bounds.end];
      const native = await db.query<{ payload: CallFlowCallRecord }>(nativeCallReportQuery, values);
      const imported = await db.query<{ payload: CallFlowCallRecord }>(importedCallReportQuery, values);
      const records = [...native.rows, ...imported.rows].map(({ payload }) => payload);
      const rows = filterCallReportRows(records, filters);
      assert.deepEqual(rows.map(({ id }) => id), ids);
      const statusCounts = callReportStatusCounts(rows);
      assert.deepEqual(Object.fromEntries(statusCounts), counts);
      assert.equal(statusCounts.reduce((total, [, count]) => total + count, 0), ids.length);
      assert.deepEqual(filterCallReportRows(records, { ...filters, salesperson: "a", status: "No answer" }).map(({ id }) => id), ["last"]);

      const cells = [callReportHeaders, ...rows.map((row) => [...callReportCells(row)])];
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(cells), "Calls");
      const exported = XLSX.read(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }), { type: "buffer" });
      assert.deepEqual(XLSX.utils.sheet_to_json(exported.Sheets.Calls, { header: 1 }), cells);
    }
  } finally {
    await db.end();
  }
});

test("lead CSV uses one row per linked lead, intersecting multi-select filters and preserving column order", async () => {
  const { callingReportLeadCsv, leadAssignmentTags, leadCallRows, matchesLeadReportTags, workshopAssignmentTags } = await import("../lib/calling-report-leads.ts");
  const workshopTags = workshopAssignmentTags([{ name: "Coaching A", tags: ["A", "C"] }, { name: "Coaching B", tag: "B" }]);
  const leads = new Map(["one", "two", "three"].map((id, index) => [id, {
    id, name: id === "one" ? '=example "quote"' : id,
    tags: index === 0 ? ["Warm"] : ["Hot"], assignedTo: "Caller",
    interest: index === 2 ? "Coaching B" : "Coaching A",
  } as import("../lib/types.ts").Lead]));
  const assignments = new Map([...leads].map(([id, lead]) => [id, leadAssignmentTags(lead, workshopTags)]));
  const matching = new Set([...leads].filter(([id, lead]) =>
    matchesLeadReportTags(lead, ["Warm", "Hot"], ["A", "D"], assignments.get(id) ?? [])).map(([id]) => id));
  assert.deepEqual([...matching], ["one", "two"]);
  assert.deepEqual(assignments.get("one"), ["A", "C"]);
  const calls = [
    { ...raw[1], leadId: "one", salespersonId: "a" },
    { ...raw[2], leadId: "one", salespersonId: "b" },
    { ...raw[3], leadId: "two", salespersonId: "c" },
    { ...raw[4], leadId: "two", salespersonId: "b" },
    { ...raw[5], leadId: "three", salespersonId: "a" },
  ];
  const filtered = filterCallReportRows(calls, { salespeople: ["a", "b"], campaign: "", status: "" }, matching);
  const rows = leadCallRows(filtered, leads, assignments);
  assert.deepEqual(rows.map(row => [row.lead.id, row.attempts, row.latest.id]), [["two", 1, "midnight"], ["one", 2, "busy"]]);
  assert.equal(callingReportLeadCsv(rows, ["Assignment Tags", "No of Attempts", "Lead Name"]),
    '"Lead Name","No of Attempts","Assignment Tags"\r\n"two","1","A, C"\r\n"\'=example ""quote""","2","A, C"');
});

test("call annotations are owner scoped, retry safe and retain duration, direction and reminder time", async () => {
  const { applyCallAnnotation } = await import("../lib/call-annotation.ts");
  const row = {...raw[1], leadId: ""};
  const note = { kind: "note", body: "test note", id: "n", updatedAt: 100 };
  assert.equal(applyCallAnnotation([row], "b", row.id, note), false);
  assert.equal(applyCallAnnotation([row], "a", "other", note), false);
  for (let i=0; i<2; i++) assert.ok(applyCallAnnotation([row], "a", row.id, note));
  const follow = {kind:"followUp", id:"f", scheduledAt:Date.UTC(2027,0,3,10,25), updatedAt:200, status:"PENDING"};
  assert.ok(applyCallAnnotation([row], "a", row.id, follow));
  assert.ok(applyCallAnnotation([row], "a", row.id, {...follow, updatedAt:150,status:"CANCELLED"}));
  const cells = callReportCells(row);
  assert.deepEqual(cells.slice(5,8),[15,"test note","OUTGOING"]);
  assert.match(cells[8],/3:55:00.*PENDING/i);
});
