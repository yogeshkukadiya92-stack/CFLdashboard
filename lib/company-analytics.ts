import "server-only";
import type { CompanySession } from "./company-auth.ts";
import { customerLeads, leadAliases } from "./company-lead-view.ts";
import { withTenantTransaction } from "./platform/database.ts";

export class ReportInputError extends Error {}

export function normalizeAnalyticsFilters(search: URLSearchParams) {
  const from = search.get("from"), to = search.get("to");
  const valid = (date: string) => /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) &&
    new Date(date).toJSON()?.slice(0,10) === date;
  if (!from || !to || !valid(from) || !valid(to) || from > to || Date.parse(to)-Date.parse(from)>366*86400000)
    throw new ReportInputError("Select a valid date range of up to 367 days.");
  const owner = search.get("owner") || null, source = search.get("source") || null;
  if (owner && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(owner))
    throw new ReportInputError("Invalid salesperson filter.");
  if (source && source.length>160) throw new ReportInputError("Invalid source filter.");
  return { from, to, owner, source };
}

// The report and CSV share a company-scoped customer identity and date range.
// The local relation also restricts the input to the CRM alias window functions.
const scopedCalls = `
  WITH callflow_leads AS (
    SELECT * FROM callflow_leads WHERE tenant_id=$1 AND deleted_at IS NULL
  ), calls AS (
    SELECT c.*, l.name AS lead_name, coalesce(l.source,'unknown') AS source
    FROM callflow_call_events c
    LEFT JOIN ${leadAliases} a ON a.tenant_id=c.tenant_id AND a.id=c.lead_id
    LEFT JOIN callflow_leads l ON l.tenant_id=c.tenant_id AND l.id=a.primary_id
    WHERE c.tenant_id=$1
      AND c.started_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND c.started_at < (($3::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND ($4::uuid IS NULL OR c.salesperson_membership_id=$4)
      AND ($5::text IS NULL OR coalesce(l.source,'unknown')=$5)
  )`;

type Counts = { leads: number; contacted: number; won: number; lost: number; optedOut: number;
  calls: number; connected: number; talkSeconds: number; date: string; source: string; id: string | null; name: string | null };
const rate = (a:number, b:number) => b ? Math.round(a*1000/b)/10 : 0;

export async function companyAnalytics(session: CompanySession, search: URLSearchParams) {
  const filters = normalizeAnalyticsFilters(search);
  const { from, to, owner, source } = filters;
  return withTenantTransaction(session.tenantId, async client => {
    // Aggregate lead and call rows independently. One call never duplicates a lead.
    const {rows:[data]} = await client.query(`${scopedCalls},
      customers AS (
        SELECT * FROM ${customerLeads} l WHERE l.tenant_id=$1
          AND ($4::uuid IS NULL OR l.assigned_membership_id=$4) AND ($5::text IS NULL OR l.source=$5)
      ), leads AS (
        SELECT *, CASE WHEN score>=75 THEN 'High fit' WHEN score>=40 THEN 'Medium fit'
          WHEN score IS NULL THEN 'Unscored' ELSE 'Low fit' END AS fit
        FROM customers WHERE created_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata')
          AND created_at < (($3::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata')
      ), events AS (
        SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, source, assigned_membership_id AS member,
          1 AS lead, (first_contacted_at IS NOT NULL)::int AS contacted, (stage='won')::int AS won,
          (stage='lost')::int AS lost, (opted_out_at IS NOT NULL)::int AS opted, 0 AS calls, 0 AS connected, 0 AS seconds
        FROM leads
        UNION ALL
        SELECT (started_at AT TIME ZONE 'Asia/Kolkata')::date, source, salesperson_membership_id,
          0,0,0,0,0,1,(result='connected')::int,duration_seconds FROM calls
      ), summary AS (
        SELECT grouping(day,source,member) AS level, day AS date, source, member AS id,
          coalesce(sum(lead),0) AS leads, coalesce(sum(contacted),0) AS contacted,
          coalesce(sum(won),0) AS won, coalesce(sum(lost),0) AS lost, coalesce(sum(opted),0) AS "optedOut",
          coalesce(sum(calls),0) AS calls, coalesce(sum(connected),0) AS connected, coalesce(sum(seconds),0) AS "talkSeconds"
        FROM events GROUP BY GROUPING SETS ((),(day),(source),(member))
      ), people AS (
        SELECT m.id, u.display_name AS name FROM callflow_memberships m JOIN callflow_users u ON u.id=m.user_id
        WHERE m.tenant_id=$1 AND m.role='salesperson'
      ), exceptions AS (
        SELECT issue.kind,issue.severity,count(*) AS count
        FROM customers l LEFT JOIN callflow_workflow_settings s ON s.tenant_id=l.tenant_id
        CROSS JOIN LATERAL (VALUES
          ('first_response_overdue','critical',l.assigned_membership_id IS NOT NULL AND l.first_contacted_at IS NULL
            AND l.created_at < now()-make_interval(mins=>s.first_response_minutes)),
          ('next_action_overdue','critical',l.next_action_at<now()),
          ('next_action_missing','warning',s.require_next_action AND l.assigned_membership_id IS NOT NULL AND l.next_action_at IS NULL),
          ('stalled','warning',coalesce(l.last_contacted_at,l.updated_at)<now()-make_interval(hours=>s.stalled_hours))
        ) issue(kind,severity,active)
        WHERE issue.active AND l.opted_out_at IS NULL AND l.stage NOT IN ('won','lost') GROUP BY 1,2
      )
      SELECT
       (SELECT row_to_json(x) FROM summary x WHERE level=7) AS totals,
       (SELECT json_agg(x ORDER BY date) FROM summary x WHERE level=3) AS trend,
       (SELECT json_agg(x) FROM (SELECT * FROM summary WHERE level=5 ORDER BY leads DESC,source LIMIT 30) x) AS sources,
       (SELECT json_agg(x) FROM (SELECT s.*,p.name FROM summary s LEFT JOIN people p ON p.id=s.id
         WHERE level=6 ORDER BY won DESC,connected DESC,calls DESC) x) AS people,
       (SELECT json_agg(x) FROM (SELECT fit AS bucket,count(*) AS leads,count(*) FILTER (WHERE stage='won') AS won
         FROM leads GROUP BY 1 ORDER BY 1) x) AS fit,
       (SELECT json_agg(x) FROM (SELECT coalesce(quality,'Unclassified') AS bucket,count(*) AS leads,count(*) FILTER (WHERE stage='won') AS won
         FROM leads GROUP BY 1 ORDER BY 2 DESC LIMIT 20) x) AS interest,
       (SELECT json_agg(x) FROM (SELECT stage,count(*) AS leads FROM leads GROUP BY stage ORDER BY 2 DESC) x) AS outcomes,
       (SELECT json_agg(x ORDER BY severity,kind) FROM exceptions x) AS exceptions,
       (SELECT json_agg(x ORDER BY name) FROM people x) AS salespeople,
       (SELECT json_agg(x) FROM (SELECT source,count(*) AS count FROM callflow_leads
         WHERE tenant_id=$1 GROUP BY source ORDER BY 2 DESC LIMIT 100) x) AS options
    `, [session.tenantId,from,to,owner,source]);
    const total: Counts = data.totals;
    const counts = (row:Counts) => ({...row, conversionRate: rate(row.won,row.leads), connectionRate:rate(row.connected,row.calls)});
    return {
      filters, totals: {...counts(total), leadsCreated:total.leads, winRate:rate(total.won,total.leads), contactRate:rate(total.contacted,total.leads)},
      trend:data.trend ?? [], sources:(data.sources ?? []).map(counts), people:(data.people ?? []).map(counts),
      fit:data.fit ?? [], interest:data.interest ?? [], outcomes:data.outcomes ?? [], exceptions:data.exceptions ?? [],
      salespeople:data.salespeople ?? [], options:data.options ?? [], refreshedAt:new Date().toISOString()
    };
  });
}

export async function companyCallReport(session: CompanySession, search: URLSearchParams) {
  const { from,to,owner,source } = normalizeAnalyticsFilters(search);
  return withTenantTransaction(session.tenantId, async client => {
    const { rows } = await client.query(`${scopedCalls}
      SELECT coalesce(c.lead_name,'Unknown') AS lead, c.phone_normalized AS phone,
        coalesce(u.display_name,'Unassigned') AS salesperson, c.started_at, c.direction, c.result, c.duration_seconds
      FROM calls c LEFT JOIN callflow_memberships m ON m.id=c.salesperson_membership_id AND m.tenant_id=c.tenant_id
      LEFT JOIN callflow_users u ON u.id=m.user_id
      ORDER BY c.started_at DESC,c.id DESC LIMIT 50001`, [session.tenantId,from,to,owner,source]);
    if (rows.length>50000) throw new ReportInputError("More than 50,000 calls match. Shorten the date range or select a salesperson.");
    const cell = (value:unknown) => {
      const text = String(value).replace(/[\r\n\t]/g," ");
      return '"' + (/^\s*[=+@-]/.test(text) ? "'" : "") + text.replaceAll('"','""') + '"';
    };
    return ["Lead,Phone,Salesperson,Started (UTC),Direction,Result,Duration (seconds)",
      ...rows.map(r=>[r.lead,r.phone,r.salesperson,new Date(r.started_at).toISOString(),r.direction,r.result,r.duration_seconds].map(cell).join(","))
    ].join("\r\n");
  });
}
