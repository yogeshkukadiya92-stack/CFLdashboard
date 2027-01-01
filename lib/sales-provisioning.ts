import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { getAdminEmail, getAdminMobile } from "./auth.ts";
import { callFlowMobile } from "./callflow-mobile.ts";
import { ensurePersistenceTable } from "./db.ts";
import { hashPassword } from "./owner-crypto.ts";
import { hashSalesPassword } from "./sales-auth.ts";
import { normalizeCrmTeamRoles, permissionsAllowedForRoles } from "./sales-permissions.ts";
import { salesPersonCodeFromId } from "./sales-person-code.ts";
import {
  createTeamLogin, dashboardCompany, lockMobile, setTeamLoginActive, TeamAccessError,
  teamPassword, teamTransaction,
} from "./team-access.ts";
import type { SalesTeamUser } from "./types.ts";

const profileId = z.string().trim().min(1).max(128);
const profile = z.object({
  id: profileId,
  name: z.string().trim().min(2).max(160).regex(/^[^\u0000-\u001f\u007f]+$/),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  mobile: z.string(),
  isActive: z.boolean().default(true),
  canViewOther: z.boolean().default(false),
  group: z.string().default("Other"),
  acceptingLeads: z.boolean().default(true),
  assignmentPausedAt: z.string().optional(),
  assignmentAvailabilityUpdatedAt: z.string().optional(),
  dailyCallTarget: z.number().optional(),
  dailyConnectedTarget: z.number().optional(),
  whatsappTemplate: z.string().optional(),
  tag: z.string().optional(),
  tags: z.array(z.string()).optional(),
  commissions: z.array(z.object({
    id: z.string(), workshop: z.string(), leadPercent: z.string(), directPercent: z.string(),
  })).default([]),
  generalAssign: z.string().optional(),
  directClient: z.string().optional(),
});
type Profile = z.infer<typeof profile> & { salesPersonCode?: string };
type Link = NonNullable<SalesTeamUser["callFlow"]>;
type State = { people: Profile[]; users: SalesTeamUser[] };
type Account = {
  id: string; name: string; phone: string; enabled: boolean;
  membership: string; tenant: string; role: string; status: string; company: string;
};
type Match =
  | { status: "new" | "legacy" }
  | { status: "pending"; name: string; confirmationId: string }
  | { status: "existing"; name: string; company: string; confirmationId: string; link: Link }
  | { status: "linked"; managed: boolean; active: boolean; link: Link };

function conflict(message: string): never {
  throw new TeamAccessError(409, message);
}

function mobileKey(value: unknown) {
  const mobile = callFlowMobile(value);
  if (!mobile) throw new TeamAccessError(400, "Enter a valid Indian mobile number.");
  if (mobile === callFlowMobile(getAdminMobile())) conflict("This is the owner's mobile number.");
  return mobile;
}

async function readProfiles(client: PoolClient, write: boolean) {
  const result = await client.query<State>(`SELECT sales_people AS people, sales_team_users AS users
    FROM app_state WHERE id=1 ${write ? "FOR UPDATE" : ""}`);
  if (!result.rows[0]) throw new TeamAccessError(503, "Dashboard storage is unavailable.");
  return result.rows[0];
}

async function matchMobile(
  client: PoolClient, state: State, mobile: string, id: string, write: boolean,
): Promise<Match> {
  const existing = state.users.find(u => u.salesPersonId === id);
  if (existing?.callFlow && mobile !== existing.mobile)
    conflict("This mobile number is linked to CallFlow. A different person needs a separate profile.");
  if (state.people.some(p => p.id !== id && callFlowMobile(p.mobile) === mobile) ||
      state.users.some(u => u !== existing && callFlowMobile(u.mobile) === mobile))
    conflict("This mobile number already has a dashboard salesperson. Edit the existing profile.");

  const accounts = await client.query<Account>(`
    SELECT u.id, u.display_name AS name, u.mobile_normalized AS phone,
      (u.status='active' AND u.password_hash IS NOT NULL AND u.supabase_user_id IS NULL
        AND c.status='active' AND c.slug NOT LIKE 'personal-%') AS enabled,
      m.id AS membership, m.tenant_id AS tenant, m.role, m.status, c.name AS company
    FROM callflow_users u
    LEFT JOIN callflow_memberships m ON m.user_id=u.id AND m.status <> 'revoked'
    LEFT JOIN callflow_companies c ON c.id=m.tenant_id
    WHERE right(u.mobile_normalized,10)=$1 LIMIT 2 ${write ? "FOR UPDATE OF u" : ""}`, [mobile]);
  const account = accounts.rows[0];
  if (account) {
    if (accounts.rows.length !== 1 || !account.enabled || account.role !== "salesperson" ||
        callFlowMobile(account.phone) !== mobile)
      conflict("This number does not identify one eligible salesperson. Review it in CallFlow Admin.");
    const link = existing?.callFlow;
    if (link) {
      if (link.userId !== account.id || link.tenantId !== account.tenant || link.membershipId !== account.membership)
        conflict("The linked CallFlow account changed. Review it in CallFlow Admin.");
      if (account.status !== "active" && (!link.managed || existing.active))
        conflict("Reactivate the salesperson in CallFlow Admin first.");
      return { status: "linked", link, managed: link.managed, active: account.status === "active" };
    }
    if (account.status !== "active") conflict("Reactivate the salesperson in CallFlow Admin first.");
    if (state.users.some(u => u.callFlow?.userId === account.id))
      conflict("This CallFlow account is already linked to a dashboard salesperson.");
    return {
      status: "existing", name: account.name, company: account.company, confirmationId: account.membership,
      link: { userId: account.id, membershipId: account.membership, tenantId: account.tenant, managed: false },
    };
  }
  if (existing?.callFlow) conflict("The linked account is unavailable. Review it in CallFlow Admin.");
  const request = (await client.query(`SELECT id,display_name,status FROM callflow_team_requests
    WHERE phone=$1 ${write ? "FOR UPDATE" : ""}`, [mobile])).rows[0];
  if (request?.status === "rejected") conflict("Review this rejected number in CallFlow Admin first.");
  if (request) return { status: "pending", name: request.display_name, confirmationId: request.id };
  return { status: existing ? "legacy" : "new" };
}

export async function checkSalesMobile(value: unknown, salesPersonId?: string) {
  const mobile = mobileKey(value);
  await ensurePersistenceTable();
  return teamTransaction(async client => {
    const state = await readProfiles(client, false);
    const match = await matchMobile(client, state, mobile, salesPersonId || "", false);
    if (match.status === "linked") return { status: match.status, managed: match.managed };
    if (match.status === "existing") {
      const { status, name, company, confirmationId } = match;
      return { status, name, company, confirmationId };
    }
    return match;
  });
}

function newPassword(value: string) {
  if (!teamPassword.safeParse(value).success)
    throw new TeamAccessError(400, "Enter a CallFlow password of 10–128 characters.");
  return hashPassword(value);
}

async function provision(
  client: PoolClient, match: Match, person: Profile, password: string, confirmationId?: string,
): Promise<Link | undefined> {
  if (("confirmationId" in match ? match.confirmationId : undefined) !== confirmationId)
    conflict("Check the mobile number and confirm the current CallFlow account before saving.");
  if (match.status === "legacy") return;
  if (match.status === "existing") return match.link;
  if (match.status === "linked") {
    const { link } = match;
    if (!link.managed) {
      if (password) conflict("An existing CallFlow account keeps its own password.");
      return link;
    }
    await client.query(`UPDATE callflow_users SET display_name=$2, email_normalized=$3,
      password_hash=COALESCE($4,password_hash), updated_at=now() WHERE id=$1`,
      [link.userId, person.name, person.email, password ? newPassword(password) : null]);
    if (password) await client.query(`UPDATE callflow_user_sessions SET revoked_at=now(), revoke_reason='password_changed'
      WHERE user_id=$1 AND revoked_at IS NULL`, [link.userId]);
    if (person.isActive !== match.active) await setTeamLoginActive(client, link.membershipId, person.isActive);
    return link;
  }

  // A pending request has no verified mobile. Only the owner's explicit
  // confirmation of this exact request can move its password into an account.
  let hash: string;
  if (match.status === "pending") {
    const pending = await client.query(`DELETE FROM callflow_team_requests
      WHERE phone=$1 AND id=$2 AND status='pending' RETURNING password_hash`, [person.mobile, match.confirmationId]);
    if (!pending.rowCount) conflict("The signup request changed. Check the mobile number again.");
    hash = pending.rows[0].password_hash;
  } else hash = newPassword(password);

  const company = await dashboardCompany(client);
  const login = await createTeamLogin(client, company, "salesperson", {
    name: person.name, phone: person.mobile, hash,
  }, person.email);
  if (!person.isActive) await setTeamLoginActive(client, login.membershipId, false);
  return { ...login, managed: true };
}

async function audit(client: PoolClient, action: string, id: string, link: Link) {
  await client.query(`INSERT INTO callflow_owner_audit_logs(owner_email,action,tenant_id,entity_type,entity_id,metadata)
    VALUES ($1,$2,$3,'membership',$4,$5)`,
    [getAdminEmail(), action, link.tenantId, link.membershipId, JSON.stringify({ salesPersonId: id })]);
}

const messages = {
  new: "Salesperson saved. A CallFlow login was created with this mobile number.",
  pending: "Signup approved and linked. The salesperson can use their original CallFlow password.",
  existing: "Salesperson linked to the existing CallFlow account. The password is unchanged.",
  linked: "Salesperson saved. The CallFlow account remains linked.",
  legacy: "Salesperson saved. The existing login is still in use.",
};

export async function saveSalesPerson(input: unknown) {
  const parsed = z.object({
    salesPerson: profile, password: z.string().max(128).default(""), confirmationId: z.uuid().optional(),
  }).safeParse(input);
  if (!parsed.success) throw new TeamAccessError(400, "Check the salesperson name, email and profile details.");
  const { salesPerson, password, confirmationId } = parsed.data;
  const { id, email, name } = salesPerson;
  const mobile = mobileKey(salesPerson.mobile);
  await ensurePersistenceTable();
  return teamTransaction(async client => {
    // Share the signup/approval lock. Recheck the preview under the same row
    // lock as the dashboard write, so a failed save cannot orphan a login.
    await lockMobile(client, mobile);
    const state = await readProfiles(client, true);
    const existing = state.users.find(u => u.salesPersonId === id);
    const match = await matchMobile(client, state, mobile, id, true);
    const linkId = "link" in match ? match.link.userId : null;
    if (email === getAdminEmail().toLowerCase() ||
        state.users.some(u => u !== existing && u.email?.toLowerCase() === email) ||
        (await client.query("SELECT 1 FROM callflow_users WHERE email_normalized=$1 AND id IS DISTINCT FROM $2::uuid", [email, linkId])).rowCount)
      conflict("This email belongs to another login. Use a different email.");
    const previous = state.people.find(p => p.id === id);
    const person = { ...salesPerson, mobile, salesPersonCode: previous?.salesPersonCode || salesPersonCodeFromId(id) };
    const callFlow = await provision(client, match, person, password, confirmationId);
    if (!callFlow && (callFlowMobile(existing?.mobile) !== mobile || password) && (password.length < 6 || !password.trim()))
      throw new TeamAccessError(400, "Enter a password of at least 6 characters when changing the login or mobile.");
    const roles = normalizeCrmTeamRoles(existing ? existing.roles : ["sales"]);
    const now = new Date().toISOString();
    // Older password hashes use the exact stored mobile as their salt.
    const loginMobile = !callFlow && !password && existing ? existing.mobile : mobile;
    const user: SalesTeamUser = {
      id: existing?.id || "sales-user-" + randomUUID(), salesPersonId: id, name, email, mobile: loginMobile, callFlow,
      passwordHash: callFlow ? "" : password ? hashSalesPassword(password, mobile) : existing!.passwordHash,
      active: person.isActive, canViewOther: person.canViewOther, roles,
      permissions: permissionsAllowedForRoles(existing?.permissions, roles),
      createdAt: existing?.createdAt || now, updatedAt: now,
      lastLoginAt: existing?.lastLoginAt, loginCount: existing?.loginCount ?? 0,
    };
    await client.query(`UPDATE app_state SET sales_people=$1, sales_team_users=$2, updated_at=now() WHERE id=1`, [
      JSON.stringify([person, ...state.people.filter(p => p.id !== id)]),
      JSON.stringify([user, ...state.users.filter(u => u.salesPersonId !== id)]),
    ]);
    if (callFlow) await audit(client, "dashboard.salesperson." + match.status, id, callFlow);
    const { passwordHash: _hash, callFlow: _link, ...publicUser } = user;
    return { ok: true, user: publicUser, message: messages[match.status] };
  });
}

export async function removeSalesPerson(value: unknown) {
  const parsed = profileId.safeParse(value);
  if (!parsed.success) throw new TeamAccessError(400, "Salesperson ID required.");
  const id = parsed.data;
  await ensurePersistenceTable();
  return teamTransaction(async client => {
    const state = await readProfiles(client, true);
    const link = state.users.find(u => u.salesPersonId === id)?.callFlow;
    if (link?.managed) {
      const active = await client.query(`SELECT 1 FROM callflow_memberships WHERE id=$1 AND user_id=$2
        AND tenant_id=$3 AND status='active' AND role='salesperson' FOR UPDATE`,
        [link.membershipId, link.userId, link.tenantId]);
      if (active.rowCount) await setTeamLoginActive(client, link.membershipId, false);
    }
    await client.query("UPDATE app_state SET sales_people=$1, sales_team_users=$2, updated_at=now() WHERE id=1", [
      JSON.stringify(state.people.filter(p => p.id !== id)),
      JSON.stringify(state.users.filter(u => u.salesPersonId !== id)),
    ]);
    if (link) await audit(client, "dashboard.salesperson.unlink", id, link);
  });
}
