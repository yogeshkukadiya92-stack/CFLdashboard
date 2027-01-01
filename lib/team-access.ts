import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { callFlowMobile } from "./callflow-mobile.ts";
import { getAdminEmail, getAdminMobile } from "./auth.ts";
import { hashPassword, verifyPassword } from "./owner-crypto.ts";
import { requirePlatformPool } from "./platform/database.ts";
import { deriveBillingAccess } from "./subscription-policy.ts";

export class TeamAccessError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const phone = z.string().transform(value => callFlowMobile(value) ?? "").pipe(z.string().length(10));
const name = z
  .string()
  .trim()
  .min(2)
  .regex(/^[^\u0000-\u001f\u007f]+$/);
export const teamPassword = z
  .string()
  .min(10)
  .max(128)
  .refine((v) => Boolean(v.trim()) && !v.includes("\0"));
const registration = z.strictObject({ name: name.max(80), phone, password: teamPassword });
const assignment = { companyId: z.uuid(), role: z.enum(["salesperson", "company_manager"]) };
const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("createCompany"), name: name.max(160) }),
  registration.extend({
    action: z.literal("createUser"),
    ...assignment,
    email: z.union([z.literal(""), z.email().max(254).toLowerCase()]).optional(),
  }),
  z.strictObject({ action: z.literal("approve"), id: z.uuid(), ...assignment }),
  z.strictObject({ action: z.literal("reject"), id: z.uuid() }),
  z.strictObject({ action: z.enum(["suspend", "activate"]), id: z.uuid() }),
]);

type Company = { id: string; name: string; status: string };
type DirectoryUser = {
  id: string;
  name: string;
  phone: string;
  email: string;
  companyId: string;
  companyName: string;
  status: "pending" | "active" | "suspended" | "rejected";
  role: "salesperson" | "company_manager";
  createdAt: Date;
};

// The caller authenticates the master session. Keep the cross-company setting
// transaction local, including when a request fails or a pooled client is reused.
export async function teamTransaction<T>(operation: (client: PoolClient) => Promise<T>) {
  const client = await requirePlatformPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('callflow.owner_admin','true',true)");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function readTeamAccess() {
  return teamTransaction(async (client) => {
    const companies = await client.query<Company>(`SELECT id,name,status FROM callflow_companies
      WHERE slug NOT LIKE 'personal-%' ORDER BY lower(name),id`);
    // Only the membership can be managed here. Personal accounts, deleted
    // users, viewers and revoked memberships cannot be activated by this API.
    const users = await client.query<DirectoryUser>(`
      SELECT id, display_name AS name, phone, '' AS email, '' AS "companyId", '' AS "companyName",
        status, 'salesperson' AS role, created_at AS "createdAt"
      FROM callflow_team_requests
      UNION ALL
      SELECT m.id,u.display_name,COALESCE(u.mobile_normalized,''),COALESCE(u.email_normalized,''),
        c.id::text,c.name,m.status,m.role,m.created_at
      FROM callflow_memberships m JOIN callflow_users u ON u.id=m.user_id
      JOIN callflow_companies c ON c.id=m.tenant_id
      WHERE c.slug NOT LIKE 'personal-%' AND u.status='active' AND m.status IN ('active','suspended')
        AND m.role IN ('company_manager','salesperson')
      ORDER BY "createdAt" DESC,id`);
    return {
      companies: companies.rows,
      users: users.rows.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() })),
    };
  });
}

// Use the same phone key as Android login. Never adopt an existing login based
// on a self-reported number. Check again inside the approval transaction.
async function identityReserved(client: PoolClient, mobile: string, email = "") {
  if (
    mobile === getAdminMobile().replace(/\D/g, "").slice(-10) ||
    (email && getAdminEmail().toLowerCase() === email)
  )
    return true;
  const found = await client.query(
    `SELECT 1 FROM callflow_users
    WHERE right(mobile_normalized,10)=$1 OR email_normalized=$2 LIMIT 1`,
    [mobile, email || null],
  );
  if (found.rowCount) return true;
  if (!(await client.query("SELECT to_regclass('public.app_state') AS legacy")).rows[0].legacy) return false;
  const legacy = await client.query(
    `SELECT 1 FROM app_state a, jsonb_array_elements(a.sales_team_users) u
    WHERE a.id=1 AND (right(regexp_replace(u->>'mobile','[^0-9]','','g'),10)=$1
      OR lower(trim(u->>'email'))=$2) LIMIT 1`,
    [mobile, email || null],
  );
  return Boolean(legacy.rowCount);
}

export async function lockMobile(client: PoolClient, mobile: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('callflow.team'),hashtext($1))", [mobile]);
}

async function takeAttempt(client: PoolClient, bucket: string, max: number, seconds: number) {
  const result = await client.query(
    `INSERT INTO callflow_company_login_limits AS limits (bucket, window_start, attempts)
    VALUES ($1,now(),1) ON CONFLICT (bucket) DO UPDATE SET
    attempts=CASE WHEN limits.window_start <= now()-make_interval(secs=>$3) THEN 1 ELSE limits.attempts+1 END,
    window_start=CASE WHEN limits.window_start <= now()-make_interval(secs=>$3) THEN now() ELSE limits.window_start END
    WHERE limits.attempts < $2 OR limits.window_start <= now()-make_interval(secs=>$3)
    RETURNING attempts`,
    [bucket, max, seconds],
  );
  if (!result.rowCount) throw new TeamAccessError(429, "Too many attempts. Please try again later.");
}

// A public caller can only request review. A duplicate must never update
// another person's pending password or reveal whether that number is in use.
export async function requestTeamAccess(input: unknown) {
  const parsed = registration.safeParse(input);
  if (!parsed.success)
    throw new TeamAccessError(400, "Enter a name, Indian mobile number and password of 10–128 characters.");
  const value = parsed.data;
  await teamTransaction(async (client) => {
    await takeAttempt(client, "team-signup", 100, 3600);
    const encoded = hashPassword(value.password);
    await lockMobile(client, value.phone);
    if (await identityReserved(client, value.phone)) return;
    await client.query(
      `INSERT INTO callflow_team_requests(display_name,phone,password_hash)
      VALUES ($1,$2,$3) ON CONFLICT(phone) DO NOTHING`,
      [value.name, value.phone, encoded],
    );
  });
}

export async function checkPendingTeamLogin(identity: string, value: string) {
  const parsed = phone.safeParse(identity);
  if (!parsed.success) return false;
  return teamTransaction(async (client) => {
    // Existing legacy logins keep working before the additive migration.
    if (!(await client.query("SELECT to_regclass('public.callflow_team_requests') AS ready")).rows[0].ready)
      return false;
    const request = await client.query<{ id: string; password_hash: string }>(
      `SELECT id,password_hash
      FROM callflow_team_requests WHERE phone=$1 AND status='pending'`,
      [parsed.data],
    );
    const row = request.rows[0];
    if (!row || (await identityReserved(client, parsed.data))) return false;
    await takeAttempt(client, "team-pending:" + row.id, 8, 900);
    return value.length <= 128 && verifyPassword(value, row.password_hash);
  });
}

async function addCompany(client: PoolClient, label: string, slug?: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('callflow.company'),hashtext(lower($1)))", [
    label,
  ]);
  if (
    (
      await client.query(
        "SELECT 1 FROM callflow_companies WHERE lower(name)=lower($1) AND slug NOT LIKE 'personal-%'",
        [label],
      )
    ).rowCount
  )
    throw new TeamAccessError(409, "A company with this name already exists.");
  const id = randomUUID();
  await client.query("INSERT INTO callflow_companies(id,name,slug) VALUES ($1,$2,$3)", [
    id,
    label,
    slug ?? "team-" + id,
  ]);
  // Explicit owner-managed access. No subscription, charge or purchase is created.
  await client.query("INSERT INTO callflow_company_settings(tenant_id) VALUES ($1)", [id]);
  await client.query("INSERT INTO callflow_billing_profiles(tenant_id) VALUES ($1)", [id]);
  await client.query("INSERT INTO callflow_workflow_settings(tenant_id) VALUES ($1)", [id]);
  await client.query(
    `INSERT INTO callflow_lead_stages(tenant_id,code,name,sort_order) VALUES
    ($1,'new','New',10),($1,'contacted','Contacted',20),($1,'interested','Interested',30),
    ($1,'follow_up','Follow-up',40),($1,'won','Won',50),($1,'lost','Lost',60)`,
    [id],
  );
  await client.query(
    `INSERT INTO callflow_dispositions(tenant_id,code,name,requires_note,requires_follow_up,target_stage,sort_order) VALUES
    ($1,'WARM','Warm',false,false,'interested',10),($1,'INVITE_INTRO','Invite intro',false,false,'contacted',20),
    ($1,'CALLBACK_REQUESTED','Callback requested',false,true,'follow_up',30),($1,'MEETING_BOOKED','Meeting booked',false,true,'interested',40),
    ($1,'PROPOSAL_SENT','Proposal sent',false,true,'interested',50),($1,'NOT_ELIGIBLE','Not eligible',true,false,'lost',60),
    ($1,'NO_ANSWER','No answer',false,false,NULL,70),($1,'WRONG_NUMBER','Wrong number',true,false,'lost',80),
    ($1,'CONVERTED','Converted',false,false,'won',90)`,
    [id],
  );
  return id;
}

// Serialize allocations by company. Existing commercial teams stay within
// their configured capacity. No billing fields change on an access grant.
async function assertAssignable(client: PoolClient, companyId: string, role: string) {
  const company = await client.query(
    `SELECT id FROM callflow_companies
    WHERE id=$1 AND slug NOT LIKE 'personal-%' AND status='active' FOR UPDATE`,
    [companyId],
  );
  if (!company.rowCount) throw new TeamAccessError(409, "Choose an active team company.");
  const billing = (
    await client.query("SELECT * FROM callflow_billing_profiles WHERE tenant_id=$1 FOR SHARE", [companyId])
  ).rows[0];
  if (deriveBillingAccess(billing).mode !== "FULL")
    throw new TeamAccessError(409, "This company has read-only access.");
  if (role !== "salesperson") return;
  const settings = (
    await client.query("SELECT purchased_seats FROM callflow_company_settings WHERE tenant_id=$1 FOR SHARE", [
      companyId,
    ])
  ).rows[0];
  const seats = settings?.purchased_seats ?? 0;
  if (!seats && (!billing || (billing.billing_mode === "manual" && billing.billed_seats === 0))) return;
  const capacity = billing?.billed_seats ? Math.min(billing.billed_seats, seats) : seats;
  const used = await client.query(
    `SELECT count(*)::int AS n FROM callflow_memberships
    WHERE tenant_id=$1 AND role='salesperson' AND status='active'`,
    [companyId],
  );
  if (used.rows[0].n >= capacity)
    throw new TeamAccessError(409, "No salesperson seats are available for this company.");
}

async function assignSeat(client: PoolClient, companyId: string, id: string) {
  const existing = await client.query(
    `UPDATE callflow_seats SET status='assigned',updated_at=now()
    WHERE tenant_id=$1 AND membership_id=$2`,
    [companyId, id],
  );
  if (existing.rowCount) return;
  const free = await client.query(
    `UPDATE callflow_seats SET membership_id=$2,status='assigned',updated_at=now()
    WHERE tenant_id=$1 AND id=(SELECT id FROM callflow_seats WHERE tenant_id=$1 AND status='available'
      AND membership_id IS NULL ORDER BY created_at,id LIMIT 1 FOR UPDATE)`,
    [companyId, id],
  );
  if (!free.rowCount)
    await client.query(
      `INSERT INTO callflow_seats(tenant_id,membership_id,status)
    VALUES ($1,$2,'assigned')`,
      [companyId, id],
    );
}

// Reserved workspace for dashboard-created logins. A company name alone
// must never grant access to an existing tenant.
export async function dashboardCompany(client: PoolClient) {
  const slug = "cfl-dashboard";
  await client.query("SELECT pg_advisory_xact_lock(hashtext('callflow.dashboard'))");
  const company = await client.query("SELECT id FROM callflow_companies WHERE slug=$1", [slug]);
  if (company.rowCount) return company.rows[0].id as string;
  try {
    return await addCompany(client, "CFL Dashboard", slug);
  } catch (error) {
    if (!(error instanceof TeamAccessError) || error.status !== 409) throw error;
    // A manually created company with this name is a separate workspace.
    return addCompany(client, "CFL Dashboard · " + randomUUID().slice(0, 8), slug);
  }
}

export async function createTeamLogin(
  client: PoolClient, companyId: string, role: "salesperson" | "company_manager",
  account: { name: string; phone: string; hash: string }, email: string,
) {
  await assertAssignable(client, companyId, role);
  const user = await client.query(
    `INSERT INTO callflow_users(display_name,mobile_normalized,email_normalized,password_hash)
    VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`,
    [account.name, account.phone, email || null, account.hash],
  );
  if (!user.rowCount) throw new TeamAccessError(409, "This mobile number or email is already in use.");
  const membership = await client.query(
    `INSERT INTO callflow_memberships(tenant_id,user_id,role)
    VALUES ($1,$2,$3) RETURNING id`,
    [companyId, user.rows[0].id, role],
  );
  const id = membership.rows[0].id as string;
  if (role === "salesperson") await assignSeat(client, companyId, id);
  return { userId: user.rows[0].id as string, tenantId: companyId, membershipId: id };
}

export async function setTeamLoginActive(client: PoolClient, id: string, activate: boolean) {
  const user = (
    await client.query(
      `SELECT m.tenant_id,m.user_id,m.role FROM callflow_memberships m
    JOIN callflow_users u ON u.id=m.user_id JOIN callflow_companies c ON c.id=m.tenant_id
    WHERE m.id=$1 AND m.status=$2 AND m.role IN ('company_manager','salesperson')
      AND u.status='active' AND c.slug NOT LIKE 'personal-%' FOR UPDATE OF m`,
      [id, activate ? "suspended" : "active"],
    )
  ).rows[0];
  if (!user) throw new TeamAccessError(409, "User access changed. Refresh the list.");
  const tenant = user.tenant_id as string;
  if (activate) await assertAssignable(client, tenant, user.role);
  await client.query("UPDATE callflow_memberships SET status=$2,updated_at=now() WHERE id=$1", [
    id,
    activate ? "active" : "suspended",
  ]);
  if (user.role === "salesperson") {
    if (activate) await assignSeat(client, tenant, id);
    else
      await client.query(
        `UPDATE callflow_seats SET status='available',membership_id=NULL,updated_at=now()
      WHERE tenant_id=$1 AND membership_id=$2`,
        [tenant, id],
      );
  }
  // Reactivation must not revive a previous phone or browser session.
  await client.query(
    `UPDATE callflow_user_sessions SET revoked_at=now(),revoke_reason='access_changed'
    WHERE tenant_id=$1 AND user_id=$2 AND revoked_at IS NULL`,
    [tenant, user.user_id],
  );
  await client.query(
    `UPDATE callflow_company_sessions SET revoked_at=now(),revoke_reason='access_changed'
    WHERE tenant_id=$1 AND user_id=$2 AND revoked_at IS NULL`,
    [tenant, user.user_id],
  );
  return tenant;
}

const noRequest = () => new TeamAccessError(409, "This request is no longer pending. Refresh the list.");

export async function changeTeamAccess(input: unknown, ownerEmail: string) {
  const parsed = command.safeParse(input);
  if (!parsed.success) throw new TeamAccessError(400, "Check your details, account type and company.");
  const change = parsed.data;
  return teamTransaction(async (client) => {
    const finish = async (id: string, tenant: string | null, entity: string, metadata: object = {}) => {
      await client.query(
        `INSERT INTO callflow_owner_audit_logs(owner_email,action,tenant_id,entity_type,entity_id,metadata)
        VALUES ($1,$2,$3,$4,$5,$6)`,
        [ownerEmail, "team." + change.action, tenant, entity, id, JSON.stringify(metadata)],
      );
      return { id };
    };
    if (change.action === "createCompany") {
      const id = await addCompany(client, change.name);
      return finish(id, id, "company");
    }
    if (change.action === "reject") {
      const rejected = await client.query(
        `UPDATE callflow_team_requests
        SET status='rejected',password_hash=NULL,rejected_at=now()
        WHERE id=$1 AND status='pending'`,
        [change.id],
      );
      if (!rejected.rowCount) throw noRequest();
      return finish(change.id, null, "request");
    }
    if (change.action === "approve" || change.action === "createUser") {
      const { companyId, role } = change;
      const email = change.action === "createUser" ? change.email || "" : "";
      const account =
        change.action === "createUser"
          ? { name: change.name, phone: change.phone, hash: hashPassword(change.password) }
          : (
              await client.query<{ name: string; phone: string; hash: string }>(
                `SELECT display_name AS name,phone,password_hash AS hash
            FROM callflow_team_requests WHERE id=$1 AND status='pending'`,
                [change.id],
              )
            ).rows[0];
      if (!account) throw noRequest();
      await lockMobile(client, account.phone);
      if (change.action === "approve") {
        const pending = await client.query(
          "DELETE FROM callflow_team_requests WHERE id=$1 AND status='pending'",
          [change.id],
        );
        if (!pending.rowCount) throw noRequest();
      } else {
        if (
          (
            await client.query("SELECT 1 FROM callflow_team_requests WHERE phone=$1 AND status='pending'", [
              account.phone,
            ])
          ).rowCount
        )
          throw new TeamAccessError(409, "This number has a pending request. Review it in the user list.");
        await client.query("DELETE FROM callflow_team_requests WHERE phone=$1 AND status='rejected'", [
          account.phone,
        ]);
      }
      const duplicate = () => new TeamAccessError(409, "This mobile number or email is already in use.");
      if (await identityReserved(client, account.phone, email)) throw duplicate();
      const { membershipId: id } = await createTeamLogin(client, companyId, role, account, email);
      return finish(id, companyId, "membership", {
        role,
        requestId: change.action === "approve" ? change.id : undefined,
      });
    }
    const tenant = await setTeamLoginActive(client, change.id, change.action === "activate");
    return finish(change.id, tenant, "membership");
  });
}
