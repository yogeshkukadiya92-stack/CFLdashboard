import { getDbPool } from "@/lib/db";
import { extractWorkshopTags, type WorkshopTagRecord } from "./workshop-tags";
import { NextResponse } from "next/server";
let schemaReady: Promise<unknown> | undefined;
export async function tagDb() {
  const db = getDbPool();
  if (!db) throw Error("Database unavailable");
  schemaReady ??= db.query(`CREATE TABLE IF NOT EXISTS cfl_tag_accounts(
username text PRIMARY KEY, tag text NOT NULL, salt text NOT NULL, digest text NOT NULL,
session_hash text UNIQUE, expires timestamptz, attempts integer DEFAULT 0, window_start timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS cfl_tag_sessions(
session_hash text PRIMARY KEY, username text NOT NULL REFERENCES cfl_tag_accounts(username) ON DELETE CASCADE,
account_salt text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS cfl_tag_sessions_username_idx ON cfl_tag_sessions(username)`
  ).catch((error) => { schemaReady = undefined; throw error; });
  await schemaReady;
  return db;
}
export async function availableTags(db: Awaited<ReturnType<typeof tagDb>>) {
  const { rows } = await db.query<{ workshops: WorkshopTagRecord[] }>(
    "SELECT workshops FROM app_state WHERE id=1",
  );
  return [
    ...new Set((rows[0]?.workshops ?? []).flatMap(extractWorkshopTags)),
  ].sort();
}
export function reply(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
