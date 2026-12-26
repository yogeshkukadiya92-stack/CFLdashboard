import type { NextRequest } from "next/server";
import { AUTH_COOKIE_NAME, getAdminEmail, verifyAuthToken } from "@/lib/auth";
import { companyRequestIsSameOrigin } from "@/lib/company-auth";
import { changeTeamAccess, readTeamAccess, TeamAccessError } from "@/lib/team-access";
import { changeDashboardLink, readDashboardLinks } from "@/lib/dashboard-links";
import { dashboardBody, reply } from "@/lib/dashboard-http";
import { DashboardError } from "@/lib/dashboard-reports";

const authorized = (request: NextRequest) => verifyAuthToken(request.cookies.get(AUTH_COOKIE_NAME)?.value);
export async function GET(request: NextRequest) {
  if (!(await authorized(request))) return reply({ error: "Sign in as the owner." }, 401);
  try {
    const [team, links] = await Promise.all([readTeamAccess(), readDashboardLinks()]);
    return reply({ ...team, ...links });
  } catch {
    return reply({ error: "Unable to load CallFlow access. Try refreshing." }, 503);
  }
}
export async function POST(request: NextRequest) {
  if (!(await authorized(request))) return reply({ error: "Sign in as the owner." }, 401);
  if (!companyRequestIsSameOrigin(request))
    return reply({ error: "Open CallFlow in the owner dashboard." }, 403);
  try {
    const data = await dashboardBody(request);
    const change =
      data?.action === "connectDashboard" || data?.action === "disconnectDashboard"
        ? changeDashboardLink
        : changeTeamAccess;
    return reply(await change(data, getAdminEmail()));
  } catch (error) {
    if (error instanceof DashboardError || error instanceof TeamAccessError)
      return reply({ error: error.message }, error.status);
    return reply({ error: "Unable to confirm this change. Refresh before trying again." }, 503);
  }
}
