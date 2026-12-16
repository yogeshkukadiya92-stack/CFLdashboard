import type { Lead } from "./types";

// A logged attempt or a note alone does not prove a conversation happened.
export function contactOutcome(message: string): "Yes" | "No" | "Unknown" {
  const text = message.replace(/_/g, " ");
  if (/\b(not connected|not reachable|no response|no answer|busy|switched off|wrong number|missed|unanswered|not contacted)\b/i.test(text)) return "No";
  if (/\b(connected|contacted|interested|not interested|call back later|callback|hot|warm)\b/i.test(text)) return "Yes";
  return "Unknown";
}

const comparable = (value: string) => value.toLowerCase().replace(/^call (outcome|result):\s*/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export type RecordedTagCall = { id: string; eventUuid?: string; leadId: string; startedAt: string; connected: boolean; outcome?: string; note?: string; salespersonName?: string };

export function groupCallsByLead<T extends { leadId: string }>(calls: T[]) {
  const grouped = new Map<string, T[]>();
  for (const call of calls) {
    const rows = grouped.get(call.leadId);
    if (rows) rows.push(call);
    else grouped.set(call.leadId, [call]);
  }
  return grouped;
}

export function tagCallNotes(leads: Lead[], calls: RecordedTagCall[] = []) {
  const callsByLead = groupCallsByLead(calls);
  return leads.flatMap((lead) => {
    const activities = (lead.activities ?? []).filter((a) => a.type === "call" || a.type === "note");
    const rows = activities.map((a) => ({
      "Lead ID": lead.id, Name: lead.name, Mobile: lead.mobile,
      Owner: a.createdBy && !["admin", "system", "sales team"].includes(a.createdBy.toLowerCase()) ? a.createdBy : lead.assignedTo || "Unassigned",
      "Recorded by": a.createdBy || "Not recorded", Date: a.createdAt,
      Type: a.type === "call" ? "Call" : "Note", Contacted: contactOutcome(a.message), Notes: a.message,
    }));
    // Older records have no date or author. Preserve them without inventing either.
    for (const [type, messages] of [["Call", lead.callHistory ?? []], ["Note", lead.notes ?? []]] as const) {
      for (const message of new Set(messages)) {
        if (activities.some((a) => comparable(a.message) === comparable(message) || a.message.includes(message))) continue;
        rows.push({ "Lead ID": lead.id, Name: lead.name, Mobile: lead.mobile, Owner: lead.assignedTo || "Unassigned",
          "Recorded by": "Not recorded", Date: "", Type: type, Contacted: contactOutcome(message), Notes: message });
      }
    }
    const uniqueCalls = new Map((callsByLead.get(lead.id) ?? []).map((c) => [c.id, c]));
    for (const c of uniqueCalls.values()) {
      const mirrored = activities.findIndex((a) => a.id === c.id || (c.eventUuid && a.id === c.eventUuid));
      if (mirrored >= 0) {
        if (c.note && !rows[mirrored].Notes.includes(c.note)) rows[mirrored].Notes += ` · ${c.note}`;
        continue;
      }
      const message = [c.connected ? "Connected" : "Not connected", c.outcome, c.note].filter(Boolean).join(" · ");
      rows.push({ "Lead ID": lead.id, Name: lead.name, Mobile: lead.mobile, Owner: c.salespersonName || lead.assignedTo || "Unassigned",
        "Recorded by": c.salespersonName || "Not recorded", Date: c.startedAt, Type: "Call", Contacted: c.connected ? "Yes" : "No", Notes: message });
    }
    return rows;
  }).sort((a, b) => b.Date.localeCompare(a.Date));
}

export function tagContactStats(rows: { Type?: unknown; Contacted?: unknown; Mobile?: unknown; "Lead ID"?: unknown }[]) {
  const identity = (r: typeof rows[number]) => String(r.Mobile || r["Lead ID"]);
  return {
    "Call records": rows.filter((r) => r.Type === "Call").length,
    "People called": new Set(rows.filter((r) => r.Type === "Call").map(identity)).size,
    "People contacted": new Set(rows.filter((r) => r.Contacted === "Yes").map(identity)).size,
    "Notes added": rows.filter((r) => r.Type === "Note").length,
  };
}
