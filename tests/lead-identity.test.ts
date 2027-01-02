import test from "node:test";
import assert from "node:assert/strict";
import { leadView, mappedCalls, preserveSources } from "../lib/lead-identity.ts";
import type { Lead } from "../lib/types.ts";
const a = {id:"A", assignedSalesPersonId:"owner",name:"Test Person",mobile:"+91 9876543210",stage:"Qualified",
  callHistory:["call","call"], notes:["note"],workshopsAttended:["One"], createdAt:"2025-01-01"} as Lead;
const b = {...a, id:"B",name:" test  person ",mobile:"9876543210",stage:"Contacted",callHistory:["later"],
  workshopsAttended:["Two"],doNotCall:true,notes:["note B"],createdAt:"2026-01-01"} as Lead;
test("one lead, original attempts and history after repeated saves",()=>{
  let raw = [b,a];
  for (let i=0;i<3;i++) {
    const {leads,aliases}=leadView(raw);
    assert.equal(leads.length,1);
    assert.equal(leads[0].id,"A");
    assert.equal(leads[0].stage,"Qualified");
    assert.equal(leads[0].doNotCall,true);
    assert.deepEqual(leads[0].callHistory,["call","call","later"]);
    assert.deepEqual(leads[0].workshopsAttended,["One","Two"]);
    assert.deepEqual(mappedCalls([{leadId:"A"},{leadId:"B"}],aliases),[{leadId:"A"},{leadId:"A"}]);
    raw=preserveSources(raw,leads);
    assert.equal(raw.length,2);
  }
});
test("shared numbers, other owners, placeholder names and conflicting emails remain separate",()=>{
  for (const other of [{name:"Different Person"},{assignedSalesPersonId:"different"},{mobile:"9999999999"}])
    assert.equal(leadView([a,{...b,...other}]).leads.length,2);
  assert.equal(leadView([{...a,email:"one@test.local"},{...b,email:"two@test.local"}]).leads.length,2);
  assert.equal(leadView([{...a,name:"Unknown"},{...b,name:"Unknown"}]).leads.length,2);
});
test("a call on the secondary record resolves new status only when connected",()=>{
  const pair = [a,b].map(row=>({...row, stage:"New Leads" as const, doNotCall:false}));
  assert.equal(leadView(pair,[{leadId:"B",connected:true}]).leads[0].stage,"Contacted");
  assert.equal(leadView(pair,[{leadId:"B",connected:false}]).leads[0].stage,"New Leads");
});

import { restoredCalls } from "../lib/lead-identity.ts";
test("history replay is scoped to the assigned salesperson and unique call IDs",()=>{
  const row = {id:"one",leadId:"B",salespersonId:"owner",startedAt:"2026-01-01T00:00:00Z",
    endedAt:"2026-01-01T00:01:20Z",durationSeconds:75} as import("../lib/callflow-connector.ts").CallFlowCallRecord;
  const calls=restoredCalls([a,b],[row,row,{...row,id:"two",salespersonId:"other"},{...row,id:"three",leadId:"C"}],"owner","user",0);
  assert.equal(calls.length,1);
  assert.equal(calls[0].endedAt-calls[0].answeredAt!,75000);
  assert.equal(restoredCalls([a,b],[row],"owner","user",calls[0].endedAt).length,0);
});

test("restore explicit outgoing no-answer events without treating missed calls as retries",async()=>{
 const {restoredCalls}=await import("../lib/lead-identity.ts");
 const rows=["Not connected","NO ANSWER","Missed","Busy"].map((outcome,i)=>({id:String(i),outcome,leadId:"a",salespersonId:"s",durationSeconds:0,connected:false,direction:i===2?"INCOMING":"OUTGOING",startedAt:"2027-01-01T10:00:00Z",endedAt:"2027-01-01T10:00:00Z"}));
 const calls=restoredCalls([{id:"a"}] as Parameters<typeof restoredCalls>[0],rows as Parameters<typeof restoredCalls>[1],"s","u",0);
 assert.deepEqual(calls.map(c=>c.failureReason),["Outgoing call not connected","Outgoing call not connected",null,null]);
});
