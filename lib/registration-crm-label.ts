// A phone match shows CRM ownership, but does not prove this registration
// transferred or assigned the lead (another workshop may have done that).
export function registrationCrmLabel(
  owner: string | null | undefined,
  registration: { crmLeadId?: string | null; crmAssignmentStatus?: string | null }
): string {
  if (owner === null) return "Duplicate CRM leads";
  if (owner === undefined) return "No CRM lead";
  if (!owner) return "Unassigned";
  return registration.crmLeadId && registration.crmAssignmentStatus === "assigned"
    ? `Assigned · ${owner}` : `Existing CRM owner · ${owner}`;
}
