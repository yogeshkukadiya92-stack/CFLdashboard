import "server-only";
import type { NextRequest } from "next/server";
import { requireCompany } from "./company-api.ts";
import type { CompanySession } from "./company-auth.ts";
import { CloudError } from "./whatsapp-cloud.ts";
import { InboxError } from "./whatsapp-inbox.ts";

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control":"private, no-store" } });
}

export async function readBytes(request: Request, limit: number) {
  if (Number(request.headers.get("content-length")) > limit) throw new InboxError("Request too large.",413);
  const stream = request.body?.getReader();
  if (!stream) throw new InboxError("Missing request body.");
  let length = 0;
  const chunks: Buffer[] = [];
  for (;;) {
    const { done, value } = await stream.read();
    if (done) return Buffer.concat(chunks,length);
    length += value.byteLength;
    if (length > limit) {
      await stream.cancel();
      throw new InboxError("Request too large.",413);
    }
    chunks.push(Buffer.from(value));
  }
}

async function readForm(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    throw new InboxError("JSON is required.",415);
  const bytes = await readBytes(request,32*1024);
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); } catch { throw new InboxError("Invalid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InboxError("Invalid request.");
  return value;
}

export async function companyInbox(request: NextRequest, mutation: boolean,
  action: (user: CompanySession, data: Record<string,unknown>) => Promise<unknown>) {
  const auth = mutation ? await requireCompany(request, true, true) : await requireCompany(request);
  if (!auth.session) return auth.response;
  try {
    return json(await action(auth.session, mutation ? await readForm(request) : {}));
  } catch (error) {
    if (error instanceof InboxError) return json({ message:error.message },error.status);
    if (error instanceof CloudError) return json({ message:error.message },422);
    if (error && typeof error === "object" && "code" in error && ["23505","42501"].includes(String(error.code)))
      return json({ message:"This number or request cannot be linked to this account." },409);
    return json({ message:"Inbox temporarily unavailable. Refresh to check the latest status." },503);
  }
}
