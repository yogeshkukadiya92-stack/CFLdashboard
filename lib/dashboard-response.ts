import { createHash } from "node:crypto";
import { brotliCompressSync, constants } from "node:zlib";

export function prepareDashboardJson(value: unknown, options?: { compress?: boolean }) {
  const body = JSON.stringify(value);
  const etag = '"' + createHash("sha256").update(body).digest("base64url") + '"';
  const headers = { "Cache-Control": "private, no-cache", ETag: options?.compress ? `W/${etag}` : etag, Vary: options?.compress ? "Cookie, Accept-Encoding" : "Cookie", "Content-Type": "application/json" };
  let compressed: Uint8Array | undefined;
  return (request: Request) => {
    const validators = request.headers.get("if-none-match")?.split(",").map(value => value.trim().replace(/^W\//, ""));
    if (validators?.includes(etag) || validators?.includes("*")) return new Response(null, { status: 304, headers });
    const acceptsBrotli = request.headers.get("accept-encoding")?.split(",").some(value => {
      const [encoding, ...parameters] = value.trim().split(";");
      return encoding === "br" && !parameters.some(parameter => /^q\s*=\s*0(?:\.0*)?\s*$/.test(parameter.trim()));
    });
    if (options?.compress && acceptsBrotli) {
      compressed ??= new Uint8Array(brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }));
      return new Response(compressed as BodyInit, { headers: { ...headers, "Content-Encoding": "br" } });
    }
    return new Response(body, { headers });
  };
}

export function dashboardJson(request: Request, value: unknown) {
  return prepareDashboardJson(value)(request);
}
