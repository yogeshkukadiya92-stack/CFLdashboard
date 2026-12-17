import test from 'node:test';
import assert from 'node:assert/strict';
import { brotliDecompressSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { packTagDashboard } from '../lib/tag-dashboard-wire.ts';
import ts from 'typescript';
import type { Pool } from 'pg';
import { readTagDashboard, readFastTagDashboard, importedCallsQuery, backupNotesQuery } from '../lib/tag-dashboard-data.ts';
import { tagView, tagScope } from '../lib/tag-view.ts';
import { dashboardJson, prepareDashboardJson } from '../lib/dashboard-response.ts';

function fixture(tag: string) {
  const state = {workshops:[{id:'w',name:'Visible',tag},{id:'private',name:'Hidden',tag:'OTHER'}],leads:[{id:'one',name:'Sample',interest:'Visible',assignedTo:'Owner',createdAt:'2026-12-01T00:00:00Z'},{id:'secret',name:'PRIVATE',interest:'Hidden'}],registrations:[],forms:[],salesPeople:[],salesTeamUsers:[],attendanceSessions:[],attendanceEntries:[]};
  let version='1', callsVersion=1, nativeReads=0, builds=0, fail=false;
  const calls = [{id:'call',leadId:'one',startedAt:'2026-12-15T00:00:00Z',connected:true,note:'Keep this note',salespersonName:'Original author'}];
  const db = {query:async (sql:string, params?: unknown[]) => {
    if(sql.includes('pg_advisory_xact_lock')) {
      assert.match(sql,/AFTER INSERT OR UPDATE OR DELETE/);
      assert.match(sql,/FOR EACH ROW/);
      assert.match(sql,/AFTER TRUNCATE/);
      assert.match(sql,/OLD.payload IS NOT DISTINCT FROM NEW.payload/);
      assert.match(sql,/revision=txid_current\(\)/);
      return {rows:[]};
    }
    if(sql.includes('to_regclass')) return {rows:[{registrations:true,calls:true,notes:true,sales:true}]};
    if(sql.includes(' AS version')) return {rows:[{version,revisions:{app_state:`${tag}:state`,cfl_registration_records:`${tag}:${version}`,app_state_calls:`${tag}:${callsVersion}`}}]};
    if(sql.startsWith('SELECT leads,')) { builds++; if(fail) throw Error('offline'); return {rows:[structuredClone(state)]}; }
    if(sql.startsWith('SELECT registrations FROM app_state')) return {rows:[{registrations:state.registrations}]};
    if(sql.startsWith('SELECT payload FROM cfl_registration_records')) return {rows:[]};
    if(sql.includes('FROM app_state,jsonb_array_elements')) { nativeReads++; return {rows:[...calls,{...calls[0],id:'private-call',leadId:'secret',note:'PRIVATE CALL'}]}; }
    if(sql===importedCallsQuery) { assert.deepEqual(params,[['one']]); return {rows:calls.map(payload=>({payload}))}; }
    if(sql===backupNotesQuery || sql.includes('FROM crm_session_participants')) return {rows:[]};
    throw Error(`Unexpected SQL: ${sql}`);
  }} as unknown as Pool;
  return {db,state,calls,builds:()=>builds,nativeReads:()=>nativeReads,changeCalls:()=>{callsVersion++;version=String(Number(version)+1);calls.push({...calls[0],id:`new-call-${callsVersion}`});},change:()=>{version=String(Number(version)+1);},fail:(v:boolean)=>{fail=v;}};
}

test('scoped loader preserves counts/authors and reuses identical reports without rebuilding',async()=>{
  const f=fixture('CACHE-A');
  const [first,second]=await Promise.all([readTagDashboard(f.db,'CACHE-A'),readTagDashboard(f.db,'CACHE-A')]);
  assert.strictEqual(first,second);
  assert.equal(f.builds(),1);
  const expected=tagView(f.state as unknown as Parameters<typeof tagView>[0],'CACHE-A',undefined,{calls:[...f.calls,...f.calls]});
  assert.deepEqual(first.tables['Call notes'],expected.tables['Call notes']);
  assert.equal(first.tables['Call notes'].length,1);
  assert.equal(first.tables['Call notes'][0]['Recorded by'],'Original author');
  assert.ok(!JSON.stringify(first).includes('PRIVATE'));
  f.change(); await readTagDashboard(f.db,'CACHE-A'); assert.equal(f.builds(),1,'registration changes must not reread unchanged state');
  assert.equal(f.nativeReads(),1,'registration changes must not reread call history');
  f.changeCalls(); const updated=await readTagDashboard(f.db,'CACHE-A');
  assert.equal(f.nativeReads(),2); assert.equal(updated.tables['Call notes'].length,2);
});
test('failed reports are evicted and different tag scopes cannot reuse a cached response',async()=>{
  const f=fixture('CACHE-B'); f.fail(true);
  await assert.rejects(readTagDashboard(f.db,'CACHE-B'),/offline/);
  f.fail(false); await readTagDashboard(f.db,'CACHE-B'); assert.equal(f.builds(),2);
  // No allowed leads => no scoped call queries and no private record exposure.
  const hidden=await readTagDashboard(f.db,'DENIED');
  assert.equal(hidden.monitoring.leads.length,0);
});

test('conditional responses still authorize first and renew the persistent cookie on 304',async()=>{
  let allowed=true, reads=0;
  class ResponseWithCookies extends Response {
    cookies={set:(name:string,value:string)=>this.headers.set('Set-Cookie',`${name}=${value}; HttpOnly`),delete:()=>{}};
  }
  const modules:Record<string,unknown>={
    'next/server':{NextResponse:ResponseWithCookies,after:()=>{}},
    '@/lib/tag-db':{tagDb:async()=>({}),reply:(body:unknown,status=200)=>new ResponseWithCookies(JSON.stringify(body),{status})},
    '@/lib/auth':{},'@/lib/sales-session':{},
    '@/lib/tag-dashboard-data':{readFastTagDashboard:async()=>{reads++;return {monitoring:{leads:[]},tables:{}};}},
    '@/lib/dashboard-response':{dashboardJson,prepareDashboardJson},
    '@/lib/tag-dashboard-wire':{packTagDashboard},
    '@/lib/tag-session':{readTagSession:async()=>allowed?{username:'sample',tag:'LP'}:undefined,tagSessionCookieOptions:{}},
  };
  const route={} as {GET:(req:Request)=>Promise<Response>};
  const require=createRequire(import.meta.url);
  const source=ts.transpileModule(readFileSync(new URL('../app/api/auth/tag/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function('require','exports',source)((name:string)=>name in modules?modules[name]:require(name),route);
  function request(etag='',compact=false) {const url='https://example.test/api/auth/tag'+(compact?'?transport=compact':'');return Object.assign(new Request(url,{headers:etag?{'If-None-Match':etag}:{}}),{cookies:{get:()=>({value:'fixture-token'})},nextUrl:new URL(url)});}
  const first=await route.GET(request()); assert.equal(first.status,200);
  const cached=await route.GET(request(first.headers.get('etag')!)); assert.equal(cached.status,304);
  assert.match(cached.headers.get('set-cookie')!,/HttpOnly/);
  const compact=await route.GET(request('',true));
  assert.equal((await compact.json()).tag,'LP');
  assert.equal((await route.GET(request(compact.headers.get('etag')!,true))).status,304);
  allowed=false; const denied=await route.GET(request(first.headers.get('etag')!));
  assert.equal(denied.status,401); assert.equal(reads,4,'revoked sessions must not access the cache');
});

test('reused selection retains backed-up notes and cannot cross tag or workshop boundaries',()=>{
  const f=fixture('SCOPE-A');
  const state=f.state as unknown as Parameters<typeof tagView>[0];
  const scope=tagScope(state,'SCOPE-A');
  const notes=[{leadId:'one',activity:{id:'note',type:'note' as const,message:'Saved note',createdBy:'Recorded author',createdAt:'2026-12-15T00:00:00Z'}}];
  assert.deepEqual(tagView(state,'SCOPE-A',undefined,{scope,notes}).tables['Call notes'],tagView(state,'SCOPE-A',undefined,{notes}).tables['Call notes']);
  assert.equal(tagView(state,'DENIED',undefined,{scope,notes}).tables['Call notes'].length,0);
  assert.equal(tagView(state,'SCOPE-A','private',{scope,notes}).tables['Call notes'].length,0);
});

test('gzip weak ETags and validator lists reuse the same authorized representation',async()=>{
  const request=new Request('https://example.test/api/auth/tag');
  const first=dashboardJson(request,{value:'unchanged'});
  const etag=first.headers.get('etag')!;
  const revisit=new Request(request,{headers:{'If-None-Match':`"unrelated", W/${etag}`}});
  const cached=dashboardJson(revisit,{value:'unchanged'});
  assert.equal(cached.status,304);
  assert.equal(await cached.text(),'');
  assert.equal(dashboardJson(revisit,{value:'changed'}).status,200);
  assert.equal(cached.headers.get('cache-control'),'private, no-cache');
  assert.equal(cached.headers.get('vary'),'Cookie');
});
test('proxy preserves the tag API cache policy while keeping login HTML and other APIs uncached',async()=>{
  const modules:Record<string,unknown>={
    'next/server':{NextResponse:{next:()=>new Response(null)}},
    '@/lib/auth':{verifyAuthToken:async()=>false},
    '@/lib/sales-session':{readSalesSession:async()=>null},
    '@/lib/sales-permissions':{permissionForPath:()=>undefined},
  };
  const source=ts.transpileModule(readFileSync(new URL('../proxy.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const proxy={} as {proxy:(req:Request)=>Promise<Response>};
  new Function('require','exports',source)((name:string)=>{assert.ok(name in modules,`Unexpected dependency ${name}`);return modules[name];},proxy);
  const check=async(path:string)=>proxy.proxy(Object.assign(new Request('https://example.test'+path),{nextUrl:new URL('https://example.test'+path),cookies:{get:()=>undefined}}));
  assert.equal((await check('/api/auth/tag')).headers.get('cache-control'),null);
  for(const path of ['/tag-login','/api/health','/api/auth/tag/sample']) assert.match((await check(path)).headers.get('cache-control')!,/no-store/);
});

test('clock-only refreshes keep validators stable but deadline changes still invalidate them',async(t)=>{
  let now=Date.parse('2026-12-16T00:00:45Z');
  t.mock.method(Date,'now',()=>now);
  const f=fixture('CLOCK-STABLE');
  const first=await readTagDashboard(f.db,'CLOCK-STABLE');
  const etag=dashboardJson(new Request('https://example.test'),first).headers.get('etag')!;
  now+=61_000;
  const unchanged=await readTagDashboard(f.db,'CLOCK-STABLE');
  assert.equal(dashboardJson(new Request('https://example.test',{headers:{'If-None-Match':etag}}),unchanged).status,304);
  const due=fixture('CLOCK-DEADLINE');
  due.state.leads[0].createdAt=new Date(now-86400_000+30_000).toISOString();
  const before=await readTagDashboard(due.db,'CLOCK-DEADLINE');
  assert.equal(before.monitoring.leads[0].sla,'Due soon');
  const beforeTag=dashboardJson(new Request('https://example.test'),before).headers.get('etag')!;
  now+=61_000;
  const after=await readTagDashboard(due.db,'CLOCK-DEADLINE');
  assert.equal(after.monitoring.leads[0].sla,'Overdue');
  assert.equal(dashboardJson(new Request('https://example.test',{headers:{'If-None-Match':beforeTag}}),after).status,200);
});

test('frequent writes cannot block reopening; deferred refresh publishes new notes and expires',async(t)=>{
  let now=Date.parse('2026-12-16T02:00:00Z');
  t.mock.method(Date,'now',()=>now);
  const f=fixture('FAST-REOPEN');
  const pending:Array<()=>Promise<void>>=[];
  const defer=(task:()=>Promise<void>)=>{pending.push(task);};
  const first=await readFastTagDashboard(f.db,'FAST-REOPEN',undefined,defer);
  f.changeCalls(); now+=16_000;
  assert.strictEqual(await readFastTagDashboard(f.db,'FAST-REOPEN',undefined,defer),first);
  assert.equal(f.nativeReads(),1,'opening must not await the changed call source');
  await readFastTagDashboard(f.db,'FAST-REOPEN',undefined,defer);
  assert.equal(pending.length,1,'coalesce refreshes for the same tag');
  await pending.shift()!();
  const updated=await readFastTagDashboard(f.db,'FAST-REOPEN',undefined,defer);
  assert.equal(updated.tables['Call notes'].length,2);
  f.changeCalls();
  const manual=await readFastTagDashboard(f.db,'FAST-REOPEN',undefined,defer,true);
  assert.equal(manual.tables['Call notes'].length,3,'manual refresh must wait for current notes');
  const hidden=await readFastTagDashboard(f.db,'FAST-HIDDEN',undefined,defer);
  assert.equal(hidden.monitoring.leads.length,0);
  now+=91_000; f.changeCalls();
  const expired=await readFastTagDashboard(f.db,'FAST-REOPEN',undefined,defer);
  assert.equal(expired.tables['Call notes'].length,4,'expired snapshots must await fresh data');
});


test('prepared dashboard responses serialize once and keep per-request headers isolated', async () => {
  let reads = 0;
  const respond = prepareDashboardJson({ get value() { reads++; return 'unchanged'; } });
  const first = respond(new Request('https://example.test'));
  first.headers.set('Server-Timing', 'auth;dur=10');
  const again = respond(new Request('https://example.test'));
  assert.equal(reads, 1);
  assert.equal(again.headers.get('Server-Timing'), null);
  assert.equal(await again.text(), '{"value":"unchanged"}');
  assert.equal(respond(new Request('https://example.test', { headers: { 'If-None-Match': first.headers.get('etag')! } })).status, 304);
});


test('prepared compact responses use cached HTTP Brotli and revalidate without resending a body', async () => {
  const value = { rows: Array.from({ length: 1000 }, (_, i) => ({ name: `Participant ${i}`, status: 'Unassigned' })) };
  const respond = prepareDashboardJson(value, { compress: true });
  const request = new Request('https://example.test', { headers: { 'Accept-Encoding': 'gzip, br' } });
  const response = respond(request);
  assert.equal(response.headers.get('content-encoding'), 'br');
  assert.equal(response.headers.get('vary'), 'Cookie, Accept-Encoding');
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(JSON.parse(brotliDecompressSync(bytes).toString()), value);
  assert.ok(bytes.length < JSON.stringify(value).length / 4);
  const again = respond(new Request(request, { headers: { 'If-None-Match': response.headers.get('etag')!, 'Accept-Encoding': 'br' } }));
  assert.equal(again.status, 304);
  assert.equal(await again.text(), '');
  const excluded = respond(new Request(request, { headers: { 'Accept-Encoding': 'gzip, br;q=0' } }));
  assert.equal(excluded.headers.get('content-encoding'), null);
  assert.deepEqual(await excluded.json(), value);
});
