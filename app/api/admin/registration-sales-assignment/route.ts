import { NextResponse } from "next/server";
import { ensurePersistenceTable, ensureRegistrationRecordsTable, getDbPool } from "@/lib/db";
import { normalizeLeadMobile } from "@/lib/lead-utils";
import { registrationCrmLabel } from "@/lib/registration-crm-label";
import { assignRegistrationLeads } from "@/lib/registration-sales-assignment";
import type { Lead, RegistrationEntry } from "@/lib/types";

export const runtime = "nodejs";

// /api/admin routes require the master admin session in proxy.ts.
export async function GET(request: Request) {
  const workshopId = new URL(request.url).searchParams.get("workshopId");
  if (!workshopId) return NextResponse.json({ error: "Workshop required." }, { status: 400 });
  const db = getDbPool();
  if (!db) return NextResponse.json({ error: "CRM unavailable." }, { status: 503 });
  const [leads, registrations] = await Promise.all([
    db.query<{ mobile: string; owner: string }>(`SELECT l->>'mobile' AS mobile,
      COALESCE(NULLIF(l->>'assignedTo',''), l->>'assignedSalesPersonId','') AS owner
      FROM app_state, LATERAL jsonb_array_elements(leads) l WHERE app_state.id=1`),
    db.query<{ external_id: string; mobile: string; crmLeadId: string | null; crmAssignmentStatus: string | null }>(
      `SELECT external_id, payload->>'mobile' AS mobile, payload->>'crmLeadId' AS "crmLeadId", payload->>'crmAssignmentStatus' AS "crmAssignmentStatus" FROM cfl_registration_records WHERE workshop_id=$1`, [workshopId])
  ]);
  const owners = new Map<string, string | null>();
  for (const lead of leads.rows) {
    const key = normalizeLeadMobile(lead.mobile);
    if (key) owners.set(key, owners.has(key) ? null : lead.owner);
  }
  const assignments = Object.fromEntries(registrations.rows.map(row => {
    const owner = owners.get(normalizeLeadMobile(row.mobile));
    const label = registrationCrmLabel(owner, row);
    return [row.external_id, label];
  }));
  return NextResponse.json(assignments, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: Request) {
  const database = getDbPool();
  if (!database) return NextResponse.json({ error: "Database is required to assign registrations." }, { status: 503 });
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const workshopId = String(body.workshopId ?? "").trim();
  const salesPersonId = String(body.salesPersonId ?? "").trim();
  const ids = [...new Set((Array.isArray(body.registrationIds) ? body.registrationIds : []).map(String).filter(Boolean))];
  if (!workshopId || !salesPersonId || !ids.length || ids.length > 5000) {
    return NextResponse.json({ error: "Select a workshop, sales person and 1–5000 responses." }, { status: 400 });
  }
  try {
    await ensurePersistenceTable();
    await ensureRegistrationRecordsTable();
    const client = await database.connect();
    try {
      await client.query("BEGIN");
      const state = await client.query<{ leads: Lead[]; sales_people: Array<{ id: string; name: string; isActive?: boolean; salesPersonCode?: string }> }>("SELECT leads, sales_people FROM app_state WHERE id=1 FOR UPDATE");
      const person = state.rows[0]?.sales_people.find((item) => item.id === salesPersonId && item.isActive !== false);
      if (!person) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Please select an active sales person." }, { status: 400 });
      }
      const selected = await client.query<{ payload: RegistrationEntry }>("SELECT payload FROM cfl_registration_records WHERE workshop_id=$1 AND external_id=ANY($2::text[])", [workshopId, ids]);
      if (selected.rows.length !== ids.length) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Some selected responses are unavailable. Refresh and select again." }, { status: 409 });
      }
      let result;
      try { result = assignRegistrationLeads(state.rows[0].leads ?? [], selected.rows.map((row) => row.payload), person); }
      catch (error) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: error instanceof Error ? error.message : "Could not assign responses." }, { status: 409 });
      }
      await client.query("UPDATE app_state SET leads=$1::jsonb, updated_at=NOW() WHERE id=1", [JSON.stringify(result.leads)]);
      for (const { payload: registration } of selected.rows) {
        const lead = result.leads.find(item => normalizeLeadMobile(item.mobile) === normalizeLeadMobile(registration.mobile));
        await client.query(`UPDATE cfl_registration_records SET payload=payload || $2::jsonb,updated_at=NOW() WHERE external_id=$1`,
          [registration.id, JSON.stringify({ crmAssignmentStatus: "assigned", crmAssignmentReason: "Assigned manually by admin.",
            crmAssignmentCheckedAt: new Date().toISOString(), crmLeadId: lead?.id,
            crmSalesPersonId: person.id, crmSalesPersonName: person.name })]);
      }
      await client.query("COMMIT");
      return NextResponse.json({ assigned: result.assigned, created: result.created, salesPersonName: person.name });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  } catch (error) {
    console.error("Registration sales assignment failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Could not assign the selected responses. Please try again." }, { status: 500 });
  }
}
