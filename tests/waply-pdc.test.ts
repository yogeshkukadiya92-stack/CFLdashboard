import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, randomUUID } from "node:crypto";
import { readPdc } from "../lib/waply-pdc.ts";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const key = publicKey
  .export({ type: "spki", format: "der" })
  .toString("base64");
const at = Date.now();
const lead = {
  id: randomUUID(),
  mobile: "919000000000",
  name: "Example",
  city: "",
  description: "Consultation",
};
test("accept a signed lead or connection check, reject modified or expired messages", () => {
  for (const payload of [
    { at, lead },
    { at, probe: true },
  ]) {
    const body = JSON.stringify(payload),
      signature = sign(null, Buffer.from(body), privateKey).toString("base64");
    assert.deepEqual(readPdc(body, signature, key), payload);
    assert.equal(readPdc(body + " ", signature, key), null);
    assert.equal(readPdc(body, signature, key, at + 300001), null);
  }
});
test("cannot supply a membership or group identifier", () => {
  for (const patch of [{ member: "other" }, { mobile: "123@g.us" }]) {
    const body = JSON.stringify({ at, lead: { ...lead, ...patch } });
    assert.equal(
      readPdc(
        body,
        sign(null, Buffer.from(body), privateKey).toString("base64"),
        key,
      ),
      null,
    );
  }
});

import { mobileMembership } from "../lib/mobile-membership.ts";
test("only the designated manager can sync alongside existing salespeople", () => {
  const yo = { role: "company_manager", company_name: "Yogesh AI Hub", company_slug: "team-fixture", display_name: "Yo", mobile_normalized: "7990979000" };
  assert.ok(mobileMembership(yo));
  for (const other of [{role:"viewer"}, {company_name:"WhatsApp Test"}, {company_slug:"personal-x"}, {display_name:"Other"}, {mobile_normalized:null}]) {
    assert.equal(mobileMembership({...yo,...other}),false);
  }
  assert.ok(mobileMembership({...yo,role:"salesperson",company_name:"Other"}));
});
