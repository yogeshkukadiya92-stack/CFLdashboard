import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const modules: Record<string, unknown> = { './tag-db': {}, './tag-dashboard-data': {}, './tag-report-snapshot': {} };
const source = ts.transpileModule(readFileSync(new URL('../lib/tag-dashboard-warmer.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const worker = {} as { warmTagDashboards: (dependencies: unknown) => Promise<void> };
new Function('require', 'exports', source)((name: string) => { assert.ok(name in modules); return modules[name]; }, worker);

test('the warm-up owner computes each tag separately and publishes complete snapshots', async () => {
  const reads: string[] = [], writes: string[] = [];
  const db = { query: async (sql: string) => { assert.match(sql, /SELECT DISTINCT tag.*LIMIT 12/); return { rows: [{ tag: 'LP' }, { tag: 'OTHER' }] }; } };
  await worker.warmTagDashboards({
    claim: async () => true, database: async () => db,
    read: async (pool: unknown, tag: string) => { assert.equal(pool, db); reads.push(tag); return { tag }; },
    write: async (key: string, snapshot: { value: { tag: string }; checkedAt: number }) => {
      assert.deepEqual(JSON.parse(key), [snapshot.value.tag, '']);
      assert.ok(snapshot.checkedAt <= Date.now()); writes.push(snapshot.value.tag);
    },
  });
  assert.deepEqual(reads, ['LP', 'OTHER']); assert.deepEqual(writes, reads);
});

test('non-owner workers never query the database or duplicate the warm-up', async () => {
  await worker.warmTagDashboards({ claim: async () => false, database: async () => { throw Error('must not read'); } });
});
