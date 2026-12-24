type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const str = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const rows = (value: unknown) => Array.isArray(value) ? value.map(row) : [];
const normalized = (value: unknown) => str(value).toLowerCase();
export function pawExport(state: { registrationLinks?: Record<string, unknown>; workshops?: unknown[]; registrations?: unknown[] }, allowedIds: string[] = []) {
  const masters = rows(state.workshops), links = Object.values(state.registrationLinks || {}).map(row);
  const sourceIds = [...new Set([...links, ...masters].map(w => str(w.id)).filter(Boolean))];
  const workshops = sourceIds.flatMap(id => {
    const master = masters.find(w => w.id === id), link = links.find(w => w.id === id);
    const title = str(master?.name) || str(link?.title), enabled = master?.pawSyncEnabled;
    const selected = typeof enabled === 'boolean' ? enabled : allowedIds.includes(id) || /\bPAW\b|personality awareness workshop/i.test(title);
    if (!selected || !title) return [];
    const explicit = rows(master?.batches);
    const batches = explicit.length ? explicit.map(b => ({id:str(b.id),workshopId:id,name:str(b.name),status:str(b.status)||'draft',startDate:str(b.startDate),endDate:str(b.endDate),updatedAt:str(b.updatedAt),legacy:false})).filter(b=>b.id&&b.name)
      : [{id:id+':default',workshopId:id,name:str(master?.batch)||'Main Batch',status:master?.archived?'completed':'open',startDate:str(master?.startDate),endDate:str(master?.endDate),updatedAt:'',legacy:true}];
    return [{id,title,type:str(master?.type),venue:str(link?.venue),startDate:str(master?.startDate),endDate:str(master?.endDate),status:master?.archived?'archived':str(master?.status)||'unknown',archived:master?.archived===true,batches}];
  });
  const byId = new Map(workshops.map(w => [w.id,w]));
  const registrations = rows(state.registrations).filter(r => byId.has(str(r.workshopId))).map(r => {
    const workshop = byId.get(str(r.workshopId))!;
    const batch = str(r.batchId) ? workshop.batches.find(b=>b.id===str(r.batchId)) : workshop.batches.find(b=>normalized(b.name)===normalized(r.batch)) || (!str(r.batch)&&workshop.batches.length===1 ? workshop.batches[0] : undefined);
    // Do not guess which of multiple batches owns an old registration.
    return {id:str(r.id),workshopId:str(r.workshopId),batchId:batch?.id||null,batch:batch?.name||str(r.batch),batchUnresolved:!batch,fullName:str(r.fullName),mobile:str(r.mobile),email:str(r.email),city:str(r.city),createdAt:str(r.createdAt),updatedAt:str(r.updatedAt)||null,registrationNumber:str(r.registrationNumber),registrationStatus:str(r.registrationStatus)||'confirmed',isRepeater:typeof r.isRepeater==='boolean'?r.isRepeater:null};
  });
  return {version:1,capabilities:{batches:true,fullSnapshot:true,registrationUpdates:true},workshops,registrations};
}

// A full unfiltered snapshot is the authoritative way to detect source removals.
// Unknown modification times are always returned by incremental queries (never lost).
export function selectPawFeed(feed: ReturnType<typeof pawExport>, query: URLSearchParams) {
  const workshopId=query.get('workshopId'), batchId=query.get('batchId'), since=query.get('updated_since');
  if (since && !Number.isFinite(Date.parse(since))) throw Error('Invalid updated_since.');
  const limitText=query.get('limit'), cursor=query.get('cursor');
  if ((limitText && !/^\d+$/.test(limitText)) || (cursor && !/^\d+$/.test(cursor))) throw Error('Invalid pagination.');
  const limit=limitText?Number(limitText):null, offset=cursor?Number(cursor):0;
  if ((limit!==null && (limit<1||limit>5000)) || !Number.isSafeInteger(offset) || offset<0) throw Error('Invalid pagination.');
  const workshops=feed.workshops.filter(w=>!workshopId||w.id===workshopId);
  const registrations=feed.registrations.filter(r=>(!workshopId||r.workshopId===workshopId)&&(!batchId||r.batchId===batchId)&&(!since||!r.updatedAt||Date.parse(r.updatedAt)>=Date.parse(since))).sort((a,b)=>a.id.localeCompare(b.id));
  const page=limit===null?registrations.slice(offset):registrations.slice(offset,offset+limit);
  return {...feed,workshops,registrations:page,fullSnapshot:!workshopId&&!batchId&&!since&&!limitText&&!cursor,total:registrations.length,nextCursor:offset+page.length<registrations.length?String(offset+page.length):null};
}
