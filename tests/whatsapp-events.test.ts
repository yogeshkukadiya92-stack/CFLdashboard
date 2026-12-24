import assert from "node:assert/strict";
import test from "node:test";
import { parseWebhook } from "../lib/whatsapp-events.ts";

const now = 1800000000000;
const from = "919999999999";
const change = {
  field:"messages",
  value:{ messaging_product:"whatsapp", metadata:{phone_number_id:"998877"},
    contacts:[{wa_id:"918888888888",profile:{name:"Other"}},{wa_id:from,profile:{name:"Meera"}}],
    messages:[
      { id:"wamid.a",timestamp:"1800000000",from,type:"text",text:{body:"નમસ્તે"} },
      { id:"wamid.b",timestamp:"1800000000",from,type:"image",image:{caption:"Offer",id:"not retained"} },
      { id:"wamid.c",timestamp:"1800000000",from,type:"interactive",interactive:{button_reply:{title:"Yes"}} },
      { id:"wamid.d",timestamp:"1900000000",from,type:"text",text:{body:"future"} },
      { id:"wamid.e",timestamp:"1800000000",from:"bad",type:"text",text:{body:"invalid"} }
    ], statuses:[{id:"wamid.z",recipient_id:from,status:"read"},{id:"wamid.y",recipient_id:from,status:"unknown"}] }
};
test("accept only WhatsApp message changes, bind the right name, keep captions and skip malformed data",()=>{
  const raw = { object:"whatsapp_business_account",entry:[{id:"123456",changes:[change,{...change,field:"other"}]},
    {id:"123457",changes:[change]}] };
  const batches = parseWebhook(raw,now);
  assert.equal(batches.length,2);
  assert.equal(batches[1].account,"123457");
  assert.equal(batches[0].events.length,4);
  assert.deepEqual(batches[0].events.map(e=>e.kind==="in"?[e.name,e.body]:e.status),
    [["Meera","નમસ્તે"],["Meera","[Image] Offer"],["Meera","Yes"],"read"]);
  assert.deepEqual(parseWebhook({...raw,object:"other"}),[]);
  assert.deepEqual(parseWebhook({entry:[null]}),[]);
});
