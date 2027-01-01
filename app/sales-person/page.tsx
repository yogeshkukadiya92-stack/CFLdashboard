"use client";

import { WorkshopTagFilter, useWorkshopTagFilter } from "@/components/workshop-tag-filter";
import { AdminPlatformShell } from "@/components/admin-platform-shell";
import { ConfirmDialog } from "@/components/dashboard/confirm-dialog";
import { Edit3, Eye, RefreshCw, Save, Trash2, UserPlus } from "lucide-react";
import { callFlowMobile } from "@/lib/callflow-mobile";
import { hydrateLiveState, readLocalArray } from "@/lib/live-state";
import { generateId } from "@/lib/utils";
import { extractWorkshopTags, normalizeWorkshopTag } from "@/lib/workshop-tags";
import { salesPersonCodeFromId } from "@/lib/sales-person-code";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";

type CallFlowAccount = {
  status: "new" | "pending" | "existing" | "linked" | "legacy";
  name?: string;
  company?: string;
  confirmationId?: string;
  managed?: boolean;
};

type CommissionRow = {
  id: string;
  workshop: string;
  leadPercent: string;
  directPercent: string;
};
type SalesPersonRecord = {
  tag?: string;
  tags?: string[];
  acceptingLeads?: boolean;
  assignmentPausedAt?: string;
  assignmentAvailabilityUpdatedAt?: string;
  dailyCallTarget?: number;
  dailyConnectedTarget?: number;
  whatsappTemplate?: string;
  canViewOther: boolean;
  commissions: CommissionRow[];
  directClient?: string;
  email: string;
  generalAssign?: string;
  group: string;
  id: string;
  isActive: boolean;
  mobile: string;
  name: string;
  salesPersonCode?: string;
};
type WorkshopRecord = {
  tag?: string;
  tags?: string[];
  name: string;
};

const groups = ["Business", "Health", "Other"];
const WORKSHOP_STORAGE_KEY = "cfl_workshop_master_records_v1";
const SALES_STORAGE_KEY = "cfl_sales_people_v1";
const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100";

export default function SalesPersonPage() {
  const [workshopRecords, setWorkshopRecords] = useState<WorkshopRecord[]>([]);
  const workshopTagFilter = useWorkshopTagFilter(workshopRecords);
  const workshops = workshopTagFilter.filtered.map((item) => item.name);
  const [records, setRecords] = useState<SalesPersonRecord[]>([]);
  const [showData, setShowData] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [mobile, setMobile] = useState("");
  const [password, setPassword] = useState("");
  const [lookupVersion, setLookupVersion] = useState(0);
  const [lookup, setLookup] = useState<{ version: number; callFlow?: CallFlowAccount; error?: string }>();
  const [confirmed, setConfirmed] = useState(false);
  const [email, setEmail] = useState("");
  const [group, setGroup] = useState("");
  const [salesTags, setSalesTags] = useState("");
  const tagOptions = Array.from(new Set([...workshopRecords.flatMap(extractWorkshopTags), ...records.flatMap(extractWorkshopTags)])).sort();
  const [canViewOther, setCanViewOther] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [acceptingLeads, setAcceptingLeads] = useState(true);
  const [generalAssign, setGeneralAssign] = useState("");
  const [directClient, setDirectClient] = useState("");
  const [dailyCallTarget, setDailyCallTarget] = useState("50");
  const [dailyConnectedTarget, setDailyConnectedTarget] = useState("20");
  const [whatsappTemplate, setWhatsappTemplate] = useState("Hi {{leadName}}, thank you for speaking with Coach For Life. Please reply here if you need any help.");
  const [commissionWorkshop, setCommissionWorkshop] = useState("");
  const [leadPercent, setLeadPercent] = useState("15");
  const [directPercent, setDirectPercent] = useState("5");
  const [commissions, setCommissions] = useState<CommissionRow[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingSalesId, setEditingSalesId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SalesPersonRecord | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const feedback = useRef<HTMLParagraphElement>(null);

  const fullName = useMemo(() => [firstName, middleName, lastName].filter(Boolean).join(" ") || "New sales person", [firstName, lastName, middleName]);
  const existingRecord = records.find(record => record.id === editingSalesId);
  const mobileKey = callFlowMobile(mobile);
  const { callFlow, error: lookupError } = lookup?.version === lookupVersion ? lookup : {};
  const checking = Boolean(mobileKey && !callFlow && !lookupError);
  const needsConfirmation = callFlow?.status === "pending" || callFlow?.status === "existing";
  const legacyMobileChange = callFlow?.status === "legacy" && mobileKey !== callFlowMobile(existingRecord?.mobile);
  const passwordRequired = callFlow?.status === "new" || legacyMobileChange;
  const canSetPassword = passwordRequired || callFlow?.status === "legacy" || (callFlow?.status === "linked" && callFlow.managed);
  const minPasswordLength = callFlow?.status === "legacy" ? 6 : 10;
  const lockMobile = callFlow?.status === "linked" || (checking && existingRecord?.mobile === mobile);

  function updateMobile(value: string) {
    setMobile(value);
    setLookupVersion(version => version + 1);
    setPassword("");
    setConfirmed(false);
    setSaved("");
    setError("");
  }

  useEffect(() => {
    if (!mobileKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/admin/sales-people", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "checkMobile", mobile, salesPersonId: editingSalesId ?? undefined }),
          signal: controller.signal
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.callFlow) throw new Error(result.error || "Could not check CallFlow. Try again.");
        if (!controller.signal.aborted) setLookup({ version: lookupVersion, callFlow: result.callFlow });
      } catch (error) {
        if (!controller.signal.aborted) setLookup({ version: lookupVersion, error: error instanceof Error ? error.message : "Could not check CallFlow. Try again." });
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [editingSalesId, lookupVersion, mobile, mobileKey]);

  useEffect(() => {
    feedback.current?.scrollIntoView({ block: "nearest" });
  }, [saved, error]);

  useEffect(() => {
    function loadLocal() {
      const workshopRecords = readLocalArray<WorkshopRecord>(WORKSHOP_STORAGE_KEY);
      setWorkshopRecords(workshopRecords);
      const stored = readLocalArray<SalesPersonRecord>(SALES_STORAGE_KEY);
      const normalized = stored.map((record) => ({ ...record, salesPersonCode: record.salesPersonCode || salesPersonCodeFromId(record.id) }));
      setRecords(normalized);
    }

    loadLocal();
    hydrateLiveState(loadLocal);
  }, []);

  async function refreshRecords() {
    const state = await hydrateLiveState();
    if (Array.isArray(state?.salesPeople)) setRecords(state.salesPeople as SalesPersonRecord[]);
  }

  function clearForm() {
    setFirstName("");
    setMiddleName("");
    setLastName("");
    updateMobile("");
    setEmail("");
    setGroup("");
    setSalesTags("");
    setCanViewOther(true);
    setIsActive(true);
    setAcceptingLeads(true);
    setGeneralAssign("");
    setDirectClient("");
    setDailyCallTarget("50");
    setDailyConnectedTarget("20");
    setWhatsappTemplate("Hi {{leadName}}, thank you for speaking with Coach For Life. Please reply here if you need any help.");
    setCommissionWorkshop("");
    setLeadPercent("15");
    setDirectPercent("5");
    setCommissions([]);
    setEditingId(null);
    setEditingSalesId(null);
    setDeleteTarget(null);
  }

  function addCommission() {
    if (!commissionWorkshop || !leadPercent || !directPercent) {
      setError("Please select workshop and commission percentages.");
      return;
    }

    if (editingId) {
      setCommissions((rows) =>
        rows.map((row) =>
          row.id === editingId ? { ...row, workshop: commissionWorkshop, leadPercent, directPercent } : row
        )
      );
      setEditingId(null);
    } else {
      setCommissions((rows) => [
        ...rows,
        { id: generateId(), workshop: commissionWorkshop, leadPercent, directPercent }
      ]);
    }

    setCommissionWorkshop("");
    setLeadPercent("15");
    setDirectPercent("5");
    setError("");
  }

  function editCommission(row: CommissionRow) {
    setEditingId(row.id);
    setCommissionWorkshop(row.workshop);
    setLeadPercent(row.leadPercent);
    setDirectPercent(row.directPercent);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaved("");
    if (!firstName.trim() || !lastName.trim() || !mobile || !email || !group) {
      setError("Please fill all required salesperson fields.");
      return;
    }
    if (!callFlow) {
      setError(lookupError || (checking ? "Checking CallFlow. Please wait." : "Enter a valid Indian mobile number."));
      return;
    }
    if (needsConfirmation && (!confirmed || !callFlow.confirmationId)) {
      setError("Verify the CallFlow account before saving.");
      return;
    }
    if (canSetPassword && (passwordRequired || password) && (!password.trim() || password.length < minPasswordLength || password.length > 128)) {
      setError(`Enter a password of ${minPasswordLength}–128 characters.`);
      return;
    }
    if ((Number(dailyConnectedTarget) || 0) > (Number(dailyCallTarget) || 0)) {
      setError("Daily connected target cannot be higher than the daily call target.");
      return;
    }
    setError("");
    const personId = editingSalesId ?? generateId();
    const payload: SalesPersonRecord = {
      ...normalizeWorkshopTag(salesTags),
      acceptingLeads,
      assignmentPausedAt: acceptingLeads ? undefined : existingRecord?.assignmentPausedAt || new Date().toISOString(),
      assignmentAvailabilityUpdatedAt: (existingRecord?.acceptingLeads !== false) !== acceptingLeads
        ? new Date().toISOString() : existingRecord?.assignmentAvailabilityUpdatedAt,
      dailyCallTarget: Math.max(1, Number(dailyCallTarget) || 50),
      dailyConnectedTarget: Math.max(1, Number(dailyConnectedTarget) || 20),
      whatsappTemplate: whatsappTemplate.trim(),
      canViewOther,
      commissions,
      directClient,
      email,
      generalAssign,
      group,
      id: personId,
      isActive,
      mobile,
      name: fullName,
      salesPersonCode: existingRecord?.salesPersonCode || salesPersonCodeFromId(personId)
    };
    setSaving(true);
    try {
      const response = await fetch("/api/admin/sales-people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          salesPerson: payload,
          password: canSetPassword ? password : undefined,
          confirmationId: needsConfirmation ? callFlow.confirmationId : undefined
        })
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409) updateMobile(mobile);
      if (!response.ok || !result.ok) throw new Error(result.error || "Could not save salesperson login.");
      await refreshRecords();
      setShowData(true);
      clearForm();
      setSaved(result.message || "Salesperson saved successfully.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save salesperson login.");
    } finally {
      setSaving(false);
    }
  }

  function editSalesPerson(record: SalesPersonRecord) {
    const parts = record.name.split(" ").filter(Boolean);
    setFirstName(parts[0] ?? "");
    setMiddleName(parts.length > 2 ? parts.slice(1, -1).join(" ") : "");
    setLastName(parts.length > 1 ? parts[parts.length - 1] : "");
    updateMobile(record.mobile);
    setEmail(record.email);
    setGroup(record.group);
    setSalesTags(extractWorkshopTags(record).join(", "));
    setCanViewOther(record.canViewOther);
    setIsActive(record.isActive);
    setAcceptingLeads(record.acceptingLeads !== false);
    setGeneralAssign(record.generalAssign ?? "");
    setDirectClient(record.directClient ?? "");
    setDailyCallTarget(String(record.dailyCallTarget || 50));
    setDailyConnectedTarget(String(record.dailyConnectedTarget || 20));
    setWhatsappTemplate(record.whatsappTemplate || "Hi {{leadName}}, thank you for speaking with Coach For Life. Please reply here if you need any help.");
    setCommissions(record.commissions ?? []);
    setEditingSalesId(record.id);
    setEditingId(null);
    window.requestAnimationFrame(() => window.scrollTo({ behavior: "smooth", top: 0 }));
  }

  async function deleteSalesPerson(record: SalesPersonRecord) {
    try {
      const response = await fetch("/api/admin/sales-people", {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: record.id })
      });
      if (!response.ok) throw new Error("Could not delete salesperson.");
      await refreshRecords();
    } catch {
      setError("Could not delete salesperson. Please try again.");
      return;
    }
    if (editingSalesId === record.id) clearForm();
    setDeleteTarget(null);
  }

  return (
    <AdminPlatformShell activeLabel="Sales Person" description="Create salesperson profiles, permissions and workshop-wise commission rules inside the CRM platform." title="Manage Sales Person">
      <form onSubmit={submit}>
        <fieldset className="min-w-0 space-y-4" disabled={saving}>
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-slate-500">CRM User Profile</p>
              <h3 className="mt-1 text-2xl font-black text-slate-950">{fullName}</h3>
            </div>
            <button
              className="inline-flex items-center gap-2 rounded-xl border border-indigo-300 px-4 py-2.5 text-sm font-bold text-indigo-700 hover:bg-indigo-50"
              onClick={() => setShowData((value) => !value)}
              type="button"
            >
              <Eye className="size-4" />
              {showData ? "Hide Data" : "View Data"}
            </button>
          </div>

          {error ? <p className="mt-5 scroll-mt-24 rounded-xl bg-red-50 px-4 py-3 text-sm font-bold text-red-700" ref={feedback} role="alert">{error}</p>
            : saved ? <p className="mt-5 scroll-mt-24 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700" ref={feedback} role="status">{saved}</p> : null}

          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <Field label="Sales Person Unique ID"><input className={`${inputClass} font-black tracking-wider text-indigo-700`} readOnly value={editingSalesId ? existingRecord?.salesPersonCode || salesPersonCodeFromId(editingSalesId) : "Generated automatically on save"} /></Field>
            <Field label="First Name *"><input className={inputClass} onChange={(event) => setFirstName(event.target.value)} placeholder="First Name" value={firstName} /></Field>
            <Field label="Middle Name"><input className={inputClass} onChange={(event) => setMiddleName(event.target.value)} placeholder="Middle Name" value={middleName} /></Field>
            <Field label="Last Name *"><input className={inputClass} onChange={(event) => setLastName(event.target.value)} placeholder="Last Name" value={lastName} /></Field>
            <div>
              <Field label="Mobile No [CallFlow Login ID] *">
                <input aria-describedby="mobile-status" className={`${inputClass} read-only:bg-slate-50`} maxLength={25} onChange={(event) => updateMobile(event.target.value)} placeholder="10-digit mobile number" readOnly={lockMobile} type="tel" value={mobile} />
              </Field>
              <div aria-live="polite" className="mt-1 text-xs font-semibold text-slate-500" id="mobile-status">
                {lookupError ? <span className="text-red-700">{lookupError} <button className="underline" onClick={() => updateMobile(mobile)} type="button">Retry</button></span>
                  : checking ? "Checking CallFlow…"
                  : !mobileKey ? "Enter an Indian mobile number with or without +91."
                  : legacyMobileChange ? "Set a new password when changing the login number."
                  : callFlow?.status === "new" ? "Saving creates a login in CallFlow Admin."
                  : callFlow?.status === "linked" ? "This number is linked to CallFlow."
                  : null}
              </div>
            </div>
            <Field label="Email Id *"><input className={inputClass} onChange={(event) => setEmail(event.target.value)} placeholder="Email Id" type="email" value={email} /></Field>
            {canSetPassword ? (
              <Field label={legacyMobileChange ? "New Password *" : passwordRequired ? "CallFlow Password *" : "Password (leave blank to keep unchanged)"}>
                <input autoComplete="new-password" className={inputClass} maxLength={128} minLength={minPasswordLength} onChange={(event) => setPassword(event.target.value)} placeholder={`${minPasswordLength}–128 characters`} required={passwordRequired} type="password" value={password} />
              </Field>
            ) : null}
          </div>

          {needsConfirmation ? (
            <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-950">
              <p className="break-words font-bold">{callFlow.status === "pending" ? "Pending CallFlow signup" : "Existing CallFlow account"} · {callFlow.name}{callFlow.company ? ` · ${callFlow.company}` : ""}</p>
              <p className="mt-1">Assigned leads will go to this account. The current password stays the same.</p>
              <label className="mt-3 flex items-start gap-2 font-semibold">
                <input checked={confirmed} className="size-5 shrink-0 accent-indigo-600" onChange={(event) => setConfirmed(event.target.checked)} required type="checkbox" />
                I verified that {mobile} belongs to this salesperson. {callFlow.status === "pending" ? "Approve the signup and link it on save." : "Link this account on save."}
              </label>
            </div>
          ) : null}

          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <Field label="Dashboard tags">
              <input className={inputClass} list="salesperson-dashboard-tags" onChange={(event) => setSalesTags(event.target.value)} placeholder="e.g. LP" value={salesTags} />
              <datalist id="salesperson-dashboard-tags">{tagOptions.map((tag) => <option key={tag} value={tag} />)}</datalist>
              <span className="mt-1 block text-xs text-slate-500">Use the same tag as the workshop (e.g. LP for Luv Patel). Separate multiple tags with commas. Only matching tag dashboards list this salesperson.</span>
            </Field>
            <Field label="Sales Person Group *">
              <select className={inputClass} onChange={(event) => setGroup(event.target.value)} value={group}>
                <option value="">Select Sales Person Group</option>
                {groups.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </Field>
            <label className="flex min-h-[74px] items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700">
              <input checked={canViewOther} className="size-5 accent-indigo-600" onChange={(event) => setCanViewOther(event.target.checked)} type="checkbox" />
              Can View Client Other Workshop Reg.?
            </label>
            <label className="flex min-h-[74px] items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700">
              <input checked={isActive} className="size-5 accent-indigo-600" onChange={(event) => setIsActive(event.target.checked)} type="checkbox" />
              Is Active?
            </label>
            <label className="flex items-center gap-3 text-sm font-bold text-slate-700">
              <input checked={acceptingLeads} className="size-5 accent-indigo-600" onChange={(event) => setAcceptingLeads(event.target.checked)} type="checkbox" />
              Accept new auto-assigned leads
            </label>
            <p className="text-xs font-semibold text-slate-500">Active controls login access. Auto-assignment also requires this checkbox to be enabled. Existing assigned leads stay with this salesperson.</p>
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <Field label="Daily Call Target"><input className={inputClass} min="1" onChange={(event) => setDailyCallTarget(event.target.value)} type="number" value={dailyCallTarget} /></Field>
            <Field label="Daily Connected Target"><input className={inputClass} min="1" onChange={(event) => setDailyConnectedTarget(event.target.value)} type="number" value={dailyConnectedTarget} /></Field>
            <label className="block md:col-span-2"><span className="mb-2 block text-sm font-bold text-slate-600">WhatsApp Template</span><textarea className={inputClass} maxLength={500} onChange={(event) => setWhatsappTemplate(event.target.value)} rows={3} value={whatsappTemplate} /><span className="mt-1 block text-xs font-semibold text-slate-500">Use {"{{leadName}}"}, {"{{company}}"} and {"{{salespersonName}}"} placeholders.</span></label>
            <WorkshopTagFilter {...workshopTagFilter} /><Field label="Select Workshop Conversation For General Lead Assign">
              <select className={inputClass} onChange={(event) => setGeneralAssign(event.target.value)} value={generalAssign}>
                <option value="">Select workshop conversations</option>
                {workshops.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </Field>
            <WorkshopTagFilter {...workshopTagFilter} /><Field label="Select Workshop Conversation For Direct Client">
              <select className={inputClass} onChange={(event) => setDirectClient(event.target.value)} value={directClient}>
                <option value="">Select direct client conversations</option>
                {workshops.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </Field>
          </div>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm md:p-6">
          <h3 className="text-xl font-black text-slate-950">Manage Workshop-wise Commission and Direct Client Commission</h3>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_180px_180px_auto]">
            <WorkshopTagFilter {...workshopTagFilter} /><Field label="Select Workshop">
              <select className={inputClass} onChange={(event) => setCommissionWorkshop(event.target.value)} value={commissionWorkshop}>
                <option value="">Select Workshop</option>
                {workshops.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </Field>
            <Field label="Commission Via Lead Assign (%)"><input className={inputClass} onChange={(event) => setLeadPercent(event.target.value)} type="number" value={leadPercent} /></Field>
            <Field label="Commission [Direct Client] (%)"><input className={inputClass} onChange={(event) => setDirectPercent(event.target.value)} type="number" value={directPercent} /></Field>
            <button className="mt-7 rounded-xl bg-slate-950 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-700" onClick={addCommission} type="button">
              {editingId ? "Update Commission" : "Add Workshop Commission"}
            </button>
          </div>

          <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200">
            <table className="min-w-[760px] w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>{["Workshop Name", "Commission Via Lead Assign (%)", "Commission [Direct Client] (%)", "Edit", "Delete"].map((head) => <th className="px-4 py-3" key={head}>{head}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {commissions.length ? commissions.map((row) => (
                  <tr className="hover:bg-indigo-50/40" key={row.id}>
                    <td className="px-4 py-4 font-bold">{row.workshop}</td>
                    <td className="px-4 py-4">{row.leadPercent}%</td>
                    <td className="px-4 py-4">{row.directPercent}%</td>
                    <td className="px-4 py-4"><button className="grid size-9 place-items-center rounded-xl bg-indigo-600 text-white" onClick={() => editCommission(row)} type="button"><Edit3 className="size-4" /></button></td>
                    <td className="px-4 py-4"><button className="grid size-9 place-items-center rounded-xl bg-red-50 text-red-600" onClick={() => setCommissions((rows) => rows.filter((item) => item.id !== row.id))} type="button"><Trash2 className="size-4" /></button></td>
                  </tr>
                )) : <tr><td className="px-4 py-8 text-center text-slate-500" colSpan={5}>No Data Added</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        {showData ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-soft">
            <div className="mb-4 flex items-center gap-3">
              <UserPlus className="size-6 text-indigo-700" />
              <div>
                <p className="text-lg font-black text-slate-950">Saved Sales People</p>
                <p className="text-sm font-bold text-indigo-700">{records.length} records available for CRM assignment.</p>
              </div>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-[820px] w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>{["Unique ID", "Name", "Mobile", "Email", "Group", "Tags", "Status", "Commissions", "Action"].map((head) => <th className="px-4 py-3" key={head}>{head}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {records.length ? records.map((record) => (
                    <tr className="hover:bg-emerald-50/40" key={record.id}>
                      <td className="px-4 py-4 font-black tracking-wider text-indigo-700">{record.salesPersonCode || salesPersonCodeFromId(record.id)}</td>
                      <td className="px-4 py-4 font-black text-slate-950">{record.name}</td>
                      <td className="px-4 py-4">{record.mobile}</td>
                      <td className="px-4 py-4">{record.email}</td>
                      <td className="px-4 py-4">{record.group}</td>
                      <td className="px-4 py-4">{extractWorkshopTags(record).join(", ") || "No tags"}</td>
                      <td className="px-4 py-4">
                        <div className="flex flex-col items-start gap-1.5">
                          <span className={`rounded-full px-3 py-1 text-xs font-black ${record.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-700"}`}>{record.isActive ? "Active" : "Inactive"}</span>
                          {record.isActive ? <span className={`rounded-full px-3 py-1 text-xs font-black ${record.acceptingLeads === false ? "bg-amber-50 text-amber-700" : "bg-indigo-50 text-indigo-700"}`}>{record.acceptingLeads === false ? "Assignments paused" : "On duty"}</span> : null}
                        </div>
                      </td>
                      <td className="px-4 py-4">{record.commissions.length}</td>
                      <td className="px-4 py-4">
                        <div className="flex gap-2">
                          <button className="grid size-9 place-items-center rounded-xl bg-indigo-600 text-white hover:bg-indigo-700" onClick={() => editSalesPerson(record)} title="Edit" type="button">
                            <Edit3 className="size-4" />
                          </button>
                          <button className="grid size-9 place-items-center rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-100" onClick={() => setDeleteTarget(record)} title="Delete" type="button">
                            <Trash2 className="size-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )) : (
                    <tr><td className="px-4 py-8 text-center text-slate-500" colSpan={9}>No salesperson records saved yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        <div className="flex flex-wrap justify-end gap-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <button className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50" onClick={clearForm} type="button">
            <RefreshCw className="size-4" />
            Clear
          </button>
          <button className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60" disabled={saving || checking || Boolean(lookupError)} type="submit">
            <Save className="size-4" />
            {saving ? "Saving…" : editingSalesId ? "Update" : "Save"}
          </button>
        </div>
        </fieldset>
      </form>
      <ConfirmDialog
        confirmLabel="Delete Sales Person"
        description="This removes the dashboard profile, commissions and lead access. Logins created here will be suspended. Existing team accounts keep their CallFlow login."
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget ? deleteSalesPerson(deleteTarget) : undefined}
        open={Boolean(deleteTarget)}
        title="Delete salesperson?"
      >
        {deleteTarget ? `${deleteTarget.name} · ${deleteTarget.mobile}` : null}
      </ConfirmDialog>
    </AdminPlatformShell>
  );
}

function Field({ children, label }: { children: ReactNode; label: string }) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-bold text-slate-600">{label}</span>
      {children}
    </label>
  );
}
