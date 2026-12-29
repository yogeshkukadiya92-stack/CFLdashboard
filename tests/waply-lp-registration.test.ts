import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Pool } from "pg";
import { leadToCallFlow } from "../lib/callflow-connector.ts";
import { ensurePersistenceTable, ensureRegistrationRecordsTable, getDbPool, getRegistrationDbPool } from "../lib/db.ts";
import { normalizeLead } from "../lib/lead-utils.ts";
import type { Lead, RegistrationEntry } from "../lib/types.ts";
import { assignLpInquiry, registerLpInquiry } from "../lib/waply-lp-registration.ts";

const now = "2026-12-29T10:00:00.000Z";
const person = { id: "owner", name: "Counsellor" };
const settings = { assignedSalesPersonId: person.id };
const registration: RegistrationEntry = {
  id: randomUUID(), workshopId: "30b65fb1-5d17-4c46-a3ef-a7040be0daf1",
  workshopSlug: "inquiry-1-to-1-counselling-with-dr-luv-patel",
  workshopTitle: "Inquiry - 1 to 1 Counselling with Dr Luv Patel", fullName: "Sample",
  mobile: "+919876543210", email: "", city: "", source: "WhatsApp",
  answers: { "UTM Source": "WhatsApp" }, createdAt: now,
  paymentMode: "Full", status: "Paid", amountPaid: 0, amountDue: 0
};

test("WhatsApp campaign reaches the assigned CallFlow user without a fictitious registration-link source", () => {
  const { lead, receipt } = assignLpInquiry([], registration, [person], settings, now);
  assert.ok(lead);
  assert.equal(receipt.crmAssignmentStatus, "assigned");
  assert.deepEqual(lead.tags, ["WhatsApp"]);
  assert.deepEqual(lead.sourceDetails, ["WhatsApp: " + registration.workshopTitle, "UTM Source: WhatsApp"]);
  const app = leadToCallFlow(lead, "user");
  assert.equal(app.normalizedPhone, "9876543210");
  assert.equal(app.assignedUserId, person.id);
  assert.equal(app.name, "Sample");
  assert.equal(app.campaignId, "WhatsApp");
  assert.deepEqual(app.tags, ["WhatsApp"]);
  assert.deepEqual(app.sourceDetails, lead.sourceDetails);
  assert.equal(app.company, registration.workshopTitle);
});

test("existing owners, details, notes and source survive repeat messages", () => {
  const original = normalizeLead({ id: "existing", name: "Original", mobile: "9876543210", source: "Referral",
    assignedSalesPersonId: "other", assignedTo: "Owner", city: "Surat", tags: ["VIP"],
    sourceDetails: ["Source A"], notes: ["Keep"], stage: "Won", doNotCall: true });
  const first = assignLpInquiry([original], registration, [person], settings, now);
  assert.ok(first.lead);
  const { lead, receipt } = assignLpInquiry([first.lead], { ...registration, ...first.receipt }, [person], settings, "2026-12-30T10:00:00Z");
  assert.deepEqual(lead, first.lead);
  assert.equal(receipt.crmSalesPersonId, "other");
  assert.equal(lead.source, "Referral");
  assert.ok(lead.sourceDetails?.includes("Source A"));
  assert.deepEqual(lead.tags, ["VIP", "WhatsApp"]);
  assert.deepEqual(lead.notes, original.notes);
  assert.equal(lead.doNotCall, true);
  assert.equal(lead.name, "Original");
  assert.equal(lead.stage, "Won");
  assert.equal(lead.activities?.filter(a => a.type === "note").length, 1);
});

test("unavailable owners leave a recoverable receipt, ambiguous contacts are never merged", () => {
  const pending = assignLpInquiry([], registration, [{ ...person, acceptingLeads: false }], settings, now);
  assert.equal(pending.receipt.crmAssignmentStatus, "pending");
  assert.ok(pending.lead);
  const duplicate = { ...pending.lead, id: "duplicate" };
  const failure = assignLpInquiry([pending.lead, duplicate], registration, [person], settings, now);
  assert.equal(failure.receipt.crmAssignmentStatus, "failed");
  assert.equal(failure.lead, undefined);
});

const url = process.env.WAPLY_LP_TEST_DATABASE_URL;
test("PostgreSQL probe rolls back and concurrent deliveries create one registration and one assigned lead",
  { skip: !url }, async t => {
    const target = new URL(url!);
    assert.ok(["127.0.0.1", "localhost"].includes(target.hostname) && /test/i.test(target.pathname));
    const admin = new Pool({ connectionString: target.toString() });
    const schema = "lp_test_" + randomUUID().replaceAll("-", "");
    await admin.query(`CREATE SCHEMA ${schema}`);
    target.searchParams.set("options", "-c search_path=" + schema);
    process.env.DATABASE_URL = target.toString();
    const db = getDbPool()!;
    t.after(async () => {
      await Promise.all([db.end(), getRegistrationDbPool()!.end()]);
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    });
    await ensurePersistenceTable();
    await ensureRegistrationRecordsTable();
    const workshop = { id: registration.workshopId, name: registration.workshopTitle, ...settings,
      facilitator: "Dr Luv Patel", transferLeadToCrm: true,
      batches: [{ id: "closed", status: "completed" }, { id: "current", status: "open", name: "Main Batch" }] };
    await db.query(`UPDATE app_state SET workshops=$1, sales_people=$2,
      sales_team_users='[{"salesPersonId":"owner","active":true}]'`,
    [JSON.stringify([workshop]), JSON.stringify([person])]);
    const read = async () => (await db.query<{ leads: Lead[]; registrations: RegistrationEntry[]; counter: string }>(
      `SELECT leads, COALESCE((SELECT jsonb_agg(payload) FROM cfl_registration_records), '[]') AS registrations,
       (SELECT value FROM cfl_registration_counters WHERE scope='global') AS counter FROM app_state`)).rows[0];
    const inquiry = { id: randomUUID(), mobile: "919876543210", name: "" };
    const before = await read();
    assert.deepEqual(await registerLpInquiry(inquiry, true), { assigned: true });
    assert.deepEqual(await read(), before);
    await Promise.all([inquiry, inquiry, { ...inquiry, id: randomUUID() }].map(input => registerLpInquiry(input)));
    const first = await read();
    assert.equal(first.registrations.length, 1);
    assert.equal(first.registrations[0].batchId, "current");
    assert.equal(first.registrations[0].answers?.["UTM Source"], "WhatsApp");
    assert.equal(first.registrations[0].crmLeadId, first.leads[0].id);
    assert.equal(first.leads.length, 1);
    assert.equal(first.leads[0].name, registration.mobile);
    await registerLpInquiry({ ...inquiry, id: randomUUID(), name: "Sample" });
    const enriched = await read();
    assert.equal(enriched.leads[0].name, "Sample");
    assert.equal(enriched.registrations[0].fullName, "Sample");
    assert.deepEqual(enriched.leads[0].activities, first.leads[0].activities);
    const duplicateId = enriched.registrations[0].id.slice("waply-lp-".length);
    await assert.rejects(registerLpInquiry({ ...inquiry, id: duplicateId, mobile: "919876543211" }), /identity conflict/);
    assert.deepEqual(await read(), enriched);
    await db.query("UPDATE app_state SET sales_team_users='[]'");
    assert.deepEqual(await registerLpInquiry(inquiry, true), { assigned: false });
    assert.deepEqual(await read(), enriched);
  });
