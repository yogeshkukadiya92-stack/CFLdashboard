import { createHash, timingSafeEqual } from "node:crypto";
import { readCallFlowUsers } from "@/lib/callflow-user-directory";

const headers = { "Cache-Control": "private, no-store" };
const digest = (value: string) => createHash("sha256").update(value).digest();

export async function GET(request: Request) {
  // This credential belongs only to the directory reader on the owner server.
  const expected = process.env.CALLFLOW_DIRECTORY_TOKEN?.trim();
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s,]+)$/i)?.[1];
  if (!expected || expected.length < 32 || !token || !timingSafeEqual(digest(expected), digest(token))) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  try {
    return Response.json({ users: await readCallFlowUsers() }, { headers });
  } catch {
    return Response.json({ error: "Directory unavailable" }, { status: 503, headers });
  }
}
