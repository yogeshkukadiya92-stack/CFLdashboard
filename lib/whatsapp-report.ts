import "server-only";
import type { CompanySession } from "./company-auth.ts";
import { withTenantTransaction } from "./platform/database.ts";
import { InboxError } from "./whatsapp-inbox.ts";

type Metrics = {
  chats: number; customers: number; inbound: number; accepted: number;
  delivered: number; read: number; failed: number; unconfirmed: number;
};
type Line = Metrics & { id: string; label: string; displayPhone: string; active: boolean };
export type WhatsAppReport = { from: string; to: string; totals: Metrics; lines: Line[] };

function reportDate(value: string | null) {
  if (!value || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))
      || new Date(value).toISOString().slice(0, 10) !== value) {
    throw new InboxError("Select valid start and end dates.");
  }
  return value;
}

export async function whatsappReport(session: CompanySession, search: URLSearchParams): Promise<WhatsAppReport> {
  if (search.get("owner") || search.get("source")) {
    throw new InboxError("Clear salesperson and source filters to view WhatsApp activity.");
  }
  const from = reportDate(search.get("from"));
  const to = reportDate(search.get("to"));
  if (from > to || Date.parse(to) - Date.parse(from) > 366 * 86400000) {
    throw new InboxError("Select a range of up to 367 days.");
  }

  // Reduce to one row per active chat before joining customer identities.
  // The grand total counts a customer on several business numbers only once.
  return withTenantTransaction(session.tenantId, async client => {
    const { rows } = await client.query<Line>(`
      WITH activity AS (
        SELECT tenant_id, number_id, thread_id,
          count(*) FILTER (WHERE direction='in') AS inbound,
          count(*) FILTER (WHERE direction='out' AND status IN ('accepted','sent','delivered','read')) AS accepted,
          count(*) FILTER (WHERE status IN ('delivered','read')) AS delivered,
          count(*) FILTER (WHERE status='read') AS read_count,
          count(*) FILTER (WHERE status='failed') AS failed,
          count(*) FILTER (WHERE status IN ('sending','unknown')) AS unconfirmed
        FROM callflow_wa_messages
        WHERE tenant_id=$1
          AND sent_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata')
          AND sent_at < (($3::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata')
        GROUP BY tenant_id, number_id, thread_id
      )
      SELECT n.id, n.label, n.display_phone AS "displayPhone", n.active,
        count(a.thread_id)::int AS chats, count(DISTINCT t.customer)::int AS customers,
        coalesce(sum(a.inbound),0)::int AS inbound, coalesce(sum(a.accepted),0)::int AS accepted,
        coalesce(sum(a.delivered),0)::int AS delivered, coalesce(sum(a.read_count),0)::int AS "read",
        coalesce(sum(a.failed),0)::int AS failed, coalesce(sum(a.unconfirmed),0)::int AS unconfirmed
      FROM callflow_wa_numbers n
      LEFT JOIN activity a ON a.tenant_id=n.tenant_id AND a.number_id=n.id
      LEFT JOIN callflow_wa_threads t ON t.tenant_id=a.tenant_id AND t.number_id=a.number_id AND t.id=a.thread_id
      WHERE n.tenant_id=$1
      GROUP BY GROUPING SETS ((n.id,n.label,n.display_phone,n.active), ())
      ORDER BY GROUPING(n.id) DESC, n.active DESC, n.label, n.id
    `, [session.tenantId, from, to]);
    const [summary, ...lines] = rows;
    const { chats, customers, inbound, accepted, delivered, read, failed, unconfirmed } = summary;
    return { from, to, lines, totals: { chats, customers, inbound, accepted, delivered, read, failed, unconfirmed } };
  });
}
