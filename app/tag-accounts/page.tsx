"use client";
import { AdminPlatformShell } from "@/components/admin-platform-shell";
import { useEffect, useState } from "react";

export default function Accounts() {
  const [data, setData] = useState<{
    tags: string[];
    users: { username: string; tag: string }[];
  }>({ tags: [], users: [] });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  async function request(method: string, body?: unknown) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/tag-accounts", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const value = await res.json();
      if (!res.ok) throw Error(value.error);
      setData(value);
      setMessage(
        method === "GET"
          ? ""
          : method === "POST"
            ? "Login created."
            : "Access revoked.",
      );
      return true;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void request("GET");
  }, []);
  const field =
    "rounded-lg border border-slate-300 p-3 w-full mt-2 font-normal";
  return (
    <AdminPlatformShell
      activeLabel="Workshop Tag Logins"
      title="Workshop Tag Logins"
      description="Give each viewer read-only access to one workshop tag."
    >
      <section className="rounded-xl bg-white p-5 shadow-sm">
        <a className="font-bold text-emerald-700 underline" href="/tag-login">
          Open Workshop Tag Login
        </a>
        <p className="mt-2 text-sm text-slate-600">
          Share this link with the viewer. Signing in there signs you out of the
          admin dashboard in this browser. Access follows the tag, including
          future workshops.
        </p>
        <form
          className="my-6 grid items-end gap-4 text-sm font-bold md:grid-cols-2 xl:grid-cols-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            if (await request("POST", Object.fromEntries(new FormData(form))))
              form.reset();
          }}
        >
          <label>
            Username
            <input
              className={field}
              name="username"
              required
              autoComplete="off"
              minLength={3}
              maxLength={100}
            />
          </label>
          <label>
            Password
            <input
              className={field}
              type="password"
              name="password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              placeholder="At least 12 characters"
            />
          </label>
          <label>
            Workshop tag
            <select className={field} name="tag" required defaultValue="">
              <option value="">Choose tag</option>
              {data.tags.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <button
            disabled={busy || !data.tags.length}
            className="rounded-lg bg-emerald-700 p-3 text-white disabled:opacity-50"
          >
            Create login
          </button>
        </form>
        <p role="status">
          {busy
            ? "Loading…"
            : message ||
              (!data.tags.length ? "Add a tag in Workshop Master first." : "")}
        </p>
        <h2 className="my-4 font-bold">Active logins ({data.users.length})</h2>
        {data.users.map((u) => (
          <div
            key={u.username}
            className="grid grid-cols-3 gap-3 border-t py-4 break-all"
          >
            <strong>{u.username}</strong>
            <span>{u.tag}</span>
            <button
              disabled={busy}
              className="text-right font-bold text-rose-700"
              onClick={() => {
                if (
                  confirm(
                    "Revoke access and delete login for " + u.username + "?",
                  )
                )
                  void request("DELETE", { username: u.username });
              }}
            >
              Revoke access
            </button>
          </div>
        ))}
      </section>
    </AdminPlatformShell>
  );
}
