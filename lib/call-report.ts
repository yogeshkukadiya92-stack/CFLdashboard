import { filterCallRecords } from "./call-analytics.ts";
import type { CallFlowCallRecord } from "@/lib/callflow-connector";

const dayMs = 86_400_000;

export function callReportBounds(from: string, to: string) {
  const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
    && new Date(value + "T00:00:00Z").toJSON()?.slice(0, 10) === value;
  if (!isDate(from) || !isDate(to) || from > to || from.startsWith("0000") || to.startsWith("0000")) return null;
  return {
    start: new Date(from + "T00:00:00+05:30").toISOString(),
    end: new Date(Date.parse(to + "T00:00:00+05:30") + dayMs).toISOString(),
  };
}

export const nativeCallReportQuery = `
  SELECT call.payload
  FROM app_state AS state
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(state.integrations #> '{callflow,callRecords}') = 'array'
      THEN state.integrations #> '{callflow,callRecords}' ELSE '[]'::jsonb END
  ) AS call(payload)
  WHERE state.id = 1
    AND NULLIF(call.payload->>'startedAt', '')::timestamptz >= $1::timestamptz
    AND NULLIF(call.payload->>'startedAt', '')::timestamptz < $2::timestamptz
`;

export const importedCallReportQuery = `
  SELECT payload FROM cfl_imported_calls
  WHERE NULLIF(payload->>'startedAt', '')::timestamptz >= $1::timestamptz
    AND NULLIF(payload->>'startedAt', '')::timestamptz < $2::timestamptz
`;

export function callReportStatus(record: CallFlowCallRecord) {
  const status = record.outcome?.trim().replace(/[_\s]+/g, " ").toLowerCase();
  if (status) return status[0].toUpperCase() + status.slice(1);
  if (record.source === "External call history") return "Unknown";
  return record.connected ? "Connected" : "Not connected";
}

export function filterCallReportRows(
  records: CallFlowCallRecord[],
  filters: { salesperson?: string; salespeople?: readonly string[]; campaign: string; status: string },
  matchingLeadIds?: Set<string>,
) {
  const selected = new Set(filters.salespeople);
  return filterCallRecords(records, filters)
    .filter((record) => (!selected.size || selected.has(record.salespersonId || record.salespersonName)) && (!filters.status || callReportStatus(record) === filters.status)
      && (!matchingLeadIds || matchingLeadIds.has(record.leadId)))
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export function callReportStatusCounts(records: CallFlowCallRecord[]) {
  const counts = new Map<string, number>();
  for (const record of records) {
    const status = callReportStatus(record);
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b));
}

const callDateFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "medium",
});

export function displayCallDate(value: string) {
  return value ? callDateFormatter.format(new Date(value)) : "—";
}

export const callReportHeaders = ["Lead", "Phone", "Salesperson", "Call time (IST)", "Status", "Talk time (seconds)", "Conversation notes", "Direction", "Follow-up (IST)"];

export function callReportCells(record: CallFlowCallRecord) {
  return [
    record.leadName, record.phone, record.salespersonName, displayCallDate(record.startedAt),
    callReportStatus(record), record.durationSeconds, record.note || "", record.direction,
    (record.callFollowUps ?? []).map(f => displayCallDate(f.scheduledAt) + " · " + f.status).join("\n"),
  ] as const;
}
