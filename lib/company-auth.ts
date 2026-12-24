import "server-only";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { requirePlatformPool } from "./platform/database.ts";

export const COMPANY_SESSION_COOKIE = "callflow_company_session";
const SESSION_SECONDS = 12 * 60 * 60;
const tokenHash = (value: string) => createHash("sha256").update(value).digest("hex");
const derivePassword = promisify(scrypt);
export class CompanyLoginLimited extends Error {}

export type CompanySession = {
  sessionId: string;
  tenantId: string;
  userId: string;
  membershipId: string;
  role: "company_manager" | "viewer";
  name: string;
  companyName: string;
};

export const companyCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/",
  maxAge: SESSION_SECONDS
} as const;

export function companyRequestIsSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!origin || (site && site !== "same-origin")) return false;
  try {
    // Coolify terminates TLS. Use the configured public origin, never forwarded client headers.
    const production = process.env.NODE_ENV === "production";
    // The shared deployment's legacy public URL can point to another site.
    // Pin company sign-in and writes to their own trusted HTTPS origin.
    const configured = process.env.CALLFLOW_COMPANY_ORIGIN?.trim();
    const target = new URL(request.url);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname);
    if (!production && local && target.origin === origin) return true;
    const expected = new URL(configured || (production ? "https://dashboard.coachforlife.in" : target.origin));
    return expected.protocol === "https:" && !expected.username && !expected.password && expected.origin === origin;
  } catch { return false; }
}

// The caller's tenant is unknown until we match the credentials or the session hash.
// Limit cross-tenant access to this transaction and these fixed queries.
async function authTransaction<T>(run: (client: PoolClient) => Promise<T>) {
  const client = await requirePlatformPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('callflow.owner_admin', 'true', true)");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

// Atomic counters shared across instances. Commit before verification so a failed
// password or transaction rollback can never undo an attempt.
async function takeAttempt(bucket: string, limit: number, seconds: number) {
  const db = requirePlatformPool();
  const result = await db.query<{attempts: number}>(`
    INSERT INTO callflow_company_login_limits AS current_limit (bucket, window_start, attempts)
    VALUES ($1, now(), 1) ON CONFLICT (bucket) DO UPDATE SET
      attempts = CASE WHEN current_limit.window_start <= now() - make_interval(secs => $3)
        THEN 1 ELSE current_limit.attempts + 1 END,
      window_start = CASE WHEN current_limit.window_start <= now() - make_interval(secs => $3)
        THEN now() ELSE current_limit.window_start END
    WHERE current_limit.attempts < $2 OR current_limit.window_start <= now() - make_interval(secs => $3)
    RETURNING attempts`, [bucket, limit, seconds]);
  if (!result.rowCount) throw new CompanyLoginLimited();
  if (bucket === "global" && result.rows[0].attempts === 1)
    await db.query("DELETE FROM callflow_company_login_limits WHERE window_start < now() - interval '1 day'");
}

// Same format as owner-crypto.ts, using async scrypt so it does not block webhook handling.
// Perform equal work for unknown, ambiguous, suspended and passwordless accounts.
async function checkPassword(value: string, encoded: string | null) {
  const match = /^scrypt:([a-f0-9]{32}):([a-f0-9]{128})$/i.exec(encoded || "");
  const salt = match ? Buffer.from(match[1], "hex") : Buffer.alloc(16);
  const expected = match ? Buffer.from(match[2], "hex") : Buffer.alloc(64);
  const actual = await derivePassword(value, salt, 64) as Buffer;
  return timingSafeEqual(actual, expected) && Boolean(match);
}

export async function authenticateCompanyUser(identityValue: string, password: string, request: Request) {
  if (!companyRequestIsSameOrigin(request) || identityValue.length > 254 || !password || password.length > 256) return null;
  const identity = identityValue.trim().toLowerCase();
  const email = /^[^\s@\x00]+@[^\s@\x00]+$/.test(identity) ? identity : null;
  const mobile = /^\+?[0-9 ()-]+$/.test(identity) ? identity.replace(/\D/g, "") : null;
  if (!email && (!mobile || !/^\d{10,15}$/.test(mobile))) return null;

  await takeAttempt("global", 240, 60);
  await takeAttempt(tokenHash("company-login:" + (email ?? mobile)), 8, 15 * 60);
  return authTransaction(async client => {
    const result = await client.query<Omit<CompanySession, "sessionId"> & { passwordHash: string }>(`
      SELECT membership.tenant_id AS "tenantId", users.id AS "userId", membership.id AS "membershipId",
        membership.role, users.password_hash AS "passwordHash", users.display_name AS name, company.name AS "companyName"
      FROM callflow_users users
      JOIN callflow_memberships membership ON membership.user_id = users.id
      JOIN callflow_companies company ON company.id = membership.tenant_id
      WHERE (users.email_normalized = $1 OR users.mobile_normalized = $2)
        AND users.status = 'active' AND users.supabase_user_id IS NULL AND users.password_hash IS NOT NULL
        AND membership.status = 'active' AND membership.role IN ('company_manager','viewer')
        AND company.status = 'active'
      LIMIT 2 FOR SHARE OF users, membership, company`, [email, mobile]);
    const row = result.rows.length === 1 ? result.rows[0] : null;
    const verified = await checkPassword(password, row?.passwordHash ?? null);
    if (!verified || !row) return null;
    // Include the original permission level in the token hash. A viewer's old
    // cookie must never acquire manager privileges after an account change.
    const token = row.role + "_" + randomBytes(32).toString("base64url");
    const session = await client.query<{id: string}>(`
      INSERT INTO callflow_company_sessions (tenant_id, user_id, token_hash, expires_at)
      VALUES ($1, $2, $3, now() + make_interval(secs => $4)) RETURNING id`,
      [row.tenantId, row.userId, tokenHash(token), SESSION_SECONDS]);
    const { tenantId, userId, membershipId, role, name, companyName } = row;
    return { token, session: { sessionId: session.rows[0].id, tenantId, userId, membershipId, role, name, companyName } satisfies CompanySession };
  });
}

function cookieToken(request: NextRequest | Request) {
  const value = (request as NextRequest).cookies?.get(COMPANY_SESSION_COOKIE)?.value
    ?? request.headers.get("cookie")?.match(/(?:^|;\s*)callflow_company_session=([^;]+)/)?.[1];
  return value && /^[a-zA-Z0-9_-]{32,128}$/.test(value) ? value : null;
}

export async function readCompanySession(request: NextRequest | Request): Promise<CompanySession | null> {
  const token = cookieToken(request);
  if (!token) return null;
  return authTransaction(async client => {
    const result = await client.query<CompanySession>(`
      SELECT session.id AS "sessionId", session.tenant_id AS "tenantId", session.user_id AS "userId",
        membership.id AS "membershipId", membership.role, users.display_name AS name, company.name AS "companyName"
      FROM callflow_company_sessions session
      JOIN callflow_users users ON users.id = session.user_id
      JOIN callflow_memberships membership ON membership.tenant_id = session.tenant_id AND membership.user_id = session.user_id
      JOIN callflow_companies company ON company.id = session.tenant_id
      WHERE session.token_hash = $1 AND session.revoked_at IS NULL AND session.expires_at > now()
        AND users.status = 'active' AND users.supabase_user_id IS NULL
        AND membership.status = 'active' AND membership.role IN ('company_manager','viewer')
        AND company.status = 'active' AND (membership.role = 'viewer' OR NOT $2::boolean)`,
      [tokenHash(token), token.startsWith("viewer_")]);
    return result.rows[0] ?? null;
  });
}

export async function revokeCompanySession(request: NextRequest | Request) {
  const token = cookieToken(request);
  if (!token) return;
  await authTransaction(client => client.query(`
    UPDATE callflow_company_sessions SET revoked_at = now(), revoke_reason = 'logout'
    WHERE token_hash = $1 AND revoked_at IS NULL`, [tokenHash(token)]));
}
