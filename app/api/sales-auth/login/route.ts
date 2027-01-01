import { NextRequest, NextResponse } from "next/server";
import { getCrmDashboardState } from "@/lib/db";
import { authenticateSalesLogin, findSalesLogin } from "@/lib/sales-login";
import { createSalesSession, SALES_SESSION_COOKIE, salesSessionMaxAge } from "@/lib/sales-session";
import { permissionsAllowedForRoles } from "@/lib/sales-permissions";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { identifier?: string; mobile?: string; password?: string };
    const state = await getCrmDashboardState(false);
    const user = findSalesLogin(state?.salesTeamUsers ?? [], String(body.identifier || body.mobile || ""));
    if (!user || !await authenticateSalesLogin(user, String(body.password || ""))) {
      return NextResponse.json({ error: "Invalid email/mobile number or password." }, { status: 401 });
    }

    const permissions = permissionsAllowedForRoles(user.permissions, user.roles);
    const home = permissions.includes("crm_today") ? "/crm/today"
      : permissions.includes("sales_sessions") ? "/crm/sessions"
      : permissions.includes("follow_ups") ? "/crm/follow-ups"
      : permissions.includes("crm_analytics") ? "/crm/analytics"
      : "/sales-login?access=none";
    const response = NextResponse.json({ ok: true, name: user.name, home });
    const options = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" } as const;
    response.cookies.set("cfl_crm_cache_session", crypto.randomUUID(), { ...options, httpOnly: false });
    response.cookies.set(SALES_SESSION_COOKIE, await createSalesSession(user), { ...options, maxAge: salesSessionMaxAge });
    return response;
  } catch {
    return NextResponse.json({ error: "Could not sign in." }, { status: 500 });
  }
}
