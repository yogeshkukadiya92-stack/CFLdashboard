import parsePhoneNumber, { type CountryCode } from "libphonenumber-js";
import type { Lead } from "./types.ts";
import type { CallFlowCallRecord } from "./callflow-connector.ts";
import { displayCallDate } from "./call-report.ts";
import { extractWorkshopTags } from "./workshop-tags.ts";

export type AssignmentWorkshop = Parameters<typeof extractWorkshopTags>[0] & { title?: string };

export function workshopAssignmentTags(workshops: AssignmentWorkshop[]) {
  const byReference = new Map<string, string[]>();
  for (const workshop of workshops) {
    const tags = extractWorkshopTags(workshop);
    for (const reference of [workshop.id, workshop.name, workshop.title]) {
      const key = reference?.trim().toLowerCase();
      if (key) byReference.set(key, [...new Set([...(byReference.get(key) ?? []), ...tags])]);
    }
  }
  return byReference;
}

export function leadAssignmentTags(lead: Lead, workshops: ReadonlyMap<string, string[]>) {
  if (!lead.assignedSalesPersonId && !lead.assignedTo) return [];
  const assignment = lead.activities?.find((activity) => activity.type === "assignment");
  const manualWorkshop = assignment?.message.match(/from Workshop Responses \((.+)\)\./i)?.[1];
  const recordedWorkshops = (lead.sourceDetails ?? []).flatMap((detail) => {
    const match = /^(?:Registration Link|Landing Page|Manual): (.+)$/i.exec(detail);
    return match ? [match[1]] : [];
  });
  const references = manualWorkshop ? [manualWorkshop] : recordedWorkshops.length ? [recordedWorkshops[0]] : [lead.interest ?? ""];
  return [...new Set(references.flatMap((reference) => workshops.get(reference.trim().toLowerCase()) ?? []))];
}

export function matchesLeadReportTags(lead: Lead, leadTags: string[], assignmentTags: string[], tagsForAssignment: string[]) {
  return (!leadTags.length || lead.tags.some(tag => leadTags.includes(tag)))
    && (!assignmentTags.length || tagsForAssignment.some(tag => assignmentTags.includes(tag)));
}

export type LeadCallRow = { lead: Lead; latest: CallFlowCallRecord; attempts: number; assignmentTags: string[] };

export function leadCallRows(
  calls: CallFlowCallRecord[],
  leads: ReadonlyMap<string, Lead>,
  assignmentTags: ReadonlyMap<string, string[]>,
) {
  const rows = new Map<string, LeadCallRow>();
  for (const call of calls) {
    const row = rows.get(call.leadId);
    if (row) {
      row.attempts++;
      continue;
    }
    const lead = leads.get(call.leadId);
    if (lead) rows.set(lead.id, { lead, latest: call, attempts: 1, assignmentTags: assignmentTags.get(lead.id) ?? [] });
  }
  return [...rows.values()];
}

const date = (value?: string) => value && Number.isFinite(Date.parse(value)) ? displayCallDate(value) : "";

export const leadCsvColumns = [
  ["Sr. No.", (_: LeadCallRow, index: number) => index + 1],
  ["Created Date", ({ lead }) => date(lead.createdAt)],
  ["Last Modified Date", ({ lead }) => date(lead.updatedAt)],
  ["Imported By", ({ lead }) => lead.activities?.find(a => a.type === "created" && /import/i.test(a.message))?.createdBy],
  ["Captured By", ({ lead }) => lead.activities?.filter(a => a.type === "created").at(-1)?.createdBy],
  ["Lead No.", ({ lead }) => lead.id],
  ["Lead Name", ({ lead }) => lead.name],
  ["Country Code", ({ lead }) => parsePhoneNumber(lead.mobile, lead.country?.length === 2 ? lead.country.toUpperCase() as CountryCode : "IN")?.countryCallingCode],
  ["Contact Number", ({ lead }) => lead.mobile],
  ["No of Attempts", ({ attempts }) => attempts],
  ["Lead Tags", ({ lead }) => lead.tags.join(", ")],
  ["Last Call - Employee", ({ latest }) => latest.salespersonName],
  ["Last Call - Call time", ({ latest }) => date(latest.startedAt)],
  ["Last Call - Call Type", ({ latest }) => latest.direction],
  ["Last Call - Call Method", () => ""],
  ["Last Call - Call Mode", () => ""],
  ["Last Call - Call Duration", ({ latest }) => latest.durationSeconds],
  ["Last Call - Ringing Time (Seconds)", () => ""],
  ["Last Call - Note", ({ latest }) => latest.note],
  ["Assign To", ({ lead }) => lead.assignedTo],
  ["Assigned Date", ({ lead }) => date(lead.activities?.find(a => a.type === "assignment")?.createdAt)],
  ["Lead Status", ({ lead }) => lead.stage],
  ["Reminder Date", ({ lead }) => date(lead.nextFollowUp)],
  ["Tag Assigned Dates", () => ""],
  ["Company Name", () => ""],
  ["Email", ({ lead }) => lead.email],
  ["City", ({ lead }) => lead.city],
  ["State", ({ lead }) => lead.state],
  ["Description", () => ""],
  ["Source", ({ lead }) => lead.source],
  ["Occupation", () => ""],
  ["No of Employee", ({ lead }) => lead.preQualification?.teamSizeOption],
  ["Business Type", () => ""],
  ["What type of business do you run?", () => ""],
  ["Approximate Annual Turnover", ({ lead }) => lead.preQualification?.turnoverOption],
  ["How serious are you about creating real change in your business and life?", () => ""],
  ["Assignment Tags", ({ assignmentTags }) => assignmentTags.join(", ")],
] satisfies Array<[string, (row: LeadCallRow, index: number) => string | number | undefined]>;

export function callingReportLeadCsv(rows: LeadCallRow[], selected: string[]) {
  const columns = leadCsvColumns.filter(([label]) => selected.includes(label));
  const escape = (value: unknown) => {
    const text = String(value ?? "");
    const safe = /^[\s]*[=+@-]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return [columns.map(([label]) => label), ...rows.map((row, index) => columns.map(([, render]) => render(row, index)))]
    .map(line => line.map(escape).join(",")).join("\r\n");
}
