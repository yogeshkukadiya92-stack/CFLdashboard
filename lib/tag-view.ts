import { buildTagMonitoring, type MonitorCall } from "./tag-monitoring.ts";
import { tagCallNotes, tagContactStats } from "./tag-call-report.ts";
import { withDashboardNotes, type DashboardNote } from "./callflow-dashboard-notes.ts";
import { workshopHasTag, type WorkshopTagRecord } from "./workshop-tags.ts";
import type {
  AttendanceEntry,
  AttendanceSession,
  Lead,
  RegistrationEntry,
} from "./types";

type Master = WorkshopTagRecord & { title?: string };
type State = {
  integrations?: { callflow?: { callRecords?: MonitorCall[] } };
  salesPeople?: (WorkshopTagRecord & { name?: string; code?: string })[];
  forms?: { workshopId: string; title?: string }[];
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

export function tagScope(state: State, tag: string, workshopId?: string, options?: { notes?: DashboardNote[] }) {
  const refs = new Map<string, Set<Master>>();
  for (const w of state.workshops) {
    for (const value of [w.id, w.name, w.title]) {
      if (!key(value)) continue;
      const set = refs.get(key(value)) ?? new Set<Master>();
      set.add(w);
      refs.set(key(value), set);
    }
  }
  // CRM interests historically store form titles. Resolve these through the
  // form's stable workshop ID rather than requiring the current master name.
  for (const form of state.forms ?? []) {
    const workshop = state.workshops.find((w) => w.id === form.workshopId);
    if (!workshop || !key(form.title)) continue;
    const matches = refs.get(key(form.title)) ?? new Set<Master>();
    matches.add(workshop);
    refs.set(key(form.title), matches);
  }
  const allowed = state.workshops.filter(
    (w) => w.id && (!workshopId || w.id === workshopId) && workshopHasTag(w, tag) && refs.get(key(w.id))?.size === 1,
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
  const people = (state.salesPeople ?? []).filter((p) => workshopHasTag(p, tag));
  const leads = withDashboardNotes(state.leads.filter((l) => {
    if (!workshopId && people.some((p) => (p.id && p.id === l.assignedSalesPersonId) || (p.name && key(p.name) === key(l.assignedTo)))) return true;
    const ids = linked.get(l.id)?.slice() ?? [];
    if (l.attendanceSessionId)
      ids.push(sessionIds.get(l.attendanceSessionId) ?? "");
    const hasStableLink = ids.length > 0;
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
      // A renamed or generic form title cannot override an explicit registration
      // link. Unlinked leads still require an unambiguous workshop reference.
      if (matches?.size !== 1) {
        if (hasStableLink) continue;
        return false;
      }
      ids.push([...matches][0].id ?? "");
    }
    return ids.length > 0 && ids.every((id) => names.has(id));
  }).map((lead) => {
    const matches = refs.get(key(lead.interest));
    const ids = linked.get(lead.id) ?? [];
    const workshopId = ids.length && new Set(ids).size === 1 ? ids[0] : matches?.size === 1 ? [...matches][0].id : "";
    return workshopId && names.has(workshopId) ? { ...lead, interest: names.get(workshopId)! } : lead;
  }), options?.notes ?? []);
  return { tag, workshopId, names, allowed, sessions, sessionIds, registrations, people, leads };
}

export function tagView(state: State, tag: string, workshopId?: string, options?: { calls?: MonitorCall[]; notes?: DashboardNote[]; now?: number; scope?: ReturnType<typeof tagScope> }) {
  const prepared = options?.scope;
  const matches = prepared && prepared.tag === tag && prepared.workshopId === workshopId;
  const { names, allowed, sessions, sessionIds, registrations, people, leads: scopedLeads } = matches ? prepared : tagScope(state, tag, workshopId, options);
  const leads = matches ? withDashboardNotes(scopedLeads, options?.notes ?? []) : scopedLeads;
  const contacts = registrations.map((r) => ({
    Name: r.fullName,
    Mobile: r.mobile,
    Email: r.email,
    City: r.city,
    Workshop: names.get(r.workshopId),
  }));
  const scopedLeadIds = new Set(leads.map((lead) => lead.id));
  const assignments = [
    ...leads.map((l) => ({
      Name: l.name, Mobile: l.mobile, Workshop: l.interest,
      Owner: l.assignedTo || "Unassigned", Stage: l.stage,
      Date: l.activities?.filter((a) => a.type === "assignment").map((a) => a.createdAt).sort().at(-1) || "",
      Registered: l.createdAt, Next: l.nextFollowUp,
    })),
    ...registrations.filter((r) => !scopedLeadIds.has(r.crmLeadId || "")).map((r) => ({
      Name: r.fullName, Mobile: r.mobile, Workshop: names.get(r.workshopId),
      Owner: r.crmSalesPersonName || r.assignedTo || "Unassigned",
      Stage: r.crmAssignmentStatus || "Pending", Date: "", Registered: r.createdAt, Next: "",
    })),
  ];
  const callNotes = tagCallNotes(leads, [...(state.integrations?.callflow?.callRecords ?? []), ...(options?.calls ?? [])]);
  // The team roster comes from explicit profile tags, never incidental lead ownership.
  const owners = new Set((!workshopId || allowed.length ? people : []).map((p) => p.name).filter((n): n is string => !!n));
  if (assignments.some((r) => r.Owner === "Unassigned")) owners.add("Unassigned");
  return {
    leadIds: leads.map((l) => l.id),
    monitoring: buildTagMonitoring({ leads, registrations, workshopNames: names, calls: [...(state.integrations?.callflow?.callRecords ?? []), ...(options?.calls ?? [])], now: options?.now }),
    tables: {
      "Salesperson report": [...owners].map((owner) => {
        const rows = assignments.filter((r) => r.Owner === owner);
        return { Owner: owner, ...tagContactStats(callNotes.filter((r) => r.Owner === owner)), Leads: rows.length, Won: rows.filter((r) => r.Stage === "Won").length,
          Pending: rows.filter((r) => r.Stage !== "Won" && r.Stage !== "Lost").length,
        };
      }),
      "Assigned leads": assignments,
      "Call notes": callNotes,
      Workshops: allowed.map((w) => ({
        "Workshop ID": w.id!,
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
        Owner: r.crmSalesPersonName || r.assignedTo,
        Date: r.createdAt,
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
