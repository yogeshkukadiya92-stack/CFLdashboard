import assert from "node:assert/strict";
import test from "node:test";
import type { PoolClient } from "pg";
import { whatsappCrm } from "../lib/whatsapp-crm.ts";

const tenant = "90a82293-f386-4f9f-a452-f848d13bed6c";
const lead = { id: "lead", name: "Ravi", stage: "new", assignedTo: null };

function fixture(matches: number, optedOut = false) {
  const params: unknown[][] = [];
  const client = {
    async query(_sql: string, values: unknown[]) {
      params.push(values);
      return { rows: [{ matches, optedOut, lead, calls: null }] };
    },
  } as unknown as PoolClient;
  return { client, params };
}

test("CRM lookup uses exact Indian variants and never strips a foreign country code", async () => {
  const { client, params } = fixture(1);
  const context = await whatsappCrm(client, tenant, "+919876543210");
  assert.deepEqual(context, { match: "unique", optedOut: false, lead, calls: [] });
  await whatsappCrm(client, tenant, "449876543210");
  assert.deepEqual(params, [
    [tenant, ["919876543210", "9876543210", "09876543210"]],
    [tenant, ["449876543210"]],
  ]);
});

test("ambiguous or missing identities withhold lead details and preserve any opt-out", async () => {
  const ambiguous = await whatsappCrm(fixture(2, true).client, tenant, "919876543210");
  assert.deepEqual(ambiguous, { match: "ambiguous", optedOut: true, lead: null, calls: [] });
  const unknown = await whatsappCrm(fixture(0).client, tenant, "919876543210");
  assert.deepEqual(unknown, { match: "none", optedOut: false, lead: null, calls: [] });
});

test("malformed sender IDs never become a different customer by truncation", async () => {
  const { client, params } = fixture(1);
  for (const invalid of ["", "919876543210x", "1234567890123456"]) {
    await assert.rejects(whatsappCrm(client, tenant, invalid), /Invalid WhatsApp customer/);
  }
  assert.equal(params.length, 0);
});
