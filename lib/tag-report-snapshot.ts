import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const tagSnapshotMaxAge = 90_000;
const directory = () => join(process.cwd(), ".next", "cache", "tag-reports-v1");
const filename = (key: string) => createHash("sha256").update(key).digest("hex") + ".json";

// Server-private, short-lived snapshots are shared by the supervised Next
// workers. The route must authorize the live HTTP-only session before reading.
export async function readTagSnapshot<T>(key: string, root = directory()): Promise<{ value: T; checkedAt: number } | undefined> {
  try {
    const snapshot = JSON.parse(await readFile(join(root, filename(key)), "utf8"));
    const age = Date.now() - snapshot.checkedAt;
    if (!Number.isFinite(age) || age < 0 || age >= tagSnapshotMaxAge || !snapshot.value) return;
    return snapshot;
  } catch { return undefined; }
}

export async function writeTagSnapshot<T>(key: string, snapshot: { value: T; checkedAt: number }, root = directory()) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const target = join(root, filename(key));
  const temporary = `${target}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(snapshot), { flag: "wx", mode: 0o600 });
    await rename(temporary, target);
  } finally { await unlink(temporary).catch(() => {}); }
  // Bound disk usage as well as memory; this directory contains reports only.
  const files = await readdir(root);
  const entries = await Promise.all(files.filter(name => name.endsWith(".json")).map(async name => ({ name, modified: (await stat(join(root, name)).catch(() => ({ mtimeMs: 0 }))).mtimeMs })));
  for (const entry of entries.sort((a, b) => b.modified - a.modified).slice(12)) await unlink(join(root, entry.name)).catch(() => {});
}

// One producer per minute across all workers; old claims are safe to discard.
export async function claimTagWarmSlot(root = directory()) {
  const minute = Math.floor(Date.now() / 60_000);
  await mkdir(root, { recursive: true, mode: 0o700 });
  try { await writeFile(join(root, `.warm-${minute}.lock`), "", { flag: "wx", mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
  for (const name of await readdir(root)) {
    const match = /^\.warm-(\d+)\.lock$/.exec(name);
    if (match && Number(match[1]) < minute - 1) await unlink(join(root, name)).catch(() => {});
  }
  return true;
}
