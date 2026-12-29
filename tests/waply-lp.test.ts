import { randomUUID, generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import { readLp, readPdc } from "../lib/waply-pdc.ts";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const key = publicKey.export({ type: "spki", format: "der" }).toString("base64");
const at = Date.now();
const lead = { id: randomUUID(), mobile: "12025550127", name: "Sample" };
const base = { at, purpose: "lp-inquiry" };
function signed(data: object) {
  const raw = JSON.stringify(data);
  return [raw, sign(null, Buffer.from(raw), privateKey).toString("base64"), key] as const;
}
test("LP accepts only signed, recent, purpose-bound envelopes", () => {
  for (const payload of [{ ...base, probe: true }, { ...base, lead }, { ...base, lead: { ...lead, name: "" } }]) {
    const args = signed(payload);
    assert.deepEqual(readLp(...args), payload);
    assert.equal(readPdc(...args), null);
    assert.equal(readLp(...args, at + 300001), null);
    assert.equal(readLp(args[0] + " ", args[1], key), null);
  }
  for (const payload of [{ at, probe: true }, { at, lead }, { ...base, lead, owner: "x" },
    { ...base, lead: { ...lead, mobile: "123@lid" } }, { ...base, lead: { ...lead, workshopId: "x" } }]) {
    assert.equal(readLp(...signed(payload)), null);
  }
});
