import { salesPersonCodeFromId } from "./sales-person-code.ts";
import { internationalPhone } from "./phone-number.ts";

export type SheetPerson = { id: string; name: string; salesPersonCode?: string; mobile?: string; isActive?: boolean };

const column = /^(?:sales|salesperson|salesman|salesexecutive|assignedto|owner)(?:name|id|uniqueid|nameidmobile|nameidormobile|code|mobile|mobileno|mobilenumber|phone|phonenumber)?$/;
const normalize = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export function ownerValues(row: Record<string, unknown>) {
  return Object.entries(row)
    .filter(([key]) => column.test(normalize(key).replace(/[^a-z0-9]/g, "")))
    .map(([, value]) => normalize(value)).filter(Boolean);
}

// One lookup per file. Never resolve an ambiguous name by directory order.
export function sheetOwnerResolver<T extends SheetPerson>(people: T[]) {
  const index = new Map<string, Set<T>>();
  for (const person of people) {
    if (!person.id || !person.name?.trim() || person.isActive === false) continue;
    const name = normalize(person.name);
    for (const key of [name, name.split(" ")[0], normalize(person.id),
      normalize(person.salesPersonCode || salesPersonCodeFromId(person.id)), internationalPhone(person.mobile)]) {
      if (!key) continue;
      if (!index.has(key)) index.set(key, new Set());
      index.get(key)!.add(person);
    }
  }
  const assigned = new Map<string, string>();
  return (row: Record<string, unknown>, mobile: string, position: number): T | undefined => {
    const line = Number(row.__rowNum__ ?? position) + 1;
    const values = ownerValues(row);
    if (!values.length) return;
    let matches: T[] | undefined;
    for (const value of values) {
      const candidates = new Set([...(index.get(value) ?? []), ...(index.get(internationalPhone(value)) ?? [])]);
      if (!candidates.size) throw new Error(`Row ${line} — Sales Person not found or inactive. Check the name, ID or mobile.`);
      matches = matches ? matches.filter(person => candidates.has(person)) : [...candidates];
    }
    if (!matches || matches.length !== 1) throw new Error(`Row ${line} — Ambiguous or conflicting Sales Person. Use one unique ID or mobile.`);
    const person = matches[0];
    if (mobile && assigned.has(mobile) && assigned.get(mobile) !== person.id)
      throw new Error(`Row ${line} — Different salespeople specified for the same client mobile.`);
    if (mobile) assigned.set(mobile, person.id);
    return person;
  };
}
