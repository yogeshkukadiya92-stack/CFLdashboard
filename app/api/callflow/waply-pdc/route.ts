import { randomUUID } from "node:crypto";
import { readPdc, type PdcLead } from "@/lib/waply-pdc";
import {
  requirePlatformPool,
  withTenantTransaction,
} from "@/lib/platform/database";
import { deriveBillingAccess } from "@/lib/subscription-policy";

export const runtime = "nodejs";
let cached: { key: string; until: number } | undefined;
async function signingKey() {
  if (cached && cached.until > Date.now()) return cached.key;
  const response = await fetch(
    "https://wa.yogeshaihub.in/api/pdc-delivery/public-key",
    { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000) },
  );
  if (!response.ok) throw Error("Key unavailable");
  const { key } = await response.json();
  if (typeof key !== "string" || key.length !== 60) throw Error("No key");
  cached = { key, until: Date.now() + 300000 };
  return key;
}
async function tenantId() {
  const teams = await requirePlatformPool().query(
    "SELECT id FROM callflow_companies WHERE name='Yogesh AI Hub' AND status='active' AND slug LIKE 'team-%'",
  );
  if (teams.rowCount !== 1) throw Error("Company unavailable");
  return teams.rows[0].id as string;
}
async function deliver(lead?: PdcLead) {
  const tenant = await tenantId();
  return withTenantTransaction(tenant, async (db) => {
    const result = await db.query(
      `SELECT m.id,b.status,b.access_until,b.grace_until FROM callflow_memberships m
 JOIN callflow_users u ON m.user_id=u.id JOIN callflow_billing_profiles b ON b.tenant_id=m.tenant_id
 WHERE m.tenant_id=$1 AND m.status='active' AND m.role='company_manager' AND u.status='active'
 AND u.display_name='Yo' AND right(u.mobile_normalized,10) LIKE '7990979___' FOR SHARE`,
      [tenant],
    );
    if (
      result.rowCount !== 1 ||
      deriveBillingAccess(result.rows[0]).mode !== "FULL"
    )
      throw Error("Manager unavailable");
    const member = result.rows[0].id;
    // Test the same insert and app visibility on a heartbeat, rolling back the sample.
    if (!lead) {
      const recent = await db.query(
        "SELECT 1 FROM callflow_audit_logs WHERE tenant_id=$1 AND action='waply.pdc.ready' AND created_at>now()-interval '2 minutes' LIMIT 1",
        [tenant],
      );
      if (recent.rowCount) return;
      await db.query("SAVEPOINT sample");
    }
    const data = lead ?? {
      id: randomUUID(),
      name: "Integration check",
      mobile: "0000000000",
      city: "",
      description: "Readiness check",
    };
    const ext = "waply:pdc:" + data.id;
    await db.query(
      `INSERT INTO callflow_leads(tenant_id,external_id,assigned_membership_id,name,mobile_normalized,city,description,source,assigned_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,'WhatsApp · Consultant for PDC',now()) ON CONFLICT(tenant_id,external_id) DO NOTHING`,
      [
        tenant,
        ext,
        member,
        data.name,
        data.mobile,
        data.city,
        data.description,
      ],
    );
    const visible = await db.query(
      "SELECT id FROM callflow_leads WHERE tenant_id=$1 AND external_id=$2 AND assigned_membership_id=$3 AND deleted_at IS NULL",
      [tenant, ext, member],
    );
    if (visible.rowCount !== 1) throw Error("Assignment unavailable");
    if (!lead) await db.query("ROLLBACK TO SAVEPOINT sample");
    await db.query(
      "INSERT INTO callflow_audit_logs(tenant_id,action,entity_type,entity_id) VALUES($1,'waply.pdc.ready','integration',$2)",
      [tenant, member],
    );
  });
}
export async function POST(req: Request) {
  const signature = req.headers.get("x-waply-signature") || "";
  if (!/^[A-Za-z0-9+/]{86}==$/.test(signature))
    return new Response(null, { status: 401 });
  if (
    !req.headers.get("content-length") ||
    Number(req.headers.get("content-length")) > 16384
  )
    return new Response(null, { status: 413 });
  try {
    const message = readPdc(await req.text(), signature, await signingKey());
    if (!message) return new Response(null, { status: 401 });
    await deliver("lead" in message ? message.lead : undefined);
    return Response.json({ accepted: true });
  } catch {
    return Response.json({ accepted: false }, { status: 503 });
  }
}
export async function GET() {
  try {
    const tenant = await tenantId();
    const ready = await withTenantTransaction(
      tenant,
      async (db) =>
        (
          await db.query(
            "SELECT 1 FROM callflow_audit_logs WHERE tenant_id=$1 AND action='waply.pdc.ready' AND created_at>now()-interval '5 minutes' LIMIT 1",
            [tenant],
          )
        ).rowCount === 1,
    );
    return Response.json(
      { ready },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ ready: false }, { status: 503 });
  }
}
