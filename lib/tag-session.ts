import { createHash } from "node:crypto";
import type { Pool } from "pg";

// Browsers cap persistent cookies at 400 days. Renew on successful reads so
// regular use stays signed in; the server session ends only on logout/revocation.
export const tagSessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 400 * 24 * 60 * 60,
};
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createTagSession(db: Pool, token: string, username: string, salt: string) {
  const result = await db.query(`WITH account AS (
    UPDATE cfl_tag_accounts SET attempts=0 WHERE username=$2 AND salt=$3 RETURNING username,salt
  ) INSERT INTO cfl_tag_sessions(session_hash,username,account_salt)
    SELECT $1,username,salt FROM account`, [hash(token), username, salt]);
  return !!result.rowCount;
}

export async function readTagSession(db: Pool, token: string) {
  // Upgrade a still-valid old eight-hour cookie without logging the user out.
  const result = await db.query(`WITH migrated AS (
    INSERT INTO cfl_tag_sessions(session_hash,username,account_salt)
    SELECT $1,username,salt FROM cfl_tag_accounts WHERE session_hash=$1 AND expires>now()
    ON CONFLICT DO NOTHING RETURNING username,account_salt
  ) SELECT a.username,a.tag FROM cfl_tag_accounts a JOIN (
    SELECT username,account_salt FROM cfl_tag_sessions WHERE session_hash=$1
    UNION ALL SELECT username,account_salt FROM migrated
  ) s ON a.username=s.username AND a.salt=s.account_salt LIMIT 1`, [hash(token)]);
  return result.rows[0] as { username: string; tag: string } | undefined;
}

export async function deleteTagSession(db: Pool, token: string) {
  await db.query(`WITH removed AS (DELETE FROM cfl_tag_sessions WHERE session_hash=$1)
    UPDATE cfl_tag_accounts SET session_hash=NULL WHERE session_hash=$1`, [hash(token)]);
}
