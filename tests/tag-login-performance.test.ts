import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tagCallNotes } from '../lib/tag-call-report.ts';
import { buildTagMonitoring } from '../lib/tag-monitoring.ts';
import * as tagViews from '../lib/tag-view.ts';
import type { Lead } from '../lib/types';

const leads = Array.from({length: 100}, (_, i) => ({id: `l${i}`, name: `Sample ${i}`, interest: 'Workshop', createdAt: '2026-12-01T00:00:00Z'} as Lead));
test('call reports and monitoring index history once instead of scanning it for every lead', () => {
  for (const report of [
    (calls: Parameters<typeof tagCallNotes>[1]) => tagCallNotes(leads, calls),
    (calls: Parameters<typeof tagCallNotes>[1]) => buildTagMonitoring({leads, registrations: [], workshopNames: new Map(), calls}),
  ]) {
    let reads = 0;
    const calls = Array.from({length: 1000}, (_, i) => ({id: `c${i}`, get leadId() { reads++; return `l${i % 100}`; }, startedAt: '2026-12-15T00:00:00Z', connected: false}));
    report(calls);
    assert.ok(reads <= calls.length * 2, `history scanned ${reads} times`);
  }
});
test('authorization scope selects the same leads without building call history or monitoring', () => {
  const state = {leads, workshops: [{id: 'w', name: 'Workshop', tag: 'LP'}], registrations: [], attendanceSessions: [], attendanceEntries: []};
  const scope = tagViews.tagScope({...state, get integrations(): NonNullable<Parameters<typeof tagViews.tagView>[0]["integrations"]> { throw new Error('scope must not read call history'); }}, 'LP');
  assert.deepEqual(scope.leads.map(l => l.id), tagViews.tagView(state, 'LP').leadIds);
  assert.equal(tagViews.tagScope(state, 'PRIVATE').leads.length, 0);
});
