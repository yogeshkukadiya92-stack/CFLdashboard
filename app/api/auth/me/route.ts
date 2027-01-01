import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE_NAME, getAdminEmail, getAdminMobile, getAdminName, verifyAuthToken } from "@/lib/auth";
import { getCrmDashboardState } from "@/lib/db";
import { readSalesSession, SALES_SESSION_COOKIE } from "@/lib/sales-session";
import { activeSalesSessionUser } from "@/lib/sales-login";

export async function GET(request: NextRequest) {
  if (await verifyAuthToken(request.cookies.get(AUTH_COOKIE_NAME)?.value)) return NextResponse.json({ role: "admin", name: getAdminName(), email: getAdminEmail(), mobile: getAdminMobile() });
  const sales = await readSalesSession(request.cookies.get(SALES_SESSION_COOKIE)?.value);
  if (sales) {
    const state = await getCrmDashboardState(false).catch(() => null);
    const user = await activeSalesSessionUser(state?.salesTeamUsers, sales);
    if (user) return NextResponse.json({ role: "sales", name: user.name, email: user.email, mobile: user.mobile, roles: sales.roles, permissions: sales.permissions });
  }
  return NextResponse.json({ role: "none" }, { status: 401 });
}
