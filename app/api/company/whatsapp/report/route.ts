import type { NextRequest } from "next/server";
import { companyInbox } from "@/lib/whatsapp-http";
import { whatsappReport } from "@/lib/whatsapp-report";

export function GET(request: NextRequest) {
  return companyInbox(request, false, user => whatsappReport(user, request.nextUrl.searchParams));
}
