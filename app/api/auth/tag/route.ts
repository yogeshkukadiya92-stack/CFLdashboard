import { NextRequest } from "next/server";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { tagDb, reply } from "@/lib/tag-db";
import { getAppState } from "@/lib/db";
import { tagView, tagScope } from "@/lib/tag-view";
import { AUTH_COOKIE_NAME } from "@/lib/auth";
import { SALES_SESSION_COOKIE } from "@/lib/sales-session";
import { dashboardBackupNotes, dashboardBackupNotesQuery, type BackedUpNote } from "@/lib/callflow-dashboard-notes";

const cookie = "cfl_tag_session";
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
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
    if (
      !(
        await db.query(
          "UPDATE cfl_tag_accounts SET attempts=0, session_hash=$1, expires=now()+interval '8 hours' WHERE username=$2 AND salt=$3",
          [hash(token), user.username, user.salt],
        )
      ).rowCount
    )
      return denied();
    const res = reply({ ok: true });
    for (const name of [
      AUTH_COOKIE_NAME,
      SALES_SESSION_COOKIE,
      "cfl_crm_cache_session",
    ])
      res.cookies.delete(name);
    res.cookies.set(cookie, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 28800,
    });
    return res;
  } catch {
    return reply({ error: "Login unavailable." }, 503);
  }
}
async function handle(req: NextRequest) {
  const token = req.cookies.get(cookie)?.value;
  if (!token) return denied();
  try {
    const db = await tagDb();
    if (req.method === "DELETE") {
      await db.query(
        "UPDATE cfl_tag_accounts SET session_hash=NULL WHERE session_hash=$1",
        [hash(token)],
      );
      const res = reply({ ok: true });
      res.cookies.delete(cookie);
      return res;
    }
    const {
      rows: [user],
    } = await db.query(
      "SELECT username,tag FROM cfl_tag_accounts WHERE session_hash=$1 AND expires>now()",
      [hash(token)],
    );
    if (!user) return denied();
    const state = await getAppState();
    if (!state) throw Error();
    const workshopId = req.nextUrl.searchParams.get("workshopId") || undefined;
    const leadIds = tagScope(state, user.tag, workshopId).leads.map((lead) => lead.id);
    const users = state.salesTeamUsers as { id: string; name: string }[];
    const backedUpNotes = leadIds.length && users.length
      ? await db.query<BackedUpNote>(dashboardBackupNotesQuery, [users.map((u) => u.id), leadIds]).catch((error) => {
          if (error.code === "42P01") return { rows: [] };
          throw error;
        })
      : { rows: [] };
    let calls = [];
    if (leadIds.length && (await db.query("SELECT to_regclass('cfl_imported_calls') AS existing")).rows[0].existing) {
      const imported = await db.query("SELECT payload FROM cfl_imported_calls WHERE payload->>'leadId'=ANY($1::text[])", [leadIds]);
      calls = imported.rows.map((r) => r.payload);
    }
    const view = tagView(state, user.tag, workshopId, { calls, notes: dashboardBackupNotes(backedUpNotes.rows, leadIds, users) });
    let sales = [];
    if (
      leadIds.length &&
      (
        await db.query(
          "SELECT to_regclass('crm_session_participants') AS existing",
        )
      ).rows[0].existing
    ) {
      sales = (
        await db.query(
          `SELECT s.session_date AS "Date", s.start_time AS "Time", s.status AS "Status", p.lead_name AS "Name"
FROM crm_session_participants p JOIN crm_sales_sessions s ON s.id=p.session_id WHERE p.lead_id=ANY($1::text[]) ORDER BY s.session_date DESC`,
          [leadIds],
        )
      ).rows;
    }
    return reply({ ...user, monitoring: view.monitoring, tables: { ...view.tables, "Sales sessions": sales } });
  } catch {
    return reply({ error: "Could not load workshop data." }, 503);
  }
}
export { handle as GET, handle as DELETE };
