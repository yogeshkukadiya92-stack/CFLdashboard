import { tagDb } from "./tag-db";
import { readTagDashboard } from "./tag-dashboard-data";
import { claimTagWarmSlot, writeTagSnapshot } from "./tag-report-snapshot";

const defaults = { database: tagDb, claim: claimTagWarmSlot, read: readTagDashboard, write: writeTagSnapshot };
export async function warmTagDashboards(dependencies = defaults) {
  if (!(await dependencies.claim())) return;
  const db = await dependencies.database();
  // Match the bounded report cache. No credentials or account identities enter it.
  const { rows } = await db.query<{ tag: string }>("SELECT DISTINCT tag FROM cfl_tag_accounts ORDER BY tag LIMIT 12");
  for (const { tag } of rows) {
    try {
      const value = await dependencies.read(db, tag);
      await dependencies.write(JSON.stringify([tag, ""]), { value, checkedAt: Date.now() });
    } catch { console.error("Tag report precomputation failed; requests will retry normally"); }
  }
}

let timer: ReturnType<typeof setInterval> | undefined;
let running = false;
export function startTagDashboardWarmer() {
  if (timer || process.env.NODE_ENV !== "production" || !process.env.DATABASE_URL || process.env.NEXT_PHASE === "phase-production-build" || process.env.TAG_DASHBOARD_WARMER_ENABLED === "false") return;
  const refresh = async () => {
    if (running) return;
    running = true;
    try { await warmTagDashboards(); }
    catch { console.error("Tag report warm-up unavailable; requests will retry normally"); }
    finally { running = false; }
  };
  timer = setInterval(() => void refresh(), 60_000);
  timer.unref();
  void refresh();
}
