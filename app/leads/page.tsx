"use client";

import { WorkshopTagFilter, useWorkshopTagFilter } from "@/components/workshop-tag-filter";
import { LeadCampaignDetails } from "@/components/lead-campaign-details";

import { callFlowDispositions } from "@/lib/callflow-connector";
import { newestFirstByCreatedAt } from "@/lib/lead-sort";
import { latestLeadCallStatus, normalizeCallStatus } from "@/lib/lead-call-status";
import { AdminPlatformShell } from "@/components/admin-platform-shell";
import { ConfirmDialog } from "@/components/dashboard/confirm-dialog";
import { internationalPhone, leadPhoneKey } from "@/lib/phone-number";
import { createLeadActivity, createLeadId, nextPendingFollowUp, normalizeLead, normalizeLeadMobile } from "@/lib/lead-utils";
import { fetchLeadActionData, fetchLeadManagementState, saveLiveState, writeLiveStateToLocalStorage } from "@/lib/live-state";
import type { AttendanceSession, Lead, LeadFollowUp, LeadPriority, LeadStage } from "@/lib/types";
import { sheetOwnerResolver } from "@/lib/sheet-owner";
import { readWorkshopRows } from "@/lib/workshop-import";
import { resolveSmartLeadAssignment, type WorkshopLeadAssignmentRule } from "@/lib/workshop-lead-assignment";
import { findSalesPersonByCode, salesPersonCodeFromId } from "@/lib/sales-person-code";
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  CalendarClock,
  Check,
  CircleDollarSign,
  Download,
  Flame,
  KanbanSquare,
  List,
  Phone,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserCheck,
  UserRound,
  UsersRound,
  X
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";

type SalesPerson = { id: string; mobile?: string; acceptingLeads?: boolean; isActive: boolean; name: string; salesPersonCode?: string };
type Workshop = { id: string; name: string; transferLeadToCrm?: boolean; assignedSalesPersonIds?: string[]; assignedSalesPersonId?: string; leadAssignmentRules?: WorkshopLeadAssignmentRule[] };
type ClientRecord = {
  city: string;
  country: string;
  dob: string;
  email: string;
  gender: string;
  id: number;
  mobile: string;
  name: string;
  occupation: string;
  state: string;
  status: "Active";
};
type QueueScope = "all" | "today" | "overdue" | "unassigned" | "blocked";
type ViewMode = "list" | "pipeline";
type LeadDateType = "created" | "updated" | "lastActivity" | "followUp";

const stages: LeadStage[] = ["New Leads", "Contacted", "Not Contacted but Msg Sent", "Qualified", "Proposal", "Won", "Lost"];
const stageLabel = (stage: LeadStage) => stage === "Won" ? "Won - Closed" : stage === "Lost" ? "Not interested" : stage;
const activeStages: LeadStage[] = ["New Leads", "Contacted", "Not Contacted but Msg Sent", "Qualified", "Proposal"];
const inputClass = "w-full rounded-lg border border-slate-200 bg-white px-3.5 py-3 text-sm font-semibold outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100";
const priorityStyle: Record<LeadPriority, string> = {
  Cold: "bg-sky-50 text-sky-700",
  Hot: "bg-rose-50 text-rose-700",
  Warm: "bg-amber-50 text-amber-700"
};
const stageStyle: Record<LeadStage, string> = {
  Contacted: "bg-sky-50 text-sky-700",
  "Not Contacted but Msg Sent": "bg-cyan-50 text-cyan-700",
  Lost: "bg-slate-100 text-slate-600",
  "New Leads": "bg-violet-50 text-violet-700",
  Proposal: "bg-amber-50 text-amber-700",
  Qualified: "bg-indigo-50 text-indigo-700",
  Won: "bg-emerald-50 text-emerald-700"
};
export default function LeadsPage() {
  const [importOpen, setImportOpen] = useState(false);
  const [importWorkshopId, setImportWorkshopId] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState("");
  const [leads, setLeads] = useState<Lead[]>([]);
  const [salesPeople, setSalesPeople] = useState<SalesPerson[]>([]);
  const [workshops, setWorkshops] = useState<Workshop[]>([]);
  const workshopTagFilter = useWorkshopTagFilter(workshops);
  const [attendanceSessions, setAttendanceSessions] = useState<AttendanceSession[]>([]);
  const [workshopsLoaded, setWorkshopsLoaded] = useState(false);
  const [loadingWorkshops, setLoadingWorkshops] = useState(false);
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState<string>("All");
  const [sourceFilter, setSourceFilter] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("All");
  const [scope, setScope] = useState<QueueScope>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [bulkDeleteIds, setBulkDeleteIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Lead | null>(null);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkOwnerId, setBulkOwnerId] = useState("");
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [followUpType, setFollowUpType] = useState<LeadFollowUp["type"]>("Call");
  const [followUpAt, setFollowUpAt] = useState("");
  const [followUpNote, setFollowUpNote] = useState("");
  const [dateType, setDateType] = useState<LeadDateType>("created");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    let disposed = false;
    setLoading(true);
    setLoadError("");
    void fetchLeadManagementState(controller.signal).then((state) => {
      if (disposed) return;
      setLeads(state.leads!.map(normalizeLead));
      setSalesPeople((state.salesPeople as SalesPerson[] ?? []).filter((person) => person.isActive !== false));
    }).catch(() => {
      if (!disposed) setLoadError("Could not load leads. Please retry.");
    }).finally(() => {
      clearTimeout(timeout);
      if (!disposed) setLoading(false);
    });
    return () => { disposed = true; clearTimeout(timeout); controller.abort(); };
  }, [reloadKey]);

  useEffect(() => { setPage(1); }, [search, stageFilter, sourceFilter, ownerFilter, scope, dateType, fromDate, toDate]);

  const selectedLead = leads.find((lead) => lead.id === selectedId) ?? null;
  const today = kolkataDay(Date.now());
  const todayCount = leads.filter((lead) => (kolkataDay(Date.parse(lead.createdAt)) === today)).length;
  const overdueCount = leads.filter(hasOverdueFollowUp).length;
  const unassignedCount = leads.filter((lead) => !lead.assignedTo && !["Won", "Lost"].includes(lead.stage)).length;
  const blockedCount = leads.filter((lead) => lead.blocked).length;
  const openPipelineValue = leads.filter((lead) => activeStages.includes(lead.stage)).reduce((sum, lead) => sum + lead.revenuePotential, 0);

  const sources = useMemo(() => [...new Set(leads.map((lead) => lead.source).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [leads]);

  const callStatuses = useMemo(() => {
    const options = new Map(callFlowDispositions.map(([, code, label]) => [normalizeCallStatus(code), label as string]));
    for (const lead of leads) {
      const status = latestLeadCallStatus(lead);
      if (status && !options.has(status)) options.set(status, status.replace(/\b\w/g, letter => letter.toUpperCase()));
    }
    return [...options].map(([value, label]) => ({ value, label }));
  }, [leads]);

  const sortedLeads = useMemo(() => newestFirstByCreatedAt(leads), [leads]);
  const filteredLeads = useMemo(() => {
    const query = search.trim().toLowerCase();
    return sortedLeads.filter((lead) => {
      if (sourceFilter && lead.source !== sourceFilter) return false;
      if (stageFilter.startsWith("call:") ? latestLeadCallStatus(lead) !== stageFilter.slice(5) : stageFilter !== "All" && lead.stage !== stageFilter) return false;
      if (ownerFilter !== "All" && (ownerFilter === "Unassigned" ? Boolean(lead.assignedTo) : lead.assignedTo !== ownerFilter)) return false;
      if (scope === "today" && !(kolkataDay(Date.parse(lead.createdAt)) === today)) return false;
      if (scope === "overdue" && !hasOverdueFollowUp(lead)) return false;
      if (scope === "unassigned" && (lead.assignedTo || ["Won", "Lost"].includes(lead.stage))) return false;
      if (scope === "blocked" && !lead.blocked) return false;
      const dateValue = leadDateValue(lead, dateType);
      if (fromDate && (!dateValue || dateValue < startOfDay(fromDate))) return false;
      if (toDate && (!dateValue || dateValue > endOfDay(toDate))) return false;
      if (!query) return true;
      return [lead.name, lead.mobile, lead.email, lead.city, lead.source, lead.interest, lead.assignedTo, ...(lead.tags ?? [])]
        .some((value) => String(value ?? "").toLowerCase().includes(query));
    });
  }, [today, dateType, fromDate, sortedLeads, ownerFilter, scope, search, sourceFilter, stageFilter, toDate]);

  const pageCount = Math.max(1, Math.ceil(filteredLeads.length / 100));
  const currentPage = Math.min(page, pageCount);
  const visibleLeads = filteredLeads.slice((currentPage - 1) * 100, currentPage * 100);

  const pastedRows = useMemo(() => parsePastedRows(pasteText), [pasteText]);
  const pastedSummary = useMemo(() => summarizeImportRows(pastedRows, leads), [leads, pastedRows]);

  async function persist(next: Lead[], successMessage?: string) {
    if (loading || loadError) return;
    setLeads(next);
    const saved = await saveLiveState({ leads: next });
    setMessage(saved ? successMessage || "Lead saved." : "Changes could not be saved to CFL. Check the connection and retry before closing.");
  }

  function updateLead(id: string, patch: Partial<Lead>, activity?: { message: string; type: Parameters<typeof createLeadActivity>[0] }) {
    const now = new Date().toISOString();
    void persist(leads.map((lead) => {
      if (lead.id !== id) return lead;
      return normalizeLead({
        ...lead,
        ...patch,
        activities: activity ? [createLeadActivity(activity.type, activity.message), ...(lead.activities ?? [])] : lead.activities,
        lastActivityAt: activity ? now : lead.lastActivityAt,
        updatedAt: now
      });
    }));
  }

  function assignmentPatch(ownerId: string) {
    const owner = salesPeople.find((person) => person.id === ownerId);
    return {
      assignedSalesPersonCode: owner ? owner.salesPersonCode || salesPersonCodeFromId(owner.id) : undefined,
      assignedSalesPersonId: owner?.id,
      assignedTo: owner?.name || ""
    };
  }

  function bulkAssign() {
    if (!selectedLeadIds.length) return;
    const patch = assignmentPatch(bulkOwnerId);
    const selected = new Set(selectedLeadIds);
    const now = new Date().toISOString();
    const next = leads.map((lead) => selected.has(lead.id) ? normalizeLead({
      ...lead,
      ...patch,
      activities: [createLeadActivity("assignment", patch.assignedTo ? `Bulk transferred to ${patch.assignedTo}.` : "Bulk transfer cleared the owner."), ...(lead.activities ?? [])],
      lastActivityAt: now,
      updatedAt: now
    }) : lead);
    void persist(next, `${selectedLeadIds.length} leads ${patch.assignedTo ? `transferred to ${patch.assignedTo}` : "moved to Unassigned"}.`);
    setSelectedLeadIds([]);
    setBulkOwnerId("");
  }

  async function deleteSelectedLeads() {
    if (deleting || !bulkDeleteIds.length) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const response = await fetch("/api/state", {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadIds: bulkDeleteIds })
      });
      if (!response.ok) throw new Error("Could not delete leads. Please retry.");
      const deleted = new Set(bulkDeleteIds);
      const next = leads.filter((lead) => !deleted.has(lead.id));
      setLeads(next);
      writeLiveStateToLocalStorage({ leads: next });
      setSelectedLeadIds((ids) => ids.filter((id) => !deleted.has(id)));
      if (selectedId && deleted.has(selectedId)) setSelectedId(null);
      setMessage(`${bulkDeleteIds.length} selected leads deleted.`);
      setBulkDeleteIds([]);
    } catch {
      setDeleteError("Could not delete leads. Please retry.");
    } finally { setDeleting(false); }
  }

  function bulkBlock() {
    if (!selectedLeadIds.length) return;
    const selected = new Set(selectedLeadIds);
    const now = new Date().toISOString();
    const next = leads.map((lead) => selected.has(lead.id) ? normalizeLead({
      ...lead,
      blocked: true,
      blockedAt: now,
      blockedBy: "Admin",
      blockReason: lead.blockReason || "Blocked through bulk action",
      activities: [createLeadActivity("block", "Lead blocked through bulk action."), ...(lead.activities ?? [])],
      updatedAt: now
    }) : lead);
    void persist(next, `${selectedLeadIds.length} leads blocked.`);
    setSelectedLeadIds([]);
  }

  function toggleLeadBlock(lead: Lead, reason: string) {
    const blocked = !lead.blocked;
    updateLead(lead.id, {
      blocked,
      blockedAt: blocked ? new Date().toISOString() : undefined,
      blockedBy: blocked ? "Admin" : undefined,
      blockReason: blocked ? reason.trim() || "Blocked by admin" : undefined
    }, { message: blocked ? `Lead blocked: ${reason.trim() || "Blocked by admin"}.` : "Lead unblocked.", type: "block" });
  }

  function changeStage(lead: Lead, nextStage: LeadStage) {
    if (lead.blocked) {
      setMessage("Unblock this lead before changing its stage.");
      return;
    }
    if (nextStage === "Lost" && !lead.lostReason) {
      setSelectedId(lead.id);
      setMessage("Add a reason in lead details before marking this lead Not interested.");
      return;
    }
    updateLead(lead.id, { stage: nextStage }, { message: `Stage changed from ${stageLabel(lead.stage)} to ${stageLabel(nextStage)}.`, type: "stage" });
  }

  function moveStage(lead: Lead, direction: -1 | 1) {
    const current = stages.indexOf(lead.stage);
    const next = stages[Math.max(0, Math.min(stages.length - 1, current + direction))];
    if (next) changeStage(lead, next);
  }

  function addNote() {
    if (!selectedLead || !note.trim()) return;
    const value = note.trim();
    updateLead(selectedLead.id, { notes: [value, ...(selectedLead.notes ?? [])] }, { message: value, type: "note" });
    setNote("");
  }

  function addFollowUp() {
    if (selectedLead?.blocked) {
      setMessage("Unblock this lead before scheduling a follow-up.");
      return;
    }
    if (!selectedLead || !followUpAt) {
      setMessage("Select a follow-up date and time.");
      return;
    }
    const dueAt = new Date(followUpAt).toISOString();
    const followUp: LeadFollowUp = {
      completed: false,
      createdAt: new Date().toISOString(),
      dueAt,
      id: `followup-${Date.now().toString(36)}`,
      note: followUpNote.trim(),
      type: followUpType
    };
    updateLead(
      selectedLead.id,
      { followUps: [followUp, ...(selectedLead.followUps ?? [])], nextFollowUp: dueAt },
      { message: `${followUpType} follow-up scheduled for ${formatDateTime(dueAt)}.`, type: "follow_up" }
    );
    setFollowUpAt("");
    setFollowUpNote("");
  }

  function completeFollowUp(lead: Lead, id: string) {
    const followUps = (lead.followUps ?? []).map((item) => item.id === id ? { ...item, completed: true, completedAt: new Date().toISOString() } : item);
    updateLead(lead.id, { followUps, nextFollowUp: nextPendingFollowUp(followUps)?.dueAt ?? "" }, { message: "Follow-up completed.", type: "follow_up" });
  }

  async function openWorkshopAction(action: "create" | "import") {
    if (!workshopsLoaded) {
      setLoadingWorkshops(true);
      try {
        const data = await fetchLeadActionData("workshops");
        setWorkshops(data.workshops as Workshop[]);
        setAttendanceSessions((data.attendanceSessions as AttendanceSession[]).filter(session => session.published));
        setWorkshopsLoaded(true);
      } catch {
        setMessage("Could not load workshops. Please retry.");
        return;
      } finally {
        setLoadingWorkshops(false);
      }
    }
    if (action === "create") setCreateOpen(true);
    else setImportOpen(true);
  }

  async function convertToClient(lead: Lead) {
    let clients: ClientRecord[];
    try {
      clients = (await fetchLeadActionData("clients")).clients as ClientRecord[];
    } catch {
      setMessage("Could not load clients. Please retry.");
      return;
    }
    const existing = clients.find((client) => normalizeLeadMobile(client.mobile) === normalizeLeadMobile(lead.mobile));
    let clientId = existing?.id ?? Date.now();
    if (!existing) {
      const client: ClientRecord = {
        city: lead.city,
        country: lead.country || "India",
        dob: "",
        email: lead.email,
        gender: "",
        id: clientId,
        mobile: lead.mobile,
        name: lead.name,
        occupation: "",
        state: lead.state,
        status: "Active"
      };
      try {
        const response = await fetch("/api/crm/clients", {
          body: JSON.stringify(client),
          headers: { "Content-Type": "application/json" },
          method: "POST"
        });
        const data = await response.json().catch(() => ({}));
        if (response.ok && data.client?.id) clientId = Number(data.client.id) || clientId;
        if (!response.ok && response.status !== 400 && response.status !== 409) throw new Error(data.error || "Client conversion failed.");
      } catch (error) {
        setMessage(error instanceof Error ? `${error.message} Saved to local client list.` : "Saved to local client list.");
      }
      const nextClients = [client, ...clients];
      await saveLiveState({ clients: nextClients });
    }
    updateLead(lead.id, { convertedClientId: String(clientId), stage: "Won" }, { message: `Converted to client #${clientId}.`, type: "conversion" });
    setMessage(existing ? "Existing client linked and lead marked Won - Closed." : "Lead converted to client successfully.");
  }

  function deleteLead() {
    if (!deleteTarget) return;
    const next = leads.filter((lead) => lead.id !== deleteTarget.id);
    if (selectedId === deleteTarget.id) setSelectedId(null);
    setDeleteTarget(null);
    void persist(next, "Lead deleted.");
  }

  function exportCsv() {
    const rows = filteredLeads.map((lead) => [lead.name, lead.mobile, lead.email, lead.city, lead.source, lead.interest ?? "", stageLabel(lead.stage), lead.priority ?? "Warm", lead.assignedTo, lead.nextFollowUp, lead.createdAt]);
    const csv = [["Name", "Mobile", "Email", "City", "Source", "Interest", "Stage", "Priority", "Owner", "Next Follow-up", "Created"], ...rows]
      .map((row) => row.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");
    download(csv, "lead-pipeline.csv");
  }

  function downloadImportSample() {
    const csv = [
      ["Name", "Mobile", "Email", "City", "Country", "Source", "Workshop", "Stage", "Priority", "Sales Person"],
      ["Sample Lead", "9876543210", "sample@example.com", "Surat", "India", "Referral", "Healthy Forever", "New", "Warm", ""]
    ].map((row) => row.map((value) => `"${value.replace(/"/g, '""')}"`).join(",")).join("\n");
    download(csv, "lead-import-sample.csv");
    setMessage("Lead import sample downloaded.");
  }

  async function processImportRows(rows: Record<string, unknown>[], importSource: "Excel Paste" | "Spreadsheet Import", workshop?: Workshop) {
    const byMobile = new Map(leads.map((lead) => [normalizeLeadMobile(lead.mobile), lead]));
    let processed = 0;
    let invalid = 0;
    const resolveOwner = sheetOwnerResolver(salesPeople);
    rows.slice(0, 10_000).forEach((row, index) => {
      const mobile = leadPhoneKey(pickImportValue(row, ["mobile", "phone", "contact", "mobile no", "phone number"]));
      const name = pickImportValue(row, ["name", "full name", "lead name", "client name"]);
      if (!mobile || !name) { invalid += 1; return; }
      const explicit = resolveOwner(row, mobile, index + 1);
      const decision = !explicit && workshop?.transferLeadToCrm ? resolveSmartLeadAssignment({
        id: mobile, city: pickImportValue(row, ["city"]), state: pickImportValue(row, ["state"]),
        pincode: pickImportValue(row, ["pincode", "pin code", "postal code"]),
        workshopId: workshop.id, workshopTitle: workshop.name, source: importSource,
        createdAt: new Date().toISOString()
      }, workshop.leadAssignmentRules, salesPeople, Array.from(byMobile.values()), workshop.assignedSalesPersonIds?.length ? workshop.assignedSalesPersonIds : workshop.assignedSalesPersonId, "unassigned") : undefined;
      const codeOwner = explicit ?? (decision ? salesPeople.find(person => person.id === decision.salesPersonId) : undefined);
      const importedOwner = codeOwner?.name || "";
      const existing = byMobile.get(mobile);
      if (existing) {
        const transfer = explicit && existing.assignedSalesPersonId !== explicit.id;
        const assign = explicit || (!existing.assignedTo && !existing.assignedSalesPersonId && codeOwner);
        byMobile.set(mobile, normalizeLead({
          ...existing,
          ...(assign ? assignmentPatch(assign.id) : {}),
          ...(transfer ? { activities: [createLeadActivity("assignment", `Assigned to ${explicit.name} from spreadsheet.`), ...(existing.activities ?? [])] } : {}),
          city: existing.city || pickImportValue(row, ["city"]), email: existing.email || pickImportValue(row, ["email", "email id"]),
          interest: workshop?.name || existing.interest || pickImportValue(row, ["interest", "workshop"]),
          sourceDetails: [...new Set([importSource, ...(existing.sourceDetails ?? [])])], updatedAt: new Date().toISOString()
        }));
      } else {
        const now = new Date().toISOString();
        byMobile.set(mobile, normalizeLead({
          activities: [createLeadActivity("created", `Lead imported from ${importSource.toLowerCase()}.`)],
          assignedSalesPersonCode: codeOwner?.salesPersonCode || (codeOwner ? salesPersonCodeFromId(codeOwner.id) : undefined), assignedSalesPersonId: codeOwner?.id,
          assignedTo: importedOwner, city: pickImportValue(row, ["city"]),
          country: pickImportValue(row, ["country"]) || (mobile.startsWith("+") ? "" : "India"), createdAt: now, email: pickImportValue(row, ["email", "email id"]), id: createLeadId(),
          interest: workshop?.name || pickImportValue(row, ["interest", "workshop"]), mobile, name, priority: normalizePriority(pickImportValue(row, ["priority", "temperature"])),
          source: pickImportValue(row, ["source"]) || importSource, sourceDetails: [importSource], stage: normalizeStage(pickImportValue(row, ["stage", "status"])), updatedAt: now
        }));
      }
      processed += 1;
    });
    if (!processed) throw new Error("No valid leads found. Include Name and a valid Mobile column with country codes for international numbers.");
    const next = Array.from(byMobile.values());
    if (!await saveLiveState({ leads: next })) throw new Error("Could not save imported leads. Please retry.");
    setLeads(next);
    setMessage(`${processed} rows processed${workshop ? ` for ${workshop.name}` : ""}${invalid ? ` · ${invalid} invalid rows skipped` : ""}. Duplicate mobiles were merged.`);
  }

  async function importLeads() {
    const workshop = workshops.find((item) => String(item.id) === importWorkshopId);
    if (!workshop || !importFile || importBusy) return;
    setImportBusy(true);
    setImportError("");
    try {
      const XLSX = await import("xlsx");
      const rows = readWorkshopRows(XLSX, new Uint8Array(await importFile.arrayBuffer()), importFile.name);
      await processImportRows(rows, "Spreadsheet Import", workshop);
      setImportOpen(false);
      setImportFile(null);
      setImportWorkshopId("");
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "Lead import failed. Check your CSV or Excel file.");
    } finally { setImportBusy(false); }
  }

  return (
    <AdminPlatformShell activeLabel="Lead Management" description="Capture, assign, follow up and convert every enquiry from one sales pipeline." title="Lead Management">
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <Metric icon={UsersRound} label="Total Leads" value={loading || loadError ? "—" : leads.length} />
        <Metric icon={Plus} label="New Today" value={loading || loadError ? "—" : todayCount} tone="emerald" />
        <Metric icon={CalendarClock} label="Overdue" value={loading || loadError ? "—" : overdueCount} tone={overdueCount ? "rose" : "slate"} />
        <Metric icon={UserRound} label="Unassigned" value={loading || loadError ? "—" : unassignedCount} tone="amber" />
        <Metric icon={Ban} label="Blocked" value={loading || loadError ? "—" : blockedCount} tone="rose" />
        <Metric icon={CircleDollarSign} label="Open Value" value={loading || loadError ? "—" : formatInr(openPipelineValue)} tone="indigo" />
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <header className="border-b border-slate-200 p-4 lg:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black text-slate-950">Sales Pipeline</h2>
              <p className="mt-1 text-sm font-semibold text-slate-500">{loading ? "Loading leads…" : loadError ? "Lead data unavailable" : `${filteredLeads.length} leads match the current view.`}</p>
            </div>
            <fieldset disabled={loading || Boolean(loadError)} className="flex flex-wrap gap-2 disabled:opacity-50">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                <ModeButton active={viewMode === "list"} icon={List} label="List" onClick={() => setViewMode("list")} />
                <ModeButton active={viewMode === "pipeline"} icon={KanbanSquare} label="Pipeline" onClick={() => setViewMode("pipeline")} />
              </div>
              <button className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-black text-slate-700 hover:bg-slate-50" onClick={exportCsv} type="button"><Download className="size-4" />Export</button>
              <button className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-black text-indigo-700 hover:bg-indigo-100" onClick={downloadImportSample} type="button"><Download className="size-4" />Download Sample</button>
              <button className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-black text-slate-700 hover:bg-slate-50" disabled={loadingWorkshops} onClick={() => { setImportWorkshopId(""); setImportFile(null); setImportError(""); void openWorkshopAction("import"); }} type="button"><Upload className="size-4" />Import</button>
              <button className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-black text-emerald-700 hover:bg-emerald-100" onClick={() => setPasteOpen(true)} type="button"><Upload className="size-4" />Paste Excel Data</button>
              <button className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-black text-white hover:bg-emerald-700" disabled={loadingWorkshops} onClick={() => void openWorkshopAction("create")} type="button"><Plus className="size-4" />Add Lead</button>
            </fieldset>
          </div>

          <div className="mt-4 grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(240px,1fr)_180px_180px_200px_auto]">
            <label className="relative sm:col-span-2 xl:col-span-1"><Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><input className={`${inputClass} pl-10`} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, mobile, source, workshop..." value={search} /></label>
            <label className="block text-xs font-black text-slate-500">Status
              <select className={`${inputClass} mt-1`} onChange={(event) => setStageFilter(event.target.value)} value={stageFilter}><option value="All">All statuses</option><optgroup label="Lead stage">{stages.map((stage) => <option key={stage} value={stage}>{stageLabel(stage)}</option>)}</optgroup><optgroup label="Call Flow status">{callStatuses.map(status => <option key={status.value} value={`call:${status.value}`}>{status.label}</option>)}</optgroup></select>
            </label>
            <label className="block text-xs font-black text-slate-500">Source
              <select className={`${inputClass} mt-1`} onChange={(event) => setSourceFilter(event.target.value)} value={sourceFilter}><option value="">All sources</option>{sources.map((source) => <option key={source} value={source}>{source}</option>)}</select>
            </label>
            <select className={inputClass} onChange={(event) => setOwnerFilter(event.target.value)} aria-label="Filter by owner" value={ownerFilter}><option value="All">All owners</option><option>Unassigned</option>{salesPeople.map((person) => <option key={person.id} value={person.name}>{person.name}</option>)}</select>
            <span className="inline-flex items-center gap-2 rounded-lg bg-slate-100 px-4 text-xs font-black uppercase text-slate-500"><SlidersHorizontal className="size-4" />Filters</span>
          </div>

          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {([
              ["all", "All Leads", leads.length],
              ["today", "New Today", todayCount],
              ["overdue", "Overdue", overdueCount],
              ["unassigned", "Unassigned", unassignedCount],
              ["blocked", "Blocked", blockedCount]
            ] as Array<[QueueScope, string, number]>).map(([value, label, count]) => (
              <button className={`whitespace-nowrap rounded-lg px-3 py-2 text-xs font-black ${scope === value ? "bg-slate-950 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`} key={value} onClick={() => setScope(value)} type="button">{label} ({count})</button>
            ))}
          </div>
          <div className="mt-3 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 md:grid-cols-[190px_1fr_1fr_auto]">
            <select className={inputClass} onChange={(event) => setDateType(event.target.value as LeadDateType)} value={dateType}><option value="created">Created date</option><option value="updated">Updated date</option><option value="lastActivity">Last activity date</option><option value="followUp">Follow-up date</option></select>
            <label className="text-xs font-black uppercase text-slate-500">From date<input className={`${inputClass} mt-1`} onChange={(event) => setFromDate(event.target.value)} type="date" value={fromDate} /></label>
            <label className="text-xs font-black uppercase text-slate-500">To date<input className={`${inputClass} mt-1`} min={fromDate || undefined} onChange={(event) => setToDate(event.target.value)} type="date" value={toDate} /></label>
            <button className="self-end rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm font-black text-slate-600" onClick={() => { setFromDate(""); setToDate(""); }} type="button">Clear dates</button>
          </div>
          {message ? <div className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700"><span>{message}</span><button aria-label="Dismiss message" onClick={() => setMessage("")} type="button"><X className="size-4" /></button></div> : null}
          {selectedLeadIds.length ? <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3"><span className="mr-auto text-sm font-black text-indigo-900">{selectedLeadIds.length} selected</span><select className="rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-bold" onChange={(event) => setBulkOwnerId(event.target.value)} value={bulkOwnerId}><option value="">Move to Unassigned</option>{salesPeople.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select><button className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-black text-white" onClick={bulkAssign} type="button">Assign / Transfer</button><button className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-black text-white" onClick={bulkBlock} type="button">Block selected</button><button className="inline-flex items-center gap-2 rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm font-black text-rose-700" onClick={() => { setDeleteError(""); setBulkDeleteIds(selectedLeadIds.filter((id) => leads.some((lead) => lead.id === id))); }} type="button"><Trash2 className="size-4" />Delete selected</button><button className="rounded-lg px-3 py-2 text-sm font-black text-slate-600" onClick={() => setSelectedLeadIds([])} type="button">Clear</button></div> : null}
        </header>

        {loading ? <p role="status" className="p-10 text-center font-semibold text-slate-500">Loading leads…</p> : loadError ? <div role="alert" className="p-10 text-center"><p>{loadError}</p><button className="mt-3 rounded-lg bg-emerald-600 px-4 py-2 font-bold text-white" onClick={() => setReloadKey((key) => key + 1)} type="button">Retry</button></div> : viewMode === "list" ? (
          <LeadTable leads={visibleLeads} onDelete={setDeleteTarget} onOpen={setSelectedId} onQuickStage={changeStage} onSelectionChange={setSelectedLeadIds} selectedIds={selectedLeadIds} />
        ) : (
          <Pipeline leads={visibleLeads} onMove={moveStage} onOpen={setSelectedId} />
        )}
      </section>

      {!loading && !loadError && pageCount > 1 ? <nav aria-label="Lead pages" className="flex items-center justify-end gap-4"><button disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)} type="button">Previous</button><span>Page {currentPage} of {pageCount} · 100 leads per page</span><button disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)} type="button">Next</button></nav> : null}

      {selectedLead ? (
        <LeadDrawer
          lead={selectedLead}
          onAddFollowUp={addFollowUp}
          onAddNote={addNote}
          onChange={(patch, activity) => updateLead(selectedLead.id, patch, activity)}
          onClose={() => setSelectedId(null)}
          onCompleteFollowUp={(id) => completeFollowUp(selectedLead, id)}
          onConvert={() => void convertToClient(selectedLead)}
          onToggleBlock={(reason) => toggleLeadBlock(selectedLead, reason)}
          note={note}
          setNote={setNote}
          salesPeople={salesPeople}
          followUpAt={followUpAt}
          followUpNote={followUpNote}
          followUpType={followUpType}
          setFollowUpAt={setFollowUpAt}
          setFollowUpNote={setFollowUpNote}
          setFollowUpType={setFollowUpType}
        />
      ) : null}

      {createOpen ? <CreateLeadModal attendanceSessions={attendanceSessions} leads={leads} onClose={() => setCreateOpen(false)} onSave={(lead) => { void persist([lead, ...leads], "Lead created and added to the pipeline."); setCreateOpen(false); setSelectedId(lead.id); }} salesPeople={salesPeople} workshops={workshops} /> : null}
      {importOpen ? <div role="dialog" aria-modal="true" aria-labelledby="import-leads-title" className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4" onKeyDown={(event) => { if (event.key === "Escape" && !importBusy) setImportOpen(false); }}>
        <form className="w-full max-w-lg space-y-5 rounded-2xl bg-white p-6 shadow-xl" onSubmit={(event) => { event.preventDefault(); void importLeads(); }}>
          <div className="flex items-center justify-between"><h2 id="import-leads-title" className="text-xl font-black">Import leads</h2><button aria-label="Close import" type="button" disabled={importBusy} onClick={() => setImportOpen(false)}><X className="size-5" /></button></div>
          <WorkshopTagFilter {...workshopTagFilter} /><label className="block text-sm font-bold">Select workshop *<select autoFocus required disabled={importBusy} className={`${inputClass} mt-2`} value={importWorkshopId} onChange={(event) => setImportWorkshopId(event.target.value)}><option value="">Select workshop</option>{workshopTagFilter.filtered.map((workshop) => <option key={workshop.id} value={workshop.id}>{workshop.name}</option>)}</select></label>
          {!workshops.length ? <p className="text-sm text-amber-700">No workshops available. Add a workshop before importing leads.</p> : null}
          <p className="text-sm text-slate-500">All imported leads will use this workshop, including matching mobile numbers already in the CRM. This replaces any workshop entered in the file. Enter a name, ID or mobile in Sales Person to assign or transfer a lead. Leave blank to keep existing owners and apply workshop rules to new leads.</p>
          <label className="block text-sm font-bold">CSV or Excel file *<input required disabled={importBusy} accept=".csv,.xlsx,.xls" type="file" className={`${inputClass} mt-2`} onChange={(event) => setImportFile(event.target.files?.[0] ?? null)} /></label>
          {importError ? <p role="alert" className="text-sm font-semibold text-red-600">{importError}</p> : null}
          <div className="flex justify-end gap-3"><button type="button" disabled={importBusy} onClick={() => setImportOpen(false)}>Cancel</button><button type="submit" disabled={importBusy || !importFile || !importWorkshopId} className="rounded-lg bg-emerald-600 px-4 py-3 font-bold text-white disabled:opacity-50">{importBusy ? "Importing…" : "Import leads"}</button></div>
        </form>
      </div> : null}

      {pasteOpen ? <PasteImportModal onClose={() => { setPasteOpen(false); setPasteText(""); }} onImport={() => { void processImportRows(pastedRows, "Excel Paste").then(() => { setPasteOpen(false); setPasteText(""); }).catch((error) => setMessage(error instanceof Error ? error.message : "Import failed.")); }} rows={pastedRows} setText={setPasteText} summary={pastedSummary} text={pasteText} /> : null}
      <ConfirmDialog open={bulkDeleteIds.length > 0} title={`Delete ${bulkDeleteIds.length} selected leads?`} description="This permanently removes the selected leads and their activity history. This cannot be undone." confirmLabel={deleting ? "Deleting…" : `Delete ${bulkDeleteIds.length} leads`} confirmDisabled={deleting} onCancel={() => { if (!deleting) setBulkDeleteIds([]); }} onConfirm={() => void deleteSelectedLeads()}>{deleteError ? <p role="alert" className="text-rose-600">{deleteError}</p> : <p>Only the selected leads will be deleted.</p>}</ConfirmDialog>
      <ConfirmDialog confirmLabel="Delete Lead" description="This removes the lead and its complete activity history." onCancel={() => setDeleteTarget(null)} onConfirm={deleteLead} open={Boolean(deleteTarget)} title="Delete lead?">{deleteTarget ? `${deleteTarget.name} · ${deleteTarget.mobile}` : null}</ConfirmDialog>
    </AdminPlatformShell>
  );
}

function LeadTable({ leads, onDelete, onOpen, onQuickStage, onSelectionChange, selectedIds }: { leads: Lead[]; onDelete: (lead: Lead) => void; onOpen: (id: string) => void; onQuickStage: (lead: Lead, stage: LeadStage) => void; onSelectionChange: (ids: string[]) => void; selectedIds: string[] }) {
  const selectAllRef = useRef<HTMLInputElement>(null);
  const selected = new Set(selectedIds);
  const visibleSelectedCount = leads.filter((lead) => selected.has(lead.id)).length;
  const allSelected = leads.length > 0 && visibleSelectedCount === leads.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = visibleSelectedCount > 0 && !allSelected;
    }
  }, [allSelected, visibleSelectedCount]);

  function toggleAll(checked: boolean) {
    if (checked) onSelectionChange([...new Set([...selectedIds, ...leads.map((lead) => lead.id)])]);
    else onSelectionChange(selectedIds.filter((id) => !leads.some((lead) => lead.id === id)));
  }
  function toggleOne(id: string, checked: boolean) {
    onSelectionChange(checked ? [...new Set([...selectedIds, id])] : selectedIds.filter((value) => value !== id));
  }
  const checkboxClass = "size-4 cursor-pointer rounded border-slate-300 accent-emerald-600 focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2";

  return <div className="overflow-x-auto"><table className="w-full min-w-[1120px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="w-12 px-4 py-3"><input aria-label="Select all visible leads" checked={allSelected} className={checkboxClass} disabled={!leads.length} onChange={(event) => toggleAll(event.target.checked)} ref={selectAllRef} title="Select all visible leads" type="checkbox" /></th>{["Lead", "Contact", "Interest / Source", "Stage", "Priority", "Owner", "Next Follow-up", "Actions"].map((heading) => <th className="px-4 py-3" key={heading}>{heading}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{leads.length ? leads.map((lead) => { const next = nextPendingFollowUp(lead.followUps ?? []); const isSelected = selected.has(lead.id); return <tr className={isSelected ? "bg-emerald-50/80" : lead.blocked ? "bg-rose-50/60" : "hover:bg-emerald-50/30"} key={lead.id}><td className="w-12 px-4 py-4"><input aria-label={`Select ${lead.name}`} checked={isSelected} className={checkboxClass} onChange={(event) => toggleOne(lead.id, event.target.checked)} type="checkbox" /></td><td className="px-4 py-4"><button className="font-black text-slate-950 hover:text-emerald-700" onClick={() => onOpen(lead.id)} type="button">{lead.name}</button>{lead.blocked ? <span className="ml-2 rounded-full bg-rose-100 px-2 py-1 text-[10px] font-black text-rose-700">Blocked</span> : null}<p className="mt-1 text-xs font-semibold text-slate-400">{formatDateTime(lead.createdAt)}</p></td><td className="px-4 py-4"><p className="font-bold">{formatMobile(lead.mobile)}</p><p className="mt-1 text-xs text-slate-500">{lead.city || lead.email || "No details"}</p></td><td className="max-w-[220px] px-4 py-4"><p className="truncate font-bold text-slate-700">{lead.interest || "General enquiry"}</p><p className="mt-1 text-xs font-semibold text-slate-500">{lead.source}</p></td><td className="px-4 py-4"><select className={`rounded-full border-0 px-3 py-1.5 text-xs font-black outline-none ${stageStyle[lead.stage]}`} disabled={lead.blocked} onChange={(event) => onQuickStage(lead, event.target.value as LeadStage)} value={lead.stage}>{stages.map((stage) => <option key={stage} value={stage}>{stageLabel(stage)}</option>)}</select></td><td className="px-4 py-4"><span className={`rounded-full px-3 py-1 text-xs font-black ${priorityStyle[lead.priority ?? "Warm"]}`}>{lead.priority ?? "Warm"}</span></td><td className="px-4 py-4 font-bold text-slate-600">{lead.assignedTo || "Unassigned"}</td><td className={`px-4 py-4 text-xs font-bold ${next && new Date(next.dueAt) < new Date() ? "text-rose-600" : "text-slate-600"}`}>{next ? formatDateTime(next.dueAt) : "Not scheduled"}</td><td className="px-4 py-4"><div className="flex gap-2"><a aria-label={`Call ${lead.name}`} className={`grid size-9 place-items-center rounded-lg ${lead.blocked ? "pointer-events-none bg-slate-100 text-slate-300" : "bg-sky-50 text-sky-700"}`} href={lead.blocked ? undefined : `tel:${internationalPhone(lead.mobile)}`}><Phone className="size-4" /></a><button aria-label={`Delete ${lead.name}`} className="grid size-9 place-items-center rounded-lg bg-rose-50 text-rose-600" onClick={() => onDelete(lead)} type="button"><Trash2 className="size-4" /></button></div></td></tr>; }) : <tr><td className="px-5 py-16 text-center" colSpan={9}><UsersRound className="mx-auto size-8 text-slate-300" /><p className="mt-3 font-black text-slate-700">No leads found</p><p className="mt-1 text-xs font-semibold text-slate-400">Change filters or add a new lead.</p></td></tr>}</tbody></table></div>;
}

function Pipeline({ leads, onMove, onOpen }: { leads: Lead[]; onMove: (lead: Lead, direction: -1 | 1) => void; onOpen: (id: string) => void }) {
  return <div className="overflow-x-auto bg-slate-50/70 p-4"><div className="grid min-w-[1680px] grid-cols-7 gap-3">{stages.map((stage) => { const rows = leads.filter((lead) => lead.stage === stage); return <section className="min-w-0 rounded-xl border border-slate-200 bg-white" key={stage}><header className="flex items-center justify-between border-b border-slate-200 px-3 py-3"><span className={`rounded-full px-3 py-1 text-xs font-black ${stageStyle[stage]}`}>{stageLabel(stage)}</span><span className="text-xs font-black text-slate-400">{rows.length}</span></header><div className="max-h-[620px] space-y-2 overflow-y-auto p-2">{rows.map((lead) => <article className="rounded-lg border border-slate-200 p-3 shadow-sm" key={lead.id}><button className="block w-full text-left" onClick={() => onOpen(lead.id)} type="button"><p className="truncate font-black text-slate-950">{lead.name}</p><p className="mt-1 truncate text-xs font-semibold text-slate-500">{lead.interest || lead.source}</p><div className="mt-3 flex items-center justify-between"><span className={`rounded-full px-2 py-1 text-[10px] font-black ${priorityStyle[lead.priority ?? "Warm"]}`}>{lead.priority ?? "Warm"}</span><span className="max-w-[100px] truncate text-[10px] font-bold text-slate-400">{lead.assignedTo || "Unassigned"}</span></div></button><div className="mt-3 flex justify-between border-t border-slate-100 pt-2"><button aria-label="Move stage left" className="grid size-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-25" disabled={stage === stages[0]} onClick={() => onMove(lead, -1)} type="button"><ArrowLeft className="size-3.5" /></button><button aria-label="Move stage right" className="grid size-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-25" disabled={stage === stages[stages.length - 1]} onClick={() => onMove(lead, 1)} type="button"><ArrowRight className="size-3.5" /></button></div></article>)}{!rows.length ? <p className="py-8 text-center text-xs font-bold text-slate-400">No leads</p> : null}</div></section>; })}</div></div>;
}

function LeadDrawer(props: { lead: Lead; note: string; setNote: (value: string) => void; salesPeople: SalesPerson[]; followUpAt: string; followUpNote: string; followUpType: LeadFollowUp["type"]; setFollowUpAt: (value: string) => void; setFollowUpNote: (value: string) => void; setFollowUpType: (value: LeadFollowUp["type"]) => void; onAddFollowUp: () => void; onAddNote: () => void; onChange: (patch: Partial<Lead>, activity?: { message: string; type: Parameters<typeof createLeadActivity>[0] }) => void; onClose: () => void; onCompleteFollowUp: (id: string) => void; onConvert: () => void; onToggleBlock: (reason: string) => void }) {
  const { lead } = props;
  const activities = useMemo(() => newestFirstByCreatedAt(lead.activities ?? []), [lead.activities]);
  const [blockReason, setBlockReason] = useState(lead.blockReason ?? "");
  return <div aria-modal="true" className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-sm" role="dialog"><button aria-label="Close lead details" className="min-w-0 flex-1 cursor-default" onClick={props.onClose} type="button" /><aside className="h-full w-full max-w-2xl overflow-y-auto bg-white shadow-2xl"><header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-200 bg-white p-5"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-3 py-1 text-xs font-black ${priorityStyle[lead.priority ?? "Warm"]}`}>{lead.priority ?? "Warm"}</span><span className={`rounded-full px-3 py-1 text-xs font-black ${stageStyle[lead.stage]}`}>{lead.stage}</span>{lead.blocked ? <span className="rounded-full bg-rose-100 px-3 py-1 text-xs font-black text-rose-700">Blocked</span> : null}</div><h2 className="mt-3 truncate text-2xl font-black text-slate-950">{lead.name}</h2><p className="mt-1 text-sm font-semibold text-slate-500">{formatMobile(lead.mobile)} · {lead.source}</p></div><button aria-label="Close" className="grid size-10 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500" onClick={props.onClose} type="button"><X className="size-4" /></button></header><div className="space-y-6 p-5"><div className="grid grid-cols-2 gap-2"><a className={`inline-flex items-center justify-center gap-2 rounded-lg px-3 py-3 text-sm font-black ${lead.blocked ? "pointer-events-none bg-slate-100 text-slate-400" : "bg-sky-600 text-white"}`} href={lead.blocked ? undefined : `tel:${internationalPhone(lead.mobile)}`}><Phone className="size-4" />Call</a><button className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-950 px-3 py-3 text-sm font-black text-white disabled:opacity-50" disabled={Boolean(lead.convertedClientId)} onClick={props.onConvert} type="button"><UserCheck className="size-4" />{lead.convertedClientId ? "Converted" : "Convert"}</button></div><LeadCampaignDetails sourceDetails={lead.sourceDetails} /><section><h3 className="text-xs font-black uppercase text-slate-500">Lead Qualification</h3><div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label="Stage"><select className={inputClass} onChange={(event) => props.onChange({ stage: event.target.value as LeadStage }, { message: `Stage changed to ${event.target.value}.`, type: "stage" })} value={lead.stage}>{stages.map((stage) => <option key={stage} value={stage}>{stageLabel(stage)}</option>)}</select></Field><Field label="Priority"><select className={inputClass} onChange={(event) => props.onChange({ priority: event.target.value as LeadPriority })} value={lead.priority ?? "Warm"}><option>Hot</option><option>Warm</option><option>Cold</option></select></Field><Field label="Assigned Sales Person"><select className={inputClass} onChange={(event) => { const person = props.salesPeople.find((item) => item.id === event.target.value); props.onChange({ assignedSalesPersonCode: person ? person.salesPersonCode || salesPersonCodeFromId(person.id) : undefined, assignedSalesPersonId: person?.id, assignedTo: person?.name || "" }, { message: person ? `Assigned to ${person.name}.` : "Lead unassigned.", type: "assignment" }); }} value={lead.assignedSalesPersonId || props.salesPeople.find((person) => person.name === lead.assignedTo)?.id || ""}><option value="">Unassigned</option>{props.salesPeople.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></Field><Field label="Revenue Potential"><input className={inputClass} min="0" onChange={(event) => props.onChange({ revenuePotential: Number(event.target.value) || 0 })} type="number" value={lead.revenuePotential} /></Field><Field label="Workshop / Interest"><input className={inputClass} onChange={(event) => props.onChange({ interest: event.target.value })} value={lead.interest ?? ""} /></Field><Field label="Best Contact Time"><input className={inputClass} onChange={(event) => props.onChange({ bestTime: event.target.value })} placeholder="e.g. 5:00 PM to 7:00 PM" value={lead.bestTime} /></Field>{lead.stage === "Lost" ? <div className="sm:col-span-2"><Field label="Not interested reason *"><select className={inputClass} onChange={(event) => props.onChange({ lostReason: event.target.value })} value={lead.lostReason ?? ""}><option value="">Select reason</option>{["Not interested", "Price issue", "No response", "Wrong number", "Timing issue", "Joined competitor", "Duplicate", "Other"].map((reason) => <option key={reason}>{reason}</option>)}</select></Field></div> : null}</div></section><section className="border-t border-slate-200 pt-5"><h3 className="text-xs font-black uppercase text-slate-500">Schedule Follow-up</h3><div className="mt-3 grid gap-3 sm:grid-cols-[140px_1fr]"><select className={inputClass} disabled={lead.blocked} onChange={(event) => props.setFollowUpType(event.target.value as LeadFollowUp["type"])} value={props.followUpType === "WhatsApp" ? "Call" : props.followUpType}><option>Call</option><option>Meeting</option></select><input className={inputClass} min={toLocalInputValue(new Date())} onChange={(event) => props.setFollowUpAt(event.target.value)} type="datetime-local" value={props.followUpAt} /><input className={`${inputClass} sm:col-span-2`} onChange={(event) => props.setFollowUpNote(event.target.value)} placeholder="Follow-up purpose or context" value={props.followUpNote} /><button className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-3 text-sm font-black text-white sm:col-span-2" onClick={props.onAddFollowUp} type="button"><CalendarClock className="size-4" />Schedule Follow-up</button></div><div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">{(lead.followUps ?? []).length ? (lead.followUps ?? []).map((followUp) => <div className="flex items-start justify-between gap-3 p-3" key={followUp.id}><div><p className={`text-sm font-black ${followUp.completed ? "text-slate-400 line-through" : new Date(followUp.dueAt) < new Date() ? "text-rose-600" : "text-slate-800"}`}>{followUp.type} · {formatDateTime(followUp.dueAt)}</p>{followUp.note ? <p className="mt-1 text-xs font-semibold text-slate-500">{followUp.note}</p> : null}</div>{!followUp.completed ? <button aria-label="Complete follow-up" className="grid size-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-700" onClick={() => props.onCompleteFollowUp(followUp.id)} type="button"><Check className="size-4" /></button> : <span className="text-xs font-black text-emerald-600">Done</span>}</div>) : <p className="p-4 text-center text-xs font-bold text-slate-400">No follow-ups scheduled.</p>}</div></section><section className="border-t border-slate-200 pt-5"><h3 className="text-xs font-black uppercase text-slate-500">Lead Access</h3><p className="mt-2 text-sm font-semibold text-slate-500">{lead.blocked ? `Blocked${lead.blockReason ? `: ${lead.blockReason}` : ""}` : "Blocking prevents calls, stage changes and follow-ups."}</p>{!lead.blocked ? <input className={`${inputClass} mt-3`} onChange={(event) => setBlockReason(event.target.value)} placeholder="Reason for blocking" value={blockReason} /> : null}<button className={`mt-3 inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-black text-white ${lead.blocked ? "bg-emerald-600" : "bg-rose-600"}`} onClick={() => props.onToggleBlock(blockReason)} type="button"><Ban className="size-4" />{lead.blocked ? "Unblock Lead" : "Block Lead"}</button></section><section className="border-t border-slate-200 pt-5"><h3 className="text-xs font-black uppercase text-slate-500">Add Note</h3><textarea className={`${inputClass} mt-3 min-h-24 resize-y`} onChange={(event) => props.setNote(event.target.value)} placeholder="Add call outcome, customer context or next step..." value={props.note} /><button className="mt-2 inline-flex items-center gap-2 rounded-lg bg-slate-950 px-4 py-2.5 text-sm font-black text-white" onClick={props.onAddNote} type="button"><Send className="size-4" />Save Note</button></section><section className="border-t border-slate-200 pt-5"><h3 className="text-xs font-black uppercase text-slate-500">Activity Timeline</h3><div className="mt-4 space-y-4">{activities.length ? activities.map((activity) => <div className="relative border-l-2 border-slate-200 pl-5" key={activity.id}><span className="absolute -left-[5px] top-1 size-2 rounded-full bg-emerald-500" /><p className="text-sm font-bold text-slate-700">{activity.message}</p><p className="mt-1 text-xs font-semibold text-slate-400">{formatDateTime(activity.createdAt)} · {activity.createdBy || "Admin"}</p></div>) : <p className="text-sm font-semibold text-slate-400">No activity recorded.</p>}</div></section></div></aside></div>;
}

function CreateLeadModal({ attendanceSessions, leads, onClose, onSave, salesPeople, workshops }: { attendanceSessions: AttendanceSession[]; leads: Lead[]; onClose: () => void; onSave: (lead: Lead) => void; salesPeople: SalesPerson[]; workshops: Workshop[] }) {
  const workshopTagFilter = useWorkshopTagFilter(workshops);
  const [name, setName] = useState(""); const [mobile, setMobile] = useState(""); const [email, setEmail] = useState(""); const [city, setCity] = useState(""); const [source, setSource] = useState("Manual"); const [interest, setInterest] = useState(""); const [assignedTo, setAssignedTo] = useState(""); const [salespersonCode, setSalespersonCode] = useState(""); const [priority, setPriority] = useState<LeadPriority>("Warm"); const [error, setError] = useState("");
  const [attendanceSessionId, setAttendanceSessionId] = useState("");
  const codeOwner = findSalesPersonByCode(salesPeople, salespersonCode);
  function submit(event: FormEvent) { event.preventDefault(); const digits = leadPhoneKey(mobile); if (!name.trim() || !digits) { setError("Enter a name and valid mobile number. Include the country code for international numbers."); return; } if (salespersonCode.trim() && !codeOwner) { setError("Salesperson Unique ID was not found or is inactive."); return; } if (leads.some((lead) => normalizeLeadMobile(lead.mobile) === digits)) { setError("This mobile already exists in the lead pipeline."); return; } const now = new Date().toISOString(); const ownerName = codeOwner?.name || assignedTo; onSave(normalizeLead({ attendanceSessionId: attendanceSessionId || undefined, activities: [createLeadActivity("created", "Lead added manually."), ...(ownerName ? [createLeadActivity("assignment", `Assigned to ${ownerName} using salesperson ID.`)] : [])], assignedSalesPersonCode: codeOwner?.salesPersonCode || (codeOwner ? salesPersonCodeFromId(codeOwner.id) : undefined), assignedSalesPersonId: codeOwner?.id, assignedTo: ownerName, city, country: digits.startsWith("+") ? "" : "India", createdAt: now, email, id: createLeadId(), interest, mobile: digits, name: name.trim(), priority, score: priority === "Hot" ? 80 : priority === "Cold" ? 30 : 55, source, sourceDetails: [`${source}: ${interest || "General enquiry"}`], stage: "New Leads", updatedAt: now })); }
  return <div aria-modal="true" className="fixed inset-0 z-50 grid place-items-end bg-slate-950/50 backdrop-blur-sm sm:place-items-center sm:p-4" role="dialog"><form className="max-h-[92vh] w-full overflow-y-auto bg-white p-5 shadow-2xl sm:max-w-xl sm:rounded-xl" onSubmit={submit}><div className="flex items-start justify-between"><div><h2 className="text-2xl font-black">Add Lead</h2><p className="mt-1 text-sm font-semibold text-slate-500">Enter a salesperson ID for instant assignment.</p></div><button aria-label="Close" className="grid size-10 place-items-center rounded-lg border border-slate-200" onClick={onClose} type="button"><X className="size-4" /></button></div>{error ? <p className="mt-4 rounded-lg bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">{error}</p> : null}<div className="mt-5 grid gap-4 sm:grid-cols-2"><Field label="Full Name *"><input autoFocus className={inputClass} onChange={(event) => setName(event.target.value)} value={name} /></Field><Field label="Mobile *"><input className={inputClass} type="tel" inputMode="tel" onChange={(event) => setMobile(event.target.value)} value={mobile} /></Field><Field label="Email"><input className={inputClass} onChange={(event) => setEmail(event.target.value)} type="email" value={email} /></Field><Field label="City"><input className={inputClass} onChange={(event) => setCity(event.target.value)} value={city} /></Field><Field label="Source"><select className={inputClass} onChange={(event) => setSource(event.target.value)} value={source}>{["Manual", "Registration Link", "Landing Page", "Referral", "CSV Import", "Website"].map((value) => <option key={value}>{value}</option>)}</select></Field><WorkshopTagFilter {...workshopTagFilter} /><Field label="Workshop / Interest"><select className={inputClass} onChange={(event) => setInterest(event.target.value)} value={interest}><option value="">General enquiry</option>{workshopTagFilter.filtered.map((workshop) => <option key={workshop.id}>{workshop.name}</option>)}</select></Field><Field label="Auto-register for workshop"><select className={inputClass} value={attendanceSessionId} onChange={event => setAttendanceSessionId(event.target.value)}><option value="">No workshop registration</option>{attendanceSessions.map(session => <option key={session.id} value={session.id}>{session.workshopName} · {session.title} · {session.sessionDate}</option>)}</select><span className="mt-1 block text-xs text-slate-500">Registration only. Salesperson marks attendance later.</span></Field><Field label="Priority"><select className={inputClass} onChange={(event) => setPriority(event.target.value as LeadPriority)} value={priority}><option>Hot</option><option>Warm</option><option>Cold</option></select></Field><Field label="Salesperson Unique ID"><input className={inputClass} onChange={(event) => setSalespersonCode(event.target.value.toUpperCase())} placeholder="SP-XXXXXXXX" value={salespersonCode} />{salespersonCode ? <span className={`mt-1 block text-xs font-bold ${codeOwner ? "text-emerald-600" : "text-rose-600"}`}>{codeOwner ? `Will assign to ${codeOwner.name}` : "No active salesperson found"}</span> : null}</Field><Field label="Assign To (optional fallback)"><select className={inputClass} disabled={Boolean(codeOwner)} onChange={(event) => setAssignedTo(event.target.value)} value={codeOwner?.name || assignedTo}><option value="">Unassigned</option>{salesPeople.map((person) => <option key={person.id} value={person.name}>{person.name} · {person.salesPersonCode || salesPersonCodeFromId(person.id)}</option>)}</select></Field></div><div className="mt-6 flex justify-end gap-2"><button className="rounded-lg border border-slate-200 px-5 py-3 text-sm font-black text-slate-700" onClick={onClose} type="button">Cancel</button><button className="rounded-lg bg-emerald-600 px-5 py-3 text-sm font-black text-white" type="submit">Create Lead</button></div></form></div>;
}

function PasteImportModal({ onClose, onImport, rows, setText, summary, text }: { onClose: () => void; onImport: () => void; rows: Record<string, unknown>[]; setText: (value: string) => void; summary: { duplicates: number; invalid: number; valid: number }; text: string }) {
  return <div aria-modal="true" className="fixed inset-0 z-50 grid place-items-end bg-slate-950/50 backdrop-blur-sm sm:place-items-center sm:p-4" role="dialog"><section className="max-h-[92vh] w-full overflow-y-auto bg-white p-5 shadow-2xl sm:max-w-4xl sm:rounded-2xl"><div className="flex items-start justify-between gap-4"><div><h2 className="text-2xl font-black">Paste Excel or Google Sheets data</h2><p className="mt-1 text-sm font-semibold text-slate-500">Copy rows with a header line. Required columns: Name and Mobile. Duplicate mobile numbers will be merged.</p></div><button aria-label="Close paste import" className="grid size-10 place-items-center rounded-lg border border-slate-200" onClick={onClose} type="button"><X className="size-4" /></button></div>
    <div className="mt-4 rounded-xl bg-slate-50 p-3 text-xs font-bold text-slate-600">Recommended headers: Name · Mobile · Email · City · Source · Workshop · Stage · Priority · Sales Person (name, ID or mobile)</div>
    <textarea autoFocus className={`${inputClass} mt-4 min-h-48 resize-y font-mono text-xs`} onChange={(event) => setText(event.target.value)} placeholder={"Name\tMobile\tEmail\tCity\nRahul Patel\t9876543210\trahul@example.com\tSurat"} value={text} />
    <div className="mt-4 grid gap-3 sm:grid-cols-4"><Metric icon={UsersRound} label="Rows" value={rows.length} /><Metric icon={Check} label="Valid" tone="emerald" value={summary.valid} /><Metric icon={UsersRound} label="Duplicates" tone="amber" value={summary.duplicates} /><Metric icon={Ban} label="Invalid" tone="rose" value={summary.invalid} /></div>
    {rows.length ? <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[680px] text-left text-xs"><thead className="bg-slate-50 uppercase text-slate-500"><tr>{["Name", "Mobile", "Email", "City", "Status"].map((value) => <th className="px-3 py-2" key={value}>{value}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{rows.slice(0, 10).map((row, index) => { const mobile = leadPhoneKey(pickImportValue(row, ["mobile", "phone", "contact", "mobile no", "phone number"])); const name = pickImportValue(row, ["name", "full name", "lead name", "client name"]); const valid = Boolean(mobile && name); return <tr key={index}><td className="px-3 py-2 font-bold">{name || "Missing"}</td><td className="px-3 py-2">{mobile || "Missing"}</td><td className="px-3 py-2">{pickImportValue(row, ["email", "email id"]) || "—"}</td><td className="px-3 py-2">{pickImportValue(row, ["city"]) || "—"}</td><td className={`px-3 py-2 font-black ${valid ? "text-emerald-600" : "text-rose-600"}`}>{valid ? "Ready" : "Invalid"}</td></tr>; })}</tbody></table>{rows.length > 10 ? <p className="border-t border-slate-200 px-3 py-2 text-xs font-bold text-slate-500">Previewing first 10 of {rows.length} rows.</p> : null}</div> : null}
    <div className="mt-5 flex justify-end gap-2"><button className="rounded-lg border border-slate-200 px-5 py-3 text-sm font-black" onClick={onClose} type="button">Cancel</button><button className="rounded-lg bg-emerald-600 px-5 py-3 text-sm font-black text-white disabled:opacity-50" disabled={!summary.valid} onClick={onImport} type="button">Import {summary.valid} valid rows</button></div>
  </section></div>;
}

function Metric({ icon: Icon, label, tone = "slate", value }: { icon: typeof UsersRound; label: string; tone?: "slate" | "emerald" | "rose" | "amber" | "indigo"; value: number | string }) { const styles = { amber: "bg-amber-50 text-amber-700", emerald: "bg-emerald-50 text-emerald-700", indigo: "bg-indigo-50 text-indigo-700", rose: "bg-rose-50 text-rose-700", slate: "bg-slate-100 text-slate-700" }; return <div className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><span className={`grid size-10 shrink-0 place-items-center rounded-lg ${styles[tone]}`}><Icon className="size-5" /></span><div className="min-w-0"><p className="truncate text-xs font-black uppercase text-slate-500">{label}</p><p className="mt-1 truncate text-xl font-black text-slate-950">{value}</p></div></div>; }
function ModeButton({ active, icon: Icon, label, onClick }: { active: boolean; icon: typeof List; label: string; onClick: () => void }) { return <button className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-black ${active ? "bg-white text-slate-950 shadow-sm" : "text-slate-500"}`} onClick={onClick} type="button"><Icon className="size-4" />{label}</button>; }
function Field({ children, label }: { children: React.ReactNode; label: string }) { return <label className="block"><span className="mb-2 block text-xs font-black uppercase text-slate-500">{label}</span>{children}</label>; }
function formatMobile(value: string) { const digits = normalizeLeadMobile(value); return digits.length === 10 ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` : value || "-"; }
function formatInr(value: number) { return `INR ${value.toLocaleString("en-IN")}`; }
const leadDateFormatter = new Intl.DateTimeFormat("en-IN", { day: "2-digit", hour: "2-digit", hour12: true, minute: "2-digit", month: "short", year: "numeric" });
function formatDateTime(value: string) { const date = new Date(value); return Number.isNaN(date.getTime()) ? "-" : leadDateFormatter.format(date); }
function kolkataDay(timestamp: number) {
  return Math.floor((timestamp + 330 * 60_000) / 86_400_000);
}

function hasOverdueFollowUp(lead: Lead) { const followUp = nextPendingFollowUp(lead.followUps ?? []); return Boolean(followUp && new Date(followUp.dueAt).getTime() < Date.now() && !["Won", "Lost"].includes(lead.stage)); }
function toLocalInputValue(date: Date) { const offset = date.getTimezoneOffset(); return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16); }
function download(content: string, filename: string) { const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" })); const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url); }
function normalizeHeader(value: string) { return value.toLowerCase().replace(/[^a-z0-9]/g, ""); }
function pickImportValue(row: Record<string, unknown>, keys: string[]) { const values = new Map(Object.entries(row).map(([key, value]) => [normalizeHeader(key), String(value ?? "").trim()])); for (const key of keys) { const value = values.get(normalizeHeader(key)); if (value) return value; } return ""; }
function normalizePriority(value: string): LeadPriority { const normalized = value.toLowerCase(); return normalized.includes("hot") ? "Hot" : normalized.includes("cold") ? "Cold" : "Warm"; }
function normalizeStage(value: string): LeadStage { const normalized = value.toLowerCase(); return stages.find((stage) => (stage.toLowerCase() === normalized || stageLabel(stage).toLowerCase() === normalized)) ?? "New Leads"; }
function startOfDay(value: string) { return new Date(`${value}T00:00:00`).getTime(); }
function endOfDay(value: string) { return new Date(`${value}T23:59:59.999`).getTime(); }
function leadDateValue(lead: Lead, type: LeadDateType) { const raw = type === "created" ? lead.createdAt : type === "updated" ? lead.updatedAt : type === "lastActivity" ? lead.lastActivityAt : nextPendingFollowUp(lead.followUps ?? [])?.dueAt; const value = raw ? new Date(raw).getTime() : Number.NaN; return Number.isFinite(value) ? value : null; }
function parsePastedRows(value: string): Record<string, unknown>[] { const lines = value.split(/\r?\n/).filter(line => line.trim()); if (lines.length < 2) return []; const delimiter = lines[0].includes("\t") ? "\t" : ","; const headers = splitImportLine(lines[0], delimiter); return lines.slice(1, 10_001).map((line) => { const cells = splitImportLine(line, delimiter); return Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ""])); }); }
function splitImportLine(line: string, delimiter: string) { if (delimiter === "\t") return line.split("\t").map((value) => value.trim()); const cells: string[] = []; let current = "", quoted = false; for (let index = 0; index < line.length; index += 1) { const char = line[index]; if (char === '"' && line[index + 1] === '"' && quoted) { current += '"'; index += 1; } else if (char === '"') quoted = !quoted; else if (char === "," && !quoted) { cells.push(current.trim()); current = ""; } else current += char; } cells.push(current.trim()); return cells; }
function summarizeImportRows(rows: Record<string, unknown>[], leads: Lead[]) { const existing = new Set(leads.map((lead) => normalizeLeadMobile(lead.mobile))); const seen = new Set<string>(); let valid = 0, invalid = 0, duplicates = 0; rows.forEach((row) => { const mobile = leadPhoneKey(pickImportValue(row, ["mobile", "phone", "contact", "mobile no", "phone number"])); const name = pickImportValue(row, ["name", "full name", "lead name", "client name"]); if (!mobile || !name) { invalid += 1; return; } valid += 1; if (existing.has(mobile) || seen.has(mobile)) duplicates += 1; seen.add(mobile); }); return { duplicates, invalid, valid }; }
