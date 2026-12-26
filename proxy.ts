import { AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { readSalesSession, SALES_SESSION_COOKIE } from "@/lib/sales-session";
import { permissionForPath } from "@/lib/sales-permissions";
import { NextRequest, NextResponse } from "next/server";

const publicPrefixes = [
  "/tag-login",
  "/login",
  "/sales-login",
  "/register",
  "/lp",
  "/attendance",
  "/attendance-team",
  "/response-view",
  "/api/auth",
  "/api/health",
  "/api/sales-auth",
  "/api/callflow",
  "/api/otp",
  "/api/public-registration-state",
  "/api/medical-booking",
  "/api/public-profile-lookup",
  "/api/attendance-state",
  "/api/attendance-team",
  "/api/response-view",
  "/api/form-analytics",
  "/api/razorpay/order",
  "/api/webhooks/razorpay",
  "/api/v1",
  // MCP performs its own OAuth authentication; never accept dashboard cookies.
  "/api/mcp",
  // Built-in OAuth verifies the master session itself for consent/revocation.
  "/api/mcp-oauth",
  "/_next",
  "/favicon.ico"
];

function isPublicPath(pathname: string) {
  return publicPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function nextWithFreshHtml(pathname: string) {
  const response = NextResponse.next();
  // The authenticated tag API owns its private, revalidated response policy.
  if (pathname !== "/api/auth/tag" && !pathname.startsWith("/_next/") && !pathname.includes(".")) {
    response.headers.set("Cache-Control", "private, no-store, max-age=0, must-revalidate");
  }
  return response;
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // Separate sessions for the SaaS dashboard. Company APIs validate the
  // database session or, for the public callback, Meta's signature/challenge.
  if (pathname === "/callflow-join" || pathname.startsWith("/company/") || pathname.startsWith("/api/company/")) {
    const response = nextWithFreshHtml(pathname);
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    response.headers.set("Content-Security-Policy", "frame-ancestors 'none'; form-action 'self'; base-uri 'self'; connect-src 'self'");
    return response;
  }
  const signedIn = await verifyAuthToken(request.cookies.get(AUTH_COOKIE_NAME)?.value);
  const salesSession = await readSalesSession(request.cookies.get(SALES_SESSION_COOKIE)?.value);

  // Installed apps launch the shared manifest's root URL. A Tag login has its
  // own HTTP-only session: send it to the Tag portal, which validates that
  // session against the database before returning any workspace data.
  if (!signedIn && !salesSession && request.cookies.get("cfl_tag_session")?.value &&
    (pathname === "/" || (pathname === "/login" && (!request.nextUrl.searchParams.get("next") || request.nextUrl.searchParams.get("next") === "/")))) {
    const response = NextResponse.redirect(new URL("/tag-login", request.url));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  if (pathname === "/callflow-admin" && signedIn) {
    const response = nextWithFreshHtml(pathname);
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    response.headers.set("Content-Security-Policy", "frame-ancestors 'none'; form-action 'self'; base-uri 'self'; connect-src 'self'");
    return response;
  }

  if (pathname === "/login" && request.nextUrl.searchParams.get("next") === "/sales-login") {
    return NextResponse.redirect(new URL("/sales-login", request.url));
  }

  if (pathname === "/login" && signedIn) {
    return NextResponse.redirect(new URL("/", request.url));
  }

  const salesHome = salesSession?.permissions.includes("crm_today") ? "/crm/today" : salesSession?.permissions.includes("follow_ups") ? "/crm/follow-ups" : salesSession?.permissions.includes("sales_sessions") ? "/crm/sessions" : salesSession?.permissions.includes("crm_analytics") ? "/crm/analytics" : null;

  if (pathname === "/sales-login" && salesSession && salesHome) {
    return NextResponse.redirect(new URL(salesHome, request.url));
  }

  if (isPublicPath(pathname)) {
    return nextWithFreshHtml(pathname);
  }

  if (salesSession) {
    const permission = permissionForPath(pathname);
    const allowed = pathname === "/api/state" || (pathname === "/api/crm/note-templates" && salesSession.permissions.some(permission => permission === "crm_today" || permission === "lead_details")) || Boolean(permission && salesSession.permissions.includes(permission));
    if (allowed) return nextWithFreshHtml(pathname);
    if (pathname.startsWith("/api/")) return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    const fallback = salesHome || "/sales-login?access=none";
    return NextResponse.redirect(new URL(fallback, request.url));
  }

  if (!signedIn) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    if (pathname === "/crm/today") {
      return NextResponse.redirect(new URL("/sales-login", request.url));
    }

    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  const response = nextWithFreshHtml(pathname);
  if (!pathname.startsWith("/api/") && !request.cookies.get("cfl_crm_cache_session")?.value) {
    response.cookies.set({ name: "cfl_crm_cache_session", value: crypto.randomUUID(), path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  }
  return response;
}

export const config = {
  matcher: ["/((?!.*\\..*).*)"]
};
