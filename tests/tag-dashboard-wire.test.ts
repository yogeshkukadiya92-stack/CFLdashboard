import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { packTagDashboard, unpackTagDashboard } from '../lib/tag-dashboard-wire.ts';
import { tagView } from '../lib/tag-view.ts';

const jsonValue = (value: unknown) => JSON.parse(JSON.stringify(value));

test('compact dashboard transport preserves JSON values, field names and Unicode exactly', () => {
  const value = {
    name: 'ગુજરાતી નામ', blank: '', amount: 0, refund: -100.5, missing: undefined,
    selected: false, optional: null, infinite: Infinity,
    values: [0, -1, -2, true, false, null, undefined, '', [], {}],
    nested: [{ id: 'one', name: 'ગુજરાતી નામ' }, { id: 'two', name: 'ગુજરાતી નામ' }],
    unusual: JSON.parse('{"__proto__":"a value","constructor":"field","0":"numeric key"}'),
  };
  const packed = jsonValue(packTagDashboard(value));
  assert.deepEqual(unpackTagDashboard(packed), jsonValue(value));
  assert.equal(packed.strings.filter((value: string) => value === 'ગુજરાતી નામ').length, 1);
  assert.equal(unpackTagDashboard(value), value, 'plain API responses remain compatible');
});

test('all Tag reports, timelines and scoped details survive the compact representation', () => {
  const report = tagView({
    workshops: [{ id: 'w', name: 'Workshop', tag: 'LP' }],
    leads: [{ id: 'l', name: 'Participant', interest: 'Workshop', createdAt: '2026-12-01T00:00:00Z', activities: [{ id: 'n', type: 'note', message: 'Interested', createdAt: '2026-12-02T00:00:00Z' }] }] as Parameters<typeof tagView>[0]['leads'],
    registrations: [], attendanceSessions: [], attendanceEntries: [],
  }, 'LP');
  assert.deepEqual(unpackTagDashboard(jsonValue(packTagDashboard(report))), jsonValue(report));
});

test('large repeated dashboards send a smaller body, including after HTTP gzip compression', () => {
  const rows = Array.from({ length: 3500 }, (_, i) => ({
    id: `registration:${i}`, name: `Participant ${i}`, owner: 'Unassigned', workshop: 'Free Introduction Session of Healthy Forever',
    deadline: '2026-12-18T12:00:00Z', sla: 'Overdue', status: 'First contact pending',
    advice: ['Assign a responsible salesperson now.', '24-hour contact deadline missed. Prioritise a conversation.'],
    timeline: [{ id: `note:${i}`, message: 'Registered for the workshop', actor: 'System', date: '2026-12-17T12:00:00Z' }],
  }));
  const value = { monitoring: { leads: rows }, tables: { Registrations: rows, Clients: rows } };
  const plain = JSON.stringify(value), compact = JSON.stringify(packTagDashboard(value));
  assert.deepEqual(unpackTagDashboard(JSON.parse(compact)), value);
  assert.ok(compact.length < plain.length * 0.5);
  assert.ok(gzipSync(compact).length < gzipSync(plain).length);
});
