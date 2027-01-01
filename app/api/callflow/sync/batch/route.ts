import {testLogin,demoLead} from "@/lib/cfl-roster";
import { createHash } from "node:crypto";
import { leadView } from "@/lib/lead-identity";
import { applyCentralSync } from "@/lib/central-app-sync";
import { ownsAttendanceLead } from "@/lib/callflow-attendance";
import { dashboardAssignee, partitionSyncEvents } from "@/lib/callflow-linked-sync";
import { dashboardSalesUser } from "@/lib/callflow-sales-link";
import { NextRequest, NextResponse } from "next/server";
import { readCallFlowBearer } from "@/lib/callflow-auth";
import { applyCallFlowEvent, normalizedCallPhone, parseEventPayload, type CallFlowCallRecord, type CallFlowEvent } from "@/lib/callflow-connector";
import { getAppState, saveAppState } from "@/lib/db";
import type { Lead, SalesTeamUser } from "@/lib/types";

export async function POST(request: NextRequest) {
  const identity = await readCallFlowBearer(request);
  if (!identity) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const body = await request.json() as { deviceId?: string; events?: CallFlowEvent[] };
    let events = Array.isArray(body.events) ? body.events : [];
    if (identity.sessionId) {
      if (identity.deviceId !== body.deviceId) return NextResponse.json({ error: "Session device mismatch." }, { status: 403 });
      if (events.length > 100) return NextResponse.json({ error: "Too many events." }, { status: 400 });
      if (!identity.dashboard || testLogin(identity)) return NextResponse.json(await applyCentralSync(identity, String(body.deviceId), events));
    }
    const state = await getAppState();
    if (!state) return NextResponse.json({ error: "CRM database is unavailable." }, { status: 503 });
    const user = dashboardSalesUser(identity, state.salesTeamUsers as SalesTeamUser[]);
    if (!user) return NextResponse.json({ error: "Account is inactive." }, { status: 401 });
    const testing=testLogin(identity);
    const assignee = testing?"":dashboardAssignee(state.salesPeople, user);
    const owned=(lead:Lead)=>ownsAttendanceLead(lead,user.salesPersonId,assignee)&&(!testing||demoLead(lead.id,user.salesPersonId,lead.assignedSalesPersonId));
    const leads = [...state.leads] as Lead[];
    let central;
    if (identity.sessionId && identity.dashboard) {
      const split = partitionSyncEvents(events, new Set(leads.map(lead => lead.id)), identity.dashboard.managed);
      // Validate company membership, billing and device even on dashboard-only batches.
      central = await applyCentralSync(identity, String(body.deviceId), split.central);
      if (!split.dashboard.length) return NextResponse.json(central);
      events = split.dashboard;
    }
    const integrations = { ...(state.integrations || {}) } as Record<string, unknown>;
    const connector = (integrations.callflow && typeof integrations.callflow === "object" ? integrations.callflow : {}) as Record<string, unknown>;
    const processed = new Set(Array.isArray(connector.processedEventIds) ? connector.processedEventIds.map(String) : []);
    const callRecords = Array.isArray(connector.callRecords) ? connector.callRecords as CallFlowCallRecord[] : [];
    const callOutcomes = Array.isArray(connector.callOutcomes) ? connector.callOutcomes as Array<{ callId: string; leadId: string; outcome: string; note?: string; salespersonId?: string; at: string }> : [];
    const acceptedEventIds: string[] = [], failedEventIds: string[] = [];
    const rejections: Array<{ event: string; reason: string }> = [];
    const reference = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 24);
    const reject = (event: CallFlowEvent, reason: string) => {
      if (typeof event.eventUuid !== "string" || !event.eventUuid) return;
      failedEventIds.push(event.eventUuid);
      rejections.push({ event: reference(event.eventUuid), reason });
    };
    const now = Date.now();
    for (const event of events.slice(0, 100)) {
      if (!event?.eventUuid || !event.entityId) { if (event) reject(event, "missing_event_or_entity_id"); continue; }
      if (processed.has(event.eventUuid)) { acceptedEventIds.push(event.eventUuid); continue; }
      const payload = parseEventPayload(event);
      let leadId = event.entityType === "LEAD" ? event.entityId : String(payload.leadId || "");
      let index = leads.findIndex((lead) => lead.id === leadId && owned(lead));
      if (event.entityType === "CALL" && payload.endedAt && !leadId) {
        // A system call-log entry can arrive without a lead id. Link it by normalized
        // phone number, preferring the caller's assigned copy when duplicates exist.
        const callPhone = normalizedCallPhone(payload.phone);
        const phoneMatches = callPhone
          ? leads.map((lead, leadIndex) => ({ lead, leadIndex })).filter(({ lead }) => normalizedCallPhone(lead.mobile) === callPhone)
          : [];
        const assigned = phoneMatches.filter(({ lead }) => owned(lead));
        const customers = leadView(assigned.map(item => item.lead)).leads;
        const matched = customers.length === 1 ? assigned.find(item => item.lead.id === customers[0].id) : null;
        if (matched) { index = matched.leadIndex; leadId = matched.lead.id; }
      }
      if (index < 0 && event.entityType === "CALL" && payload.endedAt && !leadId) {
        if (!callRecords.some((record) => record.eventUuid === event.eventUuid)) {
          const durationSeconds = Math.max(0, Number(payload.durationSeconds) || 0);
          const direction = String(payload.direction).toUpperCase() === "INCOMING" ? "INCOMING" : "OUTGOING";
          const startedAtMs = Number(payload.startedAt) || now;
          callRecords.push({
            id: String(payload.callId || event.entityId), eventUuid: event.eventUuid, leadId: "", leadName: "Unknown number",
            salespersonId: user.salesPersonId, salespersonName: user.name, campaign: "Unassigned",
            phone: String(payload.phone || "Unknown"), direction,
            startedAt: new Date(startedAtMs).toISOString(), endedAt: new Date(Number(payload.endedAt) || now).toISOString(),
            durationSeconds, connected: durationSeconds > 0,
            outcome: durationSeconds > 0 ? "Connected" : direction === "INCOMING" ? "Missed" : "Not connected",
            source: String(payload.source || "android_call_log"),
            simSlot: payload.simSlot != null && Number.isFinite(Number(payload.simSlot)) ? Number(payload.simSlot) : null,
            simLabel: payload.simLabel ? String(payload.simLabel) : null,
            phoneAccountId: payload.phoneAccountId ? String(payload.phoneAccountId) : null,
          });
        }
        processed.add(event.eventUuid); acceptedEventIds.push(event.eventUuid); continue;
      }
      if (index < 0) { reject(event, "lead_missing_or_not_assigned"); continue; }
      if (event.entityType === "CALL" && event.operation === "UPDATE" && payload.leadId && !payload.endedAt) {
        const recordIndex = callRecords.findIndex((record) => record.salespersonId === user.salesPersonId && record.id === String(payload.callId || event.entityId));
        if (recordIndex < 0) { reject(event, "call_record_missing"); continue; }
        const original = callRecords[recordIndex];
        if (original.leadId && original.leadId !== leadId) {
          const pair = leadView(leads.filter(lead => [original.leadId,leadId].includes(lead.id)));
          if (!pair.aliases.size) { reject(event, "call_link_conflicts_with_existing_lead"); continue; }
        }
        if (!original.leadId) {
          const previous = leads[index];
          const linked = applyCallFlowEvent(previous, { ...event, payload: {
            direction: original.direction, durationSeconds: original.durationSeconds,
            startedAt: Date.parse(original.startedAt), endedAt: Date.parse(original.endedAt),
          } }, user.name);
          leads[index] = { ...linked, updatedAt: new Date(now).toISOString(),
            lastActivityAt: (previous.lastActivityAt || "") > original.startedAt ? previous.lastActivityAt : original.startedAt };
        }
        callRecords[recordIndex] = {
          ...callRecords[recordIndex],
          leadId,
          leadName: leads[index].name,
          campaign: leads[index].source || "Unknown",
          salespersonId: user.salesPersonId,
          salespersonName: user.name,
        };
        processed.add(event.eventUuid); acceptedEventIds.push(event.eventUuid); continue;
      }
      // Stamp with server receive time so other devices whose cursor is past the
      // phone-side createdAt (offline/late uploads) still pull this change.
      leads[index] = { ...applyCallFlowEvent(leads[index], event, user.name), updatedAt: new Date(now).toISOString() };
      if (event.entityType === "CALL" && payload.endedAt) {
        const durationSeconds = Math.max(0, Number(payload.durationSeconds) || 0);
        const startedAtMs = Number(payload.startedAt) || now;
        const recentOutcome = [...callOutcomes].reverse().find((item) => item.callId === String(payload.callId || event.entityId) && item.leadId === leadId && (!item.salespersonId || item.salespersonId === user.salesPersonId));
        const existingIndex = callRecords.findIndex((record) => record.id === String(payload.callId || event.entityId) && record.salespersonId === user.salesPersonId);
        const existing = callRecords[existingIndex];
        const record: CallFlowCallRecord = {
          ...existing,
          id: String(payload.callId || event.entityId), eventUuid: event.eventUuid, leadId, leadName: leads[index].name,
          salespersonId: user.salesPersonId, salespersonName: user.name, campaign: leads[index].source || "Unknown",
          phone: String(payload.phone || leads[index].mobile), direction: String(payload.direction).toUpperCase() === "INCOMING" ? "INCOMING" : "OUTGOING",
          startedAt: new Date(startedAtMs).toISOString(), endedAt: new Date(Number(payload.endedAt) || now).toISOString(),
          durationSeconds, connected: durationSeconds > 0, outcome: recentOutcome?.outcome || existing?.outcome || (durationSeconds > 0 ? "Connected" : String(payload.direction).toUpperCase() === "INCOMING" ? "Missed" : "Not connected"),
          note: recentOutcome?.note || existing?.note || String(payload.note || "").trim(),
          source: String(payload.source || "callflow"),
          simSlot: payload.simSlot != null && Number.isFinite(Number(payload.simSlot)) ? Number(payload.simSlot) : null,
          simLabel: payload.simLabel ? String(payload.simLabel) : null,
          phoneAccountId: payload.phoneAccountId ? String(payload.phoneAccountId) : null,
        };
        if (existingIndex >= 0) callRecords[existingIndex] = record;
        else callRecords.push(record);
      }
      if (event.entityType === "CALL_DISPOSITION") {
        const callId = String(payload.callId || "");
        const outcome = String(payload.dispositionCode || payload.dispositionId || "Completed").replaceAll("_", " ");
        const note = String(payload.note || "").trim();
        callOutcomes.push({ callId, leadId, outcome, note, salespersonId: user.salesPersonId, at: new Date(Number(payload.createdAt) || now).toISOString() });
        const recordIndex = callRecords.findIndex((record) => record.salespersonId === user.salesPersonId && record.id === callId && record.leadId === leadId);
        if (recordIndex >= 0) callRecords[recordIndex] = {
          ...callRecords[recordIndex],
          outcome, note,
        };
      }
      processed.add(event.eventUuid); acceptedEventIds.push(event.eventUuid);
    }
    integrations.callflow = { ...connector, processedEventIds: [...processed].slice(-5000), callRecords: callRecords.slice(-20000), callOutcomes: callOutcomes.slice(-20000), lastSuccessfulSyncAt: new Date().toISOString() };
    if (acceptedEventIds.length) await saveAppState({ leads, integrations });
    if (rejections.length) {
      console.warn("CFL legacy sync rejected events", JSON.stringify({
        account: reference(identity.userId), accepted: acceptedEventIds.length, rejections,
      }));
    }
    return NextResponse.json({
      acceptedEventIds: [...(central?.acceptedEventIds ?? []), ...acceptedEventIds],
      failedEventIds: [...(central?.failedEventIds ?? []), ...failedEventIds],
      nextSyncCursor: central?.nextSyncCursor ?? Buffer.from(String(now)).toString("base64url"),
      serverTimestamp: new Date(now).toISOString(),
    });
  } catch { return NextResponse.json({ error: "Could not process sync batch." }, { status: 400 }); }
}
