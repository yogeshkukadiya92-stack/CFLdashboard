import type { Lead, LeadActivity } from "./types";

export type DashboardNote = { leadId: string; activity: LeadActivity };
export type BackedUpNote = { user_id: string; row_data: Record<string, unknown>; server_lead_id?: string | null };

// Only legacy dashboard accounts belong to app_state. Tenant backups must never
// be matched to this workspace by a phone number or a display name.
export const dashboardBackupNotesQuery = `
  SELECT note.user_id, note.row_data, lead.row_data->>'serverId' AS server_lead_id
  FROM callflow_account_backup_records note
  LEFT JOIN callflow_account_backup_records lead
    ON lead.account_scope=note.account_scope AND lead.user_id=note.user_id
    AND lead.table_name='leads' AND lead.record_id=note.row_data->>'leadId'
  WHERE note.account_scope='legacy' AND note.table_name='notes'
    AND note.user_id=ANY($1::text[])
    AND (note.row_data->>'leadId'=ANY($2::text[]) OR lead.row_data->>'serverId'=ANY($2::text[]))
`;

export function dashboardBackupNotes(records: BackedUpNote[], leadIds: string[], users: { id: string; name: string }[]): DashboardNote[] {
  const allowed = new Set(leadIds);
  const authors = new Map(users.map((user) => [user.id, user.name]));
  const notes = new Map<string, DashboardNote>();
  for (const { user_id, row_data: row, server_lead_id } of records) {
    if (!authors.has(user_id)) continue;
    const leadId = allowed.has(String(row.leadId)) ? String(row.leadId) : server_lead_id;
    if (!leadId || !allowed.has(leadId) || typeof row.body !== "string" || !row.body.trim() || typeof row.id !== "string") continue;
    const at = Number(row.createdAt);
    const createdAt = Number.isFinite(at) && at > 0 && at <= 8.64e15 ? new Date(at).toISOString() : "";
    const recorded = typeof row.createdBy === "string" ? row.createdBy.trim() : "";
    const createdBy = authors.get(recorded) || (recorded && recorded !== "local-user" ? recorded : authors.get(user_id))!;
    notes.set(`${leadId}:${row.id}`, { leadId, activity: { id: row.id, type: "note", message: row.body, createdAt, createdBy } });
  }
  return [...notes.values()];
}

export function withDashboardNotes(leads: Lead[], notes: DashboardNote[]): Lead[] {
  const byLead = new Map<string, LeadActivity[]>();
  for (const note of notes) {
    const group = byLead.get(note.leadId);
    if (group) group.push(note.activity);
    else byLead.set(note.leadId, [note.activity]);
  }
  return leads.map((lead) => {
    const activities = [...(lead.activities ?? [])];
    const ids = new Set(activities.map((activity) => activity.id));
    for (const activity of byLead.get(lead.id) ?? []) {
      if (ids.has(activity.id)) continue;
      activities.push(activity);
      ids.add(activity.id);
    }
    return { ...lead, activities };
  });
}
