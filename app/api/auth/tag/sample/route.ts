import { NextRequest, NextResponse } from "next/server";
import { packTagDashboard } from "@/lib/tag-dashboard-wire";
import { tagView } from "@/lib/tag-view";

// Synthetic preview data only. This endpoint never connects to a database.
export function GET(request: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return new NextResponse(null, { status: 404 });
  }
  const workshops = [
    { id: "sample-hf40", name: "Healthy Forever 40", type: "Offline Event", facilitator: "Dr Luv Patel", tag: "LP" },
    { id: "sample-intro", name: "Free Introduction Session for HF 40", type: "Offline Event", facilitator: "Dr Luv Patel", tag: "LP" },
    { id: "sample-flf", name: "Fat Loss Formula - Pre Recorded", type: "Pre Recorded", facilitator: "Dr Luv Patel", tag: "LP" },
  ];
  const salesPeople = ["Asha (Sample)", "Ravi (Sample)", "Neha (Sample)"].map((name, i) => ({ id: `sample-sp-${i}`, name, tag: "LP" }));
  const now = Date.now();
  const at = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
  const leads = Array.from({ length: 24 }, (_, i) => {
    const person = salesPeople[i % 3];
    const hoursAgo = [30, 28, 22, 21, 3, 8, 50, 40][i % 8];
    const connected = i % 4 === 1 || i % 4 === 3;
    const outcome = connected ? i % 3 === 0 ? "Interested" : "Connected" : "No Response";
    const message = `Call outcome: ${outcome} · ${connected ? "Participant asked about the workshop schedule and payment options." : "Will try again tomorrow."}`;
    const unassigned = i % 8 === 0;
    const hasCall = i % 4 !== 0;
    const taskDate = i % 5 === 0 ? "" : at(i % 6 === 0 ? 3 : -8);
    return {
      id: `sample-lead-${i}`, name: `Sample Participant ${String(i + 1).padStart(2, "0")}`,
      mobile: `DEMO-${String(i + 1).padStart(4, "0")}`, email: `participant${i + 1}@example.invalid`,
      city: ["Surat", "Ahmedabad", "Vadodara"][i % 3], interest: workshops[Math.floor(i / 8)].name,
      assignedTo: unassigned ? "" : person.name, assignedSalesPersonId: unassigned ? "" : person.id,
      source: "Sample Registration", stage: i % 11 === 10 ? "Won" : connected ? "Contacted" : "New Leads",
      priority: ["Hot", "Warm", "Cold"][i % 3], createdAt: at(hoursAgo), nextFollowUp: taskDate,
      activities: [
        ...(!unassigned ? [{ id: `sample-a-${i}`, type: "assignment", message: "Assigned to salesperson", createdBy: "System", createdAt: at(hoursAgo - 0.25) }] : []),
        ...(hasCall ? [{ id: `sample-call-${i}`, type: "call", createdBy: person.name, message, createdAt: at(i % 8 === 1 ? 1 : Math.max(0.5, hoursAgo - 2)) }] : []),
        ...(hasCall && connected ? [{ id: `sample-note-${i}`, type: "note", createdBy: person.name, message: i % 3 === 0 ? "Interested: Asked to book an introduction session." : "Shared workshop details. Follow up tomorrow after 6 PM.", createdAt: at(0.3) }] : []),
      ],
      callHistory: hasCall ? [message] : [],
      followUps: taskDate ? [{ id: `sample-f-${i}`, dueAt: taskDate, type: "Call", completed: i % 7 === 0, note: "Confirm workshop interest" }] : [],
    };
  });
  const registrations = leads.map((lead, i) => ({
    id: `sample-r-${i}`, workshopId: workshops[Math.floor(i / 8)].id, fullName: lead.name,
    mobile: lead.mobile, email: lead.email, city: lead.city, crmLeadId: lead.id,
    crmSalesPersonId: lead.assignedSalesPersonId, crmSalesPersonName: lead.assignedTo,
    createdAt: lead.createdAt, source: "registration_link", batch: "December 2026", confirmationStatus: i % 5 ? "confirmed" : "pending",
    amountPaid: i % 11 === 10 ? 2500 : i % 7 === 6 ? 1000 : 0,
    amountDue: i % 11 === 10 ? 0 : i % 7 === 6 ? 1500 : 2500, status: i % 11 === 10 ? "Paid" : "Due",
  }));
  // A submitted form without a CRM link must remain visible in the work queue.
  registrations.push({ ...registrations[0], id: "sample-unlinked", crmLeadId: "", crmSalesPersonId: "", crmSalesPersonName: "", fullName: "Sample Unlinked Form", mobile: "DEMO-0025", email: "unlinked@example.invalid", createdAt: at(27) });
  const attendanceSessions = workshops.map((w, i) => ({ id: `sample-session-${i}`, workshopId: w.id, title: "Introduction & Practice", sessionDate: "2026-12-16", startTime: "10:00" }));
  const state = {
    workshops, salesPeople, leads, registrations, attendanceSessions,
    schedules: workshops.map((w) => ({ workshopId: w.id, batch: "December 2026", startDate: "2026-12-16", endDate: "2026-12-20", venue: "Sample venue, Surat" })),
    attendanceEntries: leads.slice(0, 18).map((l, i) => ({ attendeeName: l.name, mobile: l.mobile, workshopId: workshops[Math.floor(i / 8)].id, sessionId: `sample-session-${Math.floor(i / 8)}`, status: i % 4 ? "checked_in" : "absent", submittedAt: "2026-12-16T10:05:00+05:30" })),
  } as unknown as Parameters<typeof tagView>[0];
  const view = tagView(state, "LP", request.nextUrl.searchParams.get("workshopId") || undefined);
  const payload = { tag: "LP", username: "Local sample preview", sample: true, monitoring: view.monitoring,
    tables: { ...view.tables, "Sales sessions": view.leadIds.slice(0, 4).map((id) => {
      const lead = leads.find((l) => l.id === id)!;
      return { Name: lead.name, Owner: lead.assignedTo, Date: "2026-12-17", Time: "11:00", Status: "Scheduled" };
    }) } };
  return NextResponse.json(request.nextUrl.searchParams.get("transport") === "compact" ? packTagDashboard(payload) : payload, { headers: { "Cache-Control": "no-store" } });
}
