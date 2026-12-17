import { after, NextRequest, NextResponse } from "next/server";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { tagDb, reply } from "@/lib/tag-db";
import { AUTH_COOKIE_NAME } from "@/lib/auth";
import { SALES_SESSION_COOKIE } from "@/lib/sales-session";
import { readFastTagDashboard } from "@/lib/tag-dashboard-data";
import { packTagDashboard } from "@/lib/tag-dashboard-wire";
import { prepareDashboardJson } from "@/lib/dashboard-response";

import { createTagSession, readTagSession, deleteTagSession, tagSessionCookieOptions } from "@/lib/tag-session";

const cookie = "cfl_tag_session";
const representations = new WeakMap<object, { identity: string; compact?: (request: Request) => Response; plain?: (request: Request) => Response }>();

const denied = () => reply({ error: "Invalid login or expired session." }, 401);

export async function POST(req: NextRequest) {
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    return denied();
  try {
    const { username, password } = await req.json();
    if (
      typeof username !== "string" ||
      username.length > 100 ||
      typeof password !== "string" ||
      password.length > 128
    )
      return denied();
    const db = await tagDb();
    const {
      rows: [user],
    } = await db.query(
      `UPDATE cfl_tag_accounts SET
attempts=CASE WHEN window_start < now()-interval '10 minutes' THEN 1 ELSE attempts+1 END,
window_start=CASE WHEN window_start < now()-interval '10 minutes' THEN now() ELSE window_start END
WHERE username=$1 AND (attempts<10 OR window_start < now()-interval '10 minutes') RETURNING username,salt,digest`,
      [username.trim().toLowerCase()],
    );
    if (!user) return denied();
    const digest = (await promisify(scrypt)(password, user.salt, 64)) as Buffer;
    if (!timingSafeEqual(digest, Buffer.from(user.digest, "hex")))
      return denied();
    const token = randomBytes(32).toString("hex");
    if (!(await createTagSession(db, token, user.username, user.salt))) return denied();
    const res = reply({ ok: true });
    for (const name of [
      AUTH_COOKIE_NAME,
      SALES_SESSION_COOKIE,
      "cfl_crm_cache_session",
    ])
      res.cookies.delete(name);
    res.cookies.set(cookie, token, tagSessionCookieOptions);
    return res;
  } catch {
    return reply({ error: "Login unavailable." }, 503);
  }
}
async function handle(req: NextRequest) {
  const token = req.cookies.get(cookie)?.value;
  if (!token) return denied();
  try {
    const started = performance.now();
    const db = await tagDb();
    if (req.method === "DELETE") {
      await deleteTagSession(db, token);
      const res = reply({ ok: true });
      res.cookies.delete(cookie);
      return res;
    }
    const user = await readTagSession(db, token);
    if (!user) return denied();
    const authorized = performance.now();
    const view = await readFastTagDashboard(db, user.tag, req.nextUrl.searchParams.get("workshopId") || undefined, after, req.nextUrl.searchParams.has("fresh"));
    const reported = performance.now();
    const identity = JSON.stringify(user);
    let representation = representations.get(view);
    if (!representation || representation.identity !== identity) {
      representation = { identity };
      representations.set(view, representation);
    }
    const kind = req.nextUrl.searchParams.get("transport") === "compact" ? "compact" : "plain";
    if (!representation[kind]) {
      const data = { ...user, ...view };
      representation[kind] = prepareDashboardJson(kind === "compact" ? packTagDashboard(data) : data);
    }
    const payload = representation[kind]!(req);
    payload.headers.set("Server-Timing", `auth;dur=${(authorized - started).toFixed(1)}, report;dur=${(reported - authorized).toFixed(1)}, json;dur=${(performance.now() - reported).toFixed(1)}`);
    const res = new NextResponse(payload.body, { status: payload.status, headers: payload.headers });
    // Renew the persistent session even when the browser reuses its cached body.
    res.cookies.set(cookie, token, tagSessionCookieOptions);
    return res;
  } catch {
    return reply({ error: "Could not load workshop data." }, 503);
  }
}
export { handle as GET, handle as DELETE };
