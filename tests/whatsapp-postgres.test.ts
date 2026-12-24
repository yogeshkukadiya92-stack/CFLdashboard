import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import type { NextRequest } from "next/server";

// Opt in only with an isolated local database migrated to 013. No live Graph requests.
const url = process.env.WA_TEST_DATABASE_URL;
test("inbox routes with real PostgreSQL, two tenants, authenticated cookies and a mocked Graph transport", {skip:!url}, async t => {
  const target = new URL(url!);
  assert.ok(["localhost","127.0.0.1"].includes(target.hostname) && /test/i.test(target.pathname));
  Object.assign(process.env, { DATABASE_URL:url, CALLFLOW_WA_APP_ID:"12345",CALLFLOW_WA_APP_SECRET:"test-only",
    CALLFLOW_WA_GRAPH_VERSION:"v23.0",CALLFLOW_WA_ENCRYPTION_KEY:randomBytes(32).toString("base64"),CALLFLOW_WA_VERIFY_TOKEN:"test-verify" });
  const hooks = registerHooks({
    resolve(name, ctx, next) {
      if (name === "server-only") return {url:"data:text/javascript,export {}",shortCircuit:true};
      if (name.startsWith("@/lib/")) return {url:new URL("../"+name.slice(2)+".ts",import.meta.url).href,shortCircuit:true};
      return next(name === "next/server" ? "next/server.js" : name,ctx);
    }
  });
  const { requirePlatformPool,withTenantTransaction } = await import("../lib/platform/database.ts");
  const inbox = await import("../app/api/company/whatsapp/route.ts");
  const analytics = await import("../app/api/company/crm/analytics/route.ts");
  const report = await import("../app/api/company/whatsapp/report/route.ts");
  const thread = await import("../app/api/company/whatsapp/threads/[id]/route.ts");
  const webhook = await import("../app/api/company/whatsapp/webhook/route.ts");
  hooks.deregister();
  const pool = requirePlatformPool();
  const [a,b,u,v] = [randomUUID(),randomUUID(),randomUUID(),randomUUID()];
  const token = randomUUID(), second = randomUUID();
  const origin = "https://dashboard.test";
  const from = "919000000001";
  const business = "99331122";
  const line1 = "77220011", line2 = "77220022";
  const sent: { phone:string; recipient:string; key:string }[] = [];
  const oldFetch = globalThis.fetch;
  t.after(async()=>{
    globalThis.fetch=oldFetch;
    try {
      await pool.query("DELETE FROM callflow_companies WHERE id=ANY($1::uuid[])",[[a,b]]);
      await pool.query("DELETE FROM callflow_users WHERE id=ANY($1::uuid[])",[[u,v]]);
    } finally { await pool.end(); }
  });
  globalThis.fetch=async (input,init)=>{
    const path = new URL(String(input)).pathname;
    if (path.endsWith("debug_token")) return Response.json({data:{app_id:"12345",is_valid:true,
      scopes:["whatsapp_business_messaging","whatsapp_business_management"]}});
    if (path.endsWith("phone_numbers")) return Response.json({data:[line1,line2].map(id=>({id,display_phone_number:"+"+id}))});
    if (path.endsWith("subscribed_apps")) return Response.json({success:true});
    const data=JSON.parse(String(init?.body));
    sent.push({phone:path.split("/")[2],recipient:data.to,key:data.biz_opaque_callback_data});
    if (data.text.body==="timeout") throw new Error("network");
    if (data.text.body==="rejected") return Response.json({error:{}},{status:400});
    return Response.json({messages:[{id:"wamid.reply-"+sent.length}]});
  };
  for (const [tenant,user,cookie] of [[a,u,token],[b,v,second]]) {
    await pool.query("INSERT INTO callflow_companies(id,name,slug) VALUES ($1,'QA company',$2)",[tenant,"qa-"+tenant]);
    await pool.query("INSERT INTO callflow_users(id,display_name,email_normalized) VALUES ($1,'QA user',$2)",[user,user+"@example.test"]);
    await withTenantTransaction(tenant,async c=>{
      await c.query("INSERT INTO callflow_memberships(tenant_id,user_id,role) VALUES ($1,$2,'company_manager')",[tenant,user]);
      await c.query("INSERT INTO callflow_company_sessions(tenant_id,user_id,token_hash,expires_at) VALUES ($1,$2,$3,now()+interval '1 hour')",
        [tenant,user,createHash("sha256").update(cookie).digest("hex")]);
    });
  }
  const sql=(statement:string,args:unknown[]=[])=>withTenantTransaction(a,c=>c.query(statement,[a,...args]));
  const req=(body?:unknown,cookie:string=token,source=origin,query="")=>{
    const r=new Request(origin+"/api/company/whatsapp"+query,{method:body?"POST":"GET",headers:{
      "content-type":"application/json",cookie:"callflow_company_session="+cookie,origin:source
    },body:body?JSON.stringify(body):undefined});
    return Object.assign(r,{ nextUrl:new URL(r.url) }) as unknown as NextRequest;
  };
  const list=async(query="")=> (await inbox.GET(req(undefined,token,origin,query))).json();
  const connect=(phoneId:string,cookie=token)=>inbox.POST(req({phoneId,wabaId:business,label:"Sales",token:"synthetic-token-12345"},cookie));
  const hook=async (phone:string,events:object,signature=true,account=business)=>{
    const body=JSON.stringify({object:"whatsapp_business_account",entry:[{id:account,changes:[{field:"messages",
      value:{messaging_product:"whatsapp",metadata:{phone_number_id:phone},...events}}]}]});
    return webhook.POST(new Request(origin,{method:"POST",body,headers:{ "x-hub-signature-256":
      "sha256="+createHmac("sha256",signature?"test-only":"bad").update(body).digest("hex") }}));
  };
  const incoming=(id:string,text="Hello",customer=from,age=0)=>({messages:[{id:"wamid."+id,from:customer,
    timestamp:String(Math.floor(Date.now()/1000)-age),type:"text",text:{body:text}}]});
  const status=(value:string,n=1)=>hook(line1,{statuses:[{status:value,id:"wamid.reply-"+n,recipient_id:from,biz_opaque_callback_data:sent[n-1].key}]});
  assert.equal((await inbox.GET(req(undefined,"invalid"))).status,401);
  assert.equal((await inbox.POST(req({},token,"https://foreign.test"))).status,403);
  assert.equal((await webhook.GET(new Request(origin+"?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=123")).text()),"123");
  assert.equal(webhook.GET(new Request(origin+"?hub.mode=subscribe&hub.verify_token=invalid&hub.challenge=123")).status,403);
  assert.equal((await connect(line1)).status,200);
  assert.equal((await connect(line2)).status,200);
  assert.equal((await connect(line1,second)).status,409);
  assert.equal((await pool.query("SELECT * FROM callflow_wa_credentials")).rowCount,0);
  assert.equal((await hook(line1,incoming("bad"),false)).status,403);
  await hook(line1,incoming("bad"),true,"998899");
  assert.equal((await list()).threads.length,0);
  await sql("UPDATE callflow_wa_numbers SET connected_at=now()-interval '10 days' WHERE tenant_id=$1");
  await Promise.all([hook(line1,incoming("one")),hook(line1,incoming("one")),hook(line2,incoming("two"))]);
  const searchRequest=req();
  searchRequest.headers.set("x-inbox-search",encodeURIComponent("+91 90000 00001"));
  assert.equal((await (await inbox.GET(searchRequest)).json()).threads.length,2);
  searchRequest.headers.set("x-inbox-search","%invalid");
  assert.equal((await inbox.GET(searchRequest)).status,400);
  const summary=await list();
  assert.equal(summary.threads.length,2);
  assert.ok(!JSON.stringify(summary).includes("synthetic-token"));
  const number=summary.numbers.find((n:{phoneId:string})=>n.phoneId===line1);
  const filtered=await list("?numberId="+number.id+"&q=9000000001");
  assert.equal(filtered.threads.length,1);
  const ctx={params:Promise.resolve({id:filtered.threads[0].id})};
  const detail=async()=> (await thread.GET(req(),ctx)).json();
  const post=(text:string,requestId=randomUUID())=>thread.POST(req({text,requestId,customer:"123456",phoneId:line2}),ctx);
  assert.equal((await thread.GET(req(undefined,second),ctx)).status,404);
  assert.equal((await thread.POST(req({text:"wrong",requestId:randomUUID()},second),ctx)).status,404);
  assert.equal((await detail()).messages.length,1);
  const lead=(await sql("INSERT INTO callflow_leads(tenant_id,name,mobile_normalized) VALUES ($1,'Priya','9000000001') RETURNING id")).rows[0];
  await sql(`INSERT INTO callflow_call_events(tenant_id,lead_id,event_key,direction,result,phone_normalized,started_at,duration_seconds)
    VALUES ($1,$2,'call1','incoming','connected','9000000001',now(),123)`,[lead.id]);
  assert.equal((await detail()).crm.calls[0].durationSeconds,123);
  const key=randomUUID();
  const results=await Promise.all([post("thank you",key),post("thank you",key)]);
  assert.ok(results.every(r=>r.ok));
  assert.equal((await post("changed",key)).status,409);
  assert.deepEqual(sent,[{phone:line1,recipient:from,key}]);
  await status("read");await status("sent");await status("failed");
  assert.equal((await detail()).messages.at(-1).status,"read");
  assert.equal((await list("?needsReply=1")).threads.length,1);
  assert.equal((await (await post("timeout")).json()).status,"unknown");
  await status("delivered",2);
  assert.equal((await detail()).messages.at(-1).status,"delivered");
  assert.equal((await (await post("rejected")).json()).status,"failed");
  const day=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const interval="?from="+day+"&to="+day;
  const sales=await (await analytics.GET(req(undefined,token,origin,interval))).json();
  assert.equal(sales.totals?.calls,1,JSON.stringify(sales));
  assert.equal(sales.totals?.talkSeconds,123);
  assert.equal(sales.fit?.[0]?.bucket,"Unscored");
  const activity=await (await report.GET(req(undefined,token,origin,interval))).json();
  assert.deepEqual(activity.totals,{chats:2,customers:1,inbound:2,accepted:2,delivered:2,read:1,failed:1,unconfirmed:0});
  assert.equal(activity.lines.find((line:{id:string})=>line.id===number.id).inbound,1);
  assert.equal((await (await report.GET(req(undefined,second,origin,interval))).json()).lines.length,0);
  assert.equal((await report.GET(req(undefined,token,origin,interval+"&owner=x"))).status,400);
  assert.equal((await report.GET(req(undefined,token,origin,"?from=2026-02-30&to=2026-03-01"))).status,400);
  await sql("UPDATE callflow_memberships SET role='viewer' WHERE tenant_id=$1");
  assert.equal((await post("blocked")).status,403);
  assert.equal((await connect(line2)).status,403);
  assert.ok((await detail()).replyBlocked);
  await sql("UPDATE callflow_memberships SET role='company_manager' WHERE tenant_id=$1");
  await sql("INSERT INTO callflow_billing_profiles(tenant_id,status) VALUES ($1,'expired')");
  assert.equal((await post("blocked")).status,402);
  await hook(line1,incoming("expired","no","919000000002"));
  assert.equal((await list()).threads.length,2);
  await sql("DELETE FROM callflow_billing_profiles WHERE tenant_id=$1");
  await sql("UPDATE callflow_wa_threads SET inbound_at=now()-interval '24 hours' WHERE tenant_id=$1");
  assert.equal((await post("late")).status,403);
  await hook(line1,incoming("new"));
  await sql("INSERT INTO callflow_leads(tenant_id,name,mobile_normalized,opted_out_at) VALUES ($1,'Other','919000000001',now())");
  assert.equal((await detail()).crm.match,"ambiguous");
  assert.equal((await detail()).crm.calls.length,0);
  assert.equal((await post("opted out")).status,403);
  await sql("UPDATE callflow_leads SET opted_out_at=null WHERE tenant_id=$1");
  await hook(line2,incoming("stop","STOP"));
  assert.equal((await post("stopped elsewhere")).status,403);
  assert.equal((await inbox.POST(req({disconnectId:number.id}))).status,200);
  assert.equal((await sql("SELECT * FROM callflow_wa_credentials WHERE tenant_id=$1")).rowCount,1);
  await hook(line1,incoming("disconnected","ignored","919000000002"));
  assert.equal((await list()).threads.length,2);
  assert.equal(sent.length,3);
  // Stable ordering when customer timestamps coincide, including page boundaries.
  await hook(line2,{messages:Array.from({length:65},(_,n)=>incoming("bulk"+n,"Msg "+n,"919000000003").messages[0])});
  await hook(line2,{messages:Array.from({length:45},(_,n)=>incoming("chat"+n,"Other","9190000001"+String(n).padStart(2,"0")).messages[0])});
  const first=await list(), next=await list("?cursor="+encodeURIComponent(first.nextCursor));
  assert.equal(first.threads.length,40);
  assert.equal(new Set([...first.threads,...next.threads].map(t=>t.id)).size,48);
  const bulk={params:Promise.resolve({id:(await list("?q=919000000003")).threads[0].id})};
  const page=await (await thread.GET(req(),bulk)).json();
  const more=await (await thread.GET(req(undefined,token,origin,"?cursor="+encodeURIComponent(page.nextCursor)),bulk)).json();
  assert.equal(page.messages.length,60);
  assert.equal(more.messages.length,5);
  assert.equal(new Set([...more.messages,...page.messages].map(t=>t.id)).size,65);
  assert.equal((await thread.GET(req(undefined,token,origin,"?cursor=bad"),bulk)).status,400);
});
