import { normalizeAgeField } from "./builder-field-normalization.ts";
import countries from "./generated/countries.json" with { type: "json" };
import states from "./generated/states.json" with { type: "json" };
import type { BuilderField } from "./types";

export const PHONE_COUNTRIES = countries;

export const COUNTRY_OPTIONS = countries.map(country => country.name);

export function countryCode(country: string) {
  return countries.find(item => item.name === country)?.isoCode;
}

export function statesForCountry(country: string) {
  return (states as Record<string, string[]>)[country] ?? [];
}

export const locationRoles = ["country", "state", "city"] as const;

/** Keep saved field IDs so existing responses and form rules remain associated. */
export function ensureLocationFields(fields: BuilderField[], add: readonly typeof locationRoles[number][] = []): BuilderField[] {
  fields = fields.map(normalizeAgeField);
  const roles = locationRoles.filter(role => add.includes(role) || fields.some(field => field.role === role));
  const location = roles.map(role => {
    const existing = fields.find(field => field.role === role);
    let id = `location-${role}`;
    while (!existing && fields.some(field => field.id === id)) id += "-field";
    return { ...existing, id: existing?.id ?? id, type: role === "country" || (roles.includes("country") && (role === "state" || roles.includes("state")))
        ? "dropdown" as const : "short_text" as const,
      label: existing?.label ?? role[0].toUpperCase() + role.slice(1), role,
      required: existing?.required ?? (role === "country"), allowOther: role !== "country",
      options: role === "country" ? [...COUNTRY_OPTIONS] : undefined };
  });
  const first = fields.findIndex(field => roles.some(role => role === field.role));
  const rest = fields.filter(field => !roles.some(role => role === field.role));
  rest.splice(first < 0 ? rest.length : first, 0, ...location);
  return rest;
}
