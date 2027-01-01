import "server-only";
import { callFlowMobile } from "./callflow-mobile.ts";
import { verifyPassword } from "./owner-crypto.ts";
import { requirePlatformPool, withTenantTransaction } from "./platform/database.ts";
import { verifySalesPassword } from "./sales-auth.ts";
import type { SalesTeamUser } from "./types.ts";

export function findSalesLogin(users: SalesTeamUser[], identity: string): SalesTeamUser | undefined {
  const key = identity.trim().toLowerCase();
  const mobile = callFlowMobile(key);
  const matches = users.filter(user => mobile
    ? callFlowMobile(user.mobile) === mobile
    : key.includes("@") && user.email?.trim().toLowerCase() === key);
  return matches.length === 1 ? matches[0] : undefined;
}

// Verify the exact account approved by the admin. Signing into the web
// dashboard must leave the salesperson's existing phone session untouched.
async function checkLinkedAccount(user: SalesTeamUser, password?: string) {
  const link = user.callFlow;
  const mobile = callFlowMobile(user.mobile);
  if (!link || !mobile) return false;
  return withTenantTransaction(link.tenantId, async client => {
    const result = await client.query<{ mobile_normalized: string; password_hash: string | null }>(`
      SELECT u.mobile_normalized, CASE WHEN $4::boolean THEN u.password_hash END AS password_hash
      FROM callflow_memberships m
      JOIN callflow_users u ON u.id=m.user_id
      JOIN callflow_companies c ON c.id=m.tenant_id
      WHERE m.tenant_id=$1 AND m.user_id=$2 AND m.id=$3 AND m.role='salesperson'
        AND m.status='active' AND u.status='active' AND c.status='active'
        AND u.supabase_user_id IS NULL AND u.password_hash IS NOT NULL`,
      [link.tenantId, link.userId, link.membershipId, password !== undefined]);
    const account = result.rows[0];
    if (!account || callFlowMobile(account.mobile_normalized) !== mobile) return false;
    return password === undefined || verifyPassword(password, account.password_hash ?? "");
  });
}

export async function linkedAccessActive(user: SalesTeamUser): Promise<boolean> {
  return user.active && (!user.callFlow || await checkLinkedAccount(user));
}

export async function authenticateSalesLogin(user: SalesTeamUser, password: string): Promise<boolean> {
  if (!user.active || !password) return false;
  const valid = user.callFlow
    ? await checkLinkedAccount(user, password)
    : verifySalesPassword(password, user);
  return valid && recordSalesLogin(user);
}

// Compare all fields except counters so concurrent sign-ins can both succeed,
// while a changed password, link or permission set invalidates a stale login.
export async function recordSalesLogin(user: SalesTeamUser): Promise<boolean> {
  if (!user.active) return false;
  const result = await requirePlatformPool().query(`
    UPDATE app_state SET sales_team_users=(
      SELECT jsonb_agg(CASE WHEN u->>'id'=$1 THEN u || jsonb_build_object(
        'lastLoginAt', $3::text, 'loginCount', COALESCE((u->>'loginCount')::bigint, 0) + 1
      ) ELSE u END ORDER BY n)
      FROM jsonb_array_elements(sales_team_users) WITH ORDINALITY AS accounts(u,n)
    ), updated_at=now()
    WHERE id=1 AND (
      SELECT count(*)=1 AND bool_and(
        u - ARRAY['lastLoginAt','loginCount'] = $2::jsonb - ARRAY['lastLoginAt','loginCount']
      ) FROM jsonb_array_elements(sales_team_users) u WHERE u->>'id'=$1
    )`, [user.id, JSON.stringify(user), new Date().toISOString()]);
  return result.rowCount === 1;
}

export async function activeSalesSessionUser(users: SalesTeamUser[] | undefined, session: { userId: string; salesPersonId: string }) {
  const user = users?.find(u => u.id === session.userId && u.salesPersonId === session.salesPersonId);
  return user && await linkedAccessActive(user) ? user : null;
}
