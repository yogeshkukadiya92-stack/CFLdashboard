import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tagCallNotes } from '../lib/tag-call-report.ts';
import { buildTagMonitoring } from '../lib/tag-monitoring.ts';
import * as tagViews from '../lib/tag-view.ts';
import { withDashboardNotes } from '../lib/callflow-dashboard-notes.ts';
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


test('backed-up notes are indexed once and duplicates retain the original activity', () => {
  let reads = 0;
  const notes = Array.from({ length: 1000 }, (_, i) => ({
    get leadId() { reads++; return `l${i % 100}`; },
    activity: { id: `n${i}`, type: 'note' as const, message: 'Saved note', createdAt: '', createdBy: 'Author' },
  }));
  const original = { id: 'n0', type: 'note' as const, message: 'Original', createdAt: '', createdBy: 'Author' };
  const source = leads.map((lead, i) => ({ ...lead, activities: i === 0 ? [original] : [] }));
  const result = withDashboardNotes(source, notes);
  assert.ok(reads <= notes.length * 2, `notes scanned ${reads} times`);
  assert.equal(result[0].activities?.length, 10);
  assert.equal(result[0].activities?.[0], original);
  assert.equal(source[0].activities.length, 1, 'source data must remain unchanged');
});
