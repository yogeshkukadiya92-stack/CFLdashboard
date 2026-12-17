import { createHash } from "node:crypto";

export function prepareDashboardJson(value: unknown) {
  const body = JSON.stringify(value);
  const etag = '"' + createHash("sha256").update(body).digest("base64url") + '"';
  const headers = { "Cache-Control": "private, no-cache", ETag: etag, Vary: "Cookie", "Content-Type": "application/json" };
  return (request: Request) => {
    // Compression proxies can weaken the same validator. GET revalidation uses
    // weak comparison, including when the browser supplies a validator list.
    const validators = request.headers.get("if-none-match")?.split(",").map(value => value.trim().replace(/^W\//, ""));
    if (validators?.includes(etag) || validators?.includes("*")) return new Response(null, { status: 304, headers });
    return new Response(body, { headers });
  };
}

export function dashboardJson(request: Request, value: unknown) {
  return prepareDashboardJson(value)(request);
}
