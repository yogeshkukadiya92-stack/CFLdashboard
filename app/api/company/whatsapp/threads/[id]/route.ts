import type { NextRequest } from "next/server";
import { companyInbox } from "@/lib/whatsapp-http";
import { readThread, reply } from "@/lib/whatsapp-inbox";

type Context = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, context: Context) {
  const { id } = await context.params;
  return companyInbox(request, false, user => readThread(user,id,request.nextUrl.searchParams.get("cursor")));
}
export async function POST(request: NextRequest, context: Context) {
  const { id } = await context.params;
  return companyInbox(request, true, (user,data) => reply(user,id,data));
}
