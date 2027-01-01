import { restoredCalls } from "@/lib/lead-identity";
import { importedCallHistory } from "@/lib/imported-call-history";
import { centralChanges } from "@/lib/central-app-sync";
import { callFlowLeadScope } from "@/lib/callflow-lead-scope";
import { dashboardAssignee, dashboardCursor, withDashboardCursor } from "@/lib/callflow-linked-sync";
import { dashboardSalesUser } from "@/lib/callflow-sales-link";
import { NextRequest, NextResponse } from "next/server";
import { readCallFlowBearer } from "@/lib/callflow-auth";
import { callFlowDispositions, callFlowStages, leadToCallFlow } from "@/lib/callflow-connector";
import { getAppState } from "@/lib/db";
import type { Lead, SalesTeamUser } from "@/lib/types";

export async function GET(request: NextRequest) {
  const identity = await readCallFlowBearer(request);
  if (!identity) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const updatePolicy = { key: "android_update_policy", value: JSON.stringify({ minimumVersionCode: 46 }), updatedAt: 1797338885000 };
  const position = request.nextUrl.searchParams.get("cursor");
  const central = identity.sessionId ? await centralChanges(identity, position) : null;
  if (central && !identity.dashboard) {
    return NextResponse.json({ ...central, appConfiguration: [...central.appConfiguration, updatePolicy] });
  }
  const now = Date.now();
  const state = await getAppState();
  if (!state) return NextResponse.json({ error: "CRM database is unavailable." }, { status: 503 });
  const user = dashboardSalesUser(identity, state.salesTeamUsers as SalesTeamUser[]);
  if (!user) return NextResponse.json({ error: "Account is inactive." }, { status: 401 });
  const assignee = dashboardAssignee(state.salesPeople, user);
  const rawCursor = Buffer.from(position || "MA", "base64url").toString("utf8");
  const cursor = central ? dashboardCursor(rawCursor, user) : Number(rawCursor.split("|")[0]) || 0;
  const { assignedLeads, deletedLeadIds, deletedFollowUpIds } = callFlowLeadScope(state.leads as Lead[], user.salesPersonId, assignee);
  const phoneCounts = (central ? assignedLeads : state.leads as Lead[]).reduce((counts, lead) => {
    const phone = lead.mobile.replace(/\D/g, "").slice(-10);
    if (phone) counts.set(phone, (counts.get(phone) || 0) + 1);
    return counts;
  }, new Map<string, number>());
  const leads = assignedLeads.map((lead) => {
    const phone = lead.mobile.replace(/\D/g, "").slice(-10);
    const row = leadToCallFlow(lead, identity.userId, phoneCounts.get(phone) || 1);
    return central ? { ...row, assignedUserId: identity.userId } : row;
  }).filter((lead) => lead.updatedAt > cursor);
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
  const allowedLeadIds = new Set(assignedLeads.map(lead => lead.id));
  const imported = (await importedCallHistory(user.salesPersonId, cursor))
    .filter(record => !central || allowedLeadIds.has(record.leadId));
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
    user.salesPersonId, identity.userId, central || rawCursor.endsWith("|calls1") ? cursor : 0);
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
  // Company configuration is incremental. Supply dashboard defaults once per
  // link so later pages never replace the company's choices with defaults.
  const leadStages = central && cursor ? [] : callFlowStages.map(([id, name], sortOrder) =>
    ({ id, code: id.toUpperCase(), name, sortOrder, active: true }));
  const dispositions = central && cursor ? [] : callFlowDispositions.map(([id, code, name, requiresNote, requiresFollowUp, targetStageId], sortOrder) =>
    ({ id, code, name, icon: null, sortOrder, active: true, requiresNote, requiresFollowUp, targetStageId }));
  return NextResponse.json({
    ...central,
    leads: [...(central?.leads ?? []), ...leads],
    calls: [...(central?.calls ?? []), ...calls],
    callEvents: central?.callEvents ?? [],
    notes: [...(central?.notes ?? []), ...notes, ...leadNotes],
    followUps: [...(central?.followUps ?? []), ...followUps],
    leadStages: [...(central?.leadStages ?? []), ...leadStages.filter(stage => !central?.leadStages.some(row => row.id === stage.id))],
    dispositions: [...(central?.dispositions ?? []), ...dispositions.filter(item => !central?.dispositions.some(row => row.code === item.code))],
    appConfiguration: [...(central?.appConfiguration ?? []), ...appConfiguration],
    deletedLeadIds: [...(central?.deletedLeadIds ?? []), ...deletedLeadIds],
    deletedFollowUpIds: [...(central?.deletedFollowUpIds ?? []), ...deletedFollowUpIds],
    nextCursor: central ? withDashboardCursor(central.nextCursor, user, now) : Buffer.from(String(now) + "|calls1").toString("base64url"),
    serverTimestamp: new Date(now).toISOString(),
  });
}
