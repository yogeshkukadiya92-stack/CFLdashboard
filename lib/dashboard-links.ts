import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { callReportBounds } from "./call-report.ts";
import { requirePlatformPool } from "./platform/database.ts";
import { deriveBillingAccess } from "./subscription-policy.ts";
import { DashboardError, legacyReport, teamReport } from "./dashboard-reports.ts";

const hash = (s: string) => createHash("sha256").update(s).digest();
const validKey = (s: string) => /^[A-Za-z0-9_-]{43}$/.test(s);
export const ptConfigured = () => validKey(process.env.CALLFLOW_DASHBOARD_KEY || "");
const source = "CFL · existing sales CRM";
// Stable source namespace for the singleton CRM, independent of the grant ID.
const legacyNamespace = "be8ee966-6f26-4b64-b511-6a98509fb0ca";
const destination = {
  dashboard: z.enum(["pt-workspace", "external"]),
  workspaceId: z.uuid().transform((v) => v.toLowerCase()),
};
const connect = z.strictObject({
  ...destination,
  action: z.literal("connectDashboard"),
  name: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .regex(/^[^\x00-\x1f\x7f]+$/),
  companyId: z.union([z.uuid(), z.literal("cfl")]),
  timeline: z.boolean(),
  confirmLegacy: z.boolean().optional(),
});
const operations = z.discriminatedUnion("action", [
  connect,
  z.strictObject({ action: z.literal("disconnectDashboard"), id: z.uuid() }),
]);
const request = z.discriminatedUnion("action", [
  z.strictObject({ ...destination, action: z.literal("status") }),
  z.strictObject({
    ...destination,
    action: z.literal("preview"),
    from: z.string().length(10),
    to: z.string().length(10),
    includeTimeline: z.boolean().default(false),
  }),
]);
async function admin<T>(fn: (c: PoolClient) => Promise<T>) {
  const client = await requirePlatformPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('callflow.owner_admin','true',true)");
    const response = await fn(client);
    await client.query("COMMIT");
    return response;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function readDashboardLinks() {
  return admin(async (c) => {
    const links = await c.query(
      `SELECT d.id,d.name,d.dashboard,d.workspace_id AS "workspaceId",
      coalesce(d.tenant_id::text,'cfl') AS "companyId",coalesce(t.name,$1) AS "companyName",
      d.timeline,d.created_at AS "createdAt",d.last_preview_at AS "lastPreviewAt",
      coalesce(t.status,'active') AS status FROM callflow_dashboard_links d
      LEFT JOIN callflow_companies t ON t.id=d.tenant_id WHERE d.revoked_at IS NULL ORDER BY d.created_at DESC`,
      [source],
    );
    const events =
      await c.query(`SELECT a.id,a.action,a.created_at AS "createdAt",coalesce(t.name,'') AS "companyName",
       coalesce(d.name,u.display_name,r.display_name,t.name,'') AS target
       FROM callflow_owner_audit_logs a LEFT JOIN callflow_companies t ON a.tenant_id=t.id
       LEFT JOIN callflow_dashboard_links d ON a.entity_type='dashboard' AND d.id::text=a.entity_id
       LEFT JOIN callflow_memberships m ON a.entity_type='membership' AND m.id::text=a.entity_id AND m.tenant_id=a.tenant_id
       LEFT JOIN callflow_users u ON m.user_id=u.id
       LEFT JOIN callflow_team_requests r ON a.entity_type='request' AND r.id::text=a.entity_id
       WHERE a.action LIKE 'team.%' OR a.action LIKE 'dashboard.%' ORDER BY a.id DESC LIMIT 100`);
    const legacy = await c.query("SELECT to_regclass('public.app_state') IS NOT NULL AS available");
    return {
      links: links.rows,
      events: events.rows,
      legacy: legacy.rows[0].available,
      ptReady: ptConfigured(),
    };
  });
}

export async function changeDashboardLink(body: unknown, owner: string) {
  const parsed = operations.safeParse(body);
  if (!parsed.success) throw new DashboardError(400, "Check the dashboard name, company and workspace ID.");
  const value = parsed.data;
  return admin(async (c) => {
    const record = async (id: string, tenant: string | null, action: string) => {
      await c.query(
        "INSERT INTO callflow_owner_audit_logs(owner_email,action,tenant_id,entity_type,entity_id) VALUES ($1,$2,$3,'dashboard',$4)",
        [owner, action, tenant, id],
      );
    };
    if (value.action === "disconnectDashboard") {
      const revoke = await c.query(
        "UPDATE callflow_dashboard_links SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING id,tenant_id",
        [value.id],
      );
      if (!revoke.rowCount)
        throw new DashboardError(409, "The connection has already changed. Refresh and try again.");
      await record(value.id, revoke.rows[0].tenant_id, "dashboard.disconnect");
      return { id: value.id };
    }
    const tenant = value.companyId === "cfl" ? null : value.companyId;
    if (!tenant) {
      if (
        !value.confirmLegacy ||
        !(await c.query("SELECT to_regclass('public.app_state') IS NOT NULL AS available")).rows[0].available
      )
        throw new DashboardError(400, "Confirm access to the existing CFL sales CRM.");
    } else {
      const company = await c.query(
        "SELECT id FROM callflow_companies WHERE id=$1 AND status='active' AND slug NOT LIKE 'personal-%' FOR SHARE",
        [tenant],
      );
      if (!company.rowCount) throw new DashboardError(409, "Choose an active team company.");
    }
    if (value.dashboard === "pt-workspace" && !ptConfigured())
      throw new DashboardError(503, "The PT server connection is not configured yet.");
    const token = value.dashboard === "external" ? randomBytes(32).toString("base64url") : null;
    const grant = await c.query(
      `INSERT INTO callflow_dashboard_links(name,dashboard,workspace_id,tenant_id,legacy_cfl,timeline,key_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
      [
        value.name,
        value.dashboard,
        value.workspaceId,
        tenant,
        !tenant,
        value.timeline,
        token ? hash(token).toString("hex") : null,
      ],
    );
    if (!grant.rowCount)
      throw new DashboardError(
        409,
        "This workspace is already connected. Disconnect it before changing the source.",
      );
    const id = grant.rows[0].id;
    await record(id, tenant, "dashboard.connect");
    return token ? { id, token } : { id };
  });
}

const denied = () => new DashboardError(403, "No access to this dashboard.");
export async function dashboardRead(body: unknown, bearer: string) {
  if (!validKey(bearer)) throw denied();
  const parsed = request.safeParse(body);
  if (!parsed.success) throw new DashboardError(400, "Invalid dashboard request.");
  const input = parsed.data;
  const pt = input.dashboard === "pt-workspace";
  if (pt && (!ptConfigured() || !timingSafeEqual(hash(bearer), hash(process.env.CALLFLOW_DASHBOARD_KEY!))))
    throw denied();
  return admin(async (c) => {
    const link = (
      await c.query(
        `SELECT d.id,d.tenant_id,d.legacy_cfl,d.timeline,t.name,t.status
      FROM callflow_dashboard_links d LEFT JOIN callflow_companies t ON t.id=d.tenant_id
      WHERE d.dashboard=$1 AND d.workspace_id=$2 AND d.revoked_at IS NULL
        AND ($3::text IS NULL OR d.key_hash=$3) FOR UPDATE OF d`,
        [input.dashboard, input.workspaceId, pt ? null : hash(bearer).toString("hex")],
      )
    ).rows[0];
    if (!link) {
      if (pt && input.action === "status") return { connected: false };
      throw denied();
    }
    const companyName = link.legacy_cfl ? source : link.name,
      tenantId = link.legacy_cfl ? legacyNamespace : link.tenant_id;
    if (!link.legacy_cfl) {
      if (link.status !== "active") throw denied();
      // Drop cross-tenant rights before touching any customer data.
      await c.query(
        "SELECT set_config('callflow.owner_admin','false',true),set_config('callflow.tenant_id',$1,true)",
        [tenantId],
      );
      const profile = await c.query(
        "SELECT status,access_until,grace_until FROM callflow_billing_profiles WHERE tenant_id=$1",
        [tenantId],
      );
      if (!deriveBillingAccess(profile.rows[0] || null).exportAllowed)
        throw new DashboardError(402, "Call exports require an active subscription.");
    }
    if (input.action === "status") return { connected: true, tenantId, companyName, timeline: link.timeline };
    if (input.includeTimeline && !link.timeline)
      throw new DashboardError(403, "Timeline access has not been granted.");
    const bounds = callReportBounds(input.from, input.to);
    if (!bounds || Date.parse(bounds.end) - Date.parse(bounds.start) > 367 * 86400000)
      throw new DashboardError(400, "Choose a valid period up to 367 days.");
    const records = link.legacy_cfl
      ? await legacyReport(c, bounds, input.includeTimeline)
      : await teamReport(c, tenantId, bounds, input.includeTimeline);
    await c.query("SELECT set_config('callflow.owner_admin','true',true)");
    await c.query("UPDATE callflow_dashboard_links SET last_preview_at=now() WHERE id=$1", [link.id]);
    await c.query(
      `INSERT INTO callflow_owner_audit_logs(owner_email,action,entity_type,entity_id,tenant_id,metadata)
      VALUES ($1,'dashboard.preview','dashboard',$2,$3,$4::jsonb)`,
      [
        input.dashboard,
        link.id,
        link.tenant_id,
        JSON.stringify({
          from: input.from,
          to: input.to,
          count: records.length,
          timeline: input.includeTimeline,
        }),
      ],
    );
    return { tenantId, companyName, records };
  });
}
