import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTagSnapshot, writeTagSnapshot, tagSnapshotMaxAge, claimTagWarmSlot } from '../lib/tag-report-snapshot.ts';

test('worker snapshots preserve complete reports, expire and isolate scopes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cfl-tag-snapshot-'));
  try {
    const key = JSON.stringify(['LP', 'workshop']);
    const value = { monitoring: { leads: [{ name: 'ગુજરાતી', timeline: [{ message: 'Note' }] }] }, tables: { Registrations: [{ Paid: 10 }] } };
    const checkedAt = Date.now();
    await writeTagSnapshot(key, { value, checkedAt }, root);
    assert.deepEqual(await readTagSnapshot(key, root), { value, checkedAt });
    assert.equal(await readTagSnapshot(JSON.stringify(['PRIVATE', 'workshop']), root), undefined);
    assert.equal(await readTagSnapshot(JSON.stringify(['LP', 'different']), root), undefined);
    const [name] = await readdir(root);
    assert.match(name, /^[a-f0-9]{64}\.json$/);
    assert.equal((await stat(join(root, name))).mode & 0o777, 0o600);
    await writeTagSnapshot(key, { value, checkedAt: Date.now() - tagSnapshotMaxAge }, root);
    assert.equal(await readTagSnapshot(key, root), undefined);
    await writeFile(join(root, name), '{broken');
    assert.equal(await readTagSnapshot(key, root), undefined, 'corruption must fall back to a fresh report');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('atomic worker snapshots leave no temporary files and keep at most twelve reports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cfl-tag-snapshot-'));
  try {
    for (let i = 0; i < 14; i++) await writeTagSnapshot(`scope-${i}`, { value: { version: i }, checkedAt: Date.now() }, root);
    const files = await readdir(root);
    assert.equal(files.length, 12);
    for (const file of files) assert.ok(JSON.parse(await readFile(join(root, file), 'utf8')).value);
  } finally { await rm(root, { recursive: true, force: true }); }
});


test('only one worker claims each minute and stale claims are bounded', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cfl-tag-warm-'));
  let now = 1_800_000;
  t.mock.method(Date, 'now', () => now);
  try {
    const claims = await Promise.all(Array.from({ length: 8 }, () => claimTagWarmSlot(root)));
    assert.equal(claims.filter(Boolean).length, 1);
    now += 180_000;
    assert.equal(await claimTagWarmSlot(root), true);
    assert.equal((await readdir(root)).length, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});
