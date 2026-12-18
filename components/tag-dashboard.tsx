"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, Check, Clock3, FileText, Filter, LayoutDashboard, ListChecks, LogOut, MessageSquareText, Phone, RefreshCw, Search, ShieldCheck, Users, X } from "lucide-react";
import type { MonitorLead } from "@/lib/tag-monitoring";
import type { buildTagMonitoring } from "@/lib/tag-monitoring";
import { tagContactStats } from "@/lib/tag-call-report";
import styles from "./tag-dashboard.module.css";
import { TagDashboardFilters, type DashboardFilters } from "./tag-dashboard-filters";

export type TagRow = Record<string, string | number | null | undefined>;
export type TagDashboardView = { tag: string; username: string; sample?: boolean; monitoring: ReturnType<typeof buildTagMonitoring>; tables: Record<string, TagRow[]> };
type Section = "Overview" | "Leads" | "Salespeople" | "Call notes" | "Workshops" | "More records";
type Queue = "All priorities" | "Unassigned" | "Overdue" | "Due soon" | "Follow-ups missed" | "Next action missing" | "Timing review" | "All leads";
const nav = [{ name: "Overview", label: "Overview", icon: LayoutDashboard }, { name: "Leads", label: "Leads", icon: ListChecks }, { name: "Salespeople", label: "Team", icon: Users }, { name: "Call notes", label: "Notes", icon: MessageSquareText }, { name: "Workshops", label: "Workshops", icon: CalendarDays }] as const;
const currencyFormatter = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const dateFormatter = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const dayFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
const recordDateFormatter = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const money = (n: number) => currencyFormatter.format(n);
const date = (v?: string) => v && Number.isFinite(Date.parse(v)) ? dateFormatter.format(new Date(v)) : "Not recorded";
const day = (v: unknown) => { const at = Date.parse(String(v || "")); return Number.isFinite(at) ? dayFormatter.format(new Date(at)) : ""; };
const needsAttention = (l: MonitorLead) => !l.closed && (l.unassigned || l.sla === "Overdue" || l.sla === "Due soon" || l.followUpOverdue || l.missingNextAction || l.sla === "Unknown");
const queueMatch = (l: MonitorLead, q: Queue) => q === "All leads" ? true : q === "All priorities" ? needsAttention(l) : !l.closed && (q === "Unassigned" ? l.unassigned : q === "Overdue" ? l.sla === "Overdue" : q === "Due soon" ? l.sla === "Due soon" : q === "Follow-ups missed" ? l.followUpOverdue : q === "Timing review" ? l.sla === "Unknown" : l.missingNextAction);
function tone(value: string) { return /overdue|late|missed|wrong|lost|not interested|do not call|no answer/i.test(value) ? styles.danger : /due soon|pending|unassigned|unknown|not scheduled|date unknown/i.test(value) ? styles.warning : /on time|confirmed|paid|high|interested|connected/i.test(value) ? styles.good : styles.neutral; }
function Badge({ value }: { value: string }) { return <span className={`${styles.badge} ${tone(value)}`}>{value}</span>; }
function deadlineText(l: MonitorLead, now: number) {
  if (l.contact === "Confirmed") return l.sla === "On time" ? "Contacted within 24h" : "First contact was late";
  if (l.contact === "Date unknown") return "Contact date missing";
  if (!l.deadline || l.sla === "Unknown") return "Timing needs review";
  const minutes = Math.max(1, Math.ceil(Math.abs(Date.parse(l.deadline) - now) / 60000));
  const duration = minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${duration} ${Date.parse(l.deadline) <= now ? "overdue" : "remaining"}`;
}
function slaStats(leads: MonitorLead[], now: number) {
  const eligible = leads.filter((l) => l.sla !== "Unknown" && (Date.parse(l.deadline) <= now || l.contact === "Confirmed"));
  const onTime = eligible.filter((l) => l.sla === "On time").length;
  return { eligible: eligible.length, onTime, rate: eligible.length ? Math.round(onTime * 100 / eligible.length) : null };
}

export function TagDashboard({ view, busy, error, onRefresh, onLogout }: { view: TagDashboardView; busy: boolean; error: string; onRefresh: () => void; onLogout: () => void }) {
  const [section, setSection] = useState<Section>("Overview");
  const [queue, setQueue] = useState<Queue>("All priorities");
  const [owner, setOwner] = useState("");
  const [workshop, setWorkshop] = useState<string[]>([]);
  const workshopStorageKey = `cfl:tag-dashboard:workshop:${JSON.stringify([view.sample ? "sample" : "live", view.tag, view.username])}`;
  const [restoredWorkshopKey, setRestoredWorkshopKey] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [probability, setProbability] = useState("");
  const [record, setRecord] = useState("Registrations");
  const [selectedId, setSelectedId] = useState("");
  const [page, setPage] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [activityType, setActivityType] = useState("All activity");
  const [now, setNow] = useState(() => Date.now());
  const dialog = useRef<HTMLDialogElement>(null);
  const sample = view.sample;
  const workshops = view.tables.Workshops ?? [];
  const owners = Array.from(new Set((view.tables["Salesperson report"] ?? []).map((r) => String(r.Owner)))).sort();
  const selected = view.monitoring.leads.find((l) => l.id === selectedId);
  useEffect(() => {
    if (owner && !(view.tables["Salesperson report"] ?? []).some((r) => r.Owner === owner)) setOwner("");
  }, [view, owner]);
  useEffect(() => {
    let saved = "";
    try { saved = window.localStorage.getItem(workshopStorageKey) ?? ""; } catch { /* Storage may be disabled in this browser. */ }
    let selection: unknown;
    try { selection = JSON.parse(saved); } catch { selection = saved ? [saved] : []; }
    setWorkshop(Array.isArray(selection) ? selection.filter((id): id is string => typeof id === "string" && !!id) : typeof selection === "string" && selection ? [selection] : []);
    setRestoredWorkshopKey(workshopStorageKey);
  }, [workshopStorageKey]);
  useEffect(() => {
    // Wait for restoration so the initial empty filter cannot erase a saved choice.
    if (restoredWorkshopKey !== workshopStorageKey) return;
    try {
      if (workshop.length) window.localStorage.setItem(workshopStorageKey, JSON.stringify(workshop));
      else window.localStorage.removeItem(workshopStorageKey);
    } catch { /* Filtering still works when browser storage is unavailable. */ }
  }, [workshop, workshopStorageKey, restoredWorkshopKey]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  useEffect(() => { setPage(0); }, [section, queue, owner, workshop, from, to, search, status, probability, record, activityType]);
  useEffect(() => { if (selected && !dialog.current?.open) dialog.current?.showModal(); if (!selected && dialog.current?.open) dialog.current.close(); }, [selected]);
  useEffect(() => { window.scrollTo({ top: 0, behavior: "instant" }); }, [section]);
  const navigate = (name: Section) => { setSection(name); setSearch(""); setPage(0); if (name === "Leads") setQueue("All leads"); };
  const inPeriod = (v: unknown) => { if (!from && !to) return true; const d = day(v); return (!from || (!!d && d >= from)) && (!to || (!!d && d <= to)); };
  const workshopNames = workshops.filter((r) => workshop.includes(String(r["Workshop ID"]))).map((r) => String(r.Workshop));
  const workshopName = workshopNames.join(", ");
  const matchesWorkshop = (id: unknown, name: unknown) => !workshop.length || (typeof id === "string" && workshop.includes(id)) || (typeof name === "string" && workshopNames.includes(name));
  const base = view.monitoring.leads.filter((l) => (!owner || l.owner === owner) && matchesWorkshop(l.workshopId, l.workshop) && inPeriod(l.createdAt));
  const leads = base.filter((l) => (!status || l.status === status) && (!probability || l.probability === probability) && (!search || [l.name, l.mobile, l.email, l.owner, l.workshop, l.status, ...l.advice].join(" ").toLowerCase().includes(search.toLowerCase())));
  const summary = slaStats(base, now);
  const priorities = leads.filter((l) => queueMatch(l, queue));
  const team = useMemo(() => {
    const names = new Set(!owner ? owners : owners.filter((name) => name === owner));
    return [...names].map((name) => {
      const assigned = base.filter((l) => l.owner === name);
      const calls = (view.tables["Call notes"] ?? []).filter((r) => r.Owner === name && inPeriod(r.Date) && (!workshop.length || assigned.some((l) => l.leadId === r["Lead ID"])));
      return { name, assigned, ...tagContactStats(calls), sla: slaStats(assigned, now), overdue: assigned.filter((l) => !l.closed && l.sla === "Overdue").length, followups: assigned.filter((l) => l.followUpOverdue).length };
    });
  // The filters below are all primitive values; base is intentionally derived on each render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, owner, workshop, from, to, now]);
  const metrics: { label: string; count: number; q: Queue; colour: string }[] = [
    { label: "Unassigned", count: base.filter((l) => !l.closed && l.unassigned).length, q: "Unassigned", colour: "" },
    { label: "Contact overdue", count: base.filter((l) => !l.closed && l.sla === "Overdue").length, q: "Overdue", colour: styles.redText },
    { label: "Due within 4h", count: base.filter((l) => !l.closed && l.sla === "Due soon").length, q: "Due soon", colour: styles.amberText },
    { label: "Follow-ups missed", count: base.filter((l) => l.followUpOverdue).length, q: "Follow-ups missed", colour: "" },
  ];
  const activityRows = section === "Call notes" ? (view.tables["Call notes"] ?? []).filter((r) => (!owner || r.Owner === owner) && inPeriod(r.Date) && (!workshop.length || view.monitoring.leads.some((l) => l.leadId === r["Lead ID"] && matchesWorkshop(l.workshopId, l.workshop)))) : [];
  const noteRows = activityRows.filter((r) => (activityType === "All activity" || r.Type === (activityType === "Notes" ? "Note" : "Call")) && (!search || Object.values(r).join(" ").toLowerCase().includes(search.toLowerCase())));
  const tableRows = section === "More records" ? (view.tables[record] ?? []).filter((r) => (!owner || r.Owner === owner) && matchesWorkshop(r["Workshop ID"], r.Workshop) && inPeriod(r.Date || r.Created || r.Start || r.Due) && (!search || Object.values(r).join(" ").toLowerCase().includes(search.toLowerCase()))) : [];
  const activeFilters = [owner, from, to, status, probability].filter(Boolean).length + workshop.length;
  const today = day(new Date(now).toISOString());
  const yesterday = day(new Date(now - 86_400_000).toISOString());
  // Rolling ranges include today; Last month covers the previous calendar month.
  const monthStart = new Date(`${today.slice(0, 7)}-01T00:00:00+05:30`);
  const previousMonthEnd = new Date(monthStart.getTime() - 86_400_000);
  const periods = [
    { label: "All time", from: "", to: "" },
    { label: "Today", from: today, to: today },
    { label: "Yesterday", from: yesterday, to: yesterday },
    { label: "Week", from: day(new Date(now - 6 * 86_400_000).toISOString()), to: today },
    { label: "Last 15 days", from: day(new Date(now - 14 * 86_400_000).toISOString()), to: today },
    { label: "Last month", from: `${day(previousMonthEnd.toISOString()).slice(0, 7)}-01`, to: day(previousMonthEnd.toISOString()) },
  ];
  const quickPeriod = periods.find((period) => period.from === from && period.to === to)?.label ?? "Custom range";
  const selectPeriod = (period: typeof periods[number]) => {
    setFrom(period.from);
    setTo(period.to);
    setPage(0);
  };
  const updateFilters = (value: DashboardFilters) => { setOwner(value.owner); setWorkshop(value.workshop); setFrom(value.from); setTo(value.to); };
  const resetFilters = () => { setOwner(""); setWorkshop([]); setFrom(""); setTo(""); setStatus(""); setProbability(""); setSearch(""); setActivityType("All activity"); };
  const priorityTabs: Queue[] = ["All priorities", "Unassigned", "Overdue", "Due soon", "Follow-ups missed", "Next action missing", "Timing review", "All leads"];
  const queueControls = <div className={styles.queueTabs} aria-label="Lead priority">{priorityTabs.map((q) => <button key={q} aria-pressed={queue === q} className={queue === q ? styles.chipActive : styles.chip} onClick={() => setQueue(q)}>{q}<span>{leads.filter((l) => queueMatch(l, q)).length}</span></button>)}</div>;
  const participantList = (list: MonitorLead[], limit: number) => <>
    <div className={styles.desktopTable}><table><thead><tr><th>Participant</th><th>Salesperson</th><th>Contact deadline</th><th>Status</th><th>Workshop</th><th>Next action</th><th><span className={styles.srOnly}>Details</span></th></tr></thead><tbody>{list.slice(page * limit, (page + 1) * limit).map((l) => <tr key={l.id}><td><button className={styles.nameButton} onClick={() => setSelectedId(l.id)}>{l.name}</button><small>{l.workshop}</small></td><td>{l.owner}</td><td><strong className={l.sla === "Overdue" ? styles.redText : l.sla === "Due soon" ? styles.amberText : ""}>{deadlineText(l, now)}</strong><small>{date(l.deadline)}</small></td><td><Badge value={l.status} /></td><td>{l.workshop || "Not recorded"}</td><td>{l.nextAction}<small>{l.nextAt ? date(l.nextAt) : "Needs an admin update"}</small></td><td><button className={styles.iconButton} aria-label={`View details for ${l.name}`} onClick={() => setSelectedId(l.id)}><ArrowRight size={17} /></button></td></tr>)}</tbody></table></div>
    <div className={styles.mobileList}>{list.slice(page * limit, (page + 1) * limit).map((l) => <article className={styles.leadCard} key={l.id}><div className={styles.between}><button className={styles.nameButton} onClick={() => setSelectedId(l.id)}>{l.name}</button><Badge value={!l.closed && l.sla === "Overdue" ? "Overdue" : l.status} /></div><p className={styles.muted}>{l.workshop}</p><p><Users size={14} />{l.owner}</p><p className={l.sla === "Overdue" ? styles.redText : ""}><Clock3 size={14} />{deadlineText(l, now)}</p><button className={styles.outlineButton} onClick={() => setSelectedId(l.id)}>View details <ArrowRight size={15} /></button></article>)}</div>
    {!list.length && <Empty text="No leads match this view." />}
    {list.length > limit && <Pagination page={page} total={list.length} size={limit} setPage={setPage} />}
  </>;
  const heading = section === "Overview" ? "Lead overview" : section === "Salespeople" ? "Salesperson performance" : section === "More records" ? "All admin records" : section;
  const teamView = (compact = false) => <div className={styles.teamList}>{team.filter((t) => !search || t.name.toLowerCase().includes(search.toLowerCase())).map((t) => <button key={t.name} className={styles.teamRow} onClick={() => { setOwner(t.name); setSection("Leads"); setQueue("All leads"); }}><span className={styles.avatar}>{t.name.slice(0, 1)}</span><span className={styles.teamName}><strong>{t.name}</strong><small>{t.assigned.length} forms / leads · {t.overdue} contact overdue</small></span><span className={styles.teamRate}><strong>{t.sla.rate === null ? "—" : `${t.sla.rate}%`}</strong><small>within 24h</small></span>{!compact && <span className={styles.teamExtra}><strong>{t["People contacted"]}</strong><small>people contacted</small></span>}{!compact && <span className={styles.teamExtra}><strong>{t["Call records"]} / {t["Notes added"]}</strong><small>call records / notes</small></span>}<ArrowRight size={16} /></button>)}</div>;
  return <div className={styles.app}>
    <div className={styles.shell}>
      <aside className={styles.sidebar}><div className={styles.brand}><b>CFL</b><strong>Coach For Life</strong></div><nav>{nav.map(({ name, icon: Icon }) => <button key={name} className={section === name ? styles.navActive : styles.navButton} onClick={() => navigate(name)}><Icon size={18} />{name}</button>)}<button className={section === "More records" ? styles.navActive : styles.navButton} onClick={() => navigate("More records")}><FileText size={18} />More records</button></nav><div className={styles.sidebarFoot}><ShieldCheck size={18} /><span>Personal tag workspace<small>{view.tag} · Read only</small></span></div></aside>
      <div className={styles.body}>
        <header className={styles.topbar}><div className={styles.mobileBrand}><b>CFL</b><strong>{view.tag} workspace</strong></div><div className={styles.desktopContext}><ShieldCheck size={15} />{view.tag} workspace <span>/</span> {section}</div><div className={styles.headerActions}><span className={styles.updated} aria-live="polite">{busy ? "Updating…" : `Updated ${date(view.monitoring.generatedAt)}`}</span><button className={styles.moreButton} onClick={() => navigate("More records")} aria-label="More admin records"><FileText size={18} /><span>More</span></button><button className={styles.iconButton} onClick={onRefresh} disabled={busy} aria-label="Refresh admin data"><RefreshCw size={18} className={busy ? styles.spin : ""} /></button><button className={`${styles.iconButton} ${styles.desktopLogout}`} onClick={onLogout} disabled={busy} aria-label="Log out"><LogOut size={18} /></button></div></header>
        <main className={styles.main}>
          {sample && <div role="status" className={styles.sample}>Sample preview · Fictional data for reviewing this dashboard.</div>}
          {error && <div role="alert" className={styles.error}>{error} <button onClick={onRefresh}>Retry</button></div>}
          <div className={styles.pageHeading}><div><h1>{heading}</h1><p>{section === "Overview" ? "Every lead. A clear next step." : section === "Call notes" ? "Conversations and salesperson notes." : section === "Workshops" ? "Your workshops, with every detail connected." : "One place to follow every participant."}</p></div>{["Workshops", "More records"].includes(section) && <button className={styles.filterToggle} aria-haspopup="dialog" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(true)}><Filter size={16} />Filters{activeFilters ? ` (${activeFilters})` : ""}</button>}</div>
          {["Overview", "Leads", "Salespeople", "Call notes"].includes(section) && <div className={styles.quickDates} role="group" aria-label="Date range"><button className={styles.filterToggle} aria-haspopup="dialog" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(true)}><Filter size={16} />Filters{activeFilters ? ` (${activeFilters})` : ""}</button><label className={styles.periodSelect}>Date range<select aria-label="Date range" value={quickPeriod} onChange={(e) => { const period = periods.find((p) => p.label === e.target.value); if (period) selectPeriod(period); }}>{periods.map((period) => <option key={period.label}>{period.label}</option>)}{quickPeriod === "Custom range" && <option>Custom range</option>}</select></label><span>{quickPeriod === "Custom range" ? `${from || "Start"} – ${to || "Now"}` : quickPeriod === "All time" ? "All dates" : `${from === to ? from : `${from} – ${to}`} · IST`}</span></div>}
          <TagDashboardFilters value={{ owner, workshop, from, to }} owners={owners} workshops={workshops.map((w) => ({ id: String(w["Workshop ID"]), name: String(w.Workshop) }))} open={filtersOpen} onClose={() => setFiltersOpen(false)} onChange={updateFilters} onClear={resetFilters} />
          {!!activeFilters && <div className={styles.activeFilters} aria-label="Active filters">
            {owner && <button onClick={() => setOwner("")} aria-label={`Remove salesperson filter: ${owner}`}>{owner}<X size={14} /></button>}
            {workshop.map((id) => { const name = String(workshops.find((w) => w["Workshop ID"] === id)?.Workshop ?? id); return <button key={id} onClick={() => setWorkshop(workshop.filter((selected) => selected !== id))} aria-label={`Remove workshop filter: ${name}`}>{name}<X size={14} /></button>; })}
            {(from || to) && <button onClick={() => { setFrom(""); setTo(""); }} aria-label="Remove date filter">{from || "Start"} – {to || "Now"}<X size={14} /></button>}
            {status && <button onClick={() => setStatus("")} aria-label="Remove status filter">{status}<X size={14} /></button>}
            {probability && <button onClick={() => setProbability("")} aria-label="Remove likelihood filter">{probability} likelihood<X size={14} /></button>}
            <button className={styles.clearFilters} onClick={resetFilters}>Clear all</button>
          </div>}
          {section === "Overview" && <>
            <section className={styles.commitment}><div className={styles.ring} style={{ "--progress": `${(summary.rate ?? 0) * 3.6}deg` } as React.CSSProperties}><strong>{summary.rate === null ? "—" : `${summary.rate}%`}</strong></div><div><h2>First conversations within 24 hours.</h2><p>{summary.onTime} of {summary.eligible} assessed forms / leads contacted on time</p><small>Open leads before their deadline are still in progress. Missing dates are excluded.</small></div><Clock3 size={38} className={styles.commitmentIcon} /></section>
            <div className={styles.metrics}>{metrics.map((m) => <button key={m.label} onClick={() => { setQueue(m.q); setSection("Leads"); }}><span>{m.label}</span><strong className={m.colour}>{m.count}</strong><ArrowRight size={16} /></button>)}</div>
            <div className={styles.overviewGrid}><section className={styles.panel}><div className={styles.sectionHeading}><h2>Needs attention</h2><button className={styles.textButton} onClick={() => { setSection("Leads"); setQueue("All priorities"); }}>View all <ArrowRight size={15} /></button></div>{queueControls}{participantList(priorities.slice(0, 8), 8)}</section><aside className={styles.insights}><section className={styles.panel}><h2>Today’s focus</h2><div className={styles.focusNumber}><strong>{base.filter(needsAttention).length}</strong><span>forms / leads need attention</span></div>{metrics.filter((m) => m.count).map((m) => <button className={styles.insightRow} key={m.label} onClick={() => { setSection("Leads"); setQueue(m.q); }}><span>{m.label}</span><strong className={m.colour}>{m.count}</strong></button>)}<button className={styles.insightRow} onClick={() => { setSection("Leads"); setQueue("Next action missing"); }}><span>Next action missing</span><strong>{base.filter((l) => l.missingNextAction).length}</strong></button></section><section className={styles.panel}><h2>Recommended next steps</h2>{base.filter(needsAttention).slice(0, 3).map((l) => <button key={l.id} className={styles.suggestion} onClick={() => setSelectedId(l.id)}><span className={styles.suggestionIcon}><Phone size={16} /></span><span><strong>{l.name}</strong><small>{l.advice[0] || "Review the next action."}</small></span><ArrowRight size={14} /></button>)}{!base.some(needsAttention) && <p className={styles.muted}>No urgent actions in the current view.</p>}<p className={styles.fine}>Suggestions follow recorded admin activity, not a predictive score.</p></section></aside></div>
            <div className={styles.bottomGrid}><section className={styles.panel}><div className={styles.sectionHeading}><h2>Team pulse</h2><button className={styles.textButton} onClick={() => navigate("Salespeople")}>Full report <ArrowRight size={15} /></button></div>{teamView(true)}</section><section className={styles.panel}><div className={styles.sectionHeading}><h2>Workshops</h2><button className={styles.textButton} onClick={() => navigate("Workshops")}>View all <ArrowRight size={15} /></button></div>{workshops.slice(0, 3).map((w) => <button className={styles.workshopMini} key={String(w["Workshop ID"])} onClick={() => { setWorkshop([String(w["Workshop ID"])]); setSection("Workshops"); }}><CalendarDays size={20} /><span><strong>{w.Workshop}</strong><small>{w.Registrations} registrations · {w.Type}</small></span><ArrowRight size={16} /></button>)}</section></div>
          </>}
          {section === "Leads" && <section className={styles.panel}><div className={styles.sectionHeading}><h2>Every form accounted for <span className={styles.count}>{leads.length}</span></h2><SearchField value={search} onChange={setSearch} placeholder="Search participants" /></div>{queueControls}<div className={styles.leadFilters}><label>Status<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{view.monitoring.statuses.map((s) => <option key={s}>{s}</option>)}</select></label><label>Conversion likelihood<select value={probability} onChange={(e) => setProbability(e.target.value)}><option value="">All likelihoods</option>{["High", "Medium", "Low", "Unknown"].map((s) => <option key={s}>{s}</option>)}</select></label></div><p className={styles.explanation}>24 hours starts at form submission, not assignment. Unlinked registrations stay visible. A call attempt alone does not confirm contact.</p>{participantList(priorities, 25)}</section>}
          {section === "Salespeople" && <><div className={`${styles.metrics} ${styles.activityMetrics}`}>{Object.entries(tagContactStats(activityRows)).map(([label, count]) => <button key={label} onClick={() => navigate("Call notes")}>{label === "Call records" ? <Phone className={styles.metricSymbol} size={24} /> : label === "People called" ? <Users className={styles.metricSymbol} size={24} /> : label === "People contacted" ? <Check className={styles.metricSymbol} size={24} /> : <FileText className={styles.metricSymbol} size={24} />}<span>{label}</span><strong>{count}</strong><ArrowRight size={16} /></button>)}</div><section className={styles.panel}><div className={styles.sectionHeading}><h2>Accountability by salesperson</h2><SearchField value={search} onChange={setSearch} placeholder="Search salespeople" /></div>{teamView()}<p className={styles.explanation}>24h rate assesses submissions whose deadline has passed or a conversation is recorded. Calls and notes are credited to their recorded author; missing authors fall back to the current owner. Repeated call records can represent multiple events for a call.</p></section></>}
          {section === "Call notes" && <><div className={`${styles.metrics} ${styles.activityMetrics}`}>{Object.entries(tagContactStats(activityRows)).map(([label, count]) => <div key={label}>{label === "Call records" ? <Phone className={styles.metricSymbol} size={24} /> : label === "People called" ? <Users className={styles.metricSymbol} size={24} /> : label === "People contacted" ? <Check className={styles.metricSymbol} size={24} /> : <FileText className={styles.metricSymbol} size={24} />}<span>{label}</span><strong>{count}</strong></div>)}</div><section className={`${styles.panel} ${styles.conversationPanel}`}><div className={styles.activityTabs} role="group" aria-label="Activity type">{["All activity", "Calls", "Notes"].map((kind) => <button key={kind} aria-pressed={activityType === kind} onClick={() => setActivityType(kind)}>{kind}<span>{kind === "All activity" ? activityRows.length : activityRows.filter((r) => r.Type === (kind === "Calls" ? "Call" : "Note")).length}</span></button>)}</div><div className={styles.sectionHeading}><h2>Conversation log <span className={styles.count}>{noteRows.length}</span></h2><SearchField value={search} onChange={setSearch} placeholder="Search notes or participants" /></div><div className={styles.noteList}>{noteRows.slice(page * 25, (page + 1) * 25).map((r, i) => <article className={styles.note} key={`${r["Lead ID"]}-${i}`}><div className={styles.between}><strong>{r.Name}</strong><Badge value={String(r.Contacted === "Yes" ? "Contact confirmed" : r.Contacted === "No" ? "Not connected" : "Outcome unknown")} /></div><div className={styles.noteMeta}><span><Users size={14} />{r.Owner}</span><span><CalendarDays size={14} />{date(String(r.Date || ""))} · {r.Type}</span></div><p>{r.Notes}</p><button className={styles.textButton} onClick={() => { const l = view.monitoring.leads.find((l) => l.leadId === r["Lead ID"]); if (l) setSelectedId(l.id); }}>Participant timeline <ArrowRight size={14} /></button></article>)}</div><details className={styles.notesHelp}><summary>About dates and call outcomes</summary><p>Dated notes keep their recorded author. Unknown outcomes do not count as confirmed contact. Undated legacy notes are excluded when a date filter is set.</p></details>{!noteRows.length && <Empty text={`${activityType === "All activity" ? "No activity matches" : `No ${activityType.toLowerCase()} match`} these filters.`} />}{noteRows.length > 25 && <Pagination page={page} total={noteRows.length} size={25} setPage={setPage} />}</section></>}
          {section === "Workshops" && <><div className={styles.workshopGrid}>{workshops.filter((w) => !workshop.length || workshop.includes(String(w["Workshop ID"]))).map((w) => <article className={styles.workshopCard} key={String(w["Workshop ID"])}><div className={styles.between}><CalendarDays size={25} /><Badge value={String(w.Status)} /></div><h2>{w.Workshop}</h2><p>{w.Type} · {w.Facilitator}</p><strong>{w.Registrations}<small>registrations</small></strong><div className={styles.workshopActions}>{["Registrations", "Payments", "Schedule", "Sessions", "Attendance"].map((name) => <button key={name} onClick={() => { setWorkshop([String(w["Workshop ID"])]); setRecord(name); setSection("More records"); setSearch(""); }}>{name}<ArrowRight size={14} /></button>)}<button onClick={() => { setWorkshop([String(w["Workshop ID"])]); setSection("Leads"); setQueue("All leads"); }}>Leads & contact deadlines<ArrowRight size={14} /></button></div></article>)}</div>{!workshops.length && <Empty text="No workshops are linked to this tag." />}</>}
          {section === "More records" && <section className={styles.panel}><div className={styles.accountActions}><span><ShieldCheck size={16} />{view.tag} workspace · Read only</span><button onClick={onLogout} disabled={busy}><LogOut size={16} />Log out</button></div><div className={styles.sectionHeading}><label className={styles.recordLabel}>Admin records<select value={record} onChange={(e) => setRecord(e.target.value)}>{Object.keys(view.tables).filter((k) => !["Workshops", "Call notes", "Salesperson report", "Assigned leads"].includes(k)).map((k) => <option key={k}>{k}</option>)}</select></label><SearchField value={search} onChange={setSearch} placeholder={`Search ${record.toLowerCase()}`} /></div><p className={styles.explanation}>{workshopName ? `${workshopName} · ` : ""}{tableRows.length} records · Read only from admin. Owner/date filters require the corresponding field to be recorded.</p><Records rows={tableRows.slice(page * 25, (page + 1) * 25)} />{!tableRows.length && <Empty text="No records match these filters." />}{tableRows.length > 25 && <Pagination page={page} total={tableRows.length} size={25} setPage={setPage} />}</section>}
          <footer className={styles.footer}><ShieldCheck size={14} /><span>{sample ? "Sample data" : "Admin panel data"} · Read only · Background sync every minute · Times in IST</span></footer>
        </main>
      </div>
    </div>
    <nav className={styles.bottomNav} aria-label="Mobile navigation">{nav.map(({ name, label, icon: Icon }) => <button key={name} aria-current={section === name ? "page" : undefined} onClick={() => navigate(name)}><Icon size={20} /><span>{label}</span></button>)}</nav>
    <dialog aria-label="Participant details" className={styles.detailDialog} ref={dialog} onCancel={() => setSelectedId("")} onClick={(e) => { if (e.target === e.currentTarget) setSelectedId(""); }}>{selected && <div className={styles.detailContent}><header className={styles.detailHeader}><span>Participant detail</span><button autoFocus className={styles.iconButton} aria-label="Close participant details" onClick={() => setSelectedId("")}><X size={21} /></button></header><div className={styles.detailBody}><h2>{selected.name}</h2><p className={styles.muted}>{selected.workshop}</p><div className={styles.detailBadges}><Badge value={selected.sla} /><Badge value={selected.status} /></div><div className={styles.detailFacts}><Fact icon={<Users size={17} />} label="Salesperson" value={selected.owner} /><Fact icon={<Phone size={17} />} label="Mobile" value={selected.mobile || "Not recorded"} /><Fact icon={<CalendarDays size={17} />} label="Form / lead received" value={date(selected.createdAt)} /><Fact icon={<Clock3 size={17} />} label="First-contact deadline" value={date(selected.deadline)} /><Fact icon={<Check size={17} />} label="First confirmed contact" value={selected.firstContactAt ? date(selected.firstContactAt) : selected.contact === "Date unknown" ? "Contact recorded without a date" : "Not confirmed"} /><Fact icon={<ListChecks size={17} />} label={selected.nextAction} value={selected.nextAt ? date(selected.nextAt) : "Next action is missing"} /></div><section className={styles.probability}><div className={styles.between}><h3>Conversion likelihood</h3><Badge value={selected.probability} /></div><p>{selected.probabilityReason}</p><small>Rule-based indicator. No invented percentage.</small></section>{(selected.paid > 0 || selected.due > 0) && <div className={styles.paymentStrip}><span>Paid<strong>{money(selected.paid)}</strong></span><span>Due<strong>{money(selected.due)}</strong></span></div>}{!!selected.advice.length && <section className={styles.advice}><h3>Recommended next steps</h3><ul>{selected.advice.map((s) => <li key={s}>{s}</li>)}</ul></section>}<section><h3 className={styles.timelineHeading}>Event timeline <small>{selected.timeline.length} events</small></h3><div className={styles.timeline}>{selected.timeline.map((e, i) => <article key={`${e.id}-${i}`}><span className={styles.timelineDot}>{e.type === "call" ? <Phone size={13} /> : e.type === "note" ? <MessageSquareText size={13} /> : <Check size={13} />}</span><small>{date(e.date)} · {e.actor}</small><strong>{e.type.replace(/_/g, " ")}</strong><p>{e.message}</p></article>)}</div></section><p className={styles.explanation}>Status and suggestions are derived from admin records. Update notes, assignments and next actions in the main admin / sales panel.</p></div></div>}</dialog>
  </div>;
}
function Fact({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) { return <div><span>{icon}{label}</span><strong>{value}</strong></div>; }
function Empty({ text }: { text: string }) { return <div className={styles.empty}><Check size={22} /><p>{text}</p></div>; }
function SearchField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) { return <label className={styles.search}><Search size={16} /><input aria-label={placeholder} type="search" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} /></label>; }
function Pagination({ page, total, size, setPage }: { page: number; total: number; size: number; setPage: (n: number) => void }) { return <div className={styles.pagination}><button disabled={page === 0} onClick={() => setPage(page - 1)}><ArrowLeft size={15} /> Previous</button><span>{page + 1} / {Math.ceil(total / size)}</span><button disabled={(page + 1) * size >= total} onClick={() => setPage(page + 1)}>Next <ArrowRight size={15} /></button></div>; }
function displayRecord(key: string, value: TagRow[string]) {
  if (value === null || value === undefined || value === "") return "—";
  if (["Paid", "Due"].includes(key) && typeof value === "number") return money(value);
  if (["Date", "Created", "Start", "End", "Registered", "Next", "Due"].includes(key) && typeof value === "string" && Number.isFinite(Date.parse(value))) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return recordDateFormatter.format(new Date(value));
    return date(value);
  }
  return value;
}
function Records({ rows }: { rows: TagRow[] }) { const keys = Array.from(new Set(rows.flatMap((r) => Object.keys(r)))).filter((k) => !["Lead ID", "Workshop ID"].includes(k)); return <><div className={styles.desktopTable}><table><thead><tr>{keys.map((k) => <th key={k}>{k}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{keys.map((k) => <td key={k}>{displayRecord(k, r[k])}</td>)}</tr>)}</tbody></table></div><div className={styles.mobileList}>{rows.map((r, i) => <article className={styles.recordCard} key={i}>{keys.map((k) => <div key={k}><span>{k}</span><strong>{displayRecord(k, r[k])}</strong></div>)}</article>)}</div></>; }
