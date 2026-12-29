import { randomUUID } from "node:crypto";
import { ownsAttendanceLead } from "./callflow-attendance.ts";
import { getRegistrationDbPool, reserveRegistrationNumber, upsertRegistrationRecord } from "./db.ts";
import { createLeadActivity } from "./lead-utils.ts";
import { internationalPhone, registrationPhoneKey } from "./phone-number.ts";
import { ensureRegistrationCrmAssignment, type RegistrationAssignmentSettings } from "./registration-crm-assignment.ts";
import type { Lead, RegistrationEntry, WorkshopBatch } from "./types.ts";
import type { SalesPersonForAssignment } from "./workshop-lead-assignment.ts";

const workshopId = "30b65fb1-5d17-4c46-a3ef-a7040be0daf1";
const workshopSlug = "inquiry-1-to-1-counselling-with-dr-luv-patel";
type Inquiry = { id: string; mobile: string; name: string };
type Workshop = RegistrationAssignmentSettings & {
  name: string; facilitator: string; batches: WorkshopBatch[]; transferLeadToCrm: boolean;
};

// Preserve the original owner, source, and history when this person is already in
// the CRM. CallFlow displays the source as a campaign and also syncs CRM notes.
export function assignLpInquiry(leads: Lead[], registration: RegistrationEntry,
  people: SalesPersonForAssignment[], settings: RegistrationAssignmentSettings, now: string) {
  const { leads: assigned, receipt } = ensureRegistrationCrmAssignment(leads, registration, people, settings, now);
  const candidate = receipt.crmLeadId && assigned.find(item => item.id === receipt.crmLeadId);
  if (!candidate) return { receipt, lead: undefined }; // Ambiguous CRM records need manual reconciliation.
  const prior = leads.find(item => item.id === candidate.id);
  const detail = `WhatsApp: ${registration.workshopTitle}`;
  const seen = prior?.sourceDetails?.includes(detail);
  const name = prior?.name && prior.name !== "Unnamed Lead" && prior.name !== registration.mobile
    ? prior.name : registration.fullName;
  // A delivery retry should not move an existing lead to the top of the calling queue.
  if (prior && seen && prior.name === name && prior.tags?.includes("WhatsApp")
    && prior.assignedSalesPersonId === candidate.assignedSalesPersonId && prior.assignedTo === candidate.assignedTo) {
    return { receipt, lead: prior };
  }
  const existing = prior?.activities ?? [];
  const activities = [
    ...(!seen ? [createLeadActivity("note", detail, "Waply", now)] : []),
    ...(candidate.activities ?? []).filter(item => item.type === "assignment" && !existing.some(old => old.id === item.id)),
    ...existing
  ];
  const lead: Lead = {
    ...candidate, ...prior, name,
    assignedTo: candidate.assignedTo,
    assignedSalesPersonId: candidate.assignedSalesPersonId,
    assignedSalesPersonCode: candidate.assignedSalesPersonCode,
    source: prior?.source || "WhatsApp",
    sourceDetails: [...new Set([detail, "UTM Source: WhatsApp", ...(prior?.sourceDetails ?? [])])],
    tags: [...new Set([...(prior?.tags ?? []), "WhatsApp"])],
    activities, updatedAt: now, lastActivityAt: now
  };
  return { receipt, lead };
}

export async function registerLpInquiry(input: Inquiry, probe = false) {
  // Reserved fictional number. A probe never consumes a real registration number.
  const inquiry = probe ? { id: randomUUID(), mobile: "12025550127", name: "Integration check" } : input;
  const mobile = internationalPhone("+" + inquiry.mobile);
  if (!mobile || mobile !== "+" + inquiry.mobile) throw new Error("Invalid WhatsApp number.");
  const phoneKey = registrationPhoneKey(mobile);
  const db = getRegistrationDbPool();
  if (!db) throw new Error("Registration database unavailable.");
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // Serialize with public form submissions, then use CRM recovery's lock order.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${workshopId}:${phoneKey}`]);
    const state = (await client.query<{
      workshop: Workshop; leads: Lead[]; sales_people: SalesPersonForAssignment[]; active_ids: string[];
    }>(`SELECT leads, sales_people,
      (SELECT w FROM jsonb_array_elements(workshops) w WHERE w->>'id'=$1) AS workshop,
      ARRAY(SELECT u->>'salesPersonId' FROM jsonb_array_elements(sales_team_users) u WHERE u->'active'='true'::jsonb) AS active_ids
      FROM app_state WHERE id=1 FOR UPDATE`, [workshopId])).rows[0];
    const workshop = state?.workshop;
    if (workshop?.transferLeadToCrm !== true) throw new Error("Consultation CRM transfer is unavailable.");
    const open = workshop.batches.filter(batch => batch.status === "open");
    const batch = open.length === 1 ? open[0] : open.find(item => item.name === "Main Batch");
    if (!batch) throw new Error("Consultation batch unavailable.");
    const previous = (await client.query<{ payload: RegistrationEntry }>(
      `SELECT payload FROM cfl_registration_records WHERE workshop_id=$1 AND mobile_normalized=$2
       ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [workshopId, phoneKey])).rows[0]?.payload;
    if (probe && (previous || state.leads.some(lead => registrationPhoneKey(lead.mobile) === phoneKey))) {
      throw new Error("Integration check number already registered.");
    }
    const now = new Date().toISOString();
    const name = inquiry.name.trim().slice(0, 160);
    const registration: RegistrationEntry = previous ?? {
      id: "waply-lp-" + inquiry.id, workshopId, workshopSlug, workshopTitle: workshop.name,
      batch: batch.name, batchId: batch.id, facilitator: workshop.facilitator,
      fullName: name || mobile, mobile, city: "", email: "", createdAt: now,
      source: "WhatsApp", answers: { "UTM Source": "WhatsApp" }, registrationStatus: "confirmed",
      paymentMode: "Full", status: "Paid", amountPaid: 0, amountDue: 0,
      registrationNumber: probe ? "PROBE" : await reserveRegistrationNumber(client)
    };
    if (name && registration.fullName === mobile) registration.fullName = name;
    const { receipt, lead } = assignLpInquiry(state.leads, registration, state.sales_people, workshop, now);
    // No registration follow-up jobs: Waply owns the only outbound message.
    if (previous) {
      await client.query(`UPDATE cfl_registration_records SET payload=payload || $2::jsonb,updated_at=NOW()
        WHERE external_id=$1`, [previous.id, JSON.stringify({ ...receipt, fullName: registration.fullName })]);
    } else if (!await upsertRegistrationRecord(client, { ...registration, ...receipt }, true, false)) {
      throw new Error("Registration identity conflict.");
    }
    if (lead && !state.leads.includes(lead)) {
      // Write only the affected record. The assignment helper normalizes unrelated leads.
      const index = state.leads.findIndex(item => item.id === lead.id);
      await client.query(`UPDATE app_state SET leads=CASE WHEN $1::int < 0 THEN jsonb_build_array($2::jsonb) || leads
        ELSE jsonb_set(leads,ARRAY[$1::text],$2::jsonb) END, updated_at=NOW() WHERE id=1`,
      [index, JSON.stringify(lead)]);
    }
    const assigned = !!lead && state.active_ids.some(id => {
      const owner = state.sales_people.find(person => person.id === id);
      return ownsAttendanceLead(lead, id, String(owner?.name || ""));
    });
    await client.query(probe ? "ROLLBACK" : "COMMIT");
    return { assigned };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
