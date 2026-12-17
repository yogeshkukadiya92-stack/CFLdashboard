import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { beginPersistenceTransaction, getPoolMax, isMissingPersistenceTableError } from "./db.ts";

test("database pool limits default to a bounded four-worker budget and reject invalid settings", () => {
  for (const name of ["DB_POOL_MAX", "REGISTRATION_DB_POOL_MAX"] as const) {
    const previous = process.env[name];
    try {
      delete process.env[name];
      assert.equal(getPoolMax(name), 5);
      process.env[name] = "12";
      assert.equal(getPoolMax(name), 12);
      for (const invalid of ["", "0", "-1", "1.5", "51", "invalid"]) {
        process.env[name] = invalid;
        assert.throws(() => getPoolMax(name), /must be an integer/);
      }
    } finally {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    }
  }
});

test("only a missing app_state table triggers schema initialization on read", () => {
  assert.equal(isMissingPersistenceTableError({ code: "42P01" }), true);
  assert.equal(isMissingPersistenceTableError({ code: "55P03" }), false);
  assert.equal(isMissingPersistenceTableError(new Error("connection timed out")), false);
});

test("registration transactions skip schema DDL when app_state already exists", async () => {
  const queries: string[] = [];
  let initializationCount = 0;
  const client = {
    async query(sql: string) {
      queries.push(sql);
      return { rows: [{ registrations: [] }] };
    }
  };

  const result = await beginPersistenceTransaction(
    client as never,
    "SELECT registrations FROM app_state FOR UPDATE",
    async () => { initializationCount += 1; }
  );

  assert.equal(initializationCount, 0);
  assert.deepEqual(queries, ["BEGIN", "SELECT registrations FROM app_state FOR UPDATE"]);
  assert.deepEqual(result.rows, [{ registrations: [] }]);
});

test("registration transactions initialize once when app_state is missing", async () => {
  const queries: string[] = [];
  let initializationCount = 0;
  let selectCount = 0;
  const client = {
    async query(sql: string) {
      queries.push(sql);
      if (sql.startsWith("SELECT") && selectCount++ === 0) {
        throw Object.assign(new Error("relation app_state does not exist"), { code: "42P01" });
      }
      return { rows: [{ registrations: [] }] };
    }
  };

  const result = await beginPersistenceTransaction(
    client as never,
    "SELECT registrations FROM app_state FOR UPDATE",
    async () => { initializationCount += 1; }
  );

  assert.equal(initializationCount, 1);
  assert.deepEqual(queries, [
    "BEGIN",
    "SELECT registrations FROM app_state FOR UPDATE",
    "ROLLBACK",
    "BEGIN",
    "SELECT registrations FROM app_state FOR UPDATE"
  ]);
  assert.deepEqual(result.rows, [{ registrations: [] }]);
});

test("registration number blocks use an independent committed pool and remain unique under concurrency", async () => {
  const queries: string[] = [];
  let counter = 624;
  class Pool {
    on() {}
    async query(sql: string) { queries.push(sql); counter += 100; return { rows: [{ value: String(counter) }] }; }
  }
  const modules: Record<string, unknown> = {
    pg: { Pool }, "./lead-owner-merge.ts": {}, "./phone-number.ts": {}, "./sales-person-reconciliation.ts": {},
  };
  const source = ts.transpileModule(readFileSync(new URL("./db.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const database = {} as { reserveRegistrationNumber: (client: unknown) => Promise<string> };
  new Function("require", "exports", "process", source)((name: string) => {
    assert.ok(name in modules, `Unexpected dependency: ${name}`);
    return modules[name];
  }, database, { env: { DATABASE_URL: "postgres://test.invalid/number-test" } });
  const transaction = { query() { throw new Error("Numbers must survive a caller transaction rollback"); } };
  const first = await database.reserveRegistrationNumber(transaction);
  assert.equal(first, "REG-0625");
  const remaining = await Promise.all(Array.from({ length: 205 }, () => database.reserveRegistrationNumber(transaction)));
  assert.equal(new Set([first, ...remaining]).size, 206);
  assert.equal(remaining.at(-1), "REG-0830");
  assert.equal(queries.length, 3, "concurrent callers share each durable 100-number reservation");
  for (const sql of queries) {
    assert.match(sql, /ON CONFLICT\s*\(scope\) DO UPDATE/);
    assert.match(sql, /cfl_registration_counters\.value\s*\+\s*100/);
    assert.doesNotMatch(sql, /cfl_registration_records/);
  }
});
