import test from "node:test";
import assert from "node:assert/strict";
import { applyCallFlowEvent, callDurationLabel, callFlowDispositions, leadToCallFlow, normalizedCallPhone } from "../lib/callflow-connector.ts";
import type { Lead } from "../lib/types.ts";

function lead(): Lead {
  const now = "2026-08-22T08:00:00.000Z";
  return {
    id: "lead-1", name: "Assigned Lead", mobile: "9999999999", email: "", city: "Ahmedabad", state: "Gujarat", country: "India",
    source: "Dashboard", stage: "Contacted", priority: "Warm", assignedTo: "Sales One",
    interest: "Coaching", revenuePotential: 0, score: 50, sourceDetails: [], notes: [], callHistory: [], whatsappHistory: [], workshopsAttended: [], paymentHistory: [], certificates: [], familyAccounts: [], tags: [], bestTime: "",
    activities: [], followUps: [{ id: "follow-1", dueAt: now, type: "Call", note: "Discuss plan", completed: false, createdAt: now }],
    nextFollowUp: now, createdAt: now, updatedAt: now,
  };
}

test("CallFlow completion closes the matching dashboard follow-up", () => {
  const result = applyCallFlowEvent(lead(), {
    eventUuid: "event-1", entityType: "FOLLOW_UP", entityId: "follow-1", operation: "COMPLETE",
    payload: { leadId: "lead-1", completedAt: Date.parse("2026-08-22T09:00:00.000Z") },
  }, "Sales One");
  assert.equal(result.followUps?.[0]?.completed, true);
  assert.equal(result.nextFollowUp, "");
  assert.match(result.activities?.[0]?.message || "", /completed/i);
});

test("CallFlow dispositions are recorded in dashboard activity and notes", () => {
  const result = applyCallFlowEvent(lead(), {
    eventUuid: "event-2", entityType: "CALL_DISPOSITION", entityId: "disposition-1", operation: "CREATE",
    payload: { leadId: "lead-1", dispositionCode: "INTERESTED", note: "Send brochure", createdAt: Date.parse("2026-08-22T09:00:00.000Z") },
  }, "Sales One");
  assert.match(result.callHistory.at(-1) || "", /interested/i);
  assert.ok(result.notes.includes("Send brochure"));
});

test("call duration and phone helpers provide dashboard-safe values", () => {
  assert.equal(callDurationLabel(0), "0s");
  assert.equal(callDurationLabel(65), "1m 05s");
  assert.equal(callDurationLabel(3725), "62m 05s");
  assert.equal(normalizedCallPhone("+91 98765-43210"), "9876543210");
  assert.notEqual(normalizedCallPhone("+1 9876543210"), normalizedCallPhone("+91 9876543210"));
});

test("completed calls are written to the lead timeline with salesperson and exact duration", () => {
  const updated = applyCallFlowEvent(lead(), {
    eventUuid: "call-event-1", entityType: "CALL", entityId: "call-1", operation: "CREATE",
    payload: { direction: "OUTGOING", startedAt: 1_786_000_000_000, endedAt: 1_786_000_125_000, durationSeconds: 125 },
  }, "Sales One");
  assert.match(updated.callHistory?.at(-1) || "", /Outgoing call · 2m 05s · Connected · Salesperson: Sales One/);
  assert.equal(updated.activities?.at(-1)?.createdBy, "Sales One");
});

test("wrong number disposition enables Do Not Call protection", () => {
  const result = applyCallFlowEvent(lead(), {
    eventUuid: "event-wrong-number", entityType: "CALL_DISPOSITION", entityId: "disposition-wrong", operation: "CREATE",
    payload: { leadId: "lead-1", dispositionCode: "WRONG_NUMBER", createdAt: Date.parse("2026-08-22T09:00:00.000Z") },
  }, "Sales One");
  assert.equal(result.doNotCall, true);
  assert.equal(result.stage, "Lost");
  assert.ok(result.tags?.includes("Do Not Call"));
});

test("mobile sales workflow exposes every requested disposition", () => {
  const byCode = new Map(callFlowDispositions.map((value) => [value[1], value]));
  for (const code of ["WARM", "INVITE_INTRO", "ONLINE_INTRO", "NEXT_TIME_ATTEND", "INTRO_ATTENDED", "NOT_ELIGIBLE", "GENERATE_MEETING"] as const) assert.ok(byCode.has(code), `${code} is missing`);
  assert.equal(byCode.get("NOT_ELIGIBLE")?.[3], true);
  assert.equal(byCode.get("GENERATE_MEETING")?.[4], true);
});

test("Android lead sync includes source score and quality filters", () => {
  const result = leadToCallFlow(lead(), "sales-user");
  assert.equal(result.campaignId, "Dashboard");
  assert.equal(result.score, 50);
  assert.equal(result.quality, "Warm");
});

test("CallFlow sync preserves the original date of an imported lead", () => {
  const historical = {
    ...lead(),
    createdAt: "2026-09-04T08:00:00.000Z",
    updatedAt: "2026-11-22T06:00:00.000Z",
  };
  const delta = leadToCallFlow(historical, "sales-one");
  assert.equal(delta.createdAt, Date.parse(historical.createdAt));
  assert.equal(delta.updatedAt, Date.parse(historical.updatedAt));
});

test("only answered incoming calls promote a new lead, including late assignments", () => {
  const apply = (stage: Lead["stage"], seconds: number, direction = "INCOMING") =>
    applyCallFlowEvent({ ...lead(), stage }, {
      eventUuid: "link", entityType: "CALL", entityId: "call-1", operation: "UPDATE",
      payload: { direction, startedAt: 1000, endedAt: 1000 + seconds * 1000, durationSeconds: seconds },
    }, "Sales One");
  assert.equal(apply("New Leads", 75).stage, "Contacted");
  assert.equal(apply("New Leads", 0).stage, "New Leads");
  assert.equal(apply("New Leads", 75, "OUTGOING").stage, "New Leads");
  assert.equal(apply("Qualified", 75).stage, "Qualified");
});

import { historicalTarget, previousCall, recoveryPlan } from "../lib/cfl-recover-history.ts";
import type { CallFlowCallRecord } from "../lib/callflow-connector.ts";
import type { PoolClient } from "pg";
test("legacy LP history requires an unambiguous eligible customer and matching contact",()=>{
  const row=lead();
  const old={normalizedPhone:"+91"+row.mobile,name:" assigned  LEAD "};
  assert.equal(historicalTarget(old,[row]),row);
  assert.equal(historicalTarget(old,[row,{...row,id:"other"}]),undefined);
  assert.equal(historicalTarget({...old,name:"Different"},[row]),undefined);
  assert.equal(historicalTarget({...old,email:"a"},[{...row,email:"b"}]),undefined);
});
test("manual result can annotate only one recent connected call of this owner",()=>{
  const call={salespersonId:"a",leadId:"l",connected:true,endedAt:new Date(1000).toISOString()} as CallFlowCallRecord;
  assert.equal(previousCall([call],"a","l",2000),call);
  assert.equal(previousCall([call],"b","l",2000),undefined);
  assert.equal(previousCall([call],"a","l",602000),undefined);
  assert.equal(previousCall([call,call],"a","l",2000),undefined);
  assert.equal(previousCall([{...call,note:"existing"}],"a","l",2000),undefined);
});
test("recovery rejects changed payloads and out-of-feed leads",async()=>{
  const raw=JSON.stringify({leadId:"old",body:"example"});
  const event={eventUuid:"e",entityType:"NOTE",operation:"CREATE",entityId:"n",payload:{raw}};
  const row=lead();
  let eligible=true;
  const tx={query:async(sql:string)=>({rows:sql.includes("pdc_lp_feed")?(eligible?[row]:[]):[
    {event:{...event,payload:raw,createdAt:123},lead:{name:row.name,normalizedPhone:row.mobile}}]})} as unknown as PoolClient;
  assert.deepEqual((await recoveryPlan(tx,"legacy","u",[event],[row])).get("e"),{id:row.id,at:123});
  assert.equal((await recoveryPlan(tx,"legacy","u",[{...event,payload:{raw:raw+" "}}],[row])).size,0);
  eligible=false;
  assert.equal((await recoveryPlan(tx,"legacy","u",[event],[row])).size,0);
});
