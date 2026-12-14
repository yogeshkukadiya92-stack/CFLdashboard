export type LeadAssignmentStrategy = "fixed" | "least-active" | "round-robin" | "unassigned";

export type WorkshopLeadAssignmentRule = {
  id: string;
  enabled?: boolean;
  priority?: number;
  city?: string;
  state?: string;
  pincode?: string;
  source?: string;
  workshopId?: string;
  startDate?: string;
  endDate?: string;
  salesPersonId?: string;
  salesPersonIds?: string[];
  strategy?: LeadAssignmentStrategy;
  maxActiveLeads?: number;
};

export type RegistrationForAssignment = {
  answers?: Record<string, unknown>;
  id?: unknown;
  city?: unknown;
  state?: unknown;
  pincode?: unknown;
  postalCode?: unknown;
  source?: unknown;
  workshopId?: unknown;
  workshopTitle?: unknown;
  createdAt?: unknown;
};

export type SalesPersonForAssignment = {
  id?: unknown;
  name?: unknown;
  isActive?: unknown;
  acceptingLeads?: unknown;
  assignmentAvailabilityUpdatedAt?: unknown;
  activeLeadCount?: unknown;
  maxActiveLeads?: unknown;
};

export type LeadForAssignment = {
  interest?: unknown;
  sourceDetails?: unknown;
  assignedSalesPersonId?: unknown;
  assignedTo?: unknown;
  stage?: unknown;
};

export type LeadAssignmentDecision = {
  salesPersonId: string;
  salesPersonName: string;
  ruleId?: string;
  strategy: LeadAssignmentStrategy;
  reason: string;
  activeLeadCount: number;
};

function normalize(value: unknown) {
  return String(value ?? "").trim().toLocaleLowerCase("en-IN");
}

function normalizePincode(value: unknown) {
  return String(value ?? "").replace(/\D/g, "").slice(-6);
}

function registrationDay(value: unknown) {
  const date = new Date(String(value ?? ""));
  return Number.isNaN(date.getTime()) ? new Date().toISOString().slice(0, 10) : date.toISOString().slice(0, 10);
}

function stableNumber(value: unknown) {
  const source = String(value ?? "");
  let hash = 0;
  for (let index = 0; index < source.length; index += 1) hash = (hash * 31 + source.charCodeAt(index)) >>> 0;
  return hash;
}

function activeLeadCounts(leads: LeadForAssignment[], salesPeople: SalesPersonForAssignment[]) {
  const names = new Map(salesPeople.map((person) => [normalize(person.name), String(person.id ?? "")]));
  const counts = new Map<string, number>(salesPeople.map((person) => [String(person.id ?? ""), Math.max(0, Number(person.activeLeadCount ?? 0) || 0)]));
  for (const lead of leads) {
    if (["won", "lost"].includes(normalize(lead.stage))) continue;
    const id = String(lead.assignedSalesPersonId ?? "") || names.get(normalize(lead.assignedTo)) || "";
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

function answerValue(registration: RegistrationForAssignment, names: string[]) {
  const entry = Object.entries(registration.answers ?? {}).find(([key]) => names.includes(normalize(key).replace(/[^a-z]/g, "")));
  return entry?.[1];
}

function ruleMatches(registration: RegistrationForAssignment, rule: WorkshopLeadAssignmentRule) {
  if (rule.enabled === false) return false;
  const day = registrationDay(registration.createdAt);
  if (rule.city && normalize(rule.city) !== normalize(registration.city)) return false;
  if (rule.state && normalize(rule.state) !== normalize(registration.state || answerValue(registration, ["state"]))) return false;
  if (rule.pincode && normalizePincode(rule.pincode) !== normalizePincode(registration.pincode || registration.postalCode || answerValue(registration, ["pincode", "postalcode", "zipcode"]))) return false;
  if (rule.source && normalize(rule.source) !== normalize(registration.source)) return false;
  if (rule.workshopId && ![registration.workshopId, registration.workshopTitle].some((value) => normalize(value) === normalize(rule.workshopId))) return false;
  if (rule.startDate && day < rule.startDate) return false;
  if (rule.endDate && day > rule.endDate) return false;
  return true;
}

function eligiblePeople(salesPeople: SalesPersonForAssignment[], counts: Map<string, number>, maxActiveLeads?: number) {
  return salesPeople.filter((person) => {
    const id = String(person.id ?? "");
    if (!id || !String(person.name ?? "").trim() || person.isActive === false || person.acceptingLeads === false) return false;
    const limit = Number(maxActiveLeads ?? person.maxActiveLeads ?? 0);
    return !Number.isFinite(limit) || limit <= 0 || (counts.get(id) ?? 0) < limit;
  });
}

function chooseByStrategy(
  strategy: LeadAssignmentStrategy,
  registration: RegistrationForAssignment,
  people: SalesPersonForAssignment[],
  counts: Map<string, number>
) {
  if (!people.length || strategy === "unassigned") return undefined;
  if (strategy === "least-active") {
    return [...people].sort((left, right) => {
      const load = (counts.get(String(left.id ?? "")) ?? 0) - (counts.get(String(right.id ?? "")) ?? 0);
      return load || normalize(left.name).localeCompare(normalize(right.name));
    })[0];
  }
  const ordered = [...people].sort((left, right) => String(left.id ?? "").localeCompare(String(right.id ?? "")));
  return ordered[stableNumber(registration.id ?? `${registrationDay(registration.createdAt)}:${registration.city}`) % ordered.length];
}

// Use the number of previous turns, never the gap between individual workloads.
// Include closed leads so closing a deal does not move the rotation backwards.
function nextWorkshopOwner(title: string, people: SalesPersonForAssignment[], leads: LeadForAssignment[]) {
  if (people.length < 2) return people[0];
  const team = [...people].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const ids = new Set(team.map(person => String(person.id)));
  const names = new Set(team.map(person => normalize(person.name)));
  let turns = 0;
  for (const lead of leads) {
    if (lead.assignedSalesPersonId ? !ids.has(String(lead.assignedSalesPersonId)) : !names.has(normalize(lead.assignedTo))) continue;
    if (normalize(lead.interest) === title || (Array.isArray(lead.sourceDetails) && lead.sourceDetails.some(detail => {
      const source = normalize(detail);
      return source === title || source.endsWith(`: ${title}`);
    }))) turns++;
  }
  return team[turns % team.length];
}

export function resolveSmartLeadAssignment(
  registration: RegistrationForAssignment,
  rules: WorkshopLeadAssignmentRule[] | undefined,
  salesPeople: SalesPersonForAssignment[] = [],
  leads: LeadForAssignment[] = [],
  defaultSalesPersonId?: unknown,
  fallbackStrategy: LeadAssignmentStrategy = "least-active"
): LeadAssignmentDecision {
  const counts = activeLeadCounts(leads, salesPeople);
  const workshopTitle = normalize(registration.workshopTitle);
  const orderedRules = (Array.isArray(rules) ? rules : [])
    .map((rule, index) => ({ rule, index }))
    .sort((left, right) => (left.rule.priority ?? left.index) - (right.rule.priority ?? right.index));

  for (const { rule } of orderedRules) {
    if (!ruleMatches(registration, rule)) continue;
    const eligible = eligiblePeople(salesPeople, counts, rule.maxActiveLeads);
    const strategy = rule.strategy ?? (rule.salesPersonId ? "fixed" : "least-active");
    const pool = rule.salesPersonIds;
    const members = pool?.length ? eligible.filter(person => pool.includes(String(person.id))) : [];
    const rotate = Boolean(workshopTitle && pool?.length && (!rule.strategy || rule.strategy === "round-robin"));
    const selected = pool?.length
      ? rotate ? nextWorkshopOwner(workshopTitle, members, leads) : chooseByStrategy("least-active", registration, members, counts)
      : rule.salesPersonId
      ? eligible.find((person) => String(person.id ?? "") === rule.salesPersonId)
      : chooseByStrategy(strategy, registration, eligible, counts);
    if (selected) {
      const id = String(selected.id ?? "");
      return {
        salesPersonId: id,
        salesPersonName: String(selected.name ?? ""),
        ruleId: rule.id,
        strategy: rotate ? "round-robin" : pool?.length ? "least-active" : strategy,
        reason: `Matched priority rule ${rule.id}`,
        activeLeadCount: counts.get(id) ?? 0
      };
    }
  }

  const defaultIds = Array.isArray(defaultSalesPersonId) ? defaultSalesPersonId.map(String) : [String(defaultSalesPersonId ?? "")];
  const available = eligiblePeople(salesPeople, counts);
  const members = available.filter(person => defaultIds.includes(String(person.id)));
  const rotate = Boolean(workshopTitle && defaultIds.length > 1);
  const defaultPerson = rotate ? nextWorkshopOwner(workshopTitle, members, leads)
    : chooseByStrategy("least-active", registration, members, counts);
  const rotateFallback = workshopTitle && fallbackStrategy === "round-robin";
  const selected = defaultPerson ?? (rotateFallback ? nextWorkshopOwner(workshopTitle, available, leads)
    : chooseByStrategy(fallbackStrategy, registration, available, counts));
  if (!selected) return { salesPersonId: "", salesPersonName: "", strategy: "unassigned", reason: "No available sales person matched", activeLeadCount: 0 };
  const defaultStrategy = rotate ? "round-robin" : defaultIds.length > 1 ? "least-active" : "fixed";
  const defaultReason = rotate ? "Balanced selected team within this workshop" : "Used default sales person";
  const id = String(selected.id ?? "");
  return {
    salesPersonId: id,
    salesPersonName: String(selected.name ?? ""),
    strategy: defaultPerson ? defaultStrategy : fallbackStrategy,
    reason: defaultPerson ? defaultReason : `Used ${fallbackStrategy} fallback`,
    activeLeadCount: counts.get(id) ?? 0
  };
}

export function resolveWorkshopSalesPersonId(
  registration: RegistrationForAssignment,
  rules: WorkshopLeadAssignmentRule[] | undefined,
  defaultSalesPersonId?: unknown,
  salesPeople: SalesPersonForAssignment[] = [],
  leads: LeadForAssignment[] = [],
  fallbackStrategy: LeadAssignmentStrategy = "unassigned"
) {
  if (!salesPeople.length) {
    const matched = (Array.isArray(rules) ? rules : []).find((rule) => (rule.salesPersonIds?.length || rule.salesPersonId) && ruleMatches(registration, rule));
    const ids = matched?.salesPersonIds?.length ? matched.salesPersonIds : matched?.salesPersonId ? [matched.salesPersonId] : Array.isArray(defaultSalesPersonId) ? defaultSalesPersonId.map(String) : [String(defaultSalesPersonId ?? "")];
    return ids[stableNumber(registration.id) % ids.length] || "";
  }
  return resolveSmartLeadAssignment(registration, rules, salesPeople, leads, defaultSalesPersonId, fallbackStrategy).salesPersonId;
}
