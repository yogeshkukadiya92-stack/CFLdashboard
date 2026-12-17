"use client";
import { useEffect, useRef, useState } from "react";
import { TagDashboard, type TagDashboardView } from "@/components/tag-dashboard";
import { unpackTagDashboard } from "@/lib/tag-dashboard-wire";
import styles from "@/components/tag-dashboard.module.css";
const url = "/api/auth/tag";
const input = "rounded-lg border border-slate-300 p-3 text-sm w-full";
const button =
  "rounded-lg bg-emerald-700 px-4 py-3 font-bold text-white disabled:opacity-40";
export default function Portal() {
  const [view, setView] = useState<TagDashboardView>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [session, setSession] = useState<"checking" | "authenticated" | "anonymous">("checking");
  const sequence = useRef(0);
  const inFlight = useRef(false);
  const authenticated = useRef(false);
  const lastChecked = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);
  const representation = useRef("");
  async function load(method = "GET", body?: unknown, workshopId = "", fresh = false, background = false) {
    if (background && (inFlight.current || !authenticated.current || !navigator.onLine)) return;
    activeRequest.current?.abort();
    const requestId = ++sequence.current;
    inFlight.current = true;
    if (!background) setBusy(true);
    setError("");
    const controller = new AbortController();
    activeRequest.current = controller;
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const sample = new URLSearchParams(window.location.search).get("preview") === "sample";
      if (sample && method === "DELETE") {
        window.location.assign("/tag-login");
        return;
      }
      const endpoint = sample ? url + "/sample" : url;
      const query = new URLSearchParams();
      if (method === "GET") query.set("transport", "compact");
      if (workshopId) query.set("workshopId", workshopId);
      if (fresh) query.set("fresh", "1");
      const res = await fetch(endpoint + (query.size ? "?" + query : ""), {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: method === "GET" ? "no-cache" : "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });
      const payload = await res.text();
      const data = unpackTagDashboard(JSON.parse(payload)) as TagDashboardView & { error?: string };
      if (requestId !== sequence.current) return;
      if (!res.ok) {
        if (method === "GET" && res.status === 401) {
          authenticated.current = false;
          representation.current = "";
          setView(undefined);
          setSession("anonymous");
          return;
        }
        throw Error(data.error);
      }
      if (method === "POST") {
        setSession("authenticated");
        return await load("GET");
      }
      authenticated.current = method !== "DELETE";
      lastChecked.current = Date.now();
      setSession(method === "DELETE" ? "anonymous" : "authenticated");
      if (method === "DELETE") {
        representation.current = "";
        setView(undefined);
      } else if (payload !== representation.current) {
        representation.current = payload;
        setView(data);
      }
    } catch (e) {
      if (requestId !== sequence.current) return;
      setError(e instanceof Error && e.name === "AbortError"
        ? "Connection is taking too long. Please try again."
        : method === "POST" ? "Could not sign in. Check your username and password, then try again."
        : "Could not update your dashboard. Check your connection and try again.");
    } finally {
      clearTimeout(timeout);
      if (requestId === sequence.current) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    void load();
    const resume = () => {
      if (document.visibilityState === "visible" && Date.now() - lastChecked.current >= 60_000)
        void load("GET", undefined, "", false, true);
    };
    const timer = setInterval(resume, 60_000);
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      activeRequest.current?.abort();
      sequence.current++;
      inFlight.current = false;
    };
  }, []);
  const alert = error && (
    <p role="alert" className="my-3 text-rose-700">
      {error}
    </p>
  );
  if (!view && session !== "anonymous")
    return (
      <main className="grid min-h-[100dvh] place-items-center bg-slate-100 p-4">
        <section className={`${styles.loginForm} grid w-full max-w-md gap-5 rounded-2xl bg-white p-8 shadow-lg`} aria-busy={busy}>
          <strong className="text-emerald-700">Coach For Life</strong>
          <h1 className="text-2xl font-black">Opening your dashboard</h1>
          <p role="status" className="text-sm text-slate-600">{error ? "Could not reconnect. Please try again." : "Restoring your saved sign-in…"}</p>
          {!error && <div className="h-1 overflow-hidden rounded bg-emerald-100" aria-hidden="true"><div className="h-full w-1/2 animate-pulse rounded bg-emerald-600" /></div>}
          {error && <button className={button} disabled={busy} onClick={() => void load()}>Try again</button>}
        </section>
      </main>
    );
  if (!view)
    return (
      <main className="grid min-h-[100dvh] place-items-center bg-slate-100 p-4">
        <form
          className={`${styles.loginForm} grid w-full max-w-md gap-5 rounded-2xl bg-white p-8 shadow-lg`}
          onSubmit={(e) => {
            e.preventDefault();
            void load(
              "POST",
              Object.fromEntries(new FormData(e.currentTarget)),
            );
          }}
        >
          <strong className="text-emerald-700">Coach For Life</strong>
          <h1 className="text-2xl font-black">Workshop Tag Login</h1>
          <label>
            Username
            <input
              className={input}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              name="username"
              required
            />
          </label>
          <label>
            Password
            <input
              className={input}
              type="password"
              name="password"
              autoComplete="current-password"
              required
            />
          </label>
          {alert}
          <button className={button} disabled={busy}>
            {busy ? "Loading…" : "Sign in"}
          </button>
        </form>
      </main>
    );
  return <TagDashboard view={view} busy={busy} error={error} onRefresh={() => void load("GET", undefined, "", true)} onLogout={() => void load("DELETE")} />;
}
