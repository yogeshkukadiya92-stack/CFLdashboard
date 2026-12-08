"use client";

import { AdminPlatformShell } from "@/components/admin-platform-shell";
import { callSummary, filterCallRecords, hourlyConnectionRows, leadJourneyRows, leaderboardRows, salespersonCallRows } from "@/lib/call-analytics";
import { callReportBounds, callReportCells, callReportHeaders, callReportStatus, callReportStatusCounts, filterCallReportRows } from "@/lib/call-report";
import { callingReportLeadCsv, leadAssignmentTags, leadCallRows, leadCsvColumns, matchesLeadReportTags, workshopAssignmentTags, type AssignmentWorkshop } from "@/lib/calling-report-leads";
import type { CallFlowCallRecord } from "@/lib/callflow-connector";
import { normalizeLead } from "@/lib/lead-utils";
import { fetchLiveState, hydrateLiveState, LIVE_STATE_STORAGE_KEYS, readLocalArray, saveLiveState } from "@/lib/live-state";
import type { Lead, LeadPriority, LeadStage } from "@/lib/types";
import { AlertTriangle, BarChart3, Clock3, Download, PhoneCall, Timer, UsersRound } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

function dateInput(date: Date) { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date); }
function duration(seconds: number) { const hours = Math.floor(seconds / 3600); const minutes = Math.floor(seconds % 3600 / 60); const rest = seconds % 60; return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${rest}s` : `${rest}s`; }
function displayDate(value: string) { return value ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—"; }
type SalesPersonLive = { acceptingLeads?: boolean; dailyCallTarget?: number; dailyConnectedTarget?: number; id: string; isActive?: boolean; name: string };
type CallReview = { callId: string; recordingUrl?: string; score: number; note: string; reviewedAt: string };
type ManagerReportDelivery = { id: string; period: "daily" | "weekly"; date: string; generatedAt: string; delivered: boolean; deliveryConfigured: boolean; summary?: { total?: number; connected?: number; connectionRate?: number } };

export default function CrmAnalyticsPage() {
  const today = dateInput(new Date());
  const [leads, setLeads] = useState<Lead[]>([]);
  const [records, setRecords] = useState<CallFlowCallRecord[]>([]);
  const [team, setTeam] = useState<SalesPersonLive[]>([]);
  const [canReadReport, setCanReadReport] = useState(false);
  const [integrations, setIntegrations] = useState<Record<string, unknown>>({});
  const [reviews, setReviews] = useState<CallReview[]>([]);
  const [reviewCallId, setReviewCallId] = useState(""); const [reviewUrl, setReviewUrl] = useState(""); const [reviewScore, setReviewScore] = useState("3"); const [reviewNote, setReviewNote] = useState(""); const [reviewMessage, setReviewMessage] = useState("");
  const [syncError, setSyncError] = useState("");
  const [reportMessage, setReportMessage] = useState("");
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [loading, setLoading] = useState(true); const [reviewSaving, setReviewSaving] = useState(false);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [selectedSalespeople, setSelectedSalespeople] = useState<string[]>([]);
  const [leadTags, setLeadTags] = useState<string[]>([]);
  const [assignmentTags, setAssignmentTags] = useState<string[]>([]);
  const [workshops, setWorkshops] = useState<AssignmentWorkshop[]>([]);
  const [csvColumns, setCsvColumns] = useState(() => leadCsvColumns.map(([label]) => label));
  const [status, setStatus] = useState("");
  const [report, setReport] = useState<{ key: string; records: CallFlowCallRecord[]; failed?: boolean }>();
  const [campaign, setCampaign] = useState("");
  const [city, setCity] = useState("");
  const [category, setCategory] = useState<"" | LeadPriority>("");
  const [stage, setStage] = useState<"" | LeadStage>("");
  const [minMarks, setMinMarks] = useState("");
  const [maxMarks, setMaxMarks] = useState("");
  const [leadSearch, setLeadSearch] = useState("");

  useEffect(() => {
    setLoading(true); setSyncError("");
    setLeads(readLocalArray<unknown>(LIVE_STATE_STORAGE_KEYS.leads).map(normalizeLead));
    let active = true;
    let refreshing = false;
    async function refresh(initial = false) {
      if (refreshing) return;
      refreshing = true;
      try {
      const state = await (initial ? hydrateLiveState() : fetchLiveState());
      if (!active) return;
      if (!state?.dbEnabled || state.error) { setSyncError("Could not load live CallFlow data. Retrying automatically…"); return; }
      setSyncError("");
      if (Array.isArray(state.leads)) setLeads(state.leads.map(normalizeLead));
      if (Array.isArray(state.workshops)) setWorkshops(state.workshops as AssignmentWorkshop[]);
      const integrations = state?.integrations as Record<string, unknown> | undefined;
      const callflow = integrations?.callflow as { callRecords?: unknown } | undefined;
      const response = await fetch("/api/admin/call-history-import", { cache: "no-store" });
      const imported = response.ok ? (await response.json()).records as CallFlowCallRecord[] : [];
      if (!active) return;
      const native = Array.isArray(callflow?.callRecords) ? callflow.callRecords as CallFlowCallRecord[] : [];
      setRecords([...native, ...imported]);
      setCanReadReport(Boolean(integrations));
      setIntegrations(integrations || {});
      setReviews(Array.isArray((callflow as { callReviews?: unknown } | undefined)?.callReviews) ? (callflow as { callReviews: CallReview[] }).callReviews : []);
      setTeam(Array.isArray(state?.salesPeople) ? state.salesPeople as SalesPersonLive[] : []);
      } catch { if (active) setSyncError("Could not load live CallFlow data. Retrying automatically…"); } finally { refreshing = false; if (active) setLoading(false); }
    }
    void refresh(true);
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [refreshVersion]);

  const validRange = Boolean(callReportBounds(from, to));
  const reportKey = `${from}/${to}/${refreshVersion}`;
  useEffect(() => {
    if (!validRange || !canReadReport) return;
    const controller = new AbortController();
    let refreshing = false;
    const query = new URLSearchParams({ from, to });
    async function refreshReport() {
      if (refreshing) return;
      refreshing = true;
      try {
        const response = await fetch(`/api/admin/call-report?${query}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Call report request failed");
        const { records } = await response.json() as { records: CallFlowCallRecord[] };
        if (!controller.signal.aborted) setReport({ key: reportKey, records });
      } catch {
        if (!controller.signal.aborted) setReport({ key: reportKey, records: [], failed: true });
      } finally {
        refreshing = false;
      }
    }
    void refreshReport();
    const timer = window.setInterval(() => { if (!document.hidden) void refreshReport(); }, 15000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [canReadReport, from, to, reportKey, validRange]);
  const currentReport = validRange && report?.key === reportKey ? report : undefined;
  const reportLoading = validRange && (loading || (canReadReport && !currentReport));
  const reportRowKeys = useMemo(() => {
    const occurrences = new Map<string, number>();
    // Assign keys before filtering so each raw call keeps its identity when filters change.
    return new Map((currentReport?.records ?? []).map((record) => {
      const identity = JSON.stringify([record.source, record.salespersonId, record.id, record.eventUuid, record.startedAt]);
      const occurrence = occurrences.get(identity) ?? 0;
      occurrences.set(identity, occurrence + 1);
      return [record, `${identity}:${occurrence}`] as const;
    }));
  }, [currentReport]);

  const leadsById = useMemo(() => new Map(leads.map(lead => [lead.id, lead])), [leads]);
  const assignmentsByLead = useMemo(() => {
    const workshopTags = workshopAssignmentTags(workshops);
    return new Map(leads.map(lead => [lead.id, leadAssignmentTags(lead, workshopTags)]));
  }, [leads, workshops]);
  const leadTagOptions = useMemo(() => [...new Set(leads.flatMap(lead => lead.tags))].sort(), [leads]);
  const assignmentTagOptions = useMemo(() => [...new Set([...assignmentsByLead.values()].flat())].sort(), [assignmentsByLead]);
  const cities = useMemo(() => [...new Set(leads.map((lead) => lead.city.trim()).filter(Boolean))].sort(), [leads]);
  const leadsMatchingDetails = useMemo(() => {
    const query = leadSearch.trim().toLowerCase();
    const minimum = minMarks === "" ? null : Number(minMarks);
    const maximum = maxMarks === "" ? null : Number(maxMarks);
    return leads.filter((lead) => {
      if (!matchesLeadReportTags(lead, leadTags, assignmentTags, assignmentsByLead.get(lead.id) ?? [])) return false;
      if (city && lead.city !== city) return false;
      if (category && lead.priority !== category) return false;
      if (stage && lead.stage !== stage) return false;
      if (minimum !== null && lead.score < minimum) return false;
      if (maximum !== null && lead.score > maximum) return false;
      if (!query) return true;
      return [lead.name, lead.mobile, lead.email, lead.city, lead.interest, lead.source, lead.assignedTo, ...(lead.tags ?? [])]
        .some((value) => String(value ?? "").toLowerCase().includes(query));
    });
  }, [assignmentTags, assignmentsByLead, category, city, leadSearch, leadTags, leads, maxMarks, minMarks, stage]);
  const hasLeadFilters = Boolean(city || category || stage || minMarks || maxMarks || leadSearch.trim() || leadTags.length || assignmentTags.length);
  const matchingLeadIds = useMemo(() => new Set(leadsMatchingDetails.map((lead) => lead.id)), [leadsMatchingDetails]);
  const filtered = useMemo(() => {
    return filterCallReportRows(currentReport?.records ?? [], { salespeople: selectedSalespeople, campaign, status }, hasLeadFilters ? matchingLeadIds : undefined);
  }, [currentReport, selectedSalespeople, campaign, status, hasLeadFilters, matchingLeadIds]);
  const filteredLeadRows = useMemo(() => leadCallRows(filtered, leadsById, assignmentsByLead), [filtered, leadsById, assignmentsByLead]);
  const filteredLeads = filteredLeadRows.map(({ lead }) => lead);
  const statusOptions = useMemo(() => [...new Set([...(currentReport?.records ?? []).map(callReportStatus), ...(status ? [status] : [])])].sort(), [currentReport, status]);
  const statusCounts = useMemo(() => callReportStatusCounts(filtered), [filtered]);
  const summary = useMemo(() => callSummary(filtered), [filtered]);
  const staff = useMemo(() => salespersonCallRows(filtered), [filtered]);
  const journeys = useMemo(() => leadJourneyRows(filtered), [filtered]);
  const hours = useMemo(() => hourlyConnectionRows(filtered), [filtered]);
  const salespeople = [...new Map([...team.map((person) => [person.id, person.name] as const), ...records.map((record) => [record.salespersonId || record.salespersonName, record.salespersonName] as const)].filter(([id]) => id)).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const campaigns = [...new Set(records.map((record) => record.campaign).filter(Boolean))].sort();
  const wonLeadIds = new Set(leads.filter((lead) => lead.stage === "Won").map((lead) => lead.id));
  const converted = new Set(filtered.filter((record) => wonLeadIds.has(record.leadId)).map((record) => record.leadId)).size;
  const conversionRate = summary.uniqueLeads ? Math.round(converted / summary.uniqueLeads * 100) : 0;
  const alerts = staff.filter((row) => row.total < 10 || (row.total >= 5 && row.connectionRate < 20));
  const bestHour = [...hours].sort((a, b) => b.connectionRate - a.connectionRate || b.total - a.total)[0];
  const activeFilterCount = [city, category, stage, minMarks, maxMarks, leadSearch.trim(), selectedSalespeople.length, campaign, status, leadTags.length, assignmentTags.length].filter(Boolean).length;
  const todayRecords = useMemo(() => filterCallRecords(records, { from: today, to: today }), [records, today]);
  const liveTeam = useMemo(() => team.map((person) => {
    const rows = todayRecords.filter((record) => record.salespersonId === person.id || record.salespersonName === person.name);
    const performance = callSummary(rows); const callTarget = Math.max(1, Number(person.dailyCallTarget) || 50); const connectedTarget = Math.max(1, Number(person.dailyConnectedTarget) || 20);
    return { ...person, ...performance, callTarget, connectedTarget, callProgress: Math.min(100, Math.round(performance.total / callTarget * 100)), connectedProgress: Math.min(100, Math.round(performance.connected / connectedTarget * 100)), lastCallAt: [...rows].sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt))[0]?.startedAt || "" };
  }).sort((a,b)=>Number(b.isActive !== false && b.acceptingLeads !== false)-Number(a.isActive !== false && a.acceptingLeads !== false) || b.total-a.total), [team, todayRecords]);
  const leaderboard = useMemo(() => leaderboardRows(todayRecords, team.filter((person) => person.isActive !== false)), [team, todayRecords]);
  const reportDeliveries = useMemo(() => { const callflow = integrations.callflow && typeof integrations.callflow === "object" ? integrations.callflow as { managerReportDeliveries?: unknown } : {}; return Array.isArray(callflow.managerReportDeliveries) ? callflow.managerReportDeliveries as ManagerReportDelivery[] : []; }, [integrations]);

  async function saveReview() {
    if (reviewSaving) return;
    if (!reviewCallId || !reviewNote.trim()) return setReviewMessage("Select a call and add a coaching note.");
    if (reviewUrl && !/^https:\/\//i.test(reviewUrl)) return setReviewMessage("Recording reference must use a secure https URL.");
    const review: CallReview = { callId: reviewCallId, recordingUrl: reviewUrl.trim() || undefined, score: Math.min(5, Math.max(1, Number(reviewScore) || 3)), note: reviewNote.trim(), reviewedAt: new Date().toISOString() };
    setReviewSaving(true); setReviewMessage(""); const next = [review, ...reviews.filter((item) => item.callId !== review.callId)]; const callflow = integrations.callflow && typeof integrations.callflow === "object" ? integrations.callflow as Record<string, unknown> : {};
    const nextIntegrations = { ...integrations, callflow: { ...callflow, callReviews: next } }; const ok = await saveLiveState({ integrations: nextIntegrations });
    setReviewSaving(false); if (!ok) return setReviewMessage("Review could not be saved. Try again."); setIntegrations(nextIntegrations); setReviews(next); setReviewMessage("Review saved."); setReviewNote(""); setReviewUrl("");
  }

  function preset(days: number) {
    setFrom(dateInput(new Date(Date.now() - (days - 1) * 86_400_000)));
    setTo(today);
  }
  async function exportExcel() {
    if (!canExport) return;
    try {
      const XLSX = await import("xlsx");
      const workbook = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet([callReportHeaders, ...filtered.map((record) => [...callReportCells(record)])]);
      XLSX.utils.book_append_sheet(workbook, sheet, "Calls");
      const person = selectedSalespeople.length > 1 ? "selected-salespeople" : salespeople.find(([id]) => id === selectedSalespeople[0])?.[1] || "all-salespeople";
      XLSX.writeFile(workbook, `call-report-${person.replace(/[^a-z0-9_-]/gi, "-")}-${from}-to-${to}.xlsx`);
      setReportMessage(`${filtered.length} calls downloaded. Call times are in IST.`);
    } catch {
      setReportMessage("Could not download the call report. Try again.");
    }
  }
  const canExport = !reportLoading && !syncError && currentReport && !currentReport.failed;
  function exportLeadCsv() {
    if (!canExport || !csvColumns.length) return;
    const file = new Blob(["\uFEFF", callingReportLeadCsv(filteredLeadRows, csvColumns)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `lead-data-report-${from}-to-${to}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setReportMessage(`${filteredLeadRows.length} leads downloaded.`);
  }
  function resetLeadFilters() {
    setCity(""); setCategory(""); setStage(""); setMinMarks(""); setMaxMarks(""); setLeadSearch("");
    setLeadTags([]); setAssignmentTags([]);
  }

  return <AdminPlatformShell activeLabel="Call Analytics" description="Accurate Android call tracking, salesperson performance, conversion and lead-journey reporting." title="Call Analytics">
    {loading ? <div aria-live="polite" className="mb-4 rounded-2xl border border-indigo-100 bg-indigo-50 px-4 py-3 text-sm font-bold text-indigo-700">Loading live CallFlow analytics…</div> : null}
    <section className="rounded-2xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-end gap-3">
      <div className="flex gap-2">{[[1,"Today"],[7,"7 days"],[30,"30 days"]].map(([days,label]) => <button className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-black hover:bg-slate-50" key={String(label)} onClick={() => preset(Number(days))}>{label}</button>)}</div>
      <Field label="From"><input className={inputClass} type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
      <Field label="To"><input className={inputClass} type="date" value={to} onChange={(event) => setTo(event.target.value)} /></Field>
      <CheckboxMenu label="Salespersons" options={salespeople} selected={selectedSalespeople} onChange={setSelectedSalespeople} />
      <CheckboxMenu label="Lead Tags" options={leadTagOptions.map(tag => [tag, tag])} selected={leadTags} onChange={setLeadTags} />
      <CheckboxMenu label="Assignment Tags" options={assignmentTagOptions.map(tag => [tag, tag])} selected={assignmentTags} onChange={setAssignmentTags} />
      <Field label="Campaign"><select className={inputClass} value={campaign} onChange={(event) => setCampaign(event.target.value)}><option value="">All campaigns</option>{campaigns.map((name) => <option key={name}>{name}</option>)}</select></Field>
      <Field label="Status"><select className={inputClass} value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{statusOptions.map((value) => <option key={value}>{value}</option>)}</select></Field>
      <button disabled={loading} onClick={() => setRefreshVersion((value) => value + 1)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold disabled:opacity-40">Refresh calls</button>
      <button className="ml-auto inline-flex items-center gap-2 rounded-lg bg-slate-950 px-4 py-2.5 text-sm font-black text-white disabled:opacity-40" disabled={!canExport} onClick={exportExcel}><Download className="size-4" />Download call report</button>
      <CheckboxMenu label="Export lead CSV" options={leadCsvColumns.map(([label]) => [label, label])} selected={csvColumns} onChange={setCsvColumns}>
        <button type="button" onClick={exportLeadCsv} disabled={!canExport || !csvColumns.length} className="mt-3 w-full rounded-lg bg-emerald-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Export CSV</button>
      </CheckboxMenu>
    </div><p className="mt-3 text-sm text-slate-600">Dates and call times are in IST. The Excel download contains the calls shown below.</p>{!validRange ? <p role="alert" className="mt-2 text-sm text-rose-700">Select a valid From and To date.</p> : null}{reportLoading ? <p role="status" className="mt-2 text-sm text-slate-500">Loading calls for the selected dates…</p> : null}{currentReport?.failed ? <p role="alert" className="mt-2 text-sm text-rose-700">Could not load the call report. Retrying automatically…</p> : null}{validRange && !reportLoading && !currentReport?.failed && !filtered.length ? <p className="mt-2 text-sm text-slate-500">No synced calls match these filters. Try a wider date range or check phone sync.</p> : null}{reportMessage ? <p role="status" className="mt-2 text-sm font-semibold text-indigo-700">{reportMessage}</p> : null}</section>

    {syncError ? <p role="status" className="mt-4 rounded-xl bg-amber-50 p-4 text-sm font-bold text-amber-800">{syncError}</p> : null}
    <section className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <Header title="CallFlow call report" subtitle="Status, conversation notes and exact talk time · refreshes every 15 seconds"/>
      <div className="overflow-x-auto"><table className={tableClass}>
        <thead><tr>{["Lead / phone", "Salesperson", "Call time (IST)", "Status", "Talk time (seconds)", "Conversation notes"].map((label) => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{filtered.map((record) => {
          const [lead, phone, caller, time, callStatus, seconds, note] = callReportCells(record);
          return <tr key={reportRowKeys.get(record)}>
            <td><p className="font-black">{lead}</p><p className="text-xs text-slate-500">{phone}</p></td>
            <td>{caller}</td><td>{time}</td><td className="font-bold">{callStatus}</td><td>{seconds}</td>
            <td className="min-w-64 whitespace-pre-wrap break-words">{note}</td>
          </tr>;
        })}{!filtered.length && !reportLoading && !currentReport?.failed ? <TableEmpty columns={6}/> : null}</tbody>
      </table></div>
    </section>

    <section className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-black text-slate-950">Deep lead filters</h2><p className="text-xs font-semibold text-slate-500">Every selected filter is combined, so only leads matching all conditions are shown.</p></div><button className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-black disabled:opacity-40" disabled={!activeFilterCount} onClick={() => { resetLeadFilters(); setSelectedSalespeople([]); setCampaign(""); setStatus(""); }}>Clear all filters</button></div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        <Field label="City"><select className={inputClass} value={city} onChange={(event) => setCity(event.target.value)}><option value="">All cities</option>{cities.map((value) => <option key={value}>{value}</option>)}</select></Field>
        <Field label="Category"><select className={inputClass} value={category} onChange={(event) => setCategory(event.target.value as "" | LeadPriority)}><option value="">All categories</option><option>Hot</option><option>Warm</option><option>Cold</option></select></Field>
        <Field label="Stage"><select className={inputClass} value={stage} onChange={(event) => setStage(event.target.value as "" | LeadStage)}><option value="">All stages</option>{["New Leads","Contacted","Qualified","Proposal","Won","Lost"].map((value) => <option key={value}>{value}</option>)}</select></Field>
        <Field label="Min marks"><input className={inputClass} min="0" max="100" placeholder="0" type="number" value={minMarks} onChange={(event) => setMinMarks(event.target.value)} /></Field>
        <Field label="Max marks"><input className={inputClass} min="0" max="100" placeholder="100" type="number" value={maxMarks} onChange={(event) => setMaxMarks(event.target.value)} /></Field>
        <label className="grid gap-1 text-xs font-black uppercase text-slate-500 sm:col-span-2"><span>Search lead</span><input className={inputClass} placeholder="Name, mobile, source, tag..." value={leadSearch} onChange={(event) => setLeadSearch(event.target.value)} /></label>
      </div>
      <p className="mt-3 text-sm font-black text-emerald-800">{filteredLeads.length} of {leads.length} leads match {activeFilterCount ? `${activeFilterCount} active filter${activeFilterCount === 1 ? "" : "s"}` : "the current view"}.</p>
    </section>

    <section className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">
      <Kpi icon={UsersRound} label="Matching leads" value={filteredLeads.length}/><Kpi icon={PhoneCall} label="Total calls" value={summary.total}/>{statusCounts.map(([label, count]) => <Kpi key={label} icon={PhoneCall} label={label} value={count}/>)}<Kpi icon={Timer} label="Talk time" value={duration(summary.totalTalkSeconds)}/><Kpi icon={Clock3} label="Avg talk" value={duration(summary.averageTalkSeconds)}/><Kpi icon={BarChart3} label="Conversion" value={`${conversionRate}%`}/>
    </section>

    <div className="mt-5 grid gap-5 xl:grid-cols-2">
      <Panel title="Connection by calling hour" subtitle={bestHour ? `Best slot: ${String(bestHour.hour).padStart(2,"0")}:00 · ${bestHour.connectionRate}% connected` : "No calls in selected range"}>
        <div className="space-y-3">{hours.map((row) => <div className="grid grid-cols-[62px_1fr_76px] items-center gap-3" key={row.hour}><span className="text-sm font-black">{String(row.hour).padStart(2,"0")}:00</span><div className="h-3 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${row.connectionRate}%` }} /></div><span className="text-right text-xs font-black">{row.connected}/{row.total} · {row.connectionRate}%</span></div>)}{!hours.length ? <Empty /> : null}</div>
      </Panel>
      <Panel title="Manager attention" subtitle="Automatic low-activity and low-connection alerts">
        <div className="space-y-2">{alerts.map((row) => <div className="flex items-center justify-between rounded-xl border border-rose-100 bg-rose-50 p-3" key={row.name}><div><p className="font-black text-slate-900">{row.name}</p><p className="text-xs font-bold text-rose-700">{row.total < 10 ? `Only ${row.total} calls` : `Connection rate ${row.connectionRate}%`}</p></div><AlertTriangle className="size-5 text-rose-600" /></div>)}{!alerts.length ? <p className="rounded-xl bg-emerald-50 p-4 text-sm font-black text-emerald-700">No performance alerts for this range.</p> : null}</div>
      </Panel>
    </div>

    <section className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white"><Header title="Manager live team status" subtitle="Today’s targets, availability and latest CallFlow activity"/><div className="overflow-x-auto"><table className={tableClass}><thead><tr>{["Salesperson","Status","Call target","Connected target","Connection","Talk time","Last call"].map((value)=><th key={value}>{value}</th>)}</tr></thead><tbody>{liveTeam.map((row)=><tr key={row.id}><td className="font-black">{row.name}</td><td><span className={`rounded-full px-2.5 py-1 text-xs font-black ${row.isActive === false ? "bg-slate-100 text-slate-600" : row.acceptingLeads === false ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>{row.isActive === false ? "Inactive" : row.acceptingLeads === false ? "Off duty" : "On duty"}</span></td><td><p className="font-black">{row.total}/{row.callTarget} · {row.callProgress}%</p><div className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-indigo-500" style={{width:`${row.callProgress}%`}}/></div></td><td><p className="font-black">{row.connected}/{row.connectedTarget} · {row.connectedProgress}%</p><div className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-emerald-500" style={{width:`${row.connectedProgress}%`}}/></div></td><td>{row.connectionRate}%</td><td>{duration(row.totalTalkSeconds)}</td><td>{displayDate(row.lastCallAt)}</td></tr>)}{!liveTeam.length?<TableEmpty columns={7}/>:null}</tbody></table></div></section>

    <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5"><Header title="Automatic manager reports" subtitle="Daily and weekly delivery history generated by the CallFlow scheduler"/><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{reportDeliveries.slice(0,12).map((report)=><div className="rounded-xl border border-slate-100 p-4" key={report.id}><div className="flex items-center justify-between"><p className="font-black capitalize">{report.period} report</p><span className={`rounded-full px-2.5 py-1 text-xs font-black ${report.delivered?"bg-emerald-50 text-emerald-700":report.deliveryConfigured?"bg-rose-50 text-rose-700":"bg-amber-50 text-amber-700"}`}>{report.delivered?"Delivered":report.deliveryConfigured?"Failed":"Webhook needed"}</span></div><p className="mt-2 text-sm font-bold text-slate-500">{report.date} · {displayDate(report.generatedAt)}</p><p className="mt-2 text-sm font-black">{report.summary?.total??0} calls · {report.summary?.connected??0} connected · {report.summary?.connectionRate??0}%</p></div>)}{!reportDeliveries.length?<p className="rounded-xl bg-slate-50 p-4 text-sm font-bold text-slate-500">No scheduled reports generated yet. Configure CRON_SECRET and CALLFLOW_DAILY_REPORT_WEBHOOK_URL before deployment.</p>:null}</div></section>

    <section className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white"><Header title="Quality leaderboard" subtitle="Balanced score: call target 40%, connected target 30%, connection quality 20%, conversions 10%"/><div className="overflow-x-auto"><table className={tableClass}><thead><tr>{["Rank","Salesperson","Score","Calls target","Connected target","Rate","Conversions"].map((value)=><th key={value}>{value}</th>)}</tr></thead><tbody>{leaderboard.map((row)=><tr key={row.id}><td className="text-xl font-black">#{row.rank}</td><td className="font-black">{row.name}</td><td className="font-black text-indigo-700">{row.score}/100</td><td>{row.callProgress}%</td><td>{row.connectedProgress}%</td><td>{row.connectionRate}%</td><td>{row.conversions}</td></tr>)}{!leaderboard.length?<TableEmpty columns={7}/>:null}</tbody></table></div></section>

    <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5"><Header title="Call quality review" subtitle="Attach an authorized recording reference and save manager coaching feedback. CallFlow does not secretly record calls."/><div className="grid gap-3 lg:grid-cols-4"><Field label="Call"><select className={inputClass} value={reviewCallId} onChange={(event)=>setReviewCallId(event.target.value)}><option value="">Select call</option>{records.slice().reverse().slice(0,200).map((record)=><option key={record.id} value={record.id}>{record.leadName} · {record.salespersonName} · {displayDate(record.startedAt)}</option>)}</select></Field><Field label="Secure recording URL"><input className={inputClass} inputMode="url" placeholder="https://provider/..." value={reviewUrl} onChange={(event)=>setReviewUrl(event.target.value)}/></Field><Field label="Quality score"><select className={inputClass} value={reviewScore} onChange={(event)=>setReviewScore(event.target.value)}>{[1,2,3,4,5].map((score)=><option key={score} value={score}>{score} / 5</option>)}</select></Field><Field label="Coaching note"><input className={inputClass} maxLength={500} value={reviewNote} onChange={(event)=>setReviewNote(event.target.value)}/></Field></div><div className="mt-3 flex flex-wrap items-center gap-3"><button className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50" disabled={reviewSaving} onClick={saveReview} type="button">{reviewSaving ? "Saving review…" : "Save review"}</button>{reviewMessage?<span aria-live="polite" className="text-sm font-bold text-slate-600">{reviewMessage}</span>:null}</div><div className="mt-4 space-y-2">{reviews.slice(0,20).map((review)=>{const call=records.find((record)=>record.id===review.callId);return <div className="rounded-xl border border-slate-100 p-3" key={review.callId}><p className="font-black">{call?.leadName || review.callId} · {review.score}/5</p><p className="break-words text-sm text-slate-600">{review.note}</p>{review.recordingUrl?<a className="inline-block py-1 text-sm font-black text-indigo-700 underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500" href={review.recordingUrl} rel="noreferrer" target="_blank">Open authorized recording</a>:null}</div>})}{!reviews.length && !loading?<p className="rounded-xl bg-slate-50 p-4 text-sm font-bold text-slate-500">No calls have been reviewed yet.</p>:null}</div></section>

    <section className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white"><Header title="Salesperson call performance" subtitle="Calls, connection rate, unique leads and talk time"/><div className="overflow-x-auto"><table className={tableClass}><thead><tr>{["Salesperson","Calls","Connected","Rate","Unique leads","Talk time","Avg talk"].map((value)=><th key={value}>{value}</th>)}</tr></thead><tbody>{staff.map((row)=><tr key={row.name}><td className="font-black">{row.name}</td><td>{row.total}</td><td>{row.connected}</td><td>{row.connectionRate}%</td><td>{row.uniqueLeads}</td><td>{duration(row.totalTalkSeconds)}</td><td>{duration(row.averageTalkSeconds)}</td></tr>)}{!staff.length?<TableEmpty columns={7}/>:null}</tbody></table></div></section>

    <section className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white"><Header title="Lead call journey" subtitle="Attempts, total conversation and latest outcome per lead"/><div className="overflow-x-auto"><table className={tableClass}><thead><tr>{["Lead","Salesperson","Attempts","Connected","Talk time","First call","Last call","Latest outcome"].map((value)=><th key={value}>{value}</th>)}</tr></thead><tbody>{journeys.slice(0,200).map((row)=><tr key={row.leadId}><td><p className="font-black">{row.leadName}</p><p className="text-xs text-slate-500">{row.phone}</p></td><td>{row.salesperson}</td><td>{row.attempts}</td><td>{row.connected}</td><td>{duration(row.totalTalkSeconds)}</td><td>{displayDate(row.firstCallAt)}</td><td>{displayDate(row.lastCallAt)}</td><td className="font-bold">{row.lastOutcome}</td></tr>)}{!journeys.length?<TableEmpty columns={8}/>:null}</tbody></table></div></section>

    <section className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white"><Header title="Filtered leads report" subtitle="One row per CRM lead with matching calls. The CSV shows attempts and the latest call within the selected filters."/><div className="overflow-x-auto"><table className={tableClass}><thead><tr>{["Lead","City","Marks","Category","Stage","Source","Interest","Owner"].map((value)=><th key={value}>{value}</th>)}</tr></thead><tbody>{filteredLeads.map((lead)=><tr key={lead.id}><td><p className="font-black">{lead.name}</p><p className="text-xs text-slate-500">{lead.mobile}{lead.email ? ` · ${lead.email}` : ""}</p></td><td>{lead.city || "—"}</td><td><span className="font-black">{lead.score}</span>/100</td><td>{lead.priority || "—"}</td><td>{lead.stage}</td><td>{lead.source || "—"}</td><td>{lead.interest || "—"}</td><td>{lead.assignedTo || "Unassigned"}</td></tr>)}{!filteredLeads.length?<tr><td className="text-center font-bold text-slate-400" colSpan={8}>No leads match all selected filters.</td></tr>:null}</tbody></table></div></section>
  </AdminPlatformShell>;
}

const inputClass = "min-w-36 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold outline-none focus:border-emerald-500";
const tableClass = "w-full min-w-[900px] text-left text-sm [&_th]:bg-slate-50 [&_th]:px-5 [&_th]:py-3 [&_th]:text-xs [&_th]:uppercase [&_th]:text-slate-500 [&_td]:border-t [&_td]:border-slate-100 [&_td]:px-5 [&_td]:py-4";
function Field({label,children}:{label:string;children:ReactNode}){return <label className="grid gap-1 text-xs font-black uppercase text-slate-500"><span>{label}</span>{children}</label>}
function Kpi({icon:Icon,label,value}:{icon:typeof PhoneCall;label:string;value:number|string}){return <div className="rounded-xl border border-slate-200 bg-white p-4"><Icon className="size-5 text-emerald-600"/><p className="mt-3 text-2xl font-black">{value}</p><p className="mt-1 text-[10px] font-black uppercase text-slate-500">{label}</p></div>}
function Panel({title,subtitle,children}:{title:string;subtitle:string;children:ReactNode}){return <section className="rounded-2xl border border-slate-200 bg-white p-5"><Header title={title} subtitle={subtitle}/>{children}</section>}
function Header({title,subtitle}:{title:string;subtitle:string}){return <div className="p-5"><h3 className="text-xl font-black">{title}</h3><p className="mt-1 text-sm font-semibold text-slate-500">{subtitle}</p></div>}
function Empty(){return <p className="py-8 text-center text-sm font-bold text-slate-400">No call data for the selected filters.</p>}
function TableEmpty({columns}:{columns:number}){return <tr><td className="text-center font-bold text-slate-400" colSpan={columns}>No call data for the selected filters.</td></tr>}

function CheckboxMenu({label, options, selected, onChange, children}: {
  label: string;
  options: ReadonlyArray<readonly [string, string]>;
  selected: string[];
  onChange: (values: string[]) => void;
  children?: ReactNode;
}) {
  return <details className="relative">
    <summary className={`${inputClass} cursor-pointer`}>{label}{selected.length ? ` (${selected.length})` : ""}</summary>
    <div className="absolute left-0 z-20 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-lg border border-slate-200 bg-white p-3 shadow-lg">
      <div className="mb-2 flex justify-between gap-2">
        <button type="button" className="text-xs font-bold text-slate-700" onClick={() => onChange(options.map(([value]) => value))}>Select all</button>
        <button type="button" className="text-xs font-bold text-slate-700" onClick={() => onChange([])}>Clear selection</button>
      </div>
      <div className="max-h-60 space-y-2 overflow-y-auto">
        {options.map(([value, text]) => <label key={value} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 accent-emerald-700" checked={selected.includes(value)}
            onChange={event => onChange(event.target.checked ? [...selected, value] : selected.filter(item => item !== value))} />
          <span>{text}</span>
        </label>)}
        {!options.length && <p className="text-xs text-slate-500">No options available.</p>}
      </div>
      {children}
    </div>
  </details>;
}
