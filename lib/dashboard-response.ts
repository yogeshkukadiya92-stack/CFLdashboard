import { createHash } from "node:crypto";

export function dashboardJson(request: Request, value: unknown) {
  const body = JSON.stringify(value);
  const etag = '"' + createHash("sha256").update(body).digest("base64url") + '"';
  const headers = { "Cache-Control": "private, no-cache", ETag: etag, Vary: "Cookie", "Content-Type": "application/json" };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(body, { headers });
}
