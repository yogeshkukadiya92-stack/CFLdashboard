import type { Pool } from "pg";
import type { SalesTeamUser } from "./types";
import { tagScope, tagView } from "./tag-view.ts";
import { dashboardBackupNotes, type BackedUpNote } from "./callflow-dashboard-notes.ts";
import { reconcileSalesPeople } from "./sales-person-reconciliation.ts";

type State = Parameters<typeof tagView>[0] & { salesTeamUsers: SalesTeamUser[] };
const caches = new Map<string, { version: string; value: ReturnType<typeof buildDashboard> }>();

export const importedCallsQuery = `SELECT c.payload FROM cfl_imported_calls c
  JOIN (SELECT DISTINCT unnest($1::text[]) AS id) allowed ON c.payload->>'leadId'=allowed.id`;
export const backupNotesQuery = `WITH allowed AS (SELECT DISTINCT unnest($2::text[]) AS id)
  SELECT note.user_id,note.row_data,lead.row_data->>'serverId' AS server_lead_id
  FROM callflow_account_backup_records note
  LEFT JOIN callflow_account_backup_records lead ON lead.account_scope=note.account_scope AND lead.user_id=note.user_id
    AND lead.table_name='leads' AND lead.record_id=note.row_data->>'leadId'
  LEFT JOIN allowed direct ON direct.id=note.row_data->>'leadId'
  LEFT JOIN allowed mapped ON mapped.id=lead.row_data->>'serverId'
  WHERE note.account_scope='legacy' AND note.table_name='notes' AND note.user_id=ANY($1::text[])
    AND (direct.id IS NOT NULL OR mapped.id IS NOT NULL)`;
const stateQuery = `SELECT leads,workshops,registrations,schedules,
  attendance_sessions AS "attendanceSessions",attendance_entries AS "attendanceEntries",
  sales_people AS "salesPeople",sales_team_users AS "salesTeamUsers",
  COALESCE((SELECT jsonb_agg(jsonb_build_object('workshopId',f->>'workshopId','title',f->>'title'))
    FROM jsonb_array_elements(forms) f),'[]'::jsonb) AS forms
  FROM app_state WHERE id=1`;
// Never transfer integration credentials, unrelated payloads or raw call metadata.
const stateCallsQuery = `SELECT c->>'id' AS id,c->>'eventUuid' AS "eventUuid",c->>'leadId' AS "leadId",
  c->>'startedAt' AS "startedAt",COALESCE((c->>'connected')::boolean,false) AS connected,
  c->>'outcome' AS outcome,c->>'note' AS note,c->>'salespersonName' AS "salespersonName",
  NULLIF(c->>'durationSeconds','')::numeric AS "durationSeconds"
  FROM app_state,jsonb_array_elements(COALESCE(integrations->'callflow'->'callRecords','[]'::jsonb)) c
  JOIN (SELECT DISTINCT unnest($1::text[]) AS id) allowed ON c->>'leadId'=allowed.id WHERE app_state.id=1`;

type Tables = { registrations: boolean; calls: boolean; notes: boolean; sales: boolean };
const schemaReady = new Map<string, Promise<unknown>>();
async function ensureChangeTracking(db: Pool, sources: string[]) {
  const key = sources.join(',');
  let ready = schemaReady.get(key);
  if (!ready) {
    // One simple-query batch is atomic. Per-table, transactional stamps become
    // visible with the writes they describe, including deletes and truncation.
    const sql = `SELECT pg_advisory_xact_lock(hashtext('cfl_tag_dashboard_versions'));
      CREATE TABLE IF NOT EXISTS public.cfl_tag_dashboard_versions(table_name text PRIMARY KEY,revision bigint NOT NULL DEFAULT 0);
      CREATE OR REPLACE FUNCTION public.cfl_tag_dashboard_changed() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        UPDATE public.cfl_tag_dashboard_versions SET revision=txid_current()
        WHERE table_name=TG_TABLE_NAME AND revision IS DISTINCT FROM txid_current();
        RETURN NULL;
      END $fn$;
      ${sources.map(name => `INSERT INTO public.cfl_tag_dashboard_versions(table_name) VALUES ('${name}') ON CONFLICT DO NOTHING;
        CREATE OR REPLACE TRIGGER cfl_tag_dashboard_change AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.${name}
        FOR EACH STATEMENT EXECUTE FUNCTION public.cfl_tag_dashboard_changed();`).join('\n')}`;
    ready = db.query(sql).catch(error => { schemaReady.delete(key); throw error; });
    schemaReady.set(key, ready);
  }
  await ready;
  return key;
}

async function buildDashboard(db: Pool, tag: string, workshopId: string | undefined, tables: Tables) {
  const [snapshot, records] = await Promise.all([
    db.query<State>(stateQuery),
    tables.registrations ? db.query('SELECT payload FROM cfl_registration_records ORDER BY created_at DESC,external_id DESC') : Promise.resolve({rows: []}),
  ]);
  const state = snapshot.rows[0];
  if (!state) throw new Error('Dashboard state unavailable');
  if (records.rows.length) state.registrations = records.rows.map(r => r.payload);
  state.salesPeople = reconcileSalesPeople(state.salesPeople ?? [], state.salesTeamUsers) as State['salesPeople'];
  const leadIds = tagScope(state, tag, workshopId).leads.map(l => l.id);
  const users = state.salesTeamUsers ?? [];
  const none = Promise.resolve({rows: []});
  const [native, imported, notes, sales] = await Promise.all([
    leadIds.length ? db.query(stateCallsQuery, [leadIds]) : none,
    leadIds.length && tables.calls ? db.query(importedCallsQuery, [leadIds]) : none,
    leadIds.length && users.length && tables.notes ? db.query<BackedUpNote>(backupNotesQuery, [users.map(u => u.id),leadIds]) : none,
    leadIds.length && tables.sales ? db.query(`SELECT s.session_date AS "Date",s.start_time AS "Time",s.status AS "Status",p.lead_name AS "Name"
      FROM crm_session_participants p JOIN crm_sales_sessions s ON s.id=p.session_id
      JOIN (SELECT DISTINCT unnest($1::text[]) AS id) allowed ON p.lead_id=allowed.id ORDER BY s.session_date DESC`, [leadIds]) : none,
  ]);
  const view = tagView(state,tag,workshopId,{ calls: [...native.rows,...imported.rows.map(r => r.payload)], notes: dashboardBackupNotes(notes.rows,leadIds,users) });
  return {monitoring: view.monitoring,tables: {...view.tables,'Sales sessions': sales.rows}};
}

// Authorize every request before calling this reader. A version match only skips
// report work; it never grants access or substitutes another account's identity.
export async function readTagDashboard(db: Pool, tag: string, workshopId?: string) {
  const {rows: [catalog]} = await db.query(`SELECT
    to_regclass('cfl_registration_records') IS NOT NULL AS registrations,
    to_regclass('cfl_imported_calls') IS NOT NULL AS calls,
    to_regclass('callflow_account_backup_records') IS NOT NULL AS notes,
    to_regclass('crm_session_participants') IS NOT NULL AND to_regclass('crm_sales_sessions') IS NOT NULL AS sales`);
  const tables = catalog as Tables;
  const sources = ['app_state',...(tables.registrations ? ['cfl_registration_records'] : []),...(tables.calls ? ['cfl_imported_calls'] : []),...(tables.sales ? ['crm_sales_sessions','crm_session_participants'] : [])];
  if (tables.notes) sources.push('callflow_account_backup_records');
  const catalogKey = await ensureChangeTracking(db,sources);
  const {rows: [stamp]} = await db.query(`SELECT md5(string_agg(table_name||':'||revision::text,',' ORDER BY table_name)) AS version FROM public.cfl_tag_dashboard_versions`);
  // Refresh time-dependent contact deadlines at the existing one-minute cadence.
  const version = `${catalogKey}:${stamp.version}:${Math.floor(Date.now()/60_000)}`;
  const key = JSON.stringify([tag,workshopId ?? '']);
  const cached = caches.get(key);
  if (cached?.version === version) return cached.value;
  const value = buildDashboard(db,tag,workshopId,tables);
  caches.delete(key);
  caches.set(key,{version,value});
  if (caches.size>3) caches.delete(caches.keys().next().value!);
  try { return await value; }
  catch (error) { if (caches.get(key)?.value===value) caches.delete(key); throw error; }
}
