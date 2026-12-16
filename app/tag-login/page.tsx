"use client";
import { useEffect, useState } from "react";
import { TagDashboard, type TagDashboardView } from "@/components/tag-dashboard";
import styles from "@/components/tag-dashboard.module.css";
const url = "/api/auth/tag";
const input = "rounded-lg border border-slate-300 p-3 text-sm w-full";
const button =
  "rounded-lg bg-emerald-700 px-4 py-3 font-bold text-white disabled:opacity-40";
export default function Portal() {
  const [view, setView] = useState<TagDashboardView>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  async function load(method = "GET", body?: unknown, workshopId = "", fresh = false) {
    setBusy(true);
    setError("");
    try {
      const sample = new URLSearchParams(window.location.search).get("preview") === "sample";
      if (sample && method === "DELETE") {
        window.location.assign("/tag-login");
        return;
      }
      const endpoint = sample ? url + "/sample" : url;
      const query = new URLSearchParams();
      if (workshopId) query.set("workshopId", workshopId);
      if (fresh) query.set("fresh", "1");
      const res = await fetch(endpoint + (query.size ? "?" + query : ""), {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: method === "GET" ? "no-cache" : "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        if (method === "GET" && res.status === 401) {
          setView(undefined);
          return;
        }
        throw Error(data.error);
      }
      if (method === "POST") return await load("GET");
      setView(method === "DELETE" ? undefined : data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => clearInterval(timer);
  }, []);
  const alert = error && (
    <p role="alert" className="my-3 text-rose-700">
      {error}
    </p>
  );
  if (!view)
    return (
      <main className="grid min-h-screen place-items-center bg-slate-100 p-4">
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
