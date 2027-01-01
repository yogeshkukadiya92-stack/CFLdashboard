import { personalApp } from "@/lib/personal-app";
import { NextRequest, NextResponse } from "next/server";
import { dashboardProfile, dashboardSalesUser } from "@/lib/callflow-sales-link";
import { readCallFlowBearer, type CallFlowIdentity } from "@/lib/callflow-auth";
import { getAppState, getDbPool } from "@/lib/db";
import type { SalesTeamUser } from "@/lib/types";

type SalesPersonAvailability = {
  id?: string;
  acceptingLeads?: boolean;
  assignmentPausedAt?: string;
  assignmentAvailabilityUpdatedAt?: string;
  [key: string]: unknown;
};

async function authenticatedState(identity: CallFlowIdentity | null) {
  if (!identity) return null;
  const state = await getAppState();
  if (!state) return null;
  const users = (Array.isArray(state.salesTeamUsers) ? state.salesTeamUsers : []) as SalesTeamUser[];
  const user = dashboardSalesUser(identity, users);
  if (!user) return null;
  return { identity: user, state };
}

export async function GET(request: NextRequest) {
  const personal = await readCallFlowBearer(request);
  if (personal && !dashboardProfile(personal)) { try { return NextResponse.json(await personalApp(personal,"availability")); } catch { return NextResponse.json({error:"Invalid availability"},{status:400}); } }
  const result = await authenticatedState(personal);
  if (!result) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const people = (Array.isArray(result.state.salesPeople) ? result.state.salesPeople : []) as SalesPersonAvailability[];
  const person = people.find((item) => item.id === result.identity.salesPersonId);
  if (!person) return NextResponse.json({ error: "Salesperson profile not found." }, { status: 404 });
  return NextResponse.json({
    acceptingLeads: person.acceptingLeads !== false,
    changedAt: person.assignmentAvailabilityUpdatedAt ?? null
  });
}

export async function POST(request: NextRequest) {
  const personal = await readCallFlowBearer(request);
  if (personal && !dashboardProfile(personal)) { try { return NextResponse.json(await personalApp(personal,"availability",await request.json())); } catch { return NextResponse.json({error:"Invalid availability"},{status:400}); } }
  const result = await authenticatedState(personal);
  if (!result) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null) as { acceptingLeads?: unknown; latitude?: unknown; longitude?: unknown; accuracyMeters?: unknown; capturedAt?: unknown } | null;
  if (typeof body?.acceptingLeads !== "boolean") {
    return NextResponse.json({ error: "acceptingLeads must be a boolean." }, { status: 400 });
  }
  const people = (Array.isArray(result.state.salesPeople) ? result.state.salesPeople : []) as SalesPersonAvailability[];
  const index = people.findIndex((item) => item.id === result.identity.salesPersonId);
  if (index < 0) return NextResponse.json({ error: "Salesperson profile not found." }, { status: 404 });
  const changedAt = new Date().toISOString();
  const previousAccepting = people[index].acceptingLeads !== false;
  const latitude=Number(body.latitude);const longitude=Number(body.longitude);const accuracyMeters=Number(body.accuracyMeters);const hasLocation=Number.isFinite(latitude)&&Number.isFinite(longitude)&&latitude>=-90&&latitude<=90&&longitude>=-180&&longitude<=180;
  if(!hasLocation)return NextResponse.json({error:"A valid shift location is required."},{status:400});
  const location={latitude,longitude,accuracyMeters:Number.isFinite(accuracyMeters)?accuracyMeters:null,capturedAt:String(body.capturedAt||changedAt)};
  const integrations = { ...(result.state.integrations || {}) } as Record<string, unknown>;
  const connector = (integrations.callflow && typeof integrations.callflow === "object" ? integrations.callflow : {}) as Record<string, unknown>;
  const shiftEvents = Array.isArray(connector.shiftEvents) ? connector.shiftEvents as Array<Record<string, unknown>> : [];
  const nextEvents = previousAccepting === body.acceptingLeads ? shiftEvents : [{ id: `shift-${result.identity.salesPersonId}-${Date.now()}`, salespersonId: result.identity.salesPersonId, salespersonName: result.identity.name, type: body.acceptingLeads ? "START" : "END", at: changedAt, location }, ...shiftEvents].slice(0, 10000);
  // A shift change must not replace a concurrent account change, new
  // salesperson or call. Only patch this person's availability fields.
  const change = {
    acceptingLeads: body.acceptingLeads,
    assignmentPausedAt: body.acceptingLeads ? null : changedAt,
    assignmentAvailabilityUpdatedAt: changedAt,
  };
  const saved = await getDbPool()?.query(`
    UPDATE app_state SET sales_people = (
      SELECT jsonb_agg(CASE WHEN person->>'id'=$1 THEN person || $2::jsonb ELSE person END ORDER BY ord)
      FROM jsonb_array_elements(sales_people) WITH ORDINALITY AS people(person, ord)
    ), integrations = integrations || jsonb_build_object('callflow',
      COALESCE(integrations->'callflow','{}'::jsonb) || jsonb_build_object('shiftEvents',$3::jsonb)
    ), updated_at=now()
    WHERE id=1 AND COALESCE(integrations->'callflow'->'shiftEvents','[]'::jsonb)=$4::jsonb
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(sales_people) p
        WHERE p->>'id'=$1 AND p->'isActive' IS DISTINCT FROM 'false'::jsonb)`,
    [result.identity.salesPersonId, JSON.stringify(change), JSON.stringify(nextEvents), JSON.stringify(shiftEvents)]);
  if (!saved?.rowCount) return NextResponse.json({ error: "Availability changed. Please retry." }, { status: 409 });
  return NextResponse.json({ acceptingLeads: body.acceptingLeads, changedAt });
}
