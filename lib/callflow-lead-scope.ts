import { ownsAttendanceLead } from "./callflow-attendance.ts";
import type { Lead } from "./types.ts";

// Reconcile against current ownership on every sync. Older transfers did not
// record previousSalesPersonIds, so that history cannot determine removals.
// Return only IDs for out-of-scope leads, never their contact details.
export function callFlowLeadScope(leads: Lead[], personId: string, name: string) {
  const assignedLeads: Lead[] = [];
  const deletedLeadIds: string[] = [];
  const deletedFollowUpIds: string[] = [];
  for (const lead of leads) {
    if (ownsAttendanceLead(lead, personId, name)) {
      assignedLeads.push(lead);
    } else {
      deletedLeadIds.push(lead.id);
      for (const followUp of lead.followUps || []) deletedFollowUpIds.push(followUp.id);
    }
  }
  return { assignedLeads, deletedLeadIds, deletedFollowUpIds };
}
