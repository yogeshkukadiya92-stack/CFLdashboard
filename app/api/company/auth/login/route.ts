import { NextResponse } from "next/server";
import {
  authenticateCompanyUser, COMPANY_SESSION_COOKIE, companyCookieOptions,
  CompanyLoginLimited, companyRequestIsSameOrigin
} from "@/lib/company-auth";

function error(message: string, status: number) {
  return NextResponse.json({ message }, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  if (!companyRequestIsSameOrigin(request)) return error("Invalid request origin.", 403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return error("JSON is required.", 415);

  const reader = request.body?.getReader();
  if (!reader) return error("Missing sign-in details.", 400);
  let body: { identity?: unknown; password?: unknown };
  try {
    const chunks: Buffer[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 4096) {
        await reader.cancel();
        return error("Request too large.", 413);
      }
      chunks.push(Buffer.from(value));
    }
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch { return error("Invalid sign-in details.", 400); }
  if (typeof body?.identity !== "string" || typeof body?.password !== "string") return error("Invalid sign-in details.", 400);

  try {
    const result = await authenticateCompanyUser(body.identity, body.password, request);
    if (!result) return error("Invalid email, mobile number or password.", 401);
    const response = NextResponse.json({ user: result.session }, { headers: { "Cache-Control": "private, no-store" } });
    response.cookies.set(COMPANY_SESSION_COOKIE, result.token, companyCookieOptions);
    return response;
  } catch (failure) {
    if (failure instanceof CompanyLoginLimited) return error("Too many sign-in attempts. Try again in 15 minutes.", 429);
    return error("Sign-in is temporarily unavailable. Try again later.", 503);
  }
}
