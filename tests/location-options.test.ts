import assert from "node:assert/strict";
import test from "node:test";
import { COUNTRY_OPTIONS, ensureLocationFields, locationRoles, statesForCountry } from "../lib/location-options.ts";

test("worldwide countries and dependent states are available", () => {
  assert.ok(COUNTRY_OPTIONS.length > 200);
  assert.ok(statesForCountry("India").includes("Gujarat"));
  assert.ok(!statesForCountry("Canada").includes("Gujarat"));
  assert.deepEqual(statesForCountry("unknown"), []);
});

test("explicitly adding all locations creates ordered location dropdowns and preserves existing IDs", () => {
  const fields = ensureLocationFields([{ id: "old-city", type: "short_text", label: "City", required: false, role: "city" }], locationRoles);
  assert.deepEqual(fields.map(field => field.role), ["country", "state", "city"]);
  assert.equal(fields[2].id, "old-city");
  assert.ok(fields.every(field => field.type === "dropdown"));
  assert.deepEqual(ensureLocationFields(fields), fields);
});

test("each location subset survives deletion, save and reopen", () => {
  const all = ensureLocationFields([{ id: "name", label: "Name", role: "name", required: true, type: "short_text" }], locationRoles);
  for (let mask = 0; mask < 8; mask++) {
    const kept = all.filter((_, index) => !index || (mask & (1 << (index - 1))));
    const saved = ensureLocationFields(kept);
    const reopened = ensureLocationFields(JSON.parse(JSON.stringify(saved)));
    assert.deepEqual(reopened.map(field => field.id), kept.map(field => field.id));
    assert.deepEqual(reopened, saved);
    for (const field of reopened.slice(1)) {
      const dropdown = field.role === "country" || (field.role === "state" ? Boolean(mask & 1) : mask === 7);
      assert.equal(field.type, dropdown ? "dropdown" : "short_text");
    }
  }
});
