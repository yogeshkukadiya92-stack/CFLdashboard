import { NextResponse } from "next/server";
import { COMPANY_SESSION_COOKIE, companyCookieOptions, companyRequestIsSameOrigin, revokeCompanySession } from "@/lib/company-auth";

export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!companyRequestIsSameOrigin(request))
    return NextResponse.json({ message: "Invalid request origin." }, { status: 403, headers });
  try {
    await revokeCompanySession(request);
    const response = NextResponse.json({ ok: true }, { headers });
    response.cookies.set(COMPANY_SESSION_COOKIE, "", { ...companyCookieOptions, maxAge: 0 });
    return response;
  } catch {
    return NextResponse.json({ message: "Could not sign out. Please try again." }, { status: 503, headers });
  }
}
