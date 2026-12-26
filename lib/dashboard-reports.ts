import "server-only";
import type { PoolClient } from "pg";
import { createHash } from "node:crypto";
import { nativeCallReportQuery, importedCallReportQuery, callReportStatus } from "./call-report.ts";
import type { CallFlowCallRecord } from "./callflow-connector.ts";
import type { LeadActivity, LeadFollowUp } from "./types.ts";

export class DashboardError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
type Bounds = { start: string; end: string };
type Row = {
  externalId: string;
  kind: "call" | "note" | "follow_up";
  phone: string;
  name: string;
  actorName: string;
  campaign: string;
  direction: "unknown" | "incoming" | "outgoing";
  outcome: string;
  occurredAt: string;
  endedAt?: string | null;
  durationSeconds: number;
  notes: string;
  followUpAt: string | null;
  connected?: boolean;
  updatedAt?: string;
};
const limit = 50_000;
const maxBytes = 16 * 1024 * 1024;
const tooLarge = () =>
  new DashboardError(413, "Choose a shorter period. The report exceeds 50,000 records or 16 MB.");
const sourceError = () =>
  new DashboardError(
    422,
    "Some records could not be identified safely. Check the source or select a smaller period.",
  );
const iso = (date: Date | string) => {
  const d = new Date(date);
  if (!Number.isFinite(d.valueOf())) throw sourceError();
  return d.toISOString();
};
function field(value: unknown, max: number) {
  const text = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim();
  if ([...text].length > max)
    throw new DashboardError(422, "A field exceeds the receiving dashboard limit. Check the source records.");
  return text;
}
function report() {
  const rows: Row[] = [],
    ids = new Set<string>();
  let bytes = 1024;
  function add(row: Row) {
    if (
      !row.externalId ||
      ids.has(row.externalId) ||
      !Number.isInteger(row.durationSeconds) ||
      row.durationSeconds < 0 ||
      row.durationSeconds > 86400 ||
      (row.endedAt && row.endedAt < row.occurredAt)
    )
      throw sourceError();
    row.name = field(row.name, 160);
    if (/^(?:unknown(?: number)?|unnamed(?: lead)?)$/i.test(row.name)) row.name = "";
    row.phone = field(row.phone, 40);
    row.actorName = field(row.actorName, 120);
    row.campaign = field(row.campaign, 160);
    row.outcome = field(row.outcome, 120);
    row.notes = field(row.notes, 2000);
    bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
    if (rows.length >= limit || bytes > maxBytes) throw tooLarge();
    ids.add(row.externalId);
    rows.push(row);
  }
  return {
    add,
    finish: () =>
      rows.sort(
        (a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.externalId.localeCompare(b.externalId),
      ),
  };
}
export async function teamReport(client: PoolClient, tenantId: string, range: Bounds, timeline: boolean) {
  const result = report();
  // Explicit tenant joins also protect deployments whose DB role bypasses RLS.
  const events = await client.query(
    `
    WITH events AS (
      SELECT 'call' AS kind,c.id,c.lead_id,c.salesperson_membership_id AS actor,c.phone_normalized AS phone,c.direction,
             c.result AS outcome,c.started_at AS occurred,c.ended_at,c.duration_seconds AS seconds,'' AS notes,c.updated_at
       FROM callflow_call_events c WHERE c.tenant_id=$1 AND c.started_at >= $2 AND c.started_at < $3
      UNION ALL
      SELECT 'note',n.id,n.lead_id,n.author_membership_id,NULL,'unknown','',n.created_at,NULL,0,n.body,n.updated_at
       FROM callflow_lead_notes n WHERE $4 AND n.tenant_id=$1 AND n.created_at >= $2 AND n.created_at < $3
      UNION ALL
      SELECT 'follow_up',f.id,f.lead_id,f.owner_membership_id,NULL,'unknown',f.status,f.due_at,NULL,0,f.note,f.updated_at
       FROM callflow_follow_ups f WHERE $4 AND f.tenant_id=$1 AND f.due_at >= $2 AND f.due_at < $3
    )
    SELECT e.*,coalesce(e.phone,l.mobile_normalized) AS number,l.name,l.source,u.display_name
    FROM events e LEFT JOIN callflow_leads l ON l.id=e.lead_id AND l.tenant_id=$1 AND l.deleted_at IS NULL
    LEFT JOIN callflow_memberships m ON m.id=e.actor AND m.tenant_id=$1
    LEFT JOIN callflow_users u ON u.id=m.user_id
    WHERE e.lead_id IS NULL OR l.id IS NOT NULL LIMIT 50001`,
    [tenantId, range.start, range.end, timeline],
  );
  if (events.rows.length > limit) throw tooLarge();
  for (const e of events.rows) {
    const at = iso(e.occurred);
    result.add({
      kind: e.kind,
      externalId: e.kind === "call" ? e.id : e.kind + ":" + e.id,
      phone: e.number,
      name: e.name,
      actorName: e.display_name,
      campaign: e.source,
      direction: e.direction,
      outcome: e.outcome,
      occurredAt: at,
      ...(e.kind === "call"
        ? { connected: e.outcome === "connected", endedAt: e.ended_at ? iso(e.ended_at) : null }
        : {}),
      durationSeconds: e.seconds,
      notes: e.notes,
      followUpAt: e.kind === "follow_up" ? at : null,
      updatedAt: iso(e.updated_at),
    });
  }
  return result.finish();
}

function legacyId(kind: string, ...parts: string[]) {
  if (parts.some((id) => !id || typeof id !== "string")) throw sourceError();
  return "cfl:" + kind + ":" + createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
export async function legacyReport(client: PoolClient, range: Bounds, timeline: boolean) {
  const result = report();
  const imports = await client.query(
    "SELECT to_regclass('public.cfl_imported_calls') IS NOT NULL AS enabled",
  );
  for (const [source, sql] of [
    ["native", nativeCallReportQuery],
    ["imported", importedCallReportQuery],
  ]) {
    if (source === "imported" && !imports.rows[0].enabled) continue;
    const calls = await client.query<{ payload: CallFlowCallRecord }>(sql + " LIMIT 50001", [
      range.start,
      range.end,
    ]);
    if (calls.rows.length > limit) throw tooLarge();
    for (const { payload: r } of calls.rows) {
      const direction = r.direction?.toLowerCase();
      result.add({
        kind: "call",
        externalId: legacyId("call", source, r.id || r.eventUuid),
        name: r.leadName,
        phone: r.phone,
        actorName: r.salespersonName,
        campaign: r.campaign,
        direction: direction === "incoming" || direction === "outgoing" ? direction : "unknown",
        outcome: callReportStatus(r),
        connected: r.connected === true,
        occurredAt: iso(r.startedAt),
        endedAt: r.endedAt ? iso(r.endedAt) : null,
        durationSeconds: r.durationSeconds,
        notes: timeline ? r.note || "" : "",
        followUpAt: null,
      });
    }
  }
  if (timeline) {
    // Keep all other CRM fields (including login details) out of the result.
    const { rows } =
      await client.query(`SELECT l->>'id' AS id,l->>'name' AS name,l->>'mobile' AS phone,l->>'source' AS source,
      l->'followUps' AS tasks,l->'activities' AS activities FROM app_state s CROSS JOIN LATERAL jsonb_array_elements(s.leads) l
      WHERE s.id=1 AND coalesce(l->>'blocked','false') <> 'true' AND (l ? 'activities' OR l ? 'followUps')`);
    const inRange = (v: string) =>
      Date.parse(v) >= Date.parse(range.start) && Date.parse(v) < Date.parse(range.end);
    for (const l of rows) {
      const base = {
        phone: l.phone,
        name: l.name,
        campaign: l.source,
        direction: "unknown" as const,
        durationSeconds: 0,
      };
      for (const a of (l.activities || []) as LeadActivity[]) {
        if (a.type !== "note" || !inRange(a.createdAt)) continue;
        result.add({
          ...base,
          kind: "note",
          externalId: legacyId("note", l.id, a.id),
          actorName: a.createdBy || "",
          outcome: "",
          occurredAt: iso(a.createdAt),
          followUpAt: null,
          notes: a.message,
        });
      }
      for (const t of (l.tasks || []) as LeadFollowUp[]) {
        if (!inRange(t.dueAt)) continue;
        result.add({
          ...base,
          kind: "follow_up",
          externalId: legacyId("follow_up", l.id, t.id),
          actorName: "",
          outcome: t.completed ? "completed" : "pending",
          occurredAt: iso(t.dueAt),
          followUpAt: iso(t.dueAt),
          notes: t.note,
          updatedAt: t.completedAt ? iso(t.completedAt) : new Date().toISOString(),
        });
      }
    }
  }
  return result.finish();
}
