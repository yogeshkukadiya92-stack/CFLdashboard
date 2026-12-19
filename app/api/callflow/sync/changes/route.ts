import { restoredCalls } from "@/lib/lead-identity";
import { importedCallHistory } from "@/lib/imported-call-history";
import { centralChanges } from "@/lib/central-app-sync";
import { callFlowLeadScope } from "@/lib/callflow-lead-scope";
import { NextRequest, NextResponse } from "next/server";
import { readCallFlowBearer } from "@/lib/callflow-auth";
import { callFlowDispositions, callFlowStages, leadToCallFlow } from "@/lib/callflow-connector";
import { getAppState } from "@/lib/db";
import type { Lead, SalesTeamUser } from "@/lib/types";

export async function GET(request: NextRequest) {
  const identity = await readCallFlowBearer(request);
  if (!identity) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const updatePolicy = { key: "android_update_policy", value: JSON.stringify({ minimumVersionCode: 46 }), updatedAt: 1797338885000 };
  if (identity.sessionId) {
    const changes = await centralChanges(identity, request.nextUrl.searchParams.get("cursor"));
    return NextResponse.json({ ...changes, appConfiguration: [...changes.appConfiguration, updatePolicy] });
  }
  const state = await getAppState();
  if (!state) return NextResponse.json({ error: "CRM database is unavailable." }, { status: 503 });
  const user = (state.salesTeamUsers as SalesTeamUser[]).find((item) => item.id === identity.userId && item.active);
  if (!user) return NextResponse.json({ error: "Account is inactive." }, { status: 401 });
  const person = (state.salesPeople as Array<{ id?: string; name?: string }>).find((item) => item.id === identity.salesPersonId);
  const assignee = person?.name || user.name;
  const rawCursor = Buffer.from(request.nextUrl.searchParams.get("cursor") || "MA", "base64url").toString("utf8");
  const cursor = Number(rawCursor.split("|")[0]) || 0;
  const now = Date.now();
  const { assignedLeads, deletedLeadIds, deletedFollowUpIds } = callFlowLeadScope(state.leads as Lead[], identity.salesPersonId, assignee);
  const phoneCounts = (state.leads as Lead[]).reduce((counts, lead) => { const phone = lead.mobile.replace(/\D/g, "").slice(-10); if (phone) counts.set(phone, (counts.get(phone) || 0) + 1); return counts; }, new Map<string, number>());
  const leads = assignedLeads.map((lead) => { const phone = lead.mobile.replace(/\D/g, "").slice(-10); return leadToCallFlow(lead, identity.userId, phoneCounts.get(phone) || 1); }).filter((lead) => lead.updatedAt > cursor);
  const content = (state.integrations.callFlowContent || {}) as { announcements?: unknown[]; scripts?: unknown[]; updatedAt?: string };
  const contentUpdatedAt = Date.parse(content.updatedAt || "") || 0;
  const appConfiguration = contentUpdatedAt > cursor ? [
    { key: "team_announcements", value: JSON.stringify(content.announcements || []), updatedAt: contentUpdatedAt },
    { key: "call_scripts", value: JSON.stringify(content.scripts || []), updatedAt: contentUpdatedAt },
  ] : [];
  appConfiguration.push(updatePolicy);
  const followUps = assignedLeads.flatMap((lead) => (lead.followUps || []).map((item) => ({
    id: item.id, leadId: lead.id, scheduledAt: Date.parse(item.dueAt) || now, note: item.note || null,
    priority: 1, assignedTo: identity.userId, type: item.type.toUpperCase(), status: item.completed ? "COMPLETED" : "PENDING",
    createdAt: Date.parse(item.createdAt || item.dueAt) || now, updatedAt: Date.parse(item.completedAt || item.createdAt || item.dueAt) || now,
    version: Date.parse(item.completedAt || item.createdAt || item.dueAt) || now,
  })));
  const imported = await importedCallHistory(identity.salesPersonId, cursor);
  const allowedLeadIds = new Set(assignedLeads.map(lead => lead.id));
  const externalCalls = imported.map(record => ({
    id: record.id, serverId: record.id, leadId: allowedLeadIds.has(record.leadId) ? record.leadId : null,
    employeeId: identity.userId, campaignId: null, normalizedPhone: "+91" + record.phone,
    direction: record.direction, startedAt: Date.parse(record.startedAt), answeredAt: null,
    endedAt: null, failureReason: record.outcome || "Imported · Outcome unavailable",
  }));
  // Replay assigned call IDs once for existing devices. Room ignores a replay
  // of a stored ID and keeps offline edits on the original source lead.
  const records = (state.integrations.callflow as {callRecords?: import("@/lib/callflow-connector").CallFlowCallRecord[]} | undefined)?.callRecords;
  const nativeCalls = restoredCalls(assignedLeads, Array.isArray(records) ? records : [],
    identity.salesPersonId, identity.userId, rawCursor.endsWith("|calls1") ? cursor : 0);
  const importedIds = new Set(externalCalls.map(row => row.id));
  const calls = [...externalCalls, ...nativeCalls.filter(row => !importedIds.has(row.id))];
  const notes = imported.flatMap(record => record.note && allowedLeadIds.has(record.leadId) ? [{
    id: record.id + "-note", leadId: record.leadId,
    callId: record.id, body: record.note, createdAt: Date.parse(record.startedAt),
    createdBy: identity.userId, deviceId: "external-import",
  }] : []);
  // Lead notes written on any device, so every phone of this salesperson sees them.
  const leadNotes = assignedLeads.filter((lead) => cursor === 0 || (Date.parse(lead.updatedAt || "") || 0) > cursor).flatMap((lead) => (lead.activities || [])
    .filter((item) => item.type === "note" && item.message)
    .map((item) => ({ id: item.id, leadId: lead.id, callId: null, body: item.message, createdAt: Date.parse(item.createdAt) || now, createdBy: item.createdBy || "CallFlow", deviceId: "cfl-dashboard" })));
  const allNotes = [...notes, ...leadNotes];
  return NextResponse.json({ leads, calls, callEvents: [], notes: allNotes, followUps, leadStages: callFlowStages.map(([id, name], sortOrder) => ({ id, code: id.toUpperCase(), name, sortOrder, active: true })), dispositions: callFlowDispositions.map(([id, code, name, requiresNote, requiresFollowUp, targetStageId], sortOrder) => ({ id, code, name, icon: null, sortOrder, active: true, requiresNote, requiresFollowUp, targetStageId })), appConfiguration, deletedLeadIds, deletedFollowUpIds, nextCursor: Buffer.from(String(now) + "|calls1").toString("base64url"), serverTimestamp: new Date(now).toISOString() });
}
