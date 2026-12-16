"use client";
import { useEffect, useState } from "react";
type Row = Record<string, string | number | null>;
type View = { tag: string; username: string; tables: Record<string, Row[]> };
const url = "/api/auth/tag";
const input = "rounded-lg border border-slate-300 p-3 text-sm w-full";
const button =
  "rounded-lg bg-emerald-700 px-4 py-3 font-bold text-white disabled:opacity-40";
export default function Portal() {
  const [view, setView] = useState<View>();
  const [tab, setTab] = useState("Workshops");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  async function load(method = "GET", body?: unknown) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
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
      setPage(0);
      setSearch("");
      if (method === "DELETE") setTab("Workshops");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const rows = (view?.tables[tab] ?? []).filter((row) =>
    Object.values(row)
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const keys = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
  const alert = error && (
    <p role="alert" className="my-3 text-rose-700">
      {error}
    </p>
  );
  if (!view)
    return (
      <main className="grid min-h-screen place-items-center bg-slate-100 p-4">
        <form
          className="grid w-full max-w-md gap-5 rounded-2xl bg-white p-8 shadow-lg"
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
  return (
    <main className="min-h-screen bg-slate-100 p-4 text-slate-900 md:p-8">
      <header className="flex flex-wrap items-center gap-4">
        <div className="mr-auto">
          <strong className="text-sm text-emerald-700">
            Coach For Life · Read only
          </strong>
          <h1 className="text-3xl font-black">{view.tag}</h1>
        </div>
        {view.username}
        <button disabled={busy} onClick={() => void load()}>
          {busy ? "Loading…" : "Refresh"}
        </button>
        <button
          className={button}
          disabled={busy}
          onClick={() => void load("DELETE")}
        >
          Log out
        </button>
      </header>
      {alert}
      <nav className="my-6 flex flex-wrap gap-2">
        {Object.entries(view.tables).map(([name, list]) => (
          <button
            key={name}
            aria-pressed={tab === name}
            className={
              name === tab
                ? button
                : "rounded-lg bg-white px-4 py-3 font-semibold"
            }
            onClick={() => {
              setTab(name);
              setPage(0);
              setSearch("");
            }}
          >
            {name} · {list.length}
          </button>
        ))}
      </nav>
      <section className="rounded-xl bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">
            {tab} ({rows.length})
          </h2>
          <input
            type="search"
            className={input + " max-w-sm"}
            placeholder={"Search " + tab.toLowerCase()}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </div>
        {rows.length ? (
          <div className="overflow-auto">
            <table className="w-full whitespace-nowrap text-left text-sm">
              <thead className="bg-slate-100 text-slate-600">
                <tr>
                  {keys.map((k) => (
                    <th className="p-3" key={k}>
                      {k}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(page * 50, page * 50 + 50).map((row, i) => (
                  <tr className="border-b" key={i}>
                    {keys.map((k) => (
                      <td className="p-3" key={k}>
                        {row[k] || row[k] === 0 ? row[k] : "—"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No matching records.</p>
        )}
        {rows.length > 50 && (
          <div className="mt-4 flex items-center justify-end gap-4">
            <button
              className={button}
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </button>
            {page + 1} / {Math.ceil(rows.length / 50)}
            <button
              className={button}
              disabled={(page + 1) * 50 >= rows.length}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
