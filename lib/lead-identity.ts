import type { Lead } from "./types.ts";

const clean = (text?: string) => (text || "").trim().toLowerCase().replace(/\s+/g, " ");
function identity(row: Lead) {
  const digits = (row.mobile || "").replace(/\D/g, "");
  const phone = digits.replace(/^(?:91|0)(?=\d{10}$)/, "");
  const name = clean(row.name);
  const owner = row.assignedSalesPersonId || row.assignedSalesPersonCode || clean(row.assignedTo);
  if (!owner || !/^\d{10,15}$/.test(phone) || !/\p{L}/u.test(name) ||
      ["unknown", "unknown number", "unnamed", "unnamed lead"].includes(name)) return JSON.stringify([row.id]);
  return JSON.stringify([owner, phone, name]);
}
const ranks: Record<string, number> = { "New Leads": 0, Contacted: 1, Qualified: 3, Proposal: 4, Lost: 5, Won: 6 };
const unique = <T>(items: T[]) => Array.from(new Set(items));
function byId<T extends { id: string }>(items: T[]) {
  return [...new Map(items.map(item => [item.id, item])).values()];
}

// A read projection. Keep all source IDs in storage so offline events, registrations
// and foreign keys keep their targets. Recompute before filtering and pagination.
export function leadView(rows: Lead[], calls: Array<{leadId:string; connected?:boolean}> = []) {
  const groups = new Map<string, Lead[]>();
  for (const row of rows) {
    const key = identity(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  const aliases = new Map<string,string>();
  const leads: Lead[] = [];
  for (const group of groups.values()) {
    if (group.length === 1 || unique(group.map(r => clean(r.email)).filter(Boolean)).length > 1) {
      leads.push(...group);
      continue;
    }
    group.sort((a,b) => (ranks[b.stage] ?? 2) - (ranks[a.stage] ?? 2) || (a.id < b.id ? -1 : 1));
    const primary = group[0];
    for (const row of group.slice(1)) aliases.set(row.id, primary.id);
    const merged = { ...primary };
    for (const key of ["tags","sourceDetails","workshopsAttended","notes","paymentHistory","familyAccounts","certificates","previousSalesPersonIds"] as const)
      merged[key] = unique(group.flatMap(row => row[key] || []));
    // Preserve repeated calls with identical text. Use event IDs where available.
    merged.activities = byId(group.flatMap(row => row.activities || [])).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
    merged.followUps = byId(group.flatMap(row => row.followUps || []));
    merged.callHistory = group.flatMap(row => row.callHistory || []);
    merged.whatsappHistory = group.flatMap(row => row.whatsappHistory || []);
    merged.blocked = group.some(row => row.blocked);
    merged.doNotCall = group.some(row => row.doNotCall);
    merged.createdAt = group.map(row => row.createdAt).filter(Boolean).sort()[0] || primary.createdAt;
    merged.updatedAt = group.map(row => row.updatedAt || row.createdAt).filter(Boolean).sort().at(-1);
    merged.lastActivityAt = group.map(row => row.lastActivityAt || "").filter(Boolean).sort().at(-1);
    merged.nextFollowUp = group.map(row => row.nextFollowUp).filter(Boolean).sort()[0] || "";
    leads.push(merged);
  }
  const connected = new Set(calls.filter(call => call.connected).map(call => aliases.get(call.leadId) || call.leadId));
  return { leads: leads.map(row => row.stage === "New Leads" && !row.doNotCall && connected.has(row.id)
    ? { ...row, stage: "Contacted" as const } : row), aliases };
}

export function mappedCalls<T extends {leadId: string}>(records: T[], aliases: Map<string,string>) {
  return records.map(row => aliases.has(row.leadId) ? { ...row, leadId: aliases.get(row.leadId)! } : row);
}

// Split the UI's combined history back onto its source IDs. A repeated save must
// not copy an alias's calls onto the primary a second time.
export function preserveSources(raw: Lead[], edits: Lead[]) {
  const { aliases } = leadView(raw);
  if (!aliases.size) return edits;
  const visible = new Map(edits.map(row => [row.id,row]));
  const result = edits.filter(row => !aliases.has(row.id)).map(row => ({ ...row }));
  const targets = new Map(result.map(row => [row.id,row]));
  for (const source of raw) {
    const owner = aliases.get(source.id);
    if (!owner) continue;
    const target = targets.get(owner);
    if (!target) { result.push(source); continue; }
    if (visible.has(source.id)) { result.push(visible.get(source.id)!); continue; }
    for (const field of ["callHistory","whatsappHistory"] as const) {
      const copy = [...(target[field] || [])];
      for (const entry of source[field] || []) {
        const index = copy.lastIndexOf(entry);
        if (index >= 0) copy.splice(index, 1);
      }
      target[field] = copy;
    }
    const reminderIds = new Set(source.followUps?.map(row => row.id));
    const reminders = target.followUps?.filter(row => reminderIds.has(row.id));
    target.followUps = target.followUps?.filter(row => !reminderIds.has(row.id));
    const activityIds = new Set(source.activities?.map(row => row.id));
    target.activities = target.activities?.filter(row => !activityIds.has(row.id));
    result.push({ ...source, followUps: reminders ?? source.followUps,
      assignedTo: target.assignedTo, assignedSalesPersonId: target.assignedSalesPersonId,
      assignedSalesPersonCode: target.assignedSalesPersonCode });
  }
  return result;
}

export function restoredCalls(leads: Lead[], records: import("./callflow-connector.ts").CallFlowCallRecord[],
  salesperson: string, user: string, cursor: number, includeStandalone = false) {
  const assigned = new Map(leads.map(row => [row.id,row]));
  const seen = new Set<string>();
  return records.flatMap(row => {
    const lead = assigned.get(row.leadId);
    if ((!lead && (!includeStandalone || row.leadId || !salesperson)) || !row.id || seen.has(row.id) || row.salespersonId !== salesperson) return [];
    const startedAt = Date.parse(row.startedAt);
    const endedAt = Date.parse(row.endedAt);
    if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt) ||
        Math.max(endedAt, Date.parse(lead?.updatedAt || "") || 0) <= cursor) return [];
    seen.add(row.id);
    const seconds = Math.max(0, Math.trunc(Number(row.durationSeconds) || 0));
    return [{id:row.id, serverId:row.id, leadId:lead?.id ?? null, employeeId:user,
      campaignId:lead?.source || null, normalizedPhone:row.phone, direction:row.direction,
      startedAt, answeredAt:seconds ? Math.max(startedAt,endedAt-seconds*1000) : null,
      endedAt, failureReason: !seconds && !row.connected && row.direction === "OUTGOING" &&
        ["NO_ANSWER","NOT_CONNECTED","NOT_CONTACTED","RINGING"].includes((row.outcome || "").trim().toUpperCase().replace(/ +/g,"_"))
        ? "Outgoing call not connected" : null, simSlot:row.simSlot ?? null, simLabel:row.simLabel ?? null,
      phoneAccountId:row.phoneAccountId ?? null}];
  });
}
