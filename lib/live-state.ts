"use client";

import { readDashboardJson } from "./dashboard-read.ts";
import { cacheCrmDashboard, readCrmDashboard } from "./crm-dashboard-cache.ts";

export const LIVE_STATE_STORAGE_KEYS = {
  attendanceEntries: "cfl_attendance_entries_v1",
  attendanceSessions: "cfl_attendance_sessions_v1",
  clients: "cfl_clients_v1",
  facilitators: "cfl_facilitators_v1",
  formAnalytics: "cfl_form_analytics_v1",
  forms: "cfl_forms_v1",
  leads: "cfl_leads_v1",
  landingPages: "cfl_landing_pages_v1",
  registrationLinks: "cfl_registration_link_configs_v1",
  registrations: "cfl_registrations_v1",
  salesPeople: "cfl_sales_people_v1",
  schedules: "cfl_event_schedules_v1",
  workshopTypes: "cfl_workshop_types_v1",
  workshops: "cfl_workshop_master_records_v1"
} as const;

type ArrayStateKey = Exclude<keyof typeof LIVE_STATE_STORAGE_KEYS, "registrationLinks">;

export type LiveStatePatch = Partial<Record<ArrayStateKey, unknown[]> & {
  integrations: Record<string, unknown>;
  registrationLinks: Record<string, unknown>;
}>;

export type LiveState = LiveStatePatch & {
  dbEnabled?: boolean;
  error?: string;
};

const PUBLIC_STATE_TIMEOUT_MS = 8_000;

// Browser storage is a cache. A full or unavailable cache must never block
// server writes or leave readers using an older copy of successful updates.
const memoryStorage = new Map<string, string>();

export function writeLocalCache(key: string, value: unknown): void {
  const serialized = JSON.stringify(value);
  try {
    window.localStorage.setItem(key, serialized);
    memoryStorage.delete(key);
  } catch {
    memoryStorage.set(key, serialized);
  }
}

function readLocalCache(key: string): string | null {
  return memoryStorage.get(key) ?? window.localStorage.getItem(key);
}

export function readLocalArray<T>(key: string): T[] {
  try {
    const raw = readLocalCache(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

export function readLocalObject<T extends Record<string, unknown>>(key: string): T {
  try {
    const raw = readLocalCache(key);
    return raw ? (JSON.parse(raw) as T) : ({} as T);
  } catch {
    return {} as T;
  }
}

export function writeLiveStateToLocalStorage(patch: LiveStatePatch) {
  Object.entries(LIVE_STATE_STORAGE_KEYS).forEach(([stateKey, storageKey]) => {
    const value = patch[stateKey as keyof LiveStatePatch];
    if (value === undefined) return;
    writeLocalCache(storageKey, value);
  });
}

function hasLocalArrayData(key: string) {
  return readLocalArray<unknown>(key).length > 0;
}

function hasLocalObjectData(key: string) {
  return Object.keys(readLocalObject<Record<string, unknown>>(key)).length > 0;
}

export async function fetchLiveState(): Promise<LiveState | null> {
  try {
    return await readDashboardJson<LiveState>("/api/state");
  } catch {
    return null;
  }
}

let lastHydratedState: LiveState | null = null;

export async function hydrateLiveState(onDataChanged?: () => void): Promise<LiveState | null> {
  const before = lastHydratedState;
  const state = await fetchLiveState();
  if (!state?.dbEnabled) return state;
  if (state === lastHydratedState) {
    if (state !== before) onDataChanged?.();
    return state;
  }

  const localPatch: LiveStatePatch = {};
  const repairPatch: LiveStatePatch = {};
  (Object.keys(LIVE_STATE_STORAGE_KEYS) as Array<keyof typeof LIVE_STATE_STORAGE_KEYS>).forEach((key) => {
    const storageKey = LIVE_STATE_STORAGE_KEYS[key];
    const value = state[key];
    if (Array.isArray(value)) {
      if (key === "salesPeople" || key === "attendanceEntries" || value.length > 0 || !hasLocalArrayData(storageKey)) {
        Object.assign(localPatch, { [key]: value });
      } else {
        Object.assign(repairPatch, { [key]: readLocalArray(storageKey) });
      }
      return;
    }
    if (key === "registrationLinks" && value && typeof value === "object") {
      const remoteHasData = Object.keys(value).length > 0;
      if (remoteHasData || !hasLocalObjectData(storageKey)) {
        Object.assign(localPatch, { [key]: value });
      } else {
        Object.assign(repairPatch, { [key]: readLocalObject(storageKey) });
      }
    }
  });
  writeLiveStateToLocalStorage(localPatch);
  lastHydratedState = state;

  if (Object.keys(repairPatch).length > 0) {
    void saveLiveState(repairPatch);
  }

  onDataChanged?.();
  return state;
}

export type LiveStateSaveResult = { ok: true } | { ok: false; error: string };

export async function saveLiveStateResult(patch: LiveStatePatch): Promise<LiveStateSaveResult> {
  lastHydratedState = null;
  writeLiveStateToLocalStorage(patch);
  try {
    const response = await fetch("/api/state", {
      body: JSON.stringify(patch),
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      method: "POST"
    });
    const result = await response.json().catch(() => null);
    if (response.ok && result?.ok === true) {
      const cached = readCrmDashboard();
      if (cached && patch.leads) {
        const updates = new Map(patch.leads.map((lead) => [String((lead as { id: string }).id), lead]));
        cacheCrmDashboard({ ...cached, leads: (cached.leads ?? []).filter((lead) => updates.has(String((lead as { id: string }).id))).map((lead) => updates.get(String((lead as { id: string }).id))!) });
      }
      return { ok: true };
    }
    if (response.status === 401 || response.redirected) return { ok: false, error: "Your login session has expired. Sign in again, then retry saving." };
    if (response.status === 403) return { ok: false, error: "Your account does not have permission to save these changes." };
    if (response.status === 413) return { ok: false, error: "The form data is too large. Reduce uploaded image sizes and retry." };
    if (result?.dbEnabled === false) return { ok: false, error: "Server storage is unavailable. Please contact your administrator." };
    return { ok: false, error: `The server could not save your changes${response.ok ? "" : ` (HTTP ${response.status})`}. Please retry.` };
  } catch {
    return { ok: false, error: "Could not reach the server. Check your connection and retry." };
  }
}

export async function saveLiveState(patch: LiveStatePatch) {
  return (await saveLiveStateResult(patch)).ok;
}

export async function hydratePublicRegistrationState(slug = "", workshopId = ""): Promise<LiveState | null> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), PUBLIC_STATE_TIMEOUT_MS);
  try {
    const query = slug ? `?${new URLSearchParams({ slug, wid: workshopId })}` : "";
    const response = await fetch(`/api/public-registration-state${query}`, {
      cache: "no-store",
      signal: controller.signal
    });
    if (!response.ok) return null;
    const state = (await response.json()) as LiveState;
    if (!state.dbEnabled) return state;
    // A scoped result is read directly by the form. It must never truncate
    // admin caches or trigger the legacy repair/write path.
    if (slug) return state;

    const patch: LiveStatePatch = {};
    const repairPatch: LiveStatePatch = {};
    if (Array.isArray(state.forms)) {
      if (state.forms.length > 0 || !hasLocalArrayData(LIVE_STATE_STORAGE_KEYS.forms)) {
        patch.forms = state.forms;
      } else {
        repairPatch.forms = readLocalArray(LIVE_STATE_STORAGE_KEYS.forms);
      }
    }
    if (Array.isArray(state.workshops)) {
      if (state.workshops.length > 0 || !hasLocalArrayData(LIVE_STATE_STORAGE_KEYS.workshops)) {
        patch.workshops = state.workshops;
      } else {
        repairPatch.workshops = readLocalArray(LIVE_STATE_STORAGE_KEYS.workshops);
      }
    }
    if (Array.isArray(state.landingPages)) {
      if (state.landingPages.length > 0 || !hasLocalArrayData(LIVE_STATE_STORAGE_KEYS.landingPages)) {
        patch.landingPages = state.landingPages;
      } else {
        repairPatch.landingPages = readLocalArray(LIVE_STATE_STORAGE_KEYS.landingPages);
      }
    }
    if (state.registrationLinks && typeof state.registrationLinks === "object") {
      if (Object.keys(state.registrationLinks).length > 0 || !hasLocalObjectData(LIVE_STATE_STORAGE_KEYS.registrationLinks)) {
        patch.registrationLinks = state.registrationLinks;
      } else {
        repairPatch.registrationLinks = readLocalObject(LIVE_STATE_STORAGE_KEYS.registrationLinks);
      }
    }
    writeLiveStateToLocalStorage(patch);
    if (Object.keys(repairPatch).length > 0) {
      void saveLiveState(repairPatch);
    }

    return state;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function savePublicRegistration(registration: unknown, _registrations: unknown[]) {
  // Serialize once: every retry carries the same registration identity.
  const body = JSON.stringify({ registration });
  for (let attempt = 0; attempt < 3; attempt += 1) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch("/api/public-registration-state", {
      body,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      method: "POST",
      signal: controller.signal
    });
    const result = await response.json().catch(() => ({})) as Record<string, unknown>;
    if ([408, 429, 500, 502, 503, 504].includes(response.status) && attempt < 2) {
      await new Promise((resolve) => window.setTimeout(resolve, 1000 * (attempt + 1) + Math.random() * 500));
      continue;
    }
    if (!response.ok) return { ...result, ok: false, status: response.status };
    return { ...result, ok: true, status: response.status };
  } catch {
    if (attempt === 2) return false;
    await new Promise((resolve) => window.setTimeout(resolve, 1000 * (attempt + 1) + Math.random() * 500));
  } finally {
    window.clearTimeout(timeout);
  }
  }
  return false;
}

// A scoped, read-only fetch avoids the legacy full-state hydration/repair path.
export async function fetchLeadManagementState(signal?: AbortSignal): Promise<LiveState> {
  const state = await readDashboardJson<LiveState>("/api/state?scope=lead-management&section=list", signal ?? AbortSignal.timeout(20_000));
  if (!state.dbEnabled || state.error || !Array.isArray(state.leads)) {
    throw new Error("Lead data is unavailable. Please retry.");
  }
  return state;
}

export async function fetchLeadActionData(section: "clients" | "workshops"): Promise<LiveState> {
  const data = await readDashboardJson<LiveState>(`/api/state?scope=lead-management&section=${section}`, AbortSignal.timeout(20_000));
  if (!data.dbEnabled || !Array.isArray(data[section]) || (section === "workshops" && !Array.isArray(data.attendanceSessions))) {
    throw new Error("Lead details are unavailable. Please retry.");
  }
  return data;
}
