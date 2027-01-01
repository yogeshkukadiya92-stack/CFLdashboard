import type { NextRequest } from "next/server";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { companyRequestIsSameOrigin } from "@/lib/company-auth";
import { reply } from "@/lib/dashboard-http";
import { checkSalesMobile, removeSalesPerson, saveSalesPerson } from "@/lib/sales-provisioning";
import { TeamAccessError } from "@/lib/team-access";

async function change(request: NextRequest, remove: boolean) {
  if (!await verifyAuthToken(request.cookies.get(AUTH_COOKIE_NAME)?.value))
    return reply({ error: "Sign in as the owner." }, 401);
  if (!companyRequestIsSameOrigin(request)) return reply({ error: "Open the owner dashboard to manage salespeople." }, 403);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return reply({ error: "Invalid salesperson request." }, 400);
  try {
    if (remove) {
      await removeSalesPerson(body.id);
      return reply({ ok: true });
    }
    if (body.action === "checkMobile") {
      return reply({ callFlow: await checkSalesMobile(body.mobile, body.salesPersonId) });
    }
    return reply(await saveSalesPerson(body));
  } catch (error) {
    if (error instanceof TeamAccessError) return reply({ error: error.message }, error.status);
    if ((error as { code?: string }).code === "23505")
      return reply({ error: "This mobile number or email is already in use." }, 409);
    return reply({ error: "Could not verify CallFlow or save the salesperson. Please retry." }, 503);
  }
}

export function POST(request: NextRequest) { return change(request, false); }
export function DELETE(request: NextRequest) { return change(request, true); }
