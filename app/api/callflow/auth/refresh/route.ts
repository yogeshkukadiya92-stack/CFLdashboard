import { NextRequest, NextResponse } from "next/server";
import { createCallFlowToken, readCallFlowToken } from "@/lib/callflow-auth";
import { getCrmDashboardState } from "@/lib/db";
import type { SalesTeamUser } from "@/lib/types";
import { refreshCentralSession } from "@/lib/callflow-central-session";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { refreshToken?: string };
    const refreshToken = String(body.refreshToken || "");
    if (refreshToken && !refreshToken.includes(".")) {
      const central = await refreshCentralSession(refreshToken);
      if (!central) return NextResponse.json({ error: "Session revoked or expired." }, { status: 403, headers: { "X-Session-Revoked": "true" } });
      return NextResponse.json(central);
    }
    const identity = readCallFlowToken(refreshToken, "refresh");
    if (!identity) return NextResponse.json({ error: "Invalid or expired refresh token." }, { status: 401 });
    const state = await getCrmDashboardState(false);
    const active = (state?.salesTeamUsers as SalesTeamUser[] | undefined)?.some((item) => item.id === identity.userId && item.salesPersonId === identity.salesPersonId && !item.callFlow && item.active);
    if (!active) return NextResponse.json({ error: "Account is inactive." }, { status: 401 });
    return NextResponse.json({ accessToken: createCallFlowToken(identity, "access", 3600), refreshToken: createCallFlowToken(identity, "refresh", 60 * 60 * 24 * 30), expiresAt: new Date(Date.now() + 3600_000).toISOString() });
  } catch { return NextResponse.json({ error: "Could not refresh session." }, { status: 400 }); }
}
