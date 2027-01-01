import {
  extractWorkshopTags,
  type WorkshopTagRecord,
} from "./workshop-tags.ts";
import type { Lead, RegistrationEntry } from "./types";
import type { CallFlowCallRecord } from "./callflow-connector";

type Seller = WorkshopTagRecord & { id: string };
const fallback = new Map([
  ["Akshata Sonwane", "LP"],
  ["Prakash Gharge", "BJS"],
  ["Nitish Chaurasiya", "BJS"],
  ["Diksha Tripathi", "BJS"],
  ["Yogesh V Patel", "BJS"],
  ["Sonu Kumar Sah", "BJS"],
  ["Nandita Nihale", "BJS"],
]);
export function summarize(
  state: {
    sales_people: Seller[];
    workshops: WorkshopTagRecord[];
    leads: Lead[];
  },
  calls: CallFlowCallRecord[],
  registrations: RegistrationEntry[],
  start: number,
  end: number,
) {
  const within = (value?: string) => {
    if (!value) return false;
    const t = Date.parse(
      value.length === 10 ? value + "T00:00:00+05:30" : value,
    );
    return t >= start && t < end;
  };
  const tags = new Set(state.workshops.flatMap(extractWorkshopTags));
  const people = state.sales_people.flatMap((person) => {
    const name = person.name.trim();
    const assigned = extractWorkshopTags(person);
    const defaultTag = fallback.get(name);
    if (!assigned.length && defaultTag) assigned.push(defaultTag);
    assigned.forEach((tag) => tags.add(tag));
    if (
      !person.id ||
      /^(Play Review|Signup (QA|Verification|test demo))/i.test(name)
    )
      return [];
    return [
      {
        id: person.id,
        name,
        tags: assigned,
        newLeads: 0,
        pendingLeads: 0,
        contactedLeads: 0,
        hotLeads: 0,
        followUpsDone: 0,
        followUpsDue: 0,
        overdueFollowUps: 0,
        talkSeconds: 0,
        conversions: 0,
        receivedPaise: 0,
        pendingPaise: 0,
        unpricedWins: 0,
      },
    ];
  });
  const byId = new Map(people.map((p) => [p.id, p]));
  const reached = new Set<string>(),
    seen = new Set<string>();
  for (const c of calls) {
    const p = byId.get(c.salespersonId);
    const key = c.eventUuid || c.id;
    if (!p || !within(c.startedAt) || !key || seen.has(key)) continue;
    seen.add(key);
    p.talkSeconds += Math.max(0, Math.round(Number(c.durationSeconds) || 0));
    if (c.connected && c.leadId) reached.add(JSON.stringify([p.id, c.leadId]));
  }
  const owners = new Map<string, string>();
  for (const lead of state.leads) {
    const p = byId.get(lead.assignedSalesPersonId || "");
    if (!p || lead.blocked) continue;
    owners.set(lead.id, p.id);
    const fresh = within(lead.createdAt);
    const activity = lead.activities ?? [];
    const contacted =
      reached.has(JSON.stringify([p.id, lead.id])) ||
      activity.some(
        (a) =>
          a.type === "stage" &&
          /\bto contacted\b/i.test(a.message) &&
          within(a.createdAt),
      );
    if (fresh) p.newLeads++;
    if (fresh && lead.stage === "New Leads" && !contacted) p.pendingLeads++;
    if (contacted) p.contactedLeads++;
    if ((fresh || contacted) && lead.priority === "Hot") p.hotLeads++;
    if (
      activity.some(
        (a) =>
          within(a.createdAt) &&
          (a.type === "conversion" ||
            (a.type === "stage" && /\bwon\b/i.test(a.message))),
      )
    )
      p.conversions++;
    for (const f of lead.followUps ?? []) {
      if (!within(f.dueAt)) continue;
      p.followUpsDue++;
      if (f.completed && (!f.completedAt || Date.parse(f.completedAt) < end))
        p.followUpsDone++;
      else if (Date.parse(f.dueAt) < Math.min(Date.now(), end))
        p.overdueFollowUps++;
    }
  }
  for (const r of registrations) {
    const p = byId.get(
      r.crmSalesPersonId ||
        r.assignedSalesPersonId ||
        owners.get(r.crmLeadId ?? "") ||
        "",
    );
    if (!p || !(Date.parse(r.createdAt) < end)) continue;
    if (within(r.createdAt))
      p.receivedPaise += Math.round(Number(r.amountPaid || 0) * 100);
    p.pendingPaise += Math.round(Number(r.amountDue || 0) * 100);
  }
  return { tags: [...tags].sort(), people };
}
