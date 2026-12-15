import type { Lead } from "./types.ts";

function lastAssignment(lead: Lead) {
  return (lead.activities ?? []).filter(a => a.type === "assignment")
    .sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
}

// Whole-list saves can carry a new call or note alongside an obsolete owner.
// Compare assignment events specifically, not the last general lead update.
export function preserveLeadOwners(current: Lead[], incoming: Lead[]) {
  const byId = new Map(current.map(lead => [lead.id, lead]));
  return incoming.map(lead => {
    const saved = byId.get(lead.id);
    if (!saved) return lead;
    const previous = lastAssignment(saved);
    if (!previous) return lead;
    const next = lastAssignment(lead);
    if (next && next.id !== previous.id && Date.parse(next.createdAt) > Date.parse(previous.createdAt)) return lead;
    const activities = lead.activities ?? [];
    const missing = !activities.some(a => a.id === previous.id);
    if (!missing && lead.assignedTo === saved.assignedTo && lead.assignedSalesPersonId === saved.assignedSalesPersonId) return lead;
    return {
      ...lead,
      assignedTo: saved.assignedTo,
      assignedSalesPersonId: saved.assignedSalesPersonId,
      assignedSalesPersonCode: saved.assignedSalesPersonCode,
      previousSalesPersonIds: saved.previousSalesPersonIds,
      activities: missing ? [previous, ...activities] : activities
    };
  });
}
