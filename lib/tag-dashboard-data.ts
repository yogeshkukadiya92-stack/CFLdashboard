import { readTagSnapshot, writeTagSnapshot, tagSnapshotMaxAge } from "./tag-report-snapshot.ts";
import type { Pool } from "pg";
import type { SalesTeamUser } from "./types";
import { tagScope, tagView } from "./tag-view.ts";
import { dashboardBackupNotes, type BackedUpNote } from "./callflow-dashboard-notes.ts";
import { reconcileSalesPeople } from "./sales-person-reconciliation.ts";

type State = Parameters<typeof tagView>[0] & { salesTeamUsers: SalesTeamUser[] };
const caches = new Map<string, { dataVersion: string; version: string; value: ReturnType<typeof buildDashboard> }>();
type Dashboard = Awaited<ReturnType<typeof buildDashboard>>;
const refreshingReports = new Map<string, Promise<Dashboard>>();
const recent = new Map<string, { report: Dashboard; checkedAt: number; refreshing: boolean }>();

// The caller must validate the live session first. Keep the previous complete
// snapshot responsive while frequent CallFlow writes are reconciled after send.
// Never serve a snapshot older than the normal refresh interval plus one read.
export async function readFastTagDashboard(db: Pool, tag: string, workshopId: string | undefined,
  defer: (task: () => Promise<void>) => void, force = false) {
  const key = JSON.stringify([tag, workshopId ?? '']);
  let previous = recent.get(key);
  if (!force && process.env.NODE_ENV === "production" && (!previous || Date.now() - previous.checkedAt >= tagSnapshotMaxAge)) {
    const snapshot = await readTagSnapshot<Dashboard>(key);
    if (snapshot?.value?.monitoring && Array.isArray(snapshot.value.monitoring.leads) && snapshot.value.tables) {
      previous = { report: snapshot.value, checkedAt: snapshot.checkedAt, refreshing: false };
      recent.set(key, previous);
      if (recent.size > 12) recent.delete(recent.keys().next().value!);
    }
  }
  const refresh = () => {
    const pending = refreshingReports.get(key);
    if (pending) return pending;
    const task = (async () => {
      const report = await readTagDashboard(db, tag, workshopId);
      recent.delete(key);
      const checkedAt = Date.now();
      recent.set(key, { report, checkedAt, refreshing: false });
      if (process.env.NODE_ENV === "production") defer(async () => {
        await writeTagSnapshot(key, { value: report, checkedAt }).catch(() => {});
      });
      if (recent.size > 12) recent.delete(recent.keys().next().value!);
      return report;
    })().finally(() => { refreshingReports.delete(key); });
    refreshingReports.set(key, task);
    return task;
  };
  if (!force && previous && Date.now() - previous.checkedAt < tagSnapshotMaxAge) {
    const entry = previous;
    if (!entry.refreshing && Date.now() - entry.checkedAt >= 15_000) {
      entry.refreshing = true;
      defer(async () => {
        try { await refresh(); }
        catch { entry.refreshing = false; }
      });
    }
    return previous.report;
  }
  return refresh();
}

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
  c->>'outcome' AS outcome,c->>'note' AS note,c->>'salespersonName' AS "salespersonName"
  FROM app_state,jsonb_array_elements(COALESCE(integrations->'callflow'->'callRecords','[]'::jsonb)) c
  WHERE app_state.id=1`;
const sourceCache = new Map<string,{version: string; value: Promise<unknown>}>();
function reuseSource<T>(key: string, version: string, load: () => Promise<T>): Promise<T> {
  const cached = sourceCache.get(key);
  if(cached?.version===version) return cached.value as Promise<T>;
  const value = load().catch(error => { if(sourceCache.get(key)?.value===value) sourceCache.delete(key); throw error; });
  sourceCache.set(key,{version,value});
  return value;
}


type Tables = { registrations: boolean; calls: boolean; notes: boolean; sales: boolean };
const schemaReady = new Map<string, Promise<unknown>>();
async function ensureChangeTracking(db: Pool, sources: string[]) {
  const key = sources.join(',');
  let ready = schemaReady.get(key);
  if (!ready) {
    // One simple-query batch is atomic. Row triggers ignore no-op sync upserts;
    // transactional stamps become visible with real writes, deletes or truncation.
    const sql = `SELECT pg_advisory_xact_lock(hashtext('cfl_tag_dashboard_versions'));
      CREATE TABLE IF NOT EXISTS public.cfl_tag_dashboard_versions(table_name text PRIMARY KEY,revision bigint NOT NULL DEFAULT 0);
      CREATE OR REPLACE FUNCTION public.cfl_tag_dashboard_changed() RETURNS trigger LANGUAGE plpgsql AS $fn$
      BEGIN
        IF TG_OP='UPDATE' THEN
          IF TG_TABLE_NAME='app_state' THEN
            IF TG_NARGS>0 THEN
              IF OLD.integrations IS NOT DISTINCT FROM NEW.integrations OR
                OLD.integrations->'callflow'->'callRecords' IS NOT DISTINCT FROM NEW.integrations->'callflow'->'callRecords' THEN RETURN NULL; END IF;
            ELSIF ROW(OLD.leads,OLD.workshops,OLD.registrations,OLD.schedules,OLD.attendance_sessions,OLD.attendance_entries,OLD.sales_people,OLD.sales_team_users,OLD.forms)
              IS NOT DISTINCT FROM ROW(NEW.leads,NEW.workshops,NEW.registrations,NEW.schedules,NEW.attendance_sessions,NEW.attendance_entries,NEW.sales_people,NEW.sales_team_users,NEW.forms) THEN RETURN NULL;
            END IF;
          ELSIF TG_TABLE_NAME IN ('cfl_registration_records','cfl_imported_calls') THEN
            IF OLD.payload IS NOT DISTINCT FROM NEW.payload THEN RETURN NULL; END IF;
          ELSIF OLD IS NOT DISTINCT FROM NEW THEN RETURN NULL;
          END IF;
        END IF;
        UPDATE public.cfl_tag_dashboard_versions SET revision=txid_current()
        WHERE table_name=COALESCE(TG_ARGV[0],TG_TABLE_NAME) AND revision IS DISTINCT FROM txid_current();
        RETURN NULL;
      END $fn$;
      ${sources.map(name => `INSERT INTO public.cfl_tag_dashboard_versions(table_name) VALUES ('${name}') ON CONFLICT DO NOTHING;
        CREATE OR REPLACE TRIGGER cfl_tag_dashboard_change AFTER INSERT OR UPDATE OR DELETE ON public.${name}
        FOR EACH ROW EXECUTE FUNCTION public.cfl_tag_dashboard_changed();
        CREATE OR REPLACE TRIGGER cfl_tag_dashboard_truncate AFTER TRUNCATE ON public.${name}
        FOR EACH STATEMENT EXECUTE FUNCTION public.cfl_tag_dashboard_changed();`).join('\n')}
      INSERT INTO public.cfl_tag_dashboard_versions(table_name) VALUES ('app_state_calls') ON CONFLICT DO NOTHING;
      CREATE OR REPLACE TRIGGER cfl_tag_dashboard_calls_change AFTER INSERT OR UPDATE OF integrations OR DELETE ON public.app_state
      FOR EACH ROW EXECUTE FUNCTION public.cfl_tag_dashboard_changed('app_state_calls');
      CREATE OR REPLACE TRIGGER cfl_tag_dashboard_calls_truncate AFTER TRUNCATE ON public.app_state
      FOR EACH STATEMENT EXECUTE FUNCTION public.cfl_tag_dashboard_changed('app_state_calls');`;

    ready = db.query(sql).catch(error => { schemaReady.delete(key); throw error; });
    schemaReady.set(key, ready);
  }
  await ready;
  return key;
}

async function buildDashboard(db: Pool, tag: string, workshopId: string | undefined, tables: Tables, revisions: Record<string,string>) {
  const [snapshot, records, native] = await Promise.all([
    reuseSource("state", `${revisions.app_state}:${tables.registrations}`, () => db.query<State>(tables.registrations ? stateQuery.replace("workshops,registrations,schedules", "workshops,schedules") : stateQuery)),
    tables.registrations ? reuseSource("registrations", revisions.cfl_registration_records, () => db.query('SELECT payload FROM cfl_registration_records ORDER BY created_at DESC,external_id DESC')) : Promise.resolve({rows: []}),
    reuseSource("native calls", revisions.app_state_calls, () => db.query<import("./tag-monitoring.ts").MonitorCall>(stateCallsQuery)),
  ]);
  if (!snapshot.rows[0]) throw new Error('Dashboard state unavailable');
  const state = {...snapshot.rows[0]};
  if (records.rows.length) state.registrations = records.rows.map(r => r.payload);
  else if (tables.registrations) state.registrations = (await reuseSource("legacy registrations", revisions.app_state, () => db.query('SELECT registrations FROM app_state WHERE id=1'))).rows[0]?.registrations ?? [];

  state.salesPeople = reconcileSalesPeople(state.salesPeople ?? [], state.salesTeamUsers) as State['salesPeople'];
  const scope = tagScope(state, tag, workshopId);
  const leadIds = scope.leads.map(l => l.id);
  const users = state.salesTeamUsers ?? [];
  const none = Promise.resolve({rows: []});
  const [imported, notes, sales] = await Promise.all([
    leadIds.length && tables.calls ? db.query(importedCallsQuery, [leadIds]) : none,
    leadIds.length && users.length && tables.notes ? db.query<BackedUpNote>(backupNotesQuery, [users.map(u => u.id),leadIds]) : none,
    leadIds.length && tables.sales ? db.query(`SELECT s.session_date AS "Date",s.start_time AS "Time",s.status AS "Status",p.lead_name AS "Name"
      FROM crm_session_participants p JOIN crm_sales_sessions s ON s.id=p.session_id
      JOIN (SELECT DISTINCT unnest($1::text[]) AS id) allowed ON p.lead_id=allowed.id ORDER BY s.session_date DESC`, [leadIds]) : none,
  ]);
  const allowed = new Set(leadIds);
  const view = tagView(state,tag,workshopId,{ scope, calls: [...native.rows.filter(call => allowed.has(call.leadId)),...imported.rows.map(r => r.payload)], notes: dashboardBackupNotes(notes.rows,leadIds,users) });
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
  const {rows: [stamp]} = await db.query(`SELECT md5(string_agg(table_name||':'||revision::text,',' ORDER BY table_name)) AS version, jsonb_object_agg(table_name,revision::text) AS revisions FROM public.cfl_tag_dashboard_versions`);
  // Refresh time-dependent contact deadlines at the existing one-minute cadence.
  const dataVersion = `${catalogKey}:${stamp.version}`;
  const version = `${dataVersion}:${Math.floor(Date.now()/60_000)}`;
  const key = JSON.stringify([tag,workshopId ?? '']);
  const cached = caches.get(key);
  if (cached?.version === version) return cached.value;
  const value = buildDashboard(db,tag,workshopId,tables,stamp.revisions).then(async report => {
    // A clock tick can change SLA states, but unchanged source data keeps its
    // existing snapshot timestamp so it does not force a full body download.
    if(cached?.dataVersion===dataVersion) {
      const previous = await cached.value.catch(() => undefined);
      if(previous) report.monitoring.generatedAt = previous.monitoring.generatedAt;
    }
    return report;
  });
  caches.delete(key);
  caches.set(key,{dataVersion,version,value});
  if (caches.size>12) caches.delete(caches.keys().next().value!);
  try { return await value; }
  catch (error) { if (caches.get(key)?.value===value) caches.delete(key); throw error; }
}
