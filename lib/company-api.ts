import "server-only";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { companyRequestIsSameOrigin, readCompanySession } from "./company-auth.ts";
import { billingAccess } from "./subscription-billing.ts";

function errorResponse(message: string, status: number, details: object = {}) {
  return NextResponse.json({ message, ...details }, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function requireCompany(request: NextRequest, mutation = false, managerOnly = false) {
  if (mutation && !companyRequestIsSameOrigin(request))
    return { response: errorResponse("Invalid request origin.", 403), session: null };
  try {
    const session = await readCompanySession(request);
    if (!session) return { response: errorResponse("Company login required.", 401), session: null };
    if ((mutation || managerOnly) && session.role !== "company_manager")
      return { response: errorResponse("Manager access required.", 403), session: null };
    if (mutation) {
      const access = await billingAccess(session.tenantId);
      if (access.mode !== "FULL")
        return { response: errorResponse(access.reason, 402, { code: "SUBSCRIPTION_READ_ONLY", billing: access }), session: null };
    }
    return { response: null, session };
  } catch {
    return { response: errorResponse("Company CRM temporarily unavailable.", 503), session: null };
  }
}

export function companyApiError(error: unknown) {
  const duplicate = typeof error === "object" && error !== null && "code" in error && error.code === "23505";
  return duplicate ? errorResponse("This lead already exists.", 409) : errorResponse("Request failed.", 400);
}
