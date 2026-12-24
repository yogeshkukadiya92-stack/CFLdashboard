import type { NextRequest } from "next/server";
import { requireCompany } from "@/lib/company-api";
import { companyCallReport, ReportInputError } from "@/lib/company-analytics";
import { billingAccess } from "@/lib/subscription-billing";

export async function GET(request: NextRequest) {
  const auth = await requireCompany(request, false, true);
  if (!auth.session) return auth.response;
  try {
    const access = await billingAccess(auth.session.tenantId);
    if (!access.exportAllowed) return Response.json({ message: "Call exports require an active subscription." }, { status:402 });
    const csv = await companyCallReport(auth.session, request.nextUrl.searchParams);
    return new Response("\uFEFF" + csv, { headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="call-report.csv"',
      "Cache-Control": "private, no-store",
    } });
  } catch (error) {
    if (error instanceof ReportInputError) return Response.json({ message:error.message }, { status:400 });
    return Response.json({ message:"Call export is temporarily unavailable." }, { status:503 });
  }
}
