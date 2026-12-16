import { getDbPool } from "@/lib/db";
import { extractWorkshopTags, type WorkshopTagRecord } from "./workshop-tags";
import { NextResponse } from "next/server";
export async function tagDb() {
  const db = getDbPool();
  if (!db) throw Error("Database unavailable");
  await db.query(`CREATE TABLE IF NOT EXISTS cfl_tag_accounts(
username text PRIMARY KEY, tag text NOT NULL, salt text NOT NULL, digest text NOT NULL,
session_hash text UNIQUE, expires timestamptz, attempts integer DEFAULT 0, window_start timestamptz DEFAULT now())`);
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
