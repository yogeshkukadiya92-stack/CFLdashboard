"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Users,
  Building2,
  ChartNoAxesColumn,
  FileText,
  UserRound,
  LogOut,
  RefreshCw,
  Plus,
  Search,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Brand, AccessForm, CopyButton } from "./forms";
import { request, roleName, stamp, type User, type Data, type Panel } from "./model";
import s from "./access.module.css";

const sections = {
  users: {
    title: "Users",
    icon: Users,
    sub: "Manage team logins and review access requests.",
    action: "createUser",
    add: "Create login",
  },
  companies: {
    title: "Companies",
    icon: Building2,
    sub: "Each team has its own users, leads and call history.",
    action: "createCompany",
    add: "Create company",
  },
  dashboards: {
    title: "Dashboards",
    icon: ChartNoAxesColumn,
    sub: "Connect a company once. Its team can keep using the same CallFlow app.",
    action: "connectDashboard",
    add: "Connect dashboard",
  },
  activity: {
    title: "Activity log",
    icon: FileText,
    sub: "The latest 100 owner actions and dashboard previews, in India time.",
    action: null,
    add: null,
  },
} as const;
type Section = keyof typeof sections;
const tabs = ["all", "pending", "active", "suspended", "rejected"] as const;
const activity: Record<string, string> = {
  "team.createCompany": "Company created",
  "team.createUser": "Login created",
  "team.approve": "Access approved",
  "team.reject": "Request rejected",
  "team.suspend": "Access suspended",
  "team.activate": "Access restored",
  "dashboard.connect": "Dashboard connected",
  "dashboard.disconnect": "Dashboard disconnected",
  "dashboard.preview": "Report previewed",
};
function Empty({ children }: { children: ReactNode }) {
  return <div className={s.empty}>{children}</div>;
}
function Status({ value }: { value: string }) {
  return (
    <span data-status={value} className={s.badge}>
      {value}
    </span>
  );
}
function Table({ columns, children }: { columns: string[]; children: ReactNode }) {
  return (
    <table className={s.table}>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c}>{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}
function Directory({ data, open }: { data: Data; open: (p: Panel) => void }) {
  const [tab, setTab] = useState<(typeof tabs)[number]>("all"),
    [q, setQ] = useState(""),
    [company, setCompany] = useState(""),
    [role, setRole] = useState(""),
    [page, setPage] = useState(0);
  const list = data.users.filter(
    (u) =>
      (!role || (u.companyId && u.role === role)) &&
      (!company || u.companyId === company) &&
      [u.name, u.phone, u.email].some((v) => v.toLowerCase().includes(q.trim().toLowerCase())),
  );
  const shown = list
    .filter((u) => tab === "all" || u.status === tab)
    .sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"));
  const size = 12,
    at = Math.min(page, Math.max(0, Math.ceil(shown.length / size) - 1)),
    slice = shown.slice(at * size, (at + 1) * size);
  const initials = (u: User) =>
    u.name
      .split(/\s+/)
      .map((n) => n[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();
  return (
    <>
      <div className={s.tabs} aria-label="Filter by access">
        {tabs.map((t) => (
          <button
            key={t}
            onClick={() => {
              setTab(t);
              setPage(0);
            }}
            aria-pressed={tab === t}
          >
            {t === "all" ? "All users" : t[0].toUpperCase() + t.slice(1)}
            <span data-status={t}>
              {t === "all" ? list.length : list.filter((u) => u.status === t).length}
            </span>
          </button>
        ))}
      </div>
      <div className={s.filters}>
        <label>
          <Search size={19} />
          <input
            aria-label="Search by name or mobile"
            placeholder="Search by name or mobile"
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <select
          aria-label="Filter by company"
          value={company}
          onChange={(e) => {
            setCompany(e.target.value);
            setPage(0);
          }}
        >
          <option value="">All companies</option>
          {data.companies.map((c) => (
            <option value={c.id} key={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by role"
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
            setPage(0);
          }}
        >
          <option value="">All roles</option>
          <option value="salesperson">Salesperson</option>
          <option value="company_manager">Company manager</option>
        </select>
      </div>
      {slice.length ? (
        <Table columns={["User", "Company", "Role", "Status", "Action"]}>
          {slice.map((u) => (
            <tr key={u.id}>
              <td>
                <div className={s.person}>
                  <span>{initials(u)}</span>
                  <div>
                    <b>{u.name}</b>
                    <small>
                      {u.phone
                        ? "+91 " + u.phone.slice(-10, -5) + " " + u.phone.slice(-5, -3) + "***"
                        : u.email}
                    </small>
                  </div>
                </div>
              </td>
              <td data-label="Company">{u.companyName || "Unassigned"}</td>
              <td data-label="Role">{u.companyId ? roleName(u.role) : "Unassigned"}</td>
              <td>
                <Status value={u.status} />
              </td>
              <td>
                {u.status === "rejected" ? (
                  <small>Closed</small>
                ) : (
                  <button
                    className={s.outline}
                    onClick={() =>
                      open({
                        action:
                          u.status === "pending" ? "approve" : u.status === "active" ? "suspend" : "activate",
                        user: u,
                      })
                    }
                  >
                    {u.status === "pending" ? "Review" : u.status === "active" ? "Suspend" : "Restore"}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      ) : (
        <Empty>
          {data.users.length
            ? "No matching users. Change the search or filters."
            : "No team logins yet. Create a login or share the team signup page."}
        </Empty>
      )}
      <div className={s.pager}>
        <span>
          Showing {shown.length ? at * size + 1 : 0}–{at * size + slice.length} of {shown.length}
        </span>
        <div className={s.actions}>
          <button
            className={s.icon}
            aria-label="Previous page"
            disabled={!at}
            onClick={() => setPage(at - 1)}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            className={s.icon}
            aria-label="Next page"
            disabled={(at + 1) * size >= shown.length}
            onClick={() => setPage(at + 1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      <div className={s.share}>
        <a href="/callflow-join" target="_blank" rel="noreferrer">
          Open team signup
        </a>
        <CopyButton label="Copy signup link" value={location.origin + "/callflow-join"} />
      </div>
    </>
  );
}
function Overview({ section, data, open }: { section: Section; data: Data; open: (p: Panel) => void }) {
  if (section === "users") return <Directory data={data} open={open} />;
  if (section === "companies")
    return data.companies.length ? (
      <Table columns={["Company", "Active users", "Dashboards", "Status", "Action"]}>
        {data.companies.map((c) => (
          <tr key={c.id}>
            <td>
              <b>{c.name}</b>
            </td>
            <td data-label="Active users">
              {data.users.filter((u) => u.companyId === c.id && u.status === "active").length}
            </td>
            <td data-label="Dashboards">{data.links.filter((l) => l.companyId === c.id).length}</td>
            <td>
              <Status value={c.status} />
            </td>
            <td>
              <button
                disabled={c.status !== "active"}
                className={s.outline}
                onClick={() => open({ action: "createUser", companyId: c.id })}
              >
                Create login
              </button>
            </td>
          </tr>
        ))}
      </Table>
    ) : (
      <Empty>Create a company to start assigning team logins.</Empty>
    );
  if (section === "dashboards")
    return (
      <>
        {data.links.length ? (
          <Table columns={["Dashboard", "Company", "Access", "Last preview · IST", "Action"]}>
            {data.links.map((l) => (
              <tr key={l.id}>
                <td>
                  <b>{l.name}</b>
                  <small>{l.dashboard === "external" ? "Dashboard API" : "PT Workspace"}</small>
                  <small>{l.workspaceId}</small>
                </td>
                <td data-label="Company">{l.companyName}</td>
                <td data-label="Access">
                  {l.status !== "active"
                    ? "Unavailable"
                    : l.timeline
                      ? "Calls, notes & follow-ups"
                      : "Calls only"}
                </td>
                <td data-label="Last preview">{stamp(l.lastPreviewAt)}</td>
                <td>
                  <button
                    className={s.outline}
                    onClick={() => open({ action: "disconnectDashboard", link: l })}
                  >
                    Disconnect
                  </button>
                </td>
              </tr>
            ))}
          </Table>
        ) : (
          <Empty>
            No connections yet. Copy the workspace ID from Gym CRM → CallFlow, then choose Connect dashboard.
          </Empty>
        )}
        <p className={s.hint}>
          One connection covers all approved salespeople in the source company. Each destination can read one
          company. A preview never imports data.
        </p>
      </>
    );
  return data.events.length ? (
    <Table columns={["Action", "User or dashboard", "Company", "Time · IST"]}>
      {data.events.map((e) => (
        <tr key={e.id}>
          <td>
            <b>{activity[e.action] || e.action}</b>
          </td>
          <td data-label="Subject">{e.target || "—"}</td>
          <td data-label="Company">{e.companyName || "—"}</td>
          <td data-label="Time">{stamp(e.createdAt)}</td>
        </tr>
      ))}
    </Table>
  ) : (
    <Empty>No changes recorded yet.</Empty>
  );
}
export default function AccessConsole() {
  const [section, setSection] = useState<Section>("users"),
    [data, setData] = useState<Data>(),
    [panel, setPanel] = useState<Panel>();
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const version = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++version.current;
    setBusy(true);
    setError("");
    try {
      const next = await request();
      if (current === version.current) setData(next);
    } catch (e) {
      if (current === version.current) setError(e instanceof Error ? e.message : "Unable to load CallFlow.");
    } finally {
      if (current === version.current) setBusy(false);
    }
  }, []);
  useEffect(() => {
    const change = () => {
      const key = location.hash.slice(1);
      setSection(Object.hasOwn(sections, key) ? (key as Section) : "users");
      setMessage("");
      setPanel(undefined);
    };
    change();
    void refresh();
    const onFocus = () => {
      if (!document.querySelector("dialog[open]")) void refresh();
    };
    window.addEventListener("hashchange", change);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("hashchange", change);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);
  const current = sections[section];
  return (
    <div className={s.app}>
      <aside className={s.side}>
        <Brand />
        <nav aria-label="CallFlow">
          {(Object.keys(sections) as Section[]).map((key) => {
            const I = sections[key].icon;
            return (
              <a key={key} href={"#" + key} aria-current={section === key ? "page" : undefined}>
                <I size={19} />
                {sections[key].title}
              </a>
            );
          })}
        </nav>
        <div className={s.owner}>
          <a href="/">
            <UserRound size={18} />
            Owner
          </a>
          <button
            onClick={async () => {
              try {
                if (!(await fetch("/api/auth/logout", { method: "POST" })).ok) throw Error();
                location.replace("/login?next=/callflow-admin");
              } catch {
                setError("Unable to sign out. Please try again.");
              }
            }}
          >
            <LogOut size={18} />
            Sign out
          </button>
        </div>
      </aside>
      <div role="main" className={s.content}>
        <header className={s.header}>
          <div>
            <h1>{current.title}</h1>
            <p>{current.sub}</p>
          </div>
          <div className={s.actions}>
            <button
              disabled={busy}
              onClick={() => {
                setMessage("");
                void refresh();
              }}
              aria-label="Refresh"
              className={s.icon}
            >
              <RefreshCw size={18} />
            </button>
            {current.action && (
              <button
                className={s.primary}
                disabled={!data || busy}
                onClick={() => current.action && setPanel({ action: current.action })}
              >
                <Plus size={19} />
                {current.add}
              </button>
            )}
          </div>
        </header>
        {error && (
          <p className={s.warning} role="alert">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className={s.success}>
            {message}
          </p>
        )}
        {busy && !data && <Empty>Loading CallFlow…</Empty>}
        {data && <Overview section={section} data={data} open={setPanel} />}
        {panel && data && (
          <AccessForm
            panel={panel}
            key={panel.action}
            data={data}
            open={setPanel}
            close={() => setPanel(undefined)}
            saved={(text) => {
              setMessage(text);
              void refresh();
            }}
          />
        )}
      </div>
    </div>
  );
}
