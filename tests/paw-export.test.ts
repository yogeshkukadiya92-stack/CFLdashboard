import test from 'node:test';
import assert from 'node:assert/strict';
import { pawExport } from '../lib/paw-export.ts';
test('PAW export selects only linked PAW workshops and strips private fields', () => {
  const result = pawExport({ registrationLinks: { a: {id:'a', title:'PAW November'}, b:{id:'b',title:'Healthy Forever'}, c:{id:'c',title:'Custom workshop'} }, registrations:[{id:'r',workshopId:'a',fullName:'Synthetic Person',mobile:'9999999999',answers:{private:'secret'},amountPaid:500}, {id:'other',workshopId:'b'}] }, ['c']);
  assert.deepEqual(result.workshops.map(w=>w.id), ['a','c']);
  assert.equal(result.registrations.length,1);
  assert.equal('answers' in result.registrations[0], false);
  assert.equal('amountPaid' in result.registrations[0], false);
});
test('unpublished existing links retain records for backfill, duplicate link configs do not duplicate workshops', () => {
  const result=pawExport({registrationLinks:{a:{id:'a',title:'PAW',published:false},b:{id:'a',title:'PAW'}},registrations:[{id:'r',workshopId:'a',registrationStatus:'waiting'}]});
  assert.equal(result.workshops.length,1);assert.equal(result.registrations[0].registrationStatus,'waiting');
});
test('selected master appears before any link or registration exists', () => {
  const result = pawExport({workshops:[{id:'new',name:'November cohort',pawSyncEnabled:true},{id:'auto',name:'PAW 31'},{id:'other',name:'Health'}]});
  assert.deepEqual(result.workshops.map(w=>w.id), ['new','auto']);
  assert.deepEqual(result.registrations, []);
});
test('explicit opt-out overrides automatic selection and link creation keeps stable identity', () => {
  const workshops=[{id:'a',name:'PAW 32',pawSyncEnabled:true},{id:'b',name:'PAW 33',pawSyncEnabled:false}];
  const before=pawExport({workshops});
  const after=pawExport({workshops,registrationLinks:{a:{id:'a',title:'PAW 32 registration'},b:{id:'b',title:'PAW 33'}},registrations:[{id:'r',workshopId:'a'}]},['b']);
  assert.deepEqual(before.workshops.map(w=>w.id),after.workshops.map(w=>w.id));
  assert.equal(after.registrations.length,1);
});

test('master name wins over stale registration link copy without changing registration identity', () => {
  const result = pawExport({
    workshops: [{id:'paw-30',name:'PAW - 30',pawSyncEnabled:true}],
    registrationLinks: {a:{id:'paw-30',title:'PAW 29'}},
    registrations: Array.from({length:37},(_,i)=>({id:`registration-${i}`,workshopId:'paw-30'})),
  });
  assert.deepEqual(result.workshops.map(w=>[w.id,w.title]),[['paw-30','PAW - 30']]);
  assert.equal(result.registrations.length,37);
  assert.ok(result.registrations.every(r=>r.workshopId==='paw-30'));
});

test('exports real batches, resolves legacy names, keeps ambiguous registrations unassigned and strips private answers',()=>{
 const f=pawExport({workshops:[{id:'w',name:'PAW',batches:[{id:'a',name:'Morning',status:'open'},{id:'b',name:'Evening',status:'completed'}]}],registrations:[{id:'r1',workshopId:'w',batchId:'a',isRepeater:true,updatedAt:'2027-01-01T00:00:00Z',answers:{secret:'hidden'}},{id:'r2',workshopId:'w',batch:'evening'},{id:'r3',workshopId:'w'}]});
 assert.deepEqual(f.workshops[0].batches.map(b=>b.id),['a','b']);assert.equal(f.registrations[0].batchId,'a');assert.equal(f.registrations[0].isRepeater,true);assert.equal(f.registrations[1].batchId,'b');assert.equal(f.registrations[2].batchId,null);assert.equal(f.registrations[2].batchUnresolved,true);assert.equal('answers' in f.registrations[0],false);
});
test('legacy default batch is stable and empty batches remain available',()=>{
 const f=pawExport({workshops:[{id:'w',name:'PAW',batch:'Main Batch'},{id:'empty',name:'PAW next',batches:[{id:'e',name:'Next',status:'open'}]}],registrations:[{id:'r',workshopId:'w'}]});
 assert.equal(f.registrations[0].batchId,'w:default');assert.equal(f.workshops[1].batches[0].id,'e');
});
test('batch filtering, incremental safety, pagination and complete-snapshot marker',async()=>{
 const {selectPawFeed}=await import('../lib/paw-export.ts');
 const f=pawExport({workshops:[{id:'w',name:'PAW'}],registrations:[{id:'b',workshopId:'w'},{id:'a',workshopId:'w',updatedAt:'2020-01-01T00:00:00Z'},{id:'c',workshopId:'w',updatedAt:'2030-01-01T00:00:00Z'}]});
 assert.equal(selectPawFeed(f,new URLSearchParams()).fullSnapshot,true);
 const first=selectPawFeed(f,new URLSearchParams('limit=1'));assert.equal(first.registrations[0].id,'a');assert.equal(first.nextCursor,'1');assert.equal(first.fullSnapshot,false);
 assert.deepEqual(selectPawFeed(f,new URLSearchParams('updated_since=2025-01-01')).registrations.map(r=>r.id),['b','c']);
 assert.equal(selectPawFeed(f,new URLSearchParams('batchId=w%3Adefault')).registrations.length,3);
 for(const q of ['limit=0','cursor=-1','updated_since=bad','limit=5001'])assert.throws(()=>selectPawFeed(f,new URLSearchParams(q)));
});
