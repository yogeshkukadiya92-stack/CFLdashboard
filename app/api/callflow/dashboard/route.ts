import { dashboardRead } from "@/lib/dashboard-links";
import { dashboardBody, reply } from "@/lib/dashboard-http";
import { DashboardError } from "@/lib/dashboard-reports";

export async function POST(request: Request) {
  // Server-to-server only. Never accept browser, salesperson or company sessions.
  const token = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  if (!token || request.headers.has("origin") || request.headers.has("cookie"))
    return reply({ error: "Dashboard credential required." }, 401);
  try {
    return reply(await dashboardRead(await dashboardBody(request), token));
  } catch (error) {
    if (error instanceof DashboardError) return reply({ error: error.message }, error.status);
    return reply({ error: "Dashboard preview is temporarily unavailable." }, 503);
  }
}
