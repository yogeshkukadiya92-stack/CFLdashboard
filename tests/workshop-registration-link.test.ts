import assert from "node:assert/strict";
import test from "node:test";
import { allowsPartPayment, workshopRegistrationLinks } from "../lib/workshop-registration-link.ts";
import { configuredPartPayment } from "../lib/registration-part-payment.ts";

const workshop = { id: "w", facilitator: "CFL", name: "Complete Health", isPaid: true, feesWithTax: "5000" };

test("new registration links are published on the first save", () => {
  for (const isPaid of [true, false]) {
    const { r } = workshopRegistrationLinks({}, "r", { ...workshop, isPaid });
    assert.equal(r.published, true);
    assert.equal(r.id, workshop.id);
    assert.equal(r.title, workshop.name);
    assert.equal(r.fee, isPaid ? 5000 : 0);
  }
});

test("saving 1850 enables part payment on the existing public link", () => {
  const updated = { ...workshop, minimumPartPayment: "1850", isPartPaymentAllow: false };
  const links = workshopRegistrationLinks({}, "r", workshop);
  assert.equal(links.r.partPayment, false);
  assert.equal(allowsPartPayment(updated), true);
  const { r } = workshopRegistrationLinks(links, "r", updated, workshop);
  assert.equal(r.partPayment, true);
  assert.equal(configuredPartPayment([updated], r.id!, r.fee!), 1850);
  assert.equal(workshopRegistrationLinks({ r }, "r", workshop, updated).r.partPayment, false);
});

test("editing preserves unpublishing, expiry, custom pricing and unrelated links", () => {
  const r = { id: "w", published: false, fee: 4000, publishUntil: "2025-01-01", venue: "Hall" };
  const other = { id: "other" };
  const saved = workshopRegistrationLinks({ r, other }, "r", { ...workshop, minimumPartPayment: "1850" }, workshop);
  assert.deepEqual({ ...saved.r, ...r }, saved.r);
  assert.equal(saved.other, other);
});

test("only positive amounts auto-enable payments, manual payment remains available", () => {
  for (const minimumPartPayment of ["", "0", "-1", "bad", "Infinity"]) {
    assert.equal(allowsPartPayment({ isPaid: true, minimumPartPayment }), false);
  }
  assert.equal(allowsPartPayment({ isPaid: true, isPartPaymentAllow: true }), true);
  assert.equal(allowsPartPayment({ isPaid: false, minimumPartPayment: "1850" }), false);
});
