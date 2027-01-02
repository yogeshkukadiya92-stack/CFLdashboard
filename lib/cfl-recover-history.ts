import { normalizedCallPhone, parseEventPayload, type CallFlowEvent, type CallFlowCallRecord } from "./callflow-connector.ts";
import type { Lead } from "./types.ts";
import type { PoolClient } from "pg";

const clean = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
export function historicalTarget(old: Record<string,unknown>, eligible: Lead[]) {
  const phone = normalizedCallPhone(old.normalizedPhone);
  const name = clean(old.name);
  if (!/^\d{10,15}$/.test(phone) || !/\p{L}/u.test(name) || /^(unknown|unknown number|unnamed|unnamed lead)$/.test(name)) return;
  const matches = eligible.filter(l => normalizedCallPhone(l.mobile) === phone && clean(l.name) === name);
  if (matches.length !== 1) return;
  const lead = matches[0];
  if (old.email && lead.email && clean(old.email) !== clean(lead.email)) return;
  return lead;
}

export function previousCall(records: CallFlowCallRecord[], owner:string, leadId:string, at:number) {
  const matches = records.filter(r => r.salespersonId === owner && r.leadId === leadId &&
    r.connected && Date.parse(r.endedAt) <= at && at - Date.parse(r.endedAt) <= 600000);
  return matches.length === 1 && !matches[0].note ? matches[0] : undefined;
}

// Only recover events present in this login's backup. Never read another
// salesperson's lead details to infer a replacement, or reassign a lead.
export async function recoveryPlan(tx:PoolClient, scope:string, user:string, events:CallFlowEvent[], owned:Lead[]) {
  const plan = new Map<string,{id:string; at:number}>();
  if (!events.length) return plan;
  const sourceId = (e:CallFlowEvent) => e.entityType==="LEAD" ? e.entityId : String(parseEventPayload(e).leadId);
  const result = await tx.query(`
    SELECT e.row_data AS event, l.row_data AS lead FROM callflow_account_backup_records e
    JOIN unnest($3::text[],$4::text[]) AS batch(uuid,source_id) ON batch.uuid=e.row_data->>'eventUuid'
    JOIN callflow_account_backup_records l ON l.account_scope=e.account_scope AND l.user_id=e.user_id
      AND l.table_name='leads' AND l.record_id=batch.source_id
    WHERE e.account_scope=$1 AND e.user_id=$2 AND e.table_name='sync_events'`,
    [scope,user,events.map(e=>e.eventUuid),events.map(sourceId)]);
  if (!result.rows.length) return plan;
  const feed = await tx.query("SELECT item->>'id' AS id FROM public.pdc_lp_feed, jsonb_array_elements(leads) item");
  const ids = new Set(feed.rows.map(r=>r.id));
  const eligible = owned.filter(l=>ids.has(l.id));
  for (const {event,lead} of result.rows) {
    const target = historicalTarget(lead,eligible);
    const incoming = events.find(e=>e.eventUuid===event.eventUuid);
    if (!target || !incoming || incoming.entityId!==event.entityId || incoming.entityType!==event.entityType ||
        incoming.operation!==event.operation || incoming.payload?.raw!==event.payload ||
        !Number.isSafeInteger(event.createdAt) || event.createdAt<=0 || event.createdAt>Date.now()) continue;
    const p = parseEventPayload(incoming);
    if (p.phone && normalizedCallPhone(p.phone)!==normalizedCallPhone(target.mobile)) continue;
    if (incoming.entityType==="LEAD" && (!p.stageId || p.followUpAt)) continue;
    plan.set(incoming.eventUuid,{id:target.id,at:event.createdAt});
  }
  return plan;
}
