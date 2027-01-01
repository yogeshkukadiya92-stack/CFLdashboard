import type { PoolClient } from "pg";
import type { CallFlowIdentity } from "./callflow-auth.ts";
import { callFlowMobile } from "./callflow-mobile.ts";
import type { SalesTeamUser } from "./types.ts";

// Called only after validating the live session, membership and tenant. Signing
// in before the owner links a profile must not require another phone login.
export async function dashboardLinkForSession(
  client: PoolClient, identity: CallFlowIdentity, membershipId: string, phone: string | null,
): Promise<CallFlowIdentity["dashboard"]> {
  const mobile = callFlowMobile(phone);
  if (!mobile) return;
  const result = await client.query<NonNullable<CallFlowIdentity["dashboard"]>>(`
    SELECT account->>'id' AS "userId", account->>'salesPersonId' AS "salesPersonId",
      account->'callFlow'->'managed' = 'true'::jsonb AS managed
    FROM app_state, jsonb_array_elements(sales_team_users) account
    WHERE id=1 AND account->'active'='true'::jsonb AND account->>'mobile'=$1
      AND account->'callFlow'->>'userId'=$2 AND account->'callFlow'->>'tenantId'=$3
      AND account->'callFlow'->>'membershipId'=$4 LIMIT 2`,
    [mobile, identity.userId, identity.tenantId, membershipId],
  );
  if (result.rowCount === 1) return result.rows[0];
}

export function dashboardSalesUser(identity: CallFlowIdentity, users: SalesTeamUser[]) {
  const target = identity.dashboard ?? identity;
  return users.find(user => user.active && user.id === target.userId && user.salesPersonId === target.salesPersonId &&
    (identity.sessionId
      ? identity.dashboard && user.callFlow?.userId === identity.userId && user.callFlow.tenantId === identity.tenantId
      : !user.callFlow));
}

// Only dedicated dashboard logins use CFL for profile settings and workshops.
// Linking a pre-existing team's account grants its assigned CRM leads only.
export function dashboardProfile(identity: CallFlowIdentity) {
  if (!identity.sessionId && !identity.tenantId) return identity;
  return identity.dashboard?.managed ? { ...identity.dashboard, name: identity.name } : null;
}
