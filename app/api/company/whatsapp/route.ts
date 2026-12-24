import type { NextRequest } from "next/server";
import { companyInbox } from "@/lib/whatsapp-http";
import { InboxError, listInbox, manageLine } from "@/lib/whatsapp-inbox";

export function GET(request: NextRequest) {
  return companyInbox(request, false, user => {
    const params = new URLSearchParams(request.nextUrl.searchParams);
    const search = request.headers.get("x-inbox-search");
    if (search) {
      try { params.set("q",decodeURIComponent(search)); }
      catch { throw new InboxError("Invalid search."); }
    }
    return listInbox(user,params);
  });
}
export function POST(request: NextRequest) {
  return companyInbox(request, true, manageLine);
}
