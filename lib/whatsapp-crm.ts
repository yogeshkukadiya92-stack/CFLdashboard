import type { PoolClient } from "pg";
import { customerLeads } from "./company-lead-view.ts";

type Context = {
  match: "none" | "unique" | "ambiguous";
  optedOut: boolean;
  lead: { id: string; name: string; stage: string; assignedTo: string | null } | null;
  calls: { id: string; startedAt: string; durationSeconds: number; result: string; direction: string }[];
};

// The WhatsApp sender includes the calling code. Only the Indian prefix has
// local and trunk-prefixed equivalents in this CRM. Never match by suffix.
function phoneVariants(customer: string) {
  const digits = customer.replace(/^\+/, "");
  if (!/^[1-9]\d{5,14}$/.test(digits)) return [];
  if (!/^91\d{10}$/.test(digits)) return [digits];
  const local = digits.slice(2);
  return [digits, local, `0${local}`];
}

export async function whatsappCrm(client: PoolClient, tenantId: string, customer: string): Promise<Context> {
  const phones = phoneVariants(customer);
  if (!phones.length) throw new Error("Invalid WhatsApp customer number.");

  // Scope the shared CRM relation to the indexed phone candidates before
  // resolving aliases. Only one distinct customer may expose lead or call data.
  const { rows: [row] } = await client.query<{
    matches: number; optedOut: boolean; lead: Context["lead"]; calls: Context["calls"] | null;
  }>(`
    WITH callflow_leads AS (
      SELECT * FROM callflow_leads
      WHERE tenant_id=$1 AND deleted_at IS NULL AND mobile_normalized=ANY($2::text[])
    ), people AS (
      SELECT id, tenant_id, name, stage, assigned_membership_id, opted_out_at
      FROM ${customerLeads} AS customers
    ), summary AS (
      SELECT count(*)::int AS matches, coalesce(bool_or(opted_out_at IS NOT NULL), false) AS opted_out
      FROM people
    )
    SELECT s.matches, s.opted_out AS "optedOut",
      CASE WHEN s.matches=1 THEN json_build_object(
        'id', p.id, 'name', p.name, 'stage', p.stage, 'assignedTo', u.display_name
      ) END AS lead,
      CASE WHEN s.matches=1 THEN (
        SELECT json_agg(recent ORDER BY recent."startedAt" DESC, recent.id DESC) FROM (
          SELECT c.id, c.started_at AS "startedAt", c.duration_seconds AS "durationSeconds", c.result, c.direction
          FROM callflow_call_events c
          WHERE c.tenant_id=$1 AND c.lead_id IN (SELECT id FROM callflow_leads)
            AND c.phone_normalized=ANY($2::text[])
          ORDER BY c.started_at DESC, c.id DESC LIMIT 8
        ) AS recent
      ) END AS calls
    FROM summary s
    LEFT JOIN people p ON s.matches=1
    LEFT JOIN callflow_memberships m ON m.tenant_id=p.tenant_id AND m.id=p.assigned_membership_id
    LEFT JOIN callflow_users u ON u.id=m.user_id
  `, [tenantId, phones]);

  if (row.matches !== 1) {
    return { match: row.matches ? "ambiguous" : "none", optedOut: row.optedOut, lead: null, calls: [] };
  }
  return { match: "unique", optedOut: row.optedOut, lead: row.lead, calls: row.calls ?? [] };
}
