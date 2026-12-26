import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireCompany } from "@/lib/company-api";
import { withTenantTransaction } from "@/lib/platform/database";
import { dashboardBody, reply } from "@/lib/dashboard-http";
import { DashboardError, teamReport } from "@/lib/dashboard-reports";
import { callReportBounds } from "@/lib/call-report";

const selection = z.strictObject({
  from: z.string().length(10),
  to: z.string().length(10),
  includeTimeline: z.boolean().default(false),
});
export async function POST(request: NextRequest) {
  const auth = await requireCompany(request, true, true);
  if (!auth.session) return auth.response;
  const { tenantId, companyName } = auth.session;
  try {
    const input = selection.safeParse(await dashboardBody(request));
    const range = input.success && callReportBounds(input.data.from, input.data.to);
    if (!input.success || !range || Date.parse(range.end) - Date.parse(range.start) > 367 * 86400000)
      return reply({ error: "Choose a valid period up to 367 days." }, 400);
    const records = await withTenantTransaction(tenantId, (client) =>
      teamReport(client, tenantId, range, input.data.includeTimeline),
    );
    return reply({ tenantId, companyName, records });
  } catch (error) {
    if (error instanceof DashboardError) return reply({ error: error.message }, error.status);
    return reply({ error: "Company preview is temporarily unavailable." }, 503);
  }
}
