// One key for team signup, dashboard profiles and mobile login. Never treat
// arbitrary international numbers (or digits in an email) as an Indian mobile.
export function callFlowMobile(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 25) return null;
  const compact = value.trim().replace(/[ ()-]/g, "");
  return /^(?:\+?91|0)?[6-9]\d{9}$/.test(compact) ? compact.slice(-10) : null;
}
