import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { createTagSession, readTagSession, deleteTagSession, tagSessionCookieOptions } from '../lib/tag-session.ts';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
function storage() {
  const sessions = new Map<string, {username: string; salt: string}>();
  const account = {username: 'sample', salt: 'original', tag: 'LP', legacy: '', legacyValid: true, deleted: false};
  const db = {query: async (sql: string, params: string[]) => {
    assert.ok(!params.includes('device-one') && !params.includes('device-two'), 'only token digests belong in storage');
    const [key, username, salt] = params;
    if (sql.includes('WITH account AS')) {
      assert.ok(!sql.includes('SET attempts=0, session_hash'), 'a new device must not replace previous sessions');
      if (account.deleted || username !== account.username || salt !== account.salt) return {rowCount: 0, rows: []};
      sessions.set(key, {username, salt}); return {rowCount: 1, rows: []};
    }
    if (sql.includes('WITH removed AS')) {
      assert.match(sql, /DELETE FROM cfl_tag_sessions WHERE session_hash=\$1/);
      sessions.delete(key); if (account.legacy === key) account.legacy = '';
      return {rowCount: 1, rows: []};
    }
    assert.match(sql, /a.salt=s.account_salt/);
    assert.match(sql, /session_hash=\$1 AND expires>now\(\)/);
    if (!account.deleted && account.legacy === key && account.legacyValid) sessions.set(key, {username: account.username, salt: account.salt});
    const session = sessions.get(key);
    return {rows: !account.deleted && session?.salt === account.salt ? [{username: account.username, tag: account.tag}] : []};
  }} as unknown as Pool;
  return {db, sessions, account};
}

test('persistent cookie survives browser restarts and renews for the browser maximum', () => {
  assert.equal(tagSessionCookieOptions.maxAge, 400 * 86400);
  assert.equal(tagSessionCookieOptions.httpOnly, true);
  assert.equal(tagSessionCookieOptions.sameSite, 'lax');
  assert.equal(tagSessionCookieOptions.path, '/');
});
test('two devices remain signed in independently; logout revokes only its device', async () => {
  const {db} = storage();
  assert.equal(await createTagSession(db, 'device-one', 'sample', 'original'), true);
  assert.equal(await createTagSession(db, 'device-two', 'sample', 'original'), true);
  assert.equal((await readTagSession(db, 'device-one'))?.tag, 'LP');
  assert.equal((await readTagSession(db, 'device-two'))?.tag, 'LP');
  await deleteTagSession(db, 'device-one');
  assert.equal(await readTagSession(db, 'device-one'), undefined);
  assert.equal((await readTagSession(db, 'device-two'))?.username, 'sample');
});
test('existing valid login upgrades, but expired legacy and revoked accounts stay denied', async () => {
  const {db, account} = storage();
  account.legacy = digest('device-one');
  account.legacyValid = false;
  assert.equal(await readTagSession(db, 'device-one'), undefined);
  account.legacyValid = true;
  assert.ok(await readTagSession(db, 'device-one'));
  account.legacy = ''; account.legacyValid = false;
  assert.ok(await readTagSession(db, 'device-one'), 'upgraded session no longer has the eight-hour expiry');
  account.salt = 'changed';
  assert.equal(await readTagSession(db, 'device-one'), undefined);
  assert.equal(await createTagSession(db, 'device-two', 'sample', 'original'), false);
  account.deleted = true;
  assert.equal(await readTagSession(db, 'device-two'), undefined);
});
