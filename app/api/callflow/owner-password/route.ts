import { createHash, timingSafeEqual } from "node:crypto";
import { requirePlatformPool } from "@/lib/platform/database";
import { hashSalesPassword } from "@/lib/sales-auth";

const headers = { "Cache-Control": "private, no-store" };
const digest = (value: string) => createHash("sha256").update(value).digest();

export async function POST(request: Request) {
  const expected = process.env.CALLFLOW_OWNER_PASSWORD_RESET_TOKEN?.trim();
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s,]+)$/i)?.[1];
  if (!expected || expected.length < 32 || !token || !timingSafeEqual(digest(expected), digest(token))) {
    return new Response(null, { status: 401, headers });
  }
  const body = await request.json().catch(() => null);
  const { userId, password } = body ?? {};
  if (typeof userId !== "string" || !userId || userId.length > 128 ||
      typeof password !== "string" || password.length < 8 || password.length > 128 || !password.trim()) {
    return new Response(null, { status: 400, headers });
  }

  try {
    const pool = requirePlatformPool();
    const account = await pool.query<{ mobile: string }>(
      `SELECT u->>'mobile' AS mobile FROM app_state,
         jsonb_array_elements(sales_team_users) u
         WHERE id = 1 AND u->>'id' = $1 AND u->'callFlow' IS NULL AND u->'active' = 'true'::jsonb`, [userId],
    );
    const mobile = account.rows.length === 1 ? account.rows[0].mobile : null;
    if (!mobile) return new Response(null, { status: 404, headers });
    const hash = hashSalesPassword(password, mobile);
    const updated = await pool.query(
      `UPDATE app_state SET sales_team_users = (
         SELECT jsonb_agg(CASE WHEN u->>'id' = $1 AND u->'callFlow' IS NULL AND u->>'mobile' = $2 AND u->'active' = 'true'::jsonb
           THEN u || jsonb_build_object('passwordHash', $3::text, 'updatedAt', $4::text) ELSE u END ORDER BY ord)
         FROM jsonb_array_elements(sales_team_users) WITH ORDINALITY AS accounts(u, ord)
       ) WHERE id = 1 AND 1 = (
         SELECT count(*) FROM jsonb_array_elements(sales_team_users) u
         WHERE u->>'id' = $1 AND u->'callFlow' IS NULL AND u->>'mobile' = $2 AND u->'active' = 'true'::jsonb
       )`, [userId, mobile, hash, new Date().toISOString()],
    );
    return new Response(null, { status: updated.rowCount === 1 ? 204 : 404, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
