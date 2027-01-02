import type { CallFlowCallRecord } from "./callflow-connector.ts";

export function applyCallAnnotation(records: CallFlowCallRecord[], owner: string, callId: string, data: Record<string, unknown>) {
  const record = records.find(row => row.salespersonId === owner && row.id === callId);
  if (!record || !owner) return false;
  const id = String(data.id ?? "");
  const at = Number(data.updatedAt);
  if (!id || id.length > 128 || !Number.isSafeInteger(at) || at <= 0 || at > Date.now() + 86400000) return false;
  if (data.kind === "note" && typeof data.body === "string" && data.body.trim() && data.body.length <= 2048) {
    const notes = record.callNotes ?? [];
    if (!notes.some(n => n.id === id)) {
      if (!notes.length && record.note) notes.push({ id: "original", body: record.note, at: 0 });
      notes.push({ id, body: data.body.trim(), at });
      record.callNotes = notes.sort((a,b) => a.at - b.at);
      record.note = notes.map(n => n.body).join("\n");
    }
    return true;
  }
  const scheduled = Number(data.scheduledAt);
  const status = String(data.status);
  if (data.kind !== "followUp" || !["PENDING","COMPLETED","CANCELLED","RESCHEDULED","MISSED"].includes(status)
    || !Number.isSafeInteger(scheduled) || scheduled <= 0 || scheduled > 8640000000000000) return false;
  const reminders = record.callFollowUps ?? [];
  const prior = reminders.find(f => f.id === id);
  if (!prior || prior.at < at) {
    record.callFollowUps = [...reminders.filter(f => f.id !== id), { id, at, scheduledAt: new Date(scheduled).toISOString(), status }];
  }
  return true;
}
