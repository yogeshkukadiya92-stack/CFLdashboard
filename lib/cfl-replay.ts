// A tag labels a record after normal account checks. It never selects its owner.
export type HistoryBinding = {
  userId: string;
  profile: string | null;
  tag: "LP" | "BJS";
  test: boolean;
  epoch: number;
};
export function replayMark(binding: HistoryBinding) {
  const marker: (string | number | null)[] = [binding.userId, binding.profile, binding.epoch];
  if (binding.tag === "LP" && !binding.test) marker.push("workshop-retry-v1");
  return JSON.stringify(marker);
}
export function historyPosition(
  cursor: string | null,
  binding: HistoryBinding,
) {
  try {
    const raw = Buffer.from(cursor ?? "", "base64url").toString();
    const mark = JSON.parse(raw);
    return mark.history === replayMark(binding) ? cursor : null;
  } catch {
    return null;
  }
}
export function markHistory(
  cursor: string,
  binding: HistoryBinding,
  central: boolean,
) {
  const raw = Buffer.from(cursor, "base64url").toString();
  const data = central ? JSON.parse(raw) : { at: Number(raw.split("|")[0]) };
  return Buffer.from(
    JSON.stringify({ ...data, history: replayMark(binding) }),
  ).toString("base64url");
}
export function legacyTime(position: string | null) {
  try {
    const n = JSON.parse(
      Buffer.from(position ?? "", "base64url").toString(),
    ).at;
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}
export function tagOwnedLead<
  T extends {
    tags: string[];
    assignedUserId: string;
    updatedAt: number;
    version: number;
  },
>(row: T, binding: HistoryBinding) {
  const tags = new Set(row.tags ?? []);
  tags.add(binding.tag);
  return {
    ...row,
    assignedUserId: binding.userId,
    tags: [...tags],
    updatedAt: Math.max(binding.epoch, row.updatedAt),
    version: Math.max(binding.epoch, row.version),
  };
}
