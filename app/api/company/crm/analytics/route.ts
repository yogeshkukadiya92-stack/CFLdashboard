import type { NextRequest } from "next/server";
import { requireCompany } from "@/lib/company-api";
import { companyAnalytics, ReportInputError } from "@/lib/company-analytics";
import { billingAccess } from "@/lib/subscription-billing";

export async function GET(request: NextRequest) {
  const auth = await requireCompany(request);
  if (!auth.session) return auth.response;
  try {
    const session = auth.session;
    const exportAllowed = session.role === "company_manager" && (await billingAccess(session.tenantId)).exportAllowed;
    const report = await companyAnalytics(session, request.nextUrl.searchParams);
    return Response.json({ ...report, exportAllowed }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ReportInputError) return Response.json({ message:error.message }, { status:400 });
    return Response.json({ message:"Sales analytics are temporarily unavailable." }, { status:503 });
  }
}
