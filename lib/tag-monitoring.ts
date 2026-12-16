import type { Lead, RegistrationEntry } from "./types";
import { contactOutcome, tagCallNotes, groupCallsByLead } from "./tag-call-report.ts";

export type MonitorEvent = { id: string; type: string; message: string; date: string; actor: string };
export type MonitorCall = { id: string; leadId: string; startedAt: string; connected: boolean; outcome?: string; note?: string; salespersonName?: string; durationSeconds?: number };
export type MonitorLead = {
  id: string; leadId: string; name: string; mobile: string; email: string; workshop: string; workshopId: string;
  owner: string; createdAt: string; deadline: string; firstContactAt: string; contact: "Pending" | "Confirmed" | "Date unknown";
  sla: "Overdue" | "Due soon" | "Within 24h" | "On time" | "Contacted late" | "Unknown";
  status: string; stage: string; probability: "High" | "Medium" | "Low" | "Unknown"; probabilityReason: string;
  nextAction: string; nextAt: string; followUpOverdue: boolean; missingNextAction: boolean; unassigned: boolean;
  paid: number; due: number; attempts: number; advice: string[]; timeline: MonitorEvent[]; closed: boolean; source: string;
};
export const monitoringStatuses = ["New", "Unassigned", "Assigned", "First call pending", "No Answer", "Busy", "Switched Off", "Unreachable", "Wrong Number", "Contacted", "Interested", "Information Sent", "Thinking", "Call Back Requested", "Family / Partner Discussion", "Qualified", "Session Booked", "Session Attended", "Payment Pending", "Part Payment", "Converted / Paid", "Not Interested", "Lost", "Duplicate", "Invalid", "Do Not Call"];
const hour = 3_600_000;
const timestamp = (v?: string) => { const n = Date.parse(v || ""); return Number.isFinite(n) ? n : null; };
const dateISO = (n: number | null) => n === null ? "" : new Date(n).toISOString();
const ownerName = (value?: string) => !value?.trim() || /^(unassigned|not assigned|pending|none)$/i.test(value.trim()) ? "Unassigned" : value.trim();

export function monitorStatus(message: string, fallback: string) {
  const text = message.replace(/_/g, " ");
  const rules: [RegExp, string][] = [
    [/\bdo not call\b/i, "Do Not Call"], [/\bwrong number\b/i, "Wrong Number"], [/\binvalid\b/i, "Invalid"], [/\bduplicate\b/i, "Duplicate"],
    [/\bnot interested\b/i, "Not Interested"], [/\bswitched off\b/i, "Switched Off"], [/\bbusy\b/i, "Busy"], [/\b(not reachable|unreachable)\b/i, "Unreachable"],
    [/\b(no response|no answer|not connected|missed|unanswered)\b/i, "No Answer"], [/\b(call back|callback)\b/i, "Call Back Requested"],
    [/\b(family|partner)\b.*\b(discuss|discussion|talk)\b/i, "Family / Partner Discussion"], [/\b(thinking|think about|considering)\b/i, "Thinking"],
    [/\b(session|meeting)\b.*\b(booked|scheduled)\b/i, "Session Booked"], [/\b(session|meeting)\b.*\battended\b/i, "Session Attended"],
    [/\binterested\b/i, "Interested"], [/\b(details|information|brochure)\b.*\b(sent|shared)\b|\b(shared|sent)\b.*\b(details|information|brochure)\b/i, "Information Sent"],
    [/\bqualified\b/i, "Qualified"],
  ];
  return rules.find(([pattern]) => pattern.test(text))?.[1] ?? fallback;
}

// Explicit recorded outcomes qualify; a future intention such as "will call" does not.
function isContactMessage(message: string) {
  return /^(?:Call (?:outcome|result):\s*)?(?:Connected|Contacted|Interested|Not Interested|Call Back Later|Callback|Hot|Warm)\b/i.test(message)
    || /^(Incoming|Outgoing) call\b.*· Connected\b/i.test(message);
}

export function buildTagMonitoring(input: {
  leads: Lead[]; registrations: RegistrationEntry[]; workshopNames: Map<string, string>; calls?: MonitorCall[]; now?: number;
}) {
  const now = input.now ?? Date.now();
  const callsByLead = groupCallsByLead(input.calls ?? []);
  const leadMap = new Map(input.leads.map((l) => [l.id, l]));
  const registeredLeadIds = new Set(input.registrations.map((r) => r.crmLeadId).filter(Boolean));
  const items: { lead?: Lead; registration?: RegistrationEntry }[] = [
    ...input.registrations.map((registration) => ({ registration, lead: leadMap.get(registration.crmLeadId || "") })),
    ...input.leads.filter((l) => !registeredLeadIds.has(l.id)).map((lead) => ({ lead })),
  ];
  const entries: MonitorLead[] = items.map(({ lead, registration: r }, index) => {
    const createdAt = (r ? r.createdAt : lead?.createdAt) || "";
    const created = timestamp(createdAt);
    const deadline = created === null ? null : created + 24 * hour;
    const owner = ownerName(lead?.assignedTo || r?.crmSalesPersonName || r?.assignedTo);
    const timeline: MonitorEvent[] = (lead?.activities ?? []).map((a) => ({ id: a.id, type: a.type, message: a.message, date: a.createdAt, actor: a.createdBy || "Not recorded" }));
    if (lead) {
      for (const [i, row] of tagCallNotes([lead]).entries()) {
        if (!row.Date) timeline.push({ id: `legacy-${i}`, type: row.Type.toLowerCase(), message: row.Notes, date: "", actor: row["Recorded by"] });
      }
    }
    const calls = [...new Map((lead ? callsByLead.get(lead.id) ?? [] : []).map((c) => [c.id, c])).values()];
    for (const c of calls) {
      timeline.push({ id: `call-${c.id}`, type: "call", message: `${c.connected ? "Connected" : "Not connected"}${c.outcome ? ` · ${c.outcome}` : ""}${c.note ? ` · ${c.note}` : ""}`, date: c.startedAt, actor: c.salespersonName || "Not recorded" });
    }
    if (r) for (const a of r.confirmationHistory ?? []) {
      timeline.push({ id: a.id, type: "registration", message: a.note || `Registration ${a.action}`, date: a.createdAt, actor: a.actorName || "Not recorded" });
    }
    timeline.push({ id: `submitted-${r?.id || lead?.id || index}`, type: "created", message: r ? "Form / registration received" : "Lead created in admin", date: createdAt, actor: "Admin data" });
    timeline.sort((a, b) => (timestamp(b.date) ?? 0) - (timestamp(a.date) ?? 0));
    const validEvents = timeline.filter((e) => {
      const at = timestamp(e.date);
      return at !== null && at <= now && (created === null || at >= created);
    });
    const evidence = validEvents.filter((e) => (e.type === "call" || e.type === "note") && isContactMessage(e.message) && contactOutcome(e.message) === "Yes");
    const first = evidence.map((e) => timestamp(e.date)!).sort((a, b) => a - b)[0] ?? null;
    const legacyContact = timeline.some((e) => !e.date && isContactMessage(e.message) && contactOutcome(e.message) === "Yes");
    const contact = first !== null ? "Confirmed" : legacyContact ? "Date unknown" : "Pending";
    const sla: MonitorLead["sla"] = created === null || created > now ? "Unknown" : first !== null ? first <= deadline! ? "On time" : "Contacted late" : legacyContact ? "Unknown" : now >= deadline! ? "Overdue" : deadline! - now <= 4 * hour ? "Due soon" : "Within 24h";
    const paid = Math.max(0, Number(r?.amountPaid) || 0);
    const due = Math.max(0, Number(r?.amountDue) || 0);
    const lastOutcome = validEvents.find((e) => ["call", "note"].includes(e.type) && monitorStatus(e.message, "") !== "")?.message || "";
    let status = monitorStatus(lastOutcome, lead?.stage === "Qualified" ? "Qualified" : lead?.stage === "Proposal" ? "Thinking" : first !== null ? "Contacted" : owner === "Unassigned" ? "Unassigned" : "First call pending");
    if (lead?.stage === "Lost") status = /not interested/i.test(lead.lostReason || "") ? "Not Interested" : "Lost";
    if (lead?.stage === "Won" || (paid > 0 && due === 0 && r?.status === "Paid")) status = "Converted / Paid";
    else if (paid > 0 && due > 0) status = "Part Payment";
    else if (due > 0 && first !== null && !["Lost", "Not Interested"].includes(status)) status = "Payment Pending";
    if (lead?.doNotCall || lead?.blocked) status = "Do Not Call";
    const closed = ["Converted / Paid", "Lost", "Not Interested", "Invalid", "Duplicate", "Do Not Call", "Wrong Number"].includes(status);
    const pendingTasks = (lead?.followUps ?? []).filter((f) => !f.completed && timestamp(f.dueAt) !== null).sort((a, b) => timestamp(a.dueAt)! - timestamp(b.dueAt)!);
    const task = pendingTasks[0];
    const completedDates = new Set((lead?.followUps ?? []).filter((f) => f.completed).map((f) => f.dueAt));
    const legacyNext = lead?.nextFollowUp && !completedDates.has(lead.nextFollowUp) && timestamp(lead.nextFollowUp) !== null ? lead.nextFollowUp : "";
    const nextAt = task && (!legacyNext || timestamp(task.dueAt)! <= timestamp(legacyNext)!) ? task.dueAt : legacyNext;
    const nextAction = nextAt === task?.dueAt ? task.type : nextAt ? "Follow-up" : "Not scheduled";
    const followUpOverdue = !closed && !!nextAt && timestamp(nextAt)! < now;
    const missingNextAction = !closed && !nextAt;
    const probability: MonitorLead["probability"] = contact === "Pending" || contact === "Date unknown" ? "Unknown" : ["Lost", "Not Interested", "Invalid", "Wrong Number", "Do Not Call"].includes(status) ? "Low" : ["Interested", "Qualified", "Session Booked", "Session Attended", "Payment Pending", "Part Payment", "Converted / Paid"].includes(status) ? "High" : "Medium";
    const probabilityReason = probability === "Unknown" ? "A dated conversation is not yet confirmed." : probability === "High" ? `${status} is recorded in admin data.` : probability === "Low" ? `${status} requires review or closure.` : "A conversation is recorded; commitment is still pending.";
    const attempts = validEvents.filter((e) => e.type === "call").length;
    const advice: string[] = [];
    if (owner === "Unassigned" && !closed) advice.push("Assign a responsible salesperson now.");
    if (sla === "Overdue" && !closed) advice.push("24-hour contact deadline missed. Prioritise a conversation.");
    if (sla === "Due soon" && !closed) advice.push("Less than 4 hours left for first contact.");
    if (followUpOverdue) advice.push("Scheduled follow-up is overdue.");
    if (missingNextAction) advice.push("Next action and date are missing in admin.");
    if (attempts >= 3 && contact === "Pending" && !closed) advice.push("Repeated attempts without contact. Try a different time.");
    if (!lead && r) advice.push("CRM link is missing or unavailable. Verify assignment in admin.");
    if (sla === "Unknown") advice.push("Contact timing cannot be verified. Review missing dates.");
    if (["Payment Pending", "Part Payment"].includes(status)) advice.push("Confirm the payment plan and next follow-up.");
    return { id: r?.id ? `registration:${r.id}` : `lead:${lead?.id || index}`, leadId: lead?.id || "", name: r?.fullName || lead?.name || "Unnamed lead", mobile: r?.mobile || lead?.mobile || "", email: r?.email || lead?.email || "", workshop: (r && input.workshopNames.get(r.workshopId)) || lead?.interest || "Not linked", workshopId: r?.workshopId || "", owner, createdAt, deadline: dateISO(deadline), firstContactAt: dateISO(first), contact, sla, status, stage: lead?.stage || "New Leads", probability, probabilityReason, nextAction, nextAt, followUpOverdue, missingNextAction, unassigned: owner === "Unassigned", paid, due, attempts, advice, timeline, closed, source: r?.source || lead?.source || "Admin" };
  });
  const priority = (l: MonitorLead) => l.closed ? 10 : l.unassigned ? 0 : l.sla === "Overdue" ? 1 : l.sla === "Due soon" ? 2 : l.followUpOverdue ? 3 : l.missingNextAction ? 4 : 5;
  return { generatedAt: dateISO(now), statuses: monitoringStatuses, leads: entries.sort((a, b) => priority(a) - priority(b) || (timestamp(a.deadline) ?? Infinity) - (timestamp(b.deadline) ?? Infinity)) };
}
