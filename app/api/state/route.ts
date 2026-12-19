import { leadView, mappedCalls, preserveSources } from "@/lib/lead-identity";
import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { dashboardStateVersion, deleteLeadRecords, getAppState, getCrmDashboardState, getLeadManagementState, isDbEnabled, saveAppState } from "@/lib/db";
import { readSalesSession, SALES_SESSION_COOKIE } from "@/lib/sales-session";
import type { Lead, SalesTeamUser } from "@/lib/types";

const arrayFields = [
  "attendanceEntries",
  "attendanceSessions",
  "clients",
  "facilitators",
  "formAnalytics",
  "forms",
  "leads",
  "landingPages",
  "registrations",
  "salesPeople",
  "schedules",
  "workshopTypes",
  "workshops"
] as const;

const objectFields = ["integrations", "registrationLinks"] as const;

async function getRequestRole(request: NextRequest) {
  if (await verifyAuthToken(request.cookies.get(AUTH_COOKIE_NAME)?.value)) return { role: "admin" as const };
  const session = await readSalesSession(request.cookies.get(SALES_SESSION_COOKIE)?.value);
  return session ? { role: "sales" as const, session } : { role: "none" as const };
}

function salespersonName(state: Awaited<ReturnType<typeof getAppState>>, salesPersonId: string) {
  const people = Array.isArray(state?.salesPeople) ? state.salesPeople : [];
  const person = people.find((item: unknown) => String((item as { id?: unknown })?.id) === salesPersonId) as { name?: unknown } | undefined;
  return String(person?.name || "");
}

export async function GET(request: NextRequest) {
  if (!(await isDbEnabled())) {
    return NextResponse.json({ dbEnabled: false });
  }
  try {
    const access = await getRequestRole(request);
    if (access.role === "none") return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const scope = request.nextUrl.searchParams.get("scope");
    const section = request.nextUrl.searchParams.get("section");
    const version = access.role === "admin" && (!scope || scope === "lead-management")
      ? await dashboardStateVersion(!scope) : null;
    const headers = new Headers({ "Cache-Control": "private, no-store" });
    if (version) {
      const etag = `"state-v1-${version}"`;
      headers.set("ETag", etag);
      if (request.headers.get("if-none-match") === etag) return new NextResponse(null, { status: 304, headers });
    }
    if (scope === "lead-management" && (section === "clients" || section === "workshops")) {
      if (access.role === "sales") {
        const identity = await getCrmDashboardState(false);
        if (!identity?.salesTeamUsers.some((user: SalesTeamUser) => user.id === access.session.userId && user.active)) {
          return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }
        return NextResponse.json({ dbEnabled: true, clients: [], workshops: [], attendanceSessions: [] });
      }
      const data = await getLeadManagementState(section);
      if (!data) return NextResponse.json({ error: "Database unavailable" }, { status: 503 });
      return NextResponse.json({ dbEnabled: true, ...data }, { headers });
    }
    const dashboardResponse = (body: unknown) => {
      const response = NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
      if (!request.cookies.get("cfl_crm_cache_session")?.value) response.cookies.set({ name: "cfl_crm_cache_session", value: crypto.randomUUID(), path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production" });
      return response;
    };
    if (scope === "crm-today" && access.role === "sales") {
      const identity = await getCrmDashboardState(false);
      const user = (identity?.salesTeamUsers as SalesTeamUser[] | undefined)?.find((item) => item.id === access.session.userId && item.active);
      if (!user) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
      const name = salespersonName(identity, access.session.salesPersonId) || user.name;
      // Filter in PostgreSQL before transferring or parsing other teams' leads.
      const dashboard = await getCrmDashboardState(true, name);
      if (!dashboard) return NextResponse.json({ error: "Database unavailable" }, { status: 503 });
      return dashboardResponse({ dbEnabled: true, leads: leadView(dashboard.leads as Lead[]).leads });
    }
    const state = (scope === "crm-today" || (scope === "lead-management" && section === "list")) ? await getCrmDashboardState() : scope === "lead-management"
      ? await getLeadManagementState() : await getAppState();
    if (!state) return NextResponse.json({ dbEnabled: true });
    if (access.role === "sales") {
      const users = state.salesTeamUsers as SalesTeamUser[];
      const user = users.find((item) => item.id === access.session.userId && item.active);
      if (!user) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
      const name = salespersonName(state, access.session.salesPersonId) || user.name;
      const { leads } = leadView((state.leads as Lead[]).filter((lead) => lead.assignedTo === name));
      const salesPeople = state.salesPeople.filter((item: unknown) => String((item as { id?: unknown })?.id) === user.salesPersonId);
      return NextResponse.json({ dbEnabled: true, leads, salesPeople });
    }
    const {
      attendanceTeamUsers: _privateAttendanceTeamUsers,
      responseAccessGrants: _privateResponseAccessGrants,
      salesTeamUsers: _privateSalesTeamUsers,
      ...publicState
    } = state;
    if (Array.isArray(publicState.leads)) {
      const connector = publicState.integrations?.callflow as { callRecords?: Array<{leadId:string;connected?:boolean}> } | undefined;
      const records = Array.isArray(connector?.callRecords) ? connector.callRecords : [];
      const view = leadView(publicState.leads as Lead[], records);
      publicState.leads = view.leads;
      if (connector && records.length) publicState.integrations = { ...publicState.integrations, callflow: { ...connector, callRecords: mappedCalls(records,view.aliases) } };
    }
    return scope === "crm-today" ? dashboardResponse({ dbEnabled: true, ...publicState }) : NextResponse.json({ dbEnabled: true, ...publicState }, { headers });
  } catch (error) {
    return NextResponse.json({ dbEnabled: true, error: "Failed to read DB state" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (!(await isDbEnabled())) {
    return NextResponse.json({ dbEnabled: false }, { status: 400 });
  }
  try {
    const access = await getRequestRole(request);
    if (access.role === "none") return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const body = await request.json();
    if (access.role === "sales") {
      const state = await getAppState();
      if (!state) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
      const users = state.salesTeamUsers as SalesTeamUser[];
      const user = users.find((item) => item.id === access.session.userId && item.active);
      if (!user || !Array.isArray(body?.leads)) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
      const name = salespersonName(state, access.session.salesPersonId) || user.name;
      const incoming = new Map((body.leads as Lead[]).map((lead) => [lead.id, lead]));
      const merged = leadView(state.leads as Lead[]).leads.map((lead) => {
        if (lead.assignedTo !== name) return lead;
        const update = incoming.get(lead.id);
        return update && update.assignedTo === name ? update : lead;
      });
      await saveAppState({ leads: preserveSources(state.leads as Lead[], merged) });
      return NextResponse.json({ ok: true, dbEnabled: true });
    }
    const patch: Record<string, unknown> = {};
    arrayFields.forEach((field) => {
      if (Array.isArray(body?.[field])) patch[field] = body[field];
    });
    objectFields.forEach((field) => {
      if (body?.[field] && typeof body[field] === "object" && !Array.isArray(body[field])) {
        patch[field] = body[field];
      }
    });
    if (Array.isArray(patch.leads)) {
      const current = await getAppState();
      if (!current) return NextResponse.json({ error: "Database unavailable" }, { status: 503 });
      patch.leads = preserveSources(current.leads as Lead[], patch.leads as Lead[]);
    }
    await saveAppState(patch);
    return NextResponse.json({ ok: true, dbEnabled: true });
  } catch {
    return NextResponse.json({ ok: false, error: "Failed to save DB state" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const access = await getRequestRole(request);
    if (access.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const body = await request.json();
    if (!Array.isArray(body.leadIds) || !body.leadIds.length || body.leadIds.length > 10000 ||
      body.leadIds.some((id: unknown) => typeof id !== "string" || !id.trim())) {
      return NextResponse.json({ error: "Select valid leads to delete." }, { status: 400 });
    }
    await deleteLeadRecords([...new Set<string>(body.leadIds)]);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Could not delete leads. Please retry." }, { status: 500 });
  }
}
