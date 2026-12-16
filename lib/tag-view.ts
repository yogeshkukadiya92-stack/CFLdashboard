import { workshopHasTag, type WorkshopTagRecord } from "./workshop-tags.ts";
import type {
  AttendanceEntry,
  AttendanceSession,
  Lead,
  RegistrationEntry,
} from "./types";

type Master = WorkshopTagRecord & { title?: string };
type State = {
  schedules?: {
    workshopId: string;
    batch?: string;
    startDate?: string;
    endDate?: string;
    venue?: string;
  }[];
  workshops: Master[];
  registrations: RegistrationEntry[];
  leads: Lead[];
  attendanceSessions: AttendanceSession[];
  attendanceEntries: AttendanceEntry[];
};
const key = (value?: string) => value?.trim().toLowerCase() || "";

export function tagView(state: State, tag: string) {
  const refs = new Map<string, Set<Master>>();
  for (const w of state.workshops) {
    for (const value of [w.id, w.name, w.title]) {
      if (!key(value)) continue;
      const set = refs.get(key(value)) ?? new Set<Master>();
      set.add(w);
      refs.set(key(value), set);
    }
  }
  const allowed = state.workshops.filter(
    (w) => w.id && workshopHasTag(w, tag) && refs.get(key(w.id))?.size === 1,
  );
  const names = new Map(
    allowed.map((w) => [w.id!, w.name || w.title || w.id!]),
  );
  const sessions = state.attendanceSessions.filter((s) =>
    names.has(s.workshopId),
  );
  const sessionIds = new Map(sessions.map((s) => [s.id, s.workshopId]));
  const linked = new Map<string, string[]>();
  for (const r of state.registrations) {
    if (r.crmLeadId)
      linked.set(r.crmLeadId, [
        ...(linked.get(r.crmLeadId) ?? []),
        r.workshopId,
      ]);
  }
  const registrations = state.registrations.filter(
    (r) =>
      names.has(r.workshopId) &&
      (!r.attendanceSessionId ||
        sessionIds.get(r.attendanceSessionId) === r.workshopId),
  );
  const leads = state.leads.filter((l) => {
    const ids = linked.get(l.id)?.slice() ?? [];
    if (l.attendanceSessionId)
      ids.push(sessionIds.get(l.attendanceSessionId) ?? "");
    const references = [
      l.interest,
      ...(l.workshopsAttended ?? []),
      ...(l.sourceDetails ?? []).map(
        (d) =>
          d.match(/^(?:Registration Link|Landing Page|Manual): (.+)$/i)?.[1],
      ),
      ...(l.activities ?? []).map(
        (a) => a.message?.match(/from Workshop Responses \((.+)\)\./i)?.[1],
      ),
    ].filter(key);
    for (const ref of references) {
      const matches = refs.get(key(ref));
      if (matches?.size !== 1) return false;
      ids.push([...matches][0].id ?? "");
    }
    return ids.length > 0 && ids.every((id) => names.has(id));
  });
  const contacts = registrations.map((r) => ({
    Name: r.fullName,
    Mobile: r.mobile,
    Email: r.email,
    City: r.city,
    Workshop: names.get(r.workshopId),
  }));
  return {
    leadIds: leads.map((l) => l.id),
    tables: {
      Workshops: allowed.map((w) => ({
        Workshop: names.get(w.id!),
        Type: w.type,
        Facilitator: w.facilitator,
        Status: w.archived ? "Archived" : "Active",
        Registrations: registrations.filter((r) => r.workshopId === w.id)
          .length,
      })),
      Registrations: registrations.map((r, i) => ({
        ...contacts[i],
        Batch: r.batch,
        Date: r.createdAt,
        Confirmation: r.confirmationStatus,
        Owner: r.crmSalesPersonName || r.assignedTo,
      })),
      Payments: registrations.map((r) => ({
        Name: r.fullName,
        Workshop: names.get(r.workshopId),
        Paid: r.amountPaid,
        Due: r.amountDue,
        Status: r.status,
      })),
      Schedule: (state.schedules ?? [])
        .filter((s) => names.has(s.workshopId))
        .map((s) => ({
          Workshop: names.get(s.workshopId),
          Batch: s.batch,
          Start: s.startDate,
          End: s.endDate,
          Venue: s.venue,
        })),
      Sessions: sessions.map((s) => ({
        Workshop: names.get(s.workshopId),
        Session: s.title,
        Date: s.sessionDate,
        Time: s.startTime,
      })),
      Attendance: state.attendanceEntries
        .filter(
          (e) =>
            names.has(e.workshopId) &&
            sessionIds.get(e.sessionId) === e.workshopId,
        )
        .map((e) => ({
          Name: e.attendeeName,
          Mobile: e.mobile,
          Workshop: names.get(e.workshopId),
          Status: e.status,
          Date: e.submittedAt,
        })),
      Clients: [
        ...new Map(
          contacts.map((c, i) => [c.Mobile || c.Email || i, c]),
        ).values(),
      ],
      Leads: leads.map((l) => ({
        Name: l.name,
        Mobile: l.mobile,
        Email: l.email,
        City: l.city,
        Interest: l.interest,
        Source: l.source,
        Stage: l.stage,
        Priority: l.priority,
        Owner: l.assignedTo,
        Next: l.nextFollowUp,
        Created: l.createdAt,
      })),
      "Follow-ups": leads.flatMap((l) => {
        const rows = (l.followUps ?? []).map((f) => ({
          Name: l.name,
          Mobile: l.mobile,
          Owner: l.assignedTo,
          Type: String(f.type),
          Due: f.dueAt,
          Status: f.completed ? "Done" : "Pending",
        }));
        if (l.nextFollowUp && !rows.some((r) => r.Due === l.nextFollowUp))
          rows.push({
            Name: l.name,
            Mobile: l.mobile,
            Owner: l.assignedTo,
            Type: "Follow-up",
            Due: l.nextFollowUp,
            Status: "Pending",
          });
        return rows;
      }),
      "Call summary": leads.map((l) => ({
        Name: l.name,
        Owner: l.assignedTo,
        Calls: l.callHistory?.length ?? 0,
        Stage: l.stage,
      })),
    },
  };
}
