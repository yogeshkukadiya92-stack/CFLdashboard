import test from "node:test";
import assert from "node:assert/strict";
import { compareLeads, lastContactTime, matchesLeadSearch } from "../lib/crm-today-list.ts";
import { normalizeLead } from "../lib/lead-utils.ts";
const lead = normalizeLead({ id: "test-12", name: "Pradip Shah", mobile: "+919427165817", city: "Surat", email: "pradip@example.com", priority: "Hot", score: 75 });
test("search supports formatted phones and multi-word case-insensitive details", () => {
  for (const query of ["+91 94271-65817", "9427165817", " PRADIP   Surat ", "pradip@example.com", "test-12"]) assert.equal(matchesLeadSearch(lead, query), true, query);
  for (const query of ["unknown", "wrong9427165817", "Surat Ahmedabad", "00000000"]) assert.equal(matchesLeadSearch(lead, query), false, query);
});
test("name search accepts partial names, surname first, initials and spacing differences", () => {
  for (const query of ["prad", "SHAH", "Shah Pradip", "PradipShah", "Pradip  Shah"]) {
    assert.equal(matchesLeadSearch(lead, query), true, query);
  }
  const initials = normalizeLead({ ...lead, name: "P. K. Shah" });
  assert.equal(matchesLeadSearch(initials, "P K Shah"), true);
  assert.equal(matchesLeadSearch(initials, "P.K.Shah"), true);
  assert.equal(matchesLeadSearch(initials, "Patel"), false);
});
test("last contact ignores unrelated updates and invalid dates", () => {
  const record = normalizeLead({ ...lead, activities: [
    { id: "1", type: "call", createdAt: "2026-11-20T10:00:00Z", message: "Called" },
    { id: "2", type: "assignment", createdAt: "2026-11-27T10:00:00Z", message: "Assigned" },
    { id: "3", type: "whatsapp", createdAt: "invalid", message: "Message" }
  ] });
  assert.equal(lastContactTime(record), Date.parse("2026-11-20T10:00:00Z"));
  assert.equal(lastContactTime(lead), 0);
  for (const descending of [true, false]) assert.ok(compareLeads(record, lead, "contact", descending) < 0);
});
test("sorts name, city and quality in either direction", () => {
  const other = normalizeLead({ ...lead, id: "other", name: "Zebra", city: "Vadodara", priority: "Cold", score: 95 });
  assert.ok(compareLeads(lead, other, "name", false) < 0);
  assert.ok(compareLeads(lead, other, "city", true) > 0);
  assert.ok(compareLeads(lead, other, "quality", true) < 0);
  assert.ok(compareLeads(lead, other, "quality", false) > 0);
});

test("newest lead uses creation time and preserves equal-time input order", () => {
  const records = [
    normalizeLead({ ...lead, id: "old", createdAt: "2026-12-04T23:00:00+05:30" }),
    normalizeLead({ ...lead, id: "z-new", name: "Zebra", createdAt: "2026-12-05T10:00:01+05:30" }),
    normalizeLead({ ...lead, id: "a-new", name: "Alpha", createdAt: "2026-12-05T04:30:01Z" }),
    normalizeLead({ ...lead, id: "earlier", createdAt: "2026-12-05T10:00:00+05:30" }),
  ];
  for (const descending of [true, false]) {
    const sorted = [...records].sort((a, b) => compareLeads(a, b, "newest", descending));
    assert.deepEqual(sorted.map(item => item.id), ["z-new", "a-new", "earlier", "old"]);
  }
  const istDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
  const matching = records.filter(item => matchesLeadSearch(item, "Surat") && istDate.format(new Date(item.createdAt)) === "2026-12-05");
  const sorted = [...matching].sort((a, b) => compareLeads(a, b, "newest", false));
  assert.equal(sorted.length, 3);
  assert.equal(sorted.slice(0, 2).length, 2);
  assert.deepEqual(sorted.map(item => item.id), ["z-new", "a-new", "earlier"]);
});
