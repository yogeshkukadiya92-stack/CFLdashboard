import { parseEventPayload, type CallFlowEvent } from "./callflow-connector.ts";
import type { SalesTeamUser } from "./types.ts";

type DashboardUser = Pick<SalesTeamUser, "id" | "salesPersonId">;

// Older dashboard leads have only a display name. An ambiguous name must
// never confer ownership on two different logins, on either pull or push.
export function dashboardAssignee(people: unknown[], user: Pick<SalesTeamUser, "salesPersonId" | "name">) {
  const profiles = people as Array<{ id?: string; name?: string }>;
  const name = profiles.find(person => person.id === user.salesPersonId)?.name || user.name;
  return profiles.some(person => person.id !== user.salesPersonId && person.name === name) ? "" : name;
}

// The central v1 cursor contains independent pagination marks for each table.
// Add a separate dashboard mark so a phone linked mid-session still gets the
// initial snapshot, even when its last company sync was moments ago.
export function dashboardCursor(raw: string, user: DashboardUser) {
  try {
    const mark = JSON.parse(raw)?.dashboard;
    return mark?.userId === user.id && mark?.personId === user.salesPersonId &&
      Number.isSafeInteger(mark.at) && mark.at > 0 ? mark.at as number : 0;
  } catch {
    return 0;
  }
}

export function withDashboardCursor(centralCursor: string, user: DashboardUser, at: number) {
  const cursor = JSON.parse(Buffer.from(centralCursor, "base64url").toString("utf8"));
  cursor.dashboard = { userId: user.id, personId: user.salesPersonId, at };
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

// Route by source ID, never by the customer's phone. Both stores independently
// enforce current lead ownership. In particular, unrelated calls from an
// existing CallFlow account must stay in the original workspace.
export function partitionSyncEvents(events: CallFlowEvent[], dashboardIds: Set<string>, managed: boolean) {
  const central: CallFlowEvent[] = [];
  const dashboard: CallFlowEvent[] = [];
  for (const event of events) {
    if (!event?.eventUuid) continue;
    const leadId = event.entityType === "LEAD" ? event.entityId : String(parseEventPayload(event).leadId || "");
    const managedCall = managed && !leadId && event.entityType === "CALL";
    if (managedCall || dashboardIds.has(leadId)) dashboard.push(event);
    else central.push(event);
  }
  return { central, dashboard };
}
