import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { getCrmDashboardState, getDbPool } from "@/lib/db";
import { normalizeCrmTeamRoles, permissionsAllowedForRoles } from "@/lib/sales-permissions";
import type { SalesTeamUser } from "@/lib/types";

function accessDetails(user: SalesTeamUser) {
  const { id, name, email, mobile, active } = user;
  const roles = normalizeCrmTeamRoles(user.roles);
  return { id, name, email, mobile, active, roles, permissions: permissionsAllowedForRoles(user.permissions, roles) };
}

const authorized = (request: NextRequest) => verifyAuthToken(request.cookies.get(AUTH_COOKIE_NAME)?.value);

export async function GET(request: NextRequest) {
  if (!await authorized(request)) return NextResponse.json({ error: "Sign in as the owner." }, { status: 401 });
  const state = await getCrmDashboardState(false);
  if (!state) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
  return NextResponse.json({ users: state.salesTeamUsers.map(accessDetails) });
}

export async function PATCH(request: NextRequest) {
  if (!await authorized(request)) return NextResponse.json({ error: "Sign in as the owner." }, { status: 401 });
  try {
    const body = await request.json() as { userId?: string; permissions?: unknown; roles?: unknown };
    if (typeof body.userId !== "string" || !body.userId) {
      return NextResponse.json({ error: "Salesperson login required." }, { status: 400 });
    }
    const roles = normalizeCrmTeamRoles(body.roles);
    if (!roles.length) return NextResponse.json({ error: "Select Sales, Observer, or both roles." }, { status: 400 });
    const patch = { roles, permissions: permissionsAllowedForRoles(body.permissions, roles), updatedAt: new Date().toISOString() };
    const pool = getDbPool();
    if (!pool) return NextResponse.json({ error: "Database unavailable." }, { status: 503 });
    const result = await pool.query<{ account: SalesTeamUser }>(`
      UPDATE app_state SET sales_team_users=(
        SELECT jsonb_agg(CASE WHEN u->>'id'=$1 THEN u || $2::jsonb ELSE u END ORDER BY n)
        FROM jsonb_array_elements(sales_team_users) WITH ORDINALITY AS accounts(u,n)
      ), updated_at=now()
      WHERE id=1 AND (SELECT count(*) FROM jsonb_array_elements(sales_team_users) u WHERE u->>'id'=$1)=1
      RETURNING (SELECT u FROM jsonb_array_elements(sales_team_users) u WHERE u->>'id'=$1) AS account`,
      [body.userId, JSON.stringify(patch)]);
    if (!result.rowCount) return NextResponse.json({ error: "Salesperson login not found." }, { status: 404 });
    return NextResponse.json({ ok: true, user: accessDetails(result.rows[0].account) });
  } catch {
    return NextResponse.json({ error: "Could not update access permissions." }, { status: 500 });
  }
}
