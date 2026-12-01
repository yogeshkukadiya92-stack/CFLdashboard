// Only reuse a response after the server authorizes the read and confirms its version.
const snapshots = new Map<string, { etag: string; data: unknown }>();
let activeSession = "";

function currentSession() {
  return typeof document === "undefined" ? "" : document.cookie.split("; ").find(cookie => cookie.startsWith("cfl_crm_cache_session=")) || "";
}

export async function readDashboardJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const session = currentSession();
  if (session !== activeSession) {
    snapshots.clear();
    activeSession = session;
  }
  const cached = session ? snapshots.get(url) : undefined;
  const response = await fetch(url, {
    cache: "no-store", signal,
    headers: cached ? { "If-None-Match": cached.etag } : undefined
  });
  if (currentSession() !== session) throw new Error("Dashboard session changed.");
  if (response.status === 304 && cached) return cached.data as T;
  if (!response.ok) throw new Error("Could not load dashboard data.");
  const data: T = await response.json();
  if (currentSession() !== session) throw new Error("Dashboard session changed.");
  const etag = response.headers.get("etag");
  if (etag && session) snapshots.set(url, { etag, data });
  else snapshots.delete(url);
  return data;
}
