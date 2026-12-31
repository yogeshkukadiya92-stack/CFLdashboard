"use client";
import { WorkshopTagFilter, useWorkshopTagFilter } from "@/components/workshop-tag-filter";
import { registrationUtmFields } from "@/lib/registration-utm";
import { featureGroups, primaryTag, type TagPolicy } from "@/lib/tag-features";

import { filterRepeaterWorkshops } from "@/lib/repeater-workshops";
import { amountInPaise, applyManualPayment, paymentBalance } from "@/lib/manual-workshop-payment";
import { registrationPaymentLabel } from "@/lib/registration-payment-display";
import { ensureLocationFields, locationRoles } from "@/lib/location-options";
import { consumeWorkshopPanelUrl } from "@/lib/workshop-panel-url";

import { DEFAULT_MANUAL_WHATSAPP_TEMPLATE, renderManualWhatsApp } from "@/lib/manual-whatsapp";
import { ManualWhatsAppSettings, ManualWhatsAppComposer, type ManualWhatsAppDraft } from "@/components/manual-whatsapp";
import { WhatsAppTemplateOptions } from "@/components/whatsapp-template-options";
import { WhatsAppTemplateButtons } from "@/components/whatsapp-template-buttons";
import { WhatsAppSenderSelector } from "@/components/whatsapp-sender-selector";
import { AdminPlatformShell } from "@/components/admin-platform-shell";
import { OperationalStat } from "@/components/operational-stat";
import { ConfirmDialog } from "@/components/dashboard/confirm-dialog";
import { isHeightField } from "@/components/height-input";
import { DuplicateResponseFilter } from "@/components/duplicate-response-filter";
import { AdvancedResponseFilters } from "@/components/advanced-response-filters";
import { WorkshopCohortCompare } from "@/components/workshop-cohort-compare";
import { MultiWorkshopOverlap } from "@/components/multi-workshop-overlap";
import { normalizeCoreFieldRequirements } from "@/lib/builder-field-normalization";
import { AlertCircle, Archive, ArrowDown, ArrowUp, BarChart3, Bold, CalendarDays, Check, CheckSquare, ChevronDown, Circle, Copy, Download, Edit3, ExternalLink, Eye, EyeOff, Files, Heading, Image, Italic, LayoutList, Link2, List, ListOrdered, Mail, MessageCircle, Monitor, Palette, PhoneCall, Plus, QrCode, RefreshCw, Route, Save, Search, Share2, Smartphone, Sparkles, Tag, Trash2, Type, Underline, Upload, UsersRound, X } from "lucide-react";
import { readDashboardJson } from "@/lib/dashboard-read";
import { allowsPartPayment, workshopRegistrationLinks, type RegistrationLinkConfig } from "@/lib/workshop-registration-link";
import { hydrateLiveState, readLocalArray, readLocalObject, saveLiveState, saveLiveStateResult, writeLocalCache } from "@/lib/live-state";
import { buildRegistrationUrl, normalizeBaseUrl } from "@/lib/registration-url";
import { publicFormSlug } from "@/lib/public-slug";
import { resolveRegistrationOtpRequired } from "@/lib/registration-otp";
import { sanitizeRichTextHtml } from "@/lib/rich-text";
import { hideDuplicateResponses, partitionDuplicateResponses } from "@/lib/response-dedupe";
import { activeResponseFilterCount, applyResponseFilters, emptyResponseFilters, responseDateRangeLabel, responseQuestionOptions, type ResponseFilterState } from "@/lib/response-filters";
import type { AttendanceEntry, AttendanceSession, BuilderField, BuilderFieldType, BuilderForm, BuilderFormMode, BuilderTheme, FormAnalyticsRecord, RegistrationEntry, WorkshopBatch, WorkshopIntroductionSession } from "@/lib/types";
import { defaultIntroductionStatuses, type IntroductionStatus } from "@/lib/introduction-statuses";
import { registrationMatchesBatch } from "@/lib/workshop-hierarchy";
import { generateId } from "@/lib/utils";
import { salesPersonCodeFromId } from "@/lib/sales-person-code";
import { isHealthyForeverWorkshop } from "@/lib/healthy-forever";
import type { WorkshopLeadAssignmentRule } from "@/lib/workshop-lead-assignment";
import { isWorkshopTagProvided, normalizeWorkshopTag, workshopMatchesSearch } from "@/lib/workshop-tags";
import { type ClipboardEvent, type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

type WorkshopRecord = {
  archived?: boolean;
  pawSyncEnabled?: boolean;
  batch?: string;
  batches?: WorkshopBatch[];
  discountCodeEod?: string;
  discountDescription?: string;
  discountType?: DiscountType;
  discountValue?: string;
  feesWithTax?: string;
  id: string;
  isPartPaymentAllow?: boolean;
  name: string;
  maxOrderQty?: string;
  mfwEnrollmentEnabled?: boolean;
  mfwMedicalFormToken?: string;
  mfwWorkshopEventId?: string;
  mfwWorkshopTitle?: string;
  minOrderQty?: string;
  minimumPartPayment?: string;
  orderQtyTitle?: string;
  type: string;
  facilitator: string;
  productGroup: string;
  isPaid: boolean;
  legacyBatchCount?: number;
  legacySource?: boolean;
  paymentUnknown?: boolean;
  transferLeadToCrm?: boolean;
  assignedSalesPersonId?: string;
  assignedSalesPersonIds?: string[];
  assignedSalesPersonName?: string;
  assignedSalesPersonCode?: string;
  leadAssignmentRules?: WorkshopLeadAssignmentRule[];
  tag?: string;
  tags?: string[];
};

type SalesPersonRecord = {
  id: string;
  name: string;
  isActive?: boolean;
  acceptingLeads?: boolean;
  salesPersonCode?: string;
};

function registrationWhatsAppStatus(entry: RegistrationEntry) {
  if (entry.registrationStatus !== "waiting") return entry.confirmationWhatsappStatus ?? (entry.confirmationWhatsappSentAt ? "sent" : "not sent");
  const participantStatus = entry.waitingWhatsappStatus ?? (entry.waitingWhatsappSentAt ? "sent" : "not sent");
  if (!entry.referralCodeId) return participantStatus;
  const referrerStatus = entry.referrerWaitingWhatsappStatus ?? (entry.referrerWaitingWhatsappSentAt ? "sent" : "not sent");
  if (participantStatus === "sent" && referrerStatus === "sent") return "sent";
  if (participantStatus === "failed" || referrerStatus === "failed") return "failed";
  return participantStatus === "not_configured" || referrerStatus === "not_configured" ? "not_configured" : "not sent";
}
type DiscountType = "percent" | "flat";
type AnalyticsPanel = "cohort" | "overlap" | null;
type FormWorkflowPanel = "basics" | "automation" | "fields" | "includes" | "preview" | null;
type WorkshopWorkflowPanel = "info" | "mfw" | "pricing" | null;
type FollowUpScope = "needs_follow_up" | "completed" | "confirmed" | "confirmed_new" | "waiting" | "repeaters" | "all";
type SavedWorkshopResponseView = {
  filters?: ResponseFilterState;
  hideDuplicates?: boolean;
  hideWaiting?: boolean;
  hideRepeaters?: boolean;
  showParticipants?: boolean;
  followUpScope?: FollowUpScope;
  batchId?: string;
  search?: string;
};
const STORAGE_KEY = "cfl_workshop_master_records_v1";
const REGISTRATION_STORAGE_KEY = "cfl_registrations_v1";
const FORMS_STORAGE_KEY = "cfl_forms_v1";
const REGISTRATION_LINK_CONFIG_STORAGE_KEY = "cfl_registration_link_configs_v1";
const WORKSHOP_TYPES_STORAGE_KEY = "cfl_workshop_types_v1";
const FACILITATORS_STORAGE_KEY = "cfl_facilitators_v1";
const WORKSHOP_RESPONSE_FILTERS_STORAGE_KEY = "cfl_workshop_response_filters_v1";
const IMAGE_QUALITY = 0.7;
const MAX_LOGO_WIDTH = 240;
const BRAND_LOGO_SRC = "/brand/coach-for-life-logo-horizontal.png";
const defaultWorkshopTypes = ["1-2-1 Coaching", "Workshop", "Online Event", "Offline Event", "Hybrid Program"];
const defaultFacilitators = ["Dr Luv Patel"];
const productGroups = ["Health", "Spiritual", "Leadership", "Sales", "Fitness", "Business Growth"];
const inputClass = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100";
const defaultTheme: BuilderTheme = {
  fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
  fontSize: 16,
  accent: "#059669",
  titleBold: true,
  titleItalic: false,
  align: "left",
  backgroundColor: "#f1f5f9",
  surfaceColor: "#ffffff",
  fieldRadius: "rounded",
  logoAlign: "center",
  logoSize: 140
};
const themePresets: Array<{ accent: string; backgroundColor: string; label: string; surfaceColor: string }> = [
  { accent: "#059669", backgroundColor: "#f1f5f9", label: "CFL Green", surfaceColor: "#ffffff" },
  { accent: "#2563eb", backgroundColor: "#eff6ff", label: "Ocean", surfaceColor: "#ffffff" },
  { accent: "#0f172a", backgroundColor: "#e2e8f0", label: "Executive", surfaceColor: "#ffffff" },
  { accent: "#e11d48", backgroundColor: "#fff1f2", label: "Celebration", surfaceColor: "#ffffff" }
];
const formFonts = [
  { label: "Modern", value: "Inter, ui-sans-serif, system-ui, sans-serif" },
  { label: "Friendly", value: "Nunito, Inter, ui-sans-serif, system-ui, sans-serif" },
  { label: "Editorial", value: "Georgia, Cambria, serif" }
];
const fieldTypeMeta: Record<BuilderFieldType, { label: string; hasOptions: boolean }> = {
  short_text: { label: "Short Text", hasOptions: false },
  paragraph: { label: "Paragraph", hasOptions: false },
  email: { label: "Email", hasOptions: false },
  mobile: { label: "Mobile", hasOptions: false },
  number: { label: "Number", hasOptions: false },
  height: { label: "Height", hasOptions: false },
  date: { label: "Date", hasOptions: false },
  time: { label: "Time", hasOptions: false },
  dropdown: { label: "Dropdown", hasOptions: true },
  radio: { label: "Multiple Choice", hasOptions: true },
  checkbox: { label: "Checkboxes", hasOptions: true },
  yes_no: { label: "Yes / No", hasOptions: false },
  rating: { label: "Rating", hasOptions: false },
  consent: { label: "Consent", hasOptions: false },
  heading: { label: "Section Heading", hasOptions: false },
  divider: { label: "Divider", hasOptions: false }
};
const addableTypes: BuilderFieldType[] = ["short_text", "paragraph", "email", "mobile", "number", "height", "date", "dropdown", "radio", "checkbox", "heading"];
const richTextColors = ["#0f172a", "#059669", "#4f46e5", "#dc2626", "#ea580c", "#7c3aed"];

function defaultBuilderFields(): BuilderField[] {
  return ensureLocationFields([
    { id: generateId(), type: "short_text", label: "Full Name", placeholder: "Your full name", required: true, role: "name" },
    { id: generateId(), type: "mobile", label: "Mobile Number", placeholder: "10-digit mobile", required: true, role: "mobile" },
    { id: generateId(), type: "email", label: "Email", placeholder: "you@example.com", required: false, role: "email" }
  ]);
}

export default function WorkshopMasterPage() {
  const [statusOptions, setStatusOptions] = useState<IntroductionStatus[]>(defaultIntroductionStatuses);
  useEffect(() => { fetch("/api/admin/callflow-content", { cache: "no-cache" }).then(response => response.ok ? response.json() : null).then(data => { if (Array.isArray(data?.introductionStatuses)) setStatusOptions(data.introductionStatuses); }).catch(() => {}); }, []);
  const [showData, setShowData] = useState(true);
  const [showManualEntry, setShowManualEntry] = useState(false);
  const [savingManualEntry, setSavingManualEntry] = useState(false);
  const [manualEntryError, setManualEntryError] = useState("");
  const [paymentEntryId, setPaymentEntryId] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [pawSyncEnabled, setPawSyncEnabled] = useState<boolean | undefined>(undefined);
  const connectPaw = pawSyncEnabled ?? /\bPAW\b|personality awareness workshop/i.test(name);
  const [tag, setTag] = useState("");
  const [tagPolicies, setTagPolicies] = useState<TagPolicy[]>([]);
  useEffect(() => {
    void fetch("/api/settings/tag-features", {cache:"no-cache"}).then(async response => {
      if (response.ok) setTagPolicies(await response.json());
    }).catch(() => {});
  }, []);
  function featureEnabled(feature: string) {
    return !tagPolicies.find(policy => primaryTag(policy.name) === primaryTag(tag))?.disabled.includes(feature);
  }

  const [type, setType] = useState("");
  const [facilitator, setFacilitator] = useState("");
  const [group, setGroup] = useState("");
  const [isPaid, setIsPaid] = useState(false);
  const [batch, setBatch] = useState("");
  const [feesWithTax, setFeesWithTax] = useState("");
  const [isPartPaymentAllow, setIsPartPaymentAllow] = useState(false);
  const [minimumPartPayment, setMinimumPartPayment] = useState("");
  const [discountCodeEod, setDiscountCodeEod] = useState("");
  const [discountType, setDiscountType] = useState<DiscountType>("percent");
  const [discountValue, setDiscountValue] = useState("");
  const [discountDescription, setDiscountDescription] = useState("");
  const [orderQtyTitle, setOrderQtyTitle] = useState("");
  const [minOrderQty, setMinOrderQty] = useState("");
  const [maxOrderQty, setMaxOrderQty] = useState("");
  const [transferLeadToCrm, setTransferLeadToCrm] = useState(false);
  const [assignedSalesPersonIds, setAssignedSalesPersonIds] = useState<string[]>([]);
  const [salesPeople, setSalesPeople] = useState<SalesPersonRecord[]>([]);
  const [leadAssignmentRules, setLeadAssignmentRules] = useState<WorkshopLeadAssignmentRule[]>([]);
  const [ruleCity, setRuleCity] = useState("");
  const [ruleState, setRuleState] = useState("");
  const [rulePincode, setRulePincode] = useState("");
  const [ruleStartDate, setRuleStartDate] = useState("");
  const [ruleEndDate, setRuleEndDate] = useState("");
  const [ruleSalesPersonIds, setRuleSalesPersonIds] = useState<string[]>([]);
  const [mfwEnrollmentEnabled, setMfwEnrollmentEnabled] = useState(false);
  const [medicalToken, setMedicalToken] = useState("");
  const [mfwWorkshopEventId, setMfwWorkshopEventId] = useState("");
  const [mfwWorkshopTitle, setMfwWorkshopTitle] = useState("");
  const [mfwWorkshops, setMfwWorkshops] = useState<Array<{ id: string; title: string }>>([]);
  const [mfwLoading, setMfwLoading] = useState(false);
  const [mfwError, setMfwError] = useState("");
  const [workshopWorkflowPanel, setWorkshopWorkflowPanel] = useState<WorkshopWorkflowPanel>(null);
  const [records, setRecords] = useState<WorkshopRecord[]>([]);
  const [workshopTypes, setWorkshopTypes] = useState<string[]>(defaultWorkshopTypes);
  const [facilitators, setFacilitators] = useState<string[]>(defaultFacilitators);
  const [formTitle, setFormTitle] = useState("Workshop Registration");
  const [formTagline, setFormTagline] = useState("");
  const [formDescription, setFormDescription] = useState("Please fill in your details to confirm your seat.");
  const [formSubmitButtonText, setFormSubmitButtonText] = useState("Confirm Registration");
  const [formLogoUrl, setFormLogoUrl] = useState("");
  const [formMode, setFormMode] = useState<BuilderFormMode>("classic");
  const [formTheme, setFormTheme] = useState<BuilderTheme>(defaultTheme);
  const [formFields, setFormFields] = useState<BuilderField[]>(defaultBuilderFields);
  const [formHighlights, setFormHighlights] = useState<string[]>([]);
  const [formOtpRequired, setFormOtpRequired] = useState(false);
  const [formRequireAttendanceForConfirmation, setFormRequireAttendanceForConfirmation] = useState(false);
  const [formRequiredAttendanceSessionId, setFormRequiredAttendanceSessionId] = useState("");
  const [formWaitingMode, setFormWaitingMode] = useState(false);
  const [formRegistrationCapacity, setFormRegistrationCapacity] = useState("");
  const [formWaitingTitle, setFormWaitingTitle] = useState("Waiting List Registration");
  const [formWaitingMessage, setFormWaitingMessage] = useState("Seats are currently full. Your registration will be added to the waiting list.");
  const [formRepeaterSourceWorkshopIds, setFormRepeaterSourceWorkshopIds] = useState<string[]>([]);
  const [formRepeaterWaitingMode, setFormRepeaterWaitingMode] = useState(true);
  const [repeaterWorkshopQuery, setRepeaterWorkshopQuery] = useState("");
  const [formWorkflowPanel, setFormWorkflowPanel] = useState<FormWorkflowPanel>(null);
  const [manualWhatsappTemplate, setManualWhatsappTemplate] = useState(DEFAULT_MANUAL_WHATSAPP_TEMPLATE);
  const [manualWhatsappStartDate, setManualWhatsappStartDate] = useState("");
  const [manualDrafts, setManualDrafts] = useState<ManualWhatsAppDraft[]>([]);
  const [whatsappGroupUrl, setWhatsappGroupUrl] = useState("");
  const [whatsappSenderId, setWhatsappSenderId] = useState("");
  const [whatsappConfirmationEnabled, setWhatsappConfirmationEnabled] = useState(false);
  const [whatsappConfirmationButtonValues, setWhatsappConfirmationButtonValues] = useState<string[] | undefined>(undefined);
  const [whatsappConfirmationTemplate, setWhatsappConfirmationTemplate] = useState("");
  const [whatsappConfirmationMediaUrl, setWhatsappConfirmationMediaUrl] = useState("");
  const [whatsappConfirmationBodyValues, setWhatsappConfirmationBodyValues] = useState<string[] | undefined>();
  const [whatsappConfirmationHeaderType, setWhatsappConfirmationHeaderType] = useState<"none" | "image" | "document" | "video">("none");
  const [whatsappConfirmationLanguage, setWhatsappConfirmationLanguage] = useState("");
  const [whatsappWaitingButtonValues, setWhatsappWaitingButtonValues] = useState<string[] | undefined>(undefined);
  const [whatsappWaitingTemplate, setWhatsappWaitingTemplate] = useState("");
  const [whatsappWaitingMediaUrl, setWhatsappWaitingMediaUrl] = useState("");
  const [whatsappWaitingBodyValues, setWhatsappWaitingBodyValues] = useState<string[] | undefined>();
  const [whatsappWaitingHeaderType, setWhatsappWaitingHeaderType] = useState<"none" | "image" | "document" | "video">("none");
  const [whatsappWaitingLanguage, setWhatsappWaitingLanguage] = useState("");
  const [whatsappReferrerWaitingButtonValues, setWhatsappReferrerWaitingButtonValues] = useState<string[] | undefined>(undefined);
  const [whatsappReferrerWaitingTemplate, setWhatsappReferrerWaitingTemplate] = useState("");
  const [whatsappReferrerWaitingMediaUrl, setWhatsappReferrerWaitingMediaUrl] = useState("");
  const [whatsappReferrerWaitingBodyValues, setWhatsappReferrerWaitingBodyValues] = useState<string[] | undefined>();
  const [whatsappReferrerWaitingHeaderType, setWhatsappReferrerWaitingHeaderType] = useState<"none" | "image" | "document" | "video">("none");
  const [whatsappReferrerWaitingLanguage, setWhatsappReferrerWaitingLanguage] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [recordScope, setRecordScope] = useState<"all" | "active" | "historical" | "untagged">("active");
  const [quickTagWorkshop, setQuickTagWorkshop] = useState<WorkshopRecord | null>(null);
  const [quickTagValue, setQuickTagValue] = useState("");
  const workshopSaveInFlight = useRef(false);
  const [savingWorkshop, setSavingWorkshop] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedWorkshopId, setSelectedWorkshopId] = useState<string | null>(null);
  const currentResponseWorkshopRef = useRef<string | null>(null);
  const [analyticsPanel, setAnalyticsPanel] = useState<AnalyticsPanel>(null);
  const [selectedParticipantBatchId, setSelectedParticipantBatchId] = useState("all");
  const [showParticipants, setShowParticipants] = useState(false);
  const [registrations, setRegistrations] = useState<RegistrationEntry[]>([]);
  const [attendanceEntries, setAttendanceEntries] = useState<AttendanceEntry[]>([]);
  const [attendanceSessions, setAttendanceSessions] = useState<AttendanceSession[]>([]);
  const [formAnalytics, setFormAnalytics] = useState<FormAnalyticsRecord[]>([]);
  const [linkWorkshop, setLinkWorkshop] = useState<WorkshopRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkshopRecord | null>(null);
  const [deleteResponseTarget, setDeleteResponseTarget] = useState<RegistrationEntry | null>(null);
  const [removeDuplicatesOpen, setRemoveDuplicatesOpen] = useState(false);
  const [removingDuplicates, setRemovingDuplicates] = useState(false);
  const [hideDuplicateParticipants, setHideDuplicateParticipants] = useState(false);
  const [hideWaitingParticipants, setHideWaitingParticipants] = useState(false);
  const [hideRepeaterParticipants, setHideRepeaterParticipants] = useState(false);
  const [participantSearch, setParticipantSearch] = useState("");
  const [responseFilters, setResponseFilters] = useState<ResponseFilterState>({ ...emptyResponseFilters });
  const [refreshingResponses, setRefreshingResponses] = useState(false);
  const [responseRefreshMessage, setResponseRefreshMessage] = useState("");
  const [followUpScope, setFollowUpScope] = useState<FollowUpScope>("needs_follow_up");
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<string[]>([]);
  const [responseSalesPersonId, setResponseSalesPersonId] = useState("");
  const [assigningResponseSales, setAssigningResponseSales] = useState(false);
  const [responseSalesMessage, setResponseSalesMessage] = useState("");
  const [responseDetailTarget, setResponseDetailTarget] = useState<RegistrationEntry | null>(null);
  const [followUpTarget, setFollowUpTarget] = useState<RegistrationEntry | null>(null);
  const [shareSelectedOpen, setShareSelectedOpen] = useState(false);
  const [bulkWhatsAppOpen, setBulkWhatsAppOpen] = useState(false);
  const [bulkWhatsAppSending, setBulkWhatsAppSending] = useState(false);
  const [bulkWhatsAppProgress, setBulkWhatsAppProgress] = useState(0);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkConfirming, setBulkConfirming] = useState(false);
  const [bulkMfwOpen, setBulkMfwOpen] = useState(false);
  const [bulkMfwAssigning, setBulkMfwAssigning] = useState(false);
  const [medicalReportSavingId, setMedicalReportSavingId] = useState<string | null>(null);
  const participantSearchRef = useRef<HTMLInputElement>(null);
  const workshopDialogRef = useRef<HTMLElement>(null);
  const workshopCloseButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!analyticsPanel) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setAnalyticsPanel(null);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [analyticsPanel]);

  useEffect(() => {
    if (!selectedWorkshopId) return undefined;

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.requestAnimationFrame(() => workshopCloseButtonRef.current?.focus());

    function onKeyDown(event: KeyboardEvent) {
      const dialog = workshopDialogRef.current;
      if (!dialog) return;
      const openModalCount = document.querySelectorAll('[role="dialog"][aria-modal="true"]').length;
      if (event.key === "Escape" && openModalCount === 1) {
        event.preventDefault();
        closeOpenedWorkshop();
        return;
      }
      if (event.key !== "Tab" || openModalCount > 1) return;

      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )).filter((element) => !element.hasAttribute("hidden") && element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      previousFocus?.focus();
    };
  }, [selectedWorkshopId]);

  useEffect(() => {
    let cancelled = false;
    let syncing = false;

    function loadLocal() {
      if (cancelled) return;
      setRecords(readLocalArray<WorkshopRecord>(STORAGE_KEY));
      setWorkshopTypes(readMasterNames(WORKSHOP_TYPES_STORAGE_KEY, defaultWorkshopTypes));
      setFacilitators(readMasterNames(FACILITATORS_STORAGE_KEY, defaultFacilitators));
      setRegistrations(readLocalArray<RegistrationEntry>(REGISTRATION_STORAGE_KEY));
      setAttendanceEntries(readLocalArray<AttendanceEntry>("cfl_attendance_entries_v1"));
      setAttendanceSessions(readLocalArray<AttendanceSession>("cfl_attendance_sessions_v1"));
      setFormAnalytics(readLocalArray<FormAnalyticsRecord>("cfl_form_analytics_v1"));
      setSalesPeople(readLocalArray<SalesPersonRecord>("cfl_sales_people_v1"));
      const urlParams = new URLSearchParams(window.location.search);
      const urlTag = urlParams.get("tag");
      if (urlTag) {
        setSearch(urlTag);
        setTag(urlTag);
      }
    }

    async function refreshWorkshops() {
      if (cancelled || syncing || document.hidden) return;
      syncing = true;
      try {
        await hydrateLiveState();
        loadLocal();
      } finally {
        syncing = false;
      }
    }

    function onStorage(event: StorageEvent) {
      if (event.key === STORAGE_KEY || event.key === null) loadLocal();
    }

    loadLocal();
    void refreshWorkshops();
    window.addEventListener("focus", refreshWorkshops);
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", refreshWorkshops);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refreshWorkshops);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", refreshWorkshops);
    };
  }, []);

  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => setMessage(""), 5500);
    return () => window.clearTimeout(timeout);
  }, [message]);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let previousRegistrations: RegistrationEntry[] | undefined;

    function loadRegistrationsFromStorage(event?: StorageEvent) {
      if (event && event.key !== REGISTRATION_STORAGE_KEY) return;
      setRegistrations(readLocalArray<RegistrationEntry>(REGISTRATION_STORAGE_KEY));
    }

    async function syncRegistrations() {
      if (cancelled || inFlight || document.hidden) return;
      inFlight = true;
      try {
        const state = await readDashboardJson<{ dbEnabled?: boolean; registrations?: RegistrationEntry[] }>("/api/registrations/live");
        if (cancelled || !state.dbEnabled || !Array.isArray(state.registrations) || previousRegistrations === state.registrations) return;
        previousRegistrations = state.registrations;
        writeLocalCache(REGISTRATION_STORAGE_KEY, state.registrations);
        setRegistrations(state.registrations);
      } catch {
        // Keep the last successful list visible while the next sync retries.
      } finally {
        inFlight = false;
      }
    }

    function syncWhenVisible() {
      if (!document.hidden) void syncRegistrations();
    }

    void syncRegistrations();
    const interval = window.setInterval(syncRegistrations, 4000);
    window.addEventListener("storage", loadRegistrationsFromStorage);
    window.addEventListener("focus", syncWhenVisible);
    document.addEventListener("visibilitychange", syncWhenVisible);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("storage", loadRegistrationsFromStorage);
      window.removeEventListener("focus", syncWhenVisible);
      document.removeEventListener("visibilitychange", syncWhenVisible);
    };
  }, []);

  const progress = useMemo(() => Math.round(([name, tag, type, facilitator, group].filter(Boolean).length / 5) * 100), [facilitator, group, name, tag, type]);
  const availableTags = useMemo(() => {
    const set = new Set(tagPolicies.map(policy => policy.name));
    records.forEach((record) => {
      if (record.tag) {
        record.tag.split(",").map((s) => s.trim()).filter(Boolean).forEach((t) => set.add(t));
      }
      if (Array.isArray(record.tags)) {
        record.tags.forEach((t) => { if (t?.trim()) set.add(t.trim()); });
      }
    });
    return Array.from(set);
  }, [records, tagPolicies]);
  const workshopTagFilter = useWorkshopTagFilter(records);
  const filteredRecords = useMemo(() => {
    return workshopTagFilter.filtered.filter((record) => {
      if (recordScope === "active" && record.archived) return false;
      if (recordScope === "historical" && !record.archived) return false;
      if (recordScope === "untagged" && (record.tag || (Array.isArray(record.tags) && record.tags.length > 0))) return false;
      return workshopMatchesSearch(record, search);
    });
  }, [workshopTagFilter.tag, recordScope, records, search]);
  const repeaterTagFilter = useWorkshopTagFilter(records);
  const repeaterWorkshops = useMemo(() => filterRepeaterWorkshops(repeaterTagFilter.filtered, editingId, repeaterWorkshopQuery), [records, repeaterTagFilter.tag, editingId, repeaterWorkshopQuery]);
  const paidCount = records.filter((record) => record.isPaid).length;
  const freeCount = records.filter((record) => !record.isPaid && !record.paymentUnknown).length;
  const historicalCount = records.filter((record) => record.archived).length;
  const untaggedCount = records.filter((record) => !record.tag && (!record.tags || record.tags.length === 0)).length;
  const selectedWorkshop = records.find((record) => record.id === selectedWorkshopId) ?? null;
  const showMedicalReport = isHealthyForeverWorkshop(selectedWorkshop?.name);
  const editingAnalytics = editingId
    ? formAnalytics.find((item) => item.workshopId === editingId || item.formId === `form-${editingId}-main`) ?? null
    : null;
  const selectedReferenceAnswerKeys = useMemo(() => {
    if (!selectedWorkshop) return [];
    const forms = readLocalArray<BuilderForm>(FORMS_STORAGE_KEY);
    const savedForm = forms.find((item) => item.workshopId === selectedWorkshop.id || item.workshopSlug === workshopSlug(selectedWorkshop.name));
    return (savedForm?.fields ?? [])
      .filter((field) => isReferenceNameField(field.label, field.placeholder))
      .flatMap((field) => [field.label, field.placeholder ?? ""])
      .map((value) => value.trim())
      .filter(Boolean);
  }, [selectedWorkshop]);
  const selectedParticipants = useMemo(() => {
    if (!selectedWorkshop) return [];
    const exactMatches = registrations.filter((entry) => entry.workshopId === selectedWorkshop.id);
    const workshopMatches = exactMatches.length
      ? exactMatches
      : registrations.filter((entry) => entry.workshopTitle.trim().toLowerCase() === selectedWorkshop.name.trim().toLowerCase());
    if (selectedParticipantBatchId === "all") return workshopMatches;
    const selectedBatch = selectedWorkshop.batches?.find((item) => item.id === selectedParticipantBatchId);
    return selectedBatch ? workshopMatches.filter((entry) => registrationMatchesBatch(entry, selectedBatch)) : workshopMatches;
  }, [registrations, selectedParticipantBatchId, selectedWorkshop]);
  const waitingParticipants = useMemo(() => selectedParticipants
    .filter((entry) => entry.registrationStatus === "waiting")
    .sort((first, second) => (first.waitingPosition ?? Number.MAX_SAFE_INTEGER) - (second.waitingPosition ?? Number.MAX_SAFE_INTEGER)), [selectedParticipants]);
  const confirmedParticipants = useMemo(() => selectedParticipants.filter((entry) => entry.registrationStatus !== "waiting"), [selectedParticipants]);
  const confirmedNonRepeaterParticipants = useMemo(() => confirmedParticipants.filter((entry) => !entry.isRepeater), [confirmedParticipants]);
  const confirmedRepeaterParticipants = useMemo(() => confirmedParticipants.filter((entry) => Boolean(entry.isRepeater)), [confirmedParticipants]);
  const repeaterParticipants = useMemo(() => selectedParticipants.filter((entry) => entry.isRepeater), [selectedParticipants]);
  const selectedConfirmableParticipants = useMemo(() => selectedParticipants.filter((entry) =>
    selectedParticipantIds.includes(entry.id) && (entry.confirmationStatus !== "confirmed" || entry.registrationStatus === "waiting")
  ), [selectedParticipantIds, selectedParticipants]);
  const selectedWhatsAppParticipants = useMemo(() => selectedParticipants.filter((entry) =>
    selectedParticipantIds.includes(entry.id) && entry.confirmationStatus === "confirmed" && entry.registrationStatus !== "waiting"
  ), [selectedParticipantIds, selectedParticipants]);
  const selectedMfwAssignableParticipants = useMemo(() => selectedParticipants.filter((entry) =>
    selectedParticipantIds.includes(entry.id) && entry.confirmationStatus === "confirmed" && entry.mfwSyncStatus !== "synced"
  ), [selectedParticipantIds, selectedParticipants]);
  const duplicateParticipantIds = useMemo(() => {
    const { duplicates } = partitionDuplicateResponses(selectedParticipants, {
      email: (entry) => entry.email,
      mobile: (entry) => entry.mobile,
      name: (entry) => entry.fullName,
      scope: (entry) => entry.workshopId || entry.workshopTitle,
      submittedAt: (entry) => entry.createdAt
    });
    return duplicates.map((entry) => entry.id);
  }, [selectedParticipants]);
  const participantFilterRecords = useMemo(() => selectedParticipants.map((entry) => ({
    ...entry,
    answers: {
      ...(entry.answers ?? {}),
      "Full Name": entry.fullName,
      Mobile: entry.mobile,
      Email: entry.email,
      City: entry.city,
      "Payment Status": registrationPaymentLabel(entry, selectedWorkshop),
      Repeater: entry.isRepeater ? "Yes" : "No",
      Source: entry.source ?? "Registration Link"
    },
    submittedAt: entry.createdAt,
    confirmationStatus: entry.confirmationStatus ?? "pending",
    mfwSyncStatus: entry.mfwSyncStatus ?? "not_required",
    whatsappStatus: registrationWhatsAppStatus(entry).replace(" ", "_")
  })), [selectedParticipants, selectedWorkshop]);
  const filteredParticipants = useMemo(() => applyResponseFilters(participantFilterRecords, responseFilters), [participantFilterRecords, responseFilters]);
  const searchedParticipants = useMemo(() => {
    const query = participantSearch.trim().toLowerCase();
    if (!query) return filteredParticipants;
    const digits = query.replace(/\D/g, "");
    const mobileQuery = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    return filteredParticipants.filter((entry) =>
      entry.fullName.toLowerCase().includes(query) ||
      (mobileQuery.length > 0 && entry.mobile.replace(/\D/g, "").includes(mobileQuery))
    );
  }, [filteredParticipants, participantSearch]);
  const followUpParticipants = useMemo(() => searchedParticipants.filter((entry) => {
    if (followUpScope === "confirmed") return entry.registrationStatus !== "waiting";
    if (followUpScope === "confirmed_new") return entry.registrationStatus !== "waiting" && !entry.isRepeater;
    if (followUpScope === "waiting") return entry.registrationStatus === "waiting";
    if (followUpScope === "repeaters") return Boolean(entry.isRepeater);
    const completed = Boolean(entry.confirmationStatus && entry.confirmationStatus !== "pending" && entry.confirmationNote?.trim());
    if (followUpScope === "completed") return completed;
    if (followUpScope === "needs_follow_up") return !completed;
    return true;
  }), [followUpScope, searchedParticipants]);
  const displayedParticipants = useMemo(() => {
    const withoutWaiting = hideWaitingParticipants
      ? followUpParticipants.filter((entry) => entry.registrationStatus !== "waiting")
      : followUpParticipants;
    const withoutRepeaters = hideRepeaterParticipants
      ? withoutWaiting.filter((entry) => !entry.isRepeater)
      : withoutWaiting;
    const visibleParticipants = hideDuplicateParticipants ? hideDuplicateResponses(withoutRepeaters, {
      email: (entry) => entry.email,
      mobile: (entry) => entry.mobile,
      name: (entry) => entry.fullName,
      scope: (entry) => entry.workshopId || entry.workshopTitle,
      submittedAt: (entry) => entry.createdAt
    }) : withoutRepeaters;

    return [...visibleParticipants].sort((first, second) =>
      submittedAtTimestamp(second.createdAt) - submittedAtTimestamp(first.createdAt)
    );
  }, [followUpParticipants, hideDuplicateParticipants, hideRepeaterParticipants, hideWaitingParticipants]);
  const participantQuestions = useMemo(() => responseQuestionOptions(participantFilterRecords), [participantFilterRecords]);
  const activeParticipantFilterCount = activeResponseFilterCount(responseFilters) + Number(hideDuplicateParticipants) + Number(hideWaitingParticipants) + Number(hideRepeaterParticipants);

  useEffect(() => {
    if (!selectedWorkshopId) return;
    try {
      const saved = readLocalObject<Record<string, SavedWorkshopResponseView>>(WORKSHOP_RESPONSE_FILTERS_STORAGE_KEY);
      writeLocalCache(WORKSHOP_RESPONSE_FILTERS_STORAGE_KEY, {
        ...saved,
        [selectedWorkshopId]: {
          filters: responseFilters,
          hideDuplicates: hideDuplicateParticipants,
          hideWaiting: hideWaitingParticipants,
          hideRepeaters: hideRepeaterParticipants,
          showParticipants,
          followUpScope,
          batchId: selectedParticipantBatchId,
          search: participantSearch
        }
      });
    } catch {
      // Filters are convenience state; ignore storage issues.
    }
  }, [hideDuplicateParticipants, hideRepeaterParticipants, hideWaitingParticipants, responseFilters, selectedWorkshopId, showParticipants, followUpScope, selectedParticipantBatchId, participantSearch]);

  async function saveRecords(next: WorkshopRecord[]) {
    setRecords(next);
    return saveLiveState({ workshops: next });
  }

  function openQuickTagModal(record: WorkshopRecord) {
    setQuickTagWorkshop(record);
    setQuickTagValue(record.tag || (Array.isArray(record.tags) ? record.tags.join(", ") : ""));
  }

  async function saveQuickTag() {
    if (!quickTagWorkshop) return;
    const trimmed = quickTagValue.trim();
    if (!trimmed) {
      setMessage("Tag cannot be empty. Please enter a valid tag (e.g., LP, BJS).");
      return;
    }
    const splitTags = trimmed.split(/[,/]+/).map((t) => t.trim().toUpperCase()).filter(Boolean);
    const primaryTag = splitTags[0] || trimmed.toUpperCase();
    const updatedRecords = records.map((rec) => {
      if (rec.id !== quickTagWorkshop.id) return rec;
      return {
        ...rec,
        tag: primaryTag,
        tags: splitTags.length > 0 ? splitTags : [primaryTag],
      };
    });
    setRecords(updatedRecords);
    const saved = await saveRecords(updatedRecords);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("storage"));
    }
    setQuickTagWorkshop(null);
    setQuickTagValue("");
    setMessage(saved ? `Tag "${primaryTag}" linked successfully to "${quickTagWorkshop.name}".` : "Tag saved locally.");
  }

  async function loadMfwWorkshops() {
    setMfwLoading(true);
    setMfwError("");
    try {
      const response = await fetch("/api/integrations/mfw/workshops", { cache: "no-cache" });
      const result = await response.json().catch(() => ({})) as { error?: string; workshops?: Array<{ id: string; title: string }> };
      if (!response.ok) throw new Error(result.error || "Could not load MFW workshops.");
      setMfwWorkshops(Array.isArray(result.workshops) ? result.workshops : []);
    } catch (error) {
      setMfwError(error instanceof Error ? error.message : "Could not load MFW workshops.");
    } finally {
      setMfwLoading(false);
    }
  }

  useEffect(() => {
    if (mfwEnrollmentEnabled) void loadMfwWorkshops();
  }, [mfwEnrollmentEnabled]);

  function clearForm(clearMessage = true) {
    setName("");
    setPawSyncEnabled(undefined);
    setTag("");
    setType("");
    setFacilitator("");
    setGroup("");
    setIsPaid(false);
    setBatch("");
    setFeesWithTax("");
    setIsPartPaymentAllow(false);
    setMinimumPartPayment("");
    setDiscountCodeEod("");
    setDiscountType("percent");
    setDiscountValue("");
    setDiscountDescription("");
    setOrderQtyTitle("");
    setMinOrderQty("");
    setMaxOrderQty("");
    setTransferLeadToCrm(false);
    setAssignedSalesPersonIds([]);
    setLeadAssignmentRules([]);
    setRuleCity(""); setRuleState(""); setRulePincode("");
    setRuleStartDate("");
    setRuleEndDate("");
    setRuleSalesPersonIds([]);
    setMfwEnrollmentEnabled(false);
    setMedicalToken("");
    setMfwWorkshopEventId("");
    setMfwWorkshopTitle("");
    setMfwError("");
    resetBuilderForm();
    if (clearMessage) setMessage("");
    setEditingId(null);
  }

  function changePartPaymentAmount(value: string) {
    setMinimumPartPayment(value);
    if (allowsPartPayment({ isPaid, minimumPartPayment: value })) setIsPartPaymentAllow(true);
  }

  function togglePartPayment(enabled: boolean) {
    setIsPartPaymentAllow(enabled);
    if (!enabled) setMinimumPartPayment("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (workshopSaveInFlight.current) return;
    if (!name || !tag.trim() || !type || !facilitator || !group) {
      setMessage("Please fill Workshop Name, Tag, Type, Facilitator and Product Group.");
      return;
    }
    if (mfwEnrollmentEnabled && !mfwWorkshopEventId) {
      setMessage("Please select an MFW workshop or turn off MFW enrollment.");
      return;
    }
    if (formRequireAttendanceForConfirmation && !formRequiredAttendanceSessionId) {
      setMessage("Please select the required attendance form or turn off attendance confirmation.");
      return;
    }
    workshopSaveInFlight.current = true;
    setSavingWorkshop(true);
    try {
      const record = buildWorkshopRecord(editingId || generateId());
      const nextRecords = editingId
        ? records.map((item) => item.id === editingId ? record : item)
        : [record, ...records];
      const forms = buildSavedForms(record);
      const registrationLinks = workshopRegistrationLinks(
        readLocalObject<Record<string, RegistrationLinkConfig>>(REGISTRATION_LINK_CONFIG_STORAGE_KEY),
        registrationSlug(record),
        record,
        records.find(item => item.id === record.id)
      );
      const result = await saveLiveStateResult({ workshops: nextRecords, forms, registrationLinks });
      if (!result.ok) {
        setMessage(`Changes are not saved on the server. ${result.error}`);
        return;
      }
      setRecords(nextRecords);
      setMessage(editingId ? "Workshop updated successfully. Changes are saved." : "Workshop saved successfully.");
      if (editingId) {
        setShowData(false);
      } else {
        clearForm(false);
        setShowData(true);
      }
    } catch {
      setMessage("Could not prepare the workshop for saving. Your edits are still open. Please retry.");
    } finally {
      workshopSaveInFlight.current = false;
      setSavingWorkshop(false);
    }
  }

  function editRecord(record: WorkshopRecord) {
    setName(record.name);
    setPawSyncEnabled(record.pawSyncEnabled);
    setTag(record.tag || (Array.isArray(record.tags) ? record.tags.join(", ") : ""));
    setType(record.type);
    setFacilitator(record.facilitator);
    setGroup(record.productGroup);
    setIsPaid(record.isPaid);
    setBatch(record.batch ?? "");
    setFeesWithTax(record.feesWithTax ?? "");
    setIsPartPaymentAllow(allowsPartPayment(record));
    setMinimumPartPayment(record.minimumPartPayment ?? "");
    setDiscountCodeEod(record.discountCodeEod ?? "");
    setDiscountType(record.discountType ?? "percent");
    setDiscountValue(record.discountValue ?? "");
    setDiscountDescription(record.discountDescription ?? "");
    setOrderQtyTitle(record.orderQtyTitle ?? "");
    setMinOrderQty(record.minOrderQty ?? "");
    setMaxOrderQty(record.maxOrderQty ?? "");
    setTransferLeadToCrm(Boolean(record.transferLeadToCrm));
    setAssignedSalesPersonIds(record.assignedSalesPersonIds ?? (record.assignedSalesPersonId ? [record.assignedSalesPersonId] : []));
    setLeadAssignmentRules(record.leadAssignmentRules ?? []);
    setMfwEnrollmentEnabled(Boolean(record.mfwEnrollmentEnabled));
    setMedicalToken(record.mfwMedicalFormToken || "");
    setMfwWorkshopEventId(record.mfwWorkshopEventId ?? "");
    setMfwWorkshopTitle(record.mfwWorkshopTitle ?? "");
    setEditingId(record.id);
    loadBuilderForm(record);
    setShowData(false);
    setSelectedWorkshopId(null);
    if (!record.tag && (!record.tags || record.tags.length === 0)) {
      setWorkshopWorkflowPanel("info");
      setMessage("Editing workshop. Please assign a compulsory tag in Workshop Info.");
    } else {
      setMessage("Editing selected workshop.");
    }
    window.requestAnimationFrame(() => window.scrollTo({ behavior: "smooth", top: 0 }));
  }

  function startDraftFromRecord(record: WorkshopRecord, mode: "full" | "form-only" = "full") {
    if (mode === "full") {
      setName(`${record.name} Copy`);
      setPawSyncEnabled(record.pawSyncEnabled);
      setTag(record.tag || (Array.isArray(record.tags) ? record.tags.join(", ") : ""));
      setType(record.type);
      setFacilitator(record.facilitator);
      setGroup(record.productGroup);
      setIsPaid(record.isPaid);
      setBatch(record.batch ?? "");
      setFeesWithTax(record.feesWithTax ?? "");
      setIsPartPaymentAllow(allowsPartPayment(record));
      setMinimumPartPayment(record.minimumPartPayment ?? "");
      setDiscountCodeEod(record.discountCodeEod ?? "");
      setDiscountType(record.discountType ?? "percent");
      setDiscountValue(record.discountValue ?? "");
      setDiscountDescription(record.discountDescription ?? "");
      setOrderQtyTitle(record.orderQtyTitle ?? "");
      setMinOrderQty(record.minOrderQty ?? "");
      setMaxOrderQty(record.maxOrderQty ?? "");
      setTransferLeadToCrm(Boolean(record.transferLeadToCrm));
      setAssignedSalesPersonIds(record.assignedSalesPersonIds ?? (record.assignedSalesPersonId ? [record.assignedSalesPersonId] : []));
      setLeadAssignmentRules(record.leadAssignmentRules ?? []);
      setMfwEnrollmentEnabled(false);
      setMedicalToken("");
    setMfwWorkshopEventId("");
      setMfwWorkshopTitle("");
    }
    loadBuilderForm(record);
    setEditingId(null);
    setShowData(false);
    setSelectedWorkshopId(null);
    setShowParticipants(false);
    setMessage(mode === "full" ? "Duplicated as a new draft. Change the name and click Save." : "Copied this registration form into a new draft. Fill workshop details and click Save.");
    window.requestAnimationFrame(() => window.scrollTo({ behavior: "smooth", top: 0 }));
  }

  function duplicateCurrentFormDraft() {
    setName(name ? `${name} Copy` : "");
    setEditingId(null);
    setMessage("Current form duplicated as a new draft. Update workshop details and click Save.");
    window.requestAnimationFrame(() => window.scrollTo({ behavior: "smooth", top: 0 }));
  }

  const [recoveringCrm, setRecoveringCrm] = useState(false);
  const [crmLabels, setCrmLabels] = useState<Record<string, string>>({});
  const [crmRefresh, setCrmRefresh] = useState(0);
  useEffect(() => {
    setCrmLabels({});
    if (!showParticipants || !selectedWorkshopId) return;
    const controller = new AbortController();
    let busy = false;
    async function refresh() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const response = await fetch(`/api/admin/registration-sales-assignment?workshopId=${encodeURIComponent(selectedWorkshopId!)}`, {
          cache: "no-store", signal: controller.signal
        });
        if (!response.ok) throw new Error("CRM unavailable");
        const labels = await response.json();
        if (!controller.signal.aborted) setCrmLabels(labels);
      } catch {
        if (!controller.signal.aborted) setCrmLabels({});
      } finally { busy = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [showParticipants, selectedWorkshopId, crmRefresh]);

  async function recoverWorkshopCrm() {
    if (!selectedWorkshop || recoveringCrm) return;
    setRecoveringCrm(true);
    try {
      const response = await fetch("/api/admin/registration-crm", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workshopId: selectedWorkshop.id })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Recovery failed");
      setCrmRefresh(value => value + 1);
      setResponseSalesMessage(result.busy ? "Recovery is already running. Refresh shortly." :
        `CRM recovery: ${result.assigned} assigned, ${result.pending} pending, ${result.failed} failed (${result.checked} checked). Batches process up to 100 registrations.`);
      const refreshed = await fetch("/api/registrations/live", { cache: "no-store" });
      if (refreshed.ok) {
        const state = await refreshed.json();
        if (state.dbEnabled && Array.isArray(state.registrations)) {
          setRegistrations(state.registrations);
          writeLocalCache(REGISTRATION_STORAGE_KEY, state.registrations);
        }
      }
    } catch (error) {
      setResponseSalesMessage(error instanceof Error ? error.message : "Recovery failed; automatic retry remains scheduled.");
    } finally { setRecoveringCrm(false); }
  }

  async function assignSelectedResponsesToSales() {
    if (!selectedWorkshop || !responseSalesPersonId || assigningResponseSales) return;
    const ids = selectedParticipants.filter((entry) => selectedParticipantIds.includes(entry.id)).map((entry) => entry.id);
    if (!ids.length) return;
    setAssigningResponseSales(true);
    setResponseSalesMessage("");
    try {
      const response = await fetch("/api/admin/registration-sales-assignment", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workshopId: selectedWorkshop.id, registrationIds: ids, salesPersonId: responseSalesPersonId })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not assign selected responses.");
      setCrmRefresh(value => value + 1);
      setResponseSalesMessage(`${result.assigned} lead${result.assigned === 1 ? "" : "s"} assigned to ${result.salesPersonName}.${result.created ? ` ${result.created} new CRM lead${result.created === 1 ? "" : "s"} created.` : ""}`);
      setSelectedParticipantIds((current) => current.filter((id) => !ids.includes(id)));
    } catch (error) {
      setResponseSalesMessage(error instanceof Error ? error.message : "Could not assign selected responses. Please try again.");
    } finally {
      setAssigningResponseSales(false);
    }
  }

  async function openWorkshop(record: WorkshopRecord) {
    currentResponseWorkshopRef.current = record.id;
    setResponseRefreshMessage("");
    setResponseSalesMessage("");
    setResponseSalesPersonId("");
    setRegistrations(readLocalArray<RegistrationEntry>(REGISTRATION_STORAGE_KEY));
    setSelectedParticipantBatchId("all");
    setParticipantSearch("");
    setFollowUpScope("needs_follow_up");
    setSelectedParticipantIds([]);
    try {
      const saved = readLocalObject<Record<string, SavedWorkshopResponseView>>(WORKSHOP_RESPONSE_FILTERS_STORAGE_KEY);
      const workshopState = saved[record.id];
      const hideWaiting = Boolean(workshopState?.hideWaiting);
      const hideRepeaters = Boolean(workshopState?.hideRepeaters);
      setResponseFilters({ ...emptyResponseFilters, ...(workshopState?.filters ?? {}) });
      setHideDuplicateParticipants(Boolean(workshopState?.hideDuplicates));
      setHideWaitingParticipants(hideWaiting);
      setHideRepeaterParticipants(hideRepeaters);
      const savedScope = workshopState?.followUpScope;
      setFollowUpScope(savedScope && ["needs_follow_up", "completed", "confirmed", "confirmed_new", "waiting", "repeaters", "all"].includes(savedScope) ? savedScope : hideWaiting ? "all" : "needs_follow_up");
      const savedBatchId = workshopState?.batchId;
      setSelectedParticipantBatchId(savedBatchId && record.batches?.some(batch => batch.id === savedBatchId) ? savedBatchId : "all");
      setParticipantSearch(typeof workshopState?.search === "string" ? workshopState.search : "");
      setShowParticipants(true);
    } catch {
      setResponseFilters({ ...emptyResponseFilters });
      setHideDuplicateParticipants(false);
      setHideWaitingParticipants(false);
      setHideRepeaterParticipants(false);
      setShowParticipants(true);
    }
    setSelectedWorkshopId(record.id);
    try {
      const response = await fetch("/api/crm/registrations/sync", {
        body: JSON.stringify({ workshopId: record.id }),
        headers: { "Content-Type": "application/json" },
        method: "POST"
      });
      if (!response.ok) return;
      const result = await response.json() as { recovered?: number; registrations?: RegistrationEntry[] };
      if (Array.isArray(result.registrations)) {
        setRegistrations(result.registrations);
        writeLocalCache(REGISTRATION_STORAGE_KEY, result.registrations);
      }
      if (result.recovered) setMessage(`${result.recovered} imported registrations restored and synced.`);
    } catch {
      // Keep locally available registrations visible if CRM recovery is unavailable.
    }
  }

  async function refreshWorkshopResponses() {
    if (refreshingResponses || !selectedWorkshopId) return;
    const workshopId = selectedWorkshopId;
    setRefreshingResponses(true);
    setResponseRefreshMessage("");
    try {
      const response = await fetch("/api/registrations/live", { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error("Could not refresh responses. Please try again.");
      const state = await response.json() as { dbEnabled?: boolean; registrations?: RegistrationEntry[] };
      if (!state.dbEnabled || !Array.isArray(state.registrations)) throw new Error("Could not refresh responses. Please try again.");
      writeLocalCache(REGISTRATION_STORAGE_KEY, state.registrations);
      setRegistrations(state.registrations);
      setCrmRefresh(value => value + 1);
      if (currentResponseWorkshopRef.current === workshopId) setResponseRefreshMessage("Responses refreshed. Your filters are unchanged.");
    } catch (error) {
      if (currentResponseWorkshopRef.current === workshopId) setResponseRefreshMessage(error instanceof Error ? error.message : "Could not refresh responses. Please try again.");
    } finally {
      setRefreshingResponses(false);
    }
  }

  async function addManualEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedWorkshop || savingManualEntry) return;
    const form = new FormData(event.currentTarget);
    const fullName = String(form.get("fullName") || "").trim();
    const digits = String(form.get("mobile") || "").replace(/\D/g, "");
    const mobile = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    setManualEntryError("");
    if (!fullName || !/^[6-9]\d{9}$/.test(mobile)) {
      setManualEntryError("Enter a name and a valid 10-digit Indian mobile number.");
      return;
    }
    const batchId = String(form.get("batchId") || "");
    const selectedBatch = selectedWorkshop.batches?.find((item) => item.id === batchId);
    if (registrations.some((entry) => entry.workshopId === selectedWorkshop.id && (entry.batchId || "") === batchId && entry.mobile.replace(/\D/g, "").slice(-10) === mobile)) {
      setManualEntryError("This mobile number is already registered in this workshop and batch.");
      return;
    }
    const fee = selectedWorkshop.isPaid ? amountInPaise(selectedWorkshop.feesWithTax) ?? 0 : 0;
    const initialPayment = String(form.get("initialPayment") || "");
    const paise = initialPayment ? amountInPaise(initialPayment) : 0;
    if (paise === null || paise > fee) {
      setManualEntryError("Enter a payment within the workshop total, with up to two decimal places.");
      return;
    }
    const balance = {
      amountPaid: 0, amountDue: fee / 100,
      status: fee > 0 ? "Due" as const : "Paid" as const,
      paymentMode: "Full" as const
    };
    const payment = applyManualPayment(balance, paise);
    const entry: RegistrationEntry = {
      id: generateId(), workshopId: selectedWorkshop.id,
      workshopSlug: workshopSlug(selectedWorkshop.name), workshopTitle: selectedWorkshop.name,
      fullName, mobile, email: String(form.get("email") || "").trim(),
      city: String(form.get("city") || "").trim(), facilitator: selectedWorkshop.facilitator,
      batchId: selectedBatch?.id, batch: selectedBatch?.name || selectedWorkshop.batch,
      createdAt: new Date().toISOString(), source: "manual", whatsappVerificationStatus: "not_required",
      confirmationStatus: "pending", confirmationNote: String(form.get("note") || "").trim(),
      registrationStatus: "waiting", waitingReason: "manual",
      ...(payment ?? balance),
      ...(payment ? { manualPaymentIds: [crypto.randomUUID()] } : {})
    };
    setSavingManualEntry(true);
    try {
      const response = await fetch("/api/state", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ registrations: [entry] })
      });
      if (!response.ok) throw new Error("Could not save the entry. Please try again.");
      setRegistrations((current) => {
        const next = [entry, ...current.filter((item) => item.id !== entry.id)];
        writeLocalCache(REGISTRATION_STORAGE_KEY, next);
        return next;
      });
      setShowManualEntry(false);
      setShowParticipants(true);
      setParticipantSearch("");
      setSelectedParticipantBatchId(batchId || "all");
      setFollowUpScope("needs_follow_up");
      setHideWaitingParticipants(false);
      setHideDuplicateParticipants(false);
      setResponseFilters({ ...emptyResponseFilters });
      setMessage("Manual enquiry added. Follow up and confirm when ready.");
    } catch (error) {
      setManualEntryError(error instanceof Error ? error.message : "Could not save the entry.");
    } finally {
      setSavingManualEntry(false);
    }
  }

  function updatePaymentRegistration(registration: RegistrationEntry) {
    setRegistrations((current) => {
      const next = current.map((entry) => entry.id === registration.id ? registration : entry);
      writeLocalCache(REGISTRATION_STORAGE_KEY, next);
      return next;
    });
  }

  function searchWorkshopParticipants(value: string) {
    setParticipantSearch(value);
    if (selectedWorkshop?.isPaid && /^[+\d\s().-]+$/.test(value) && /\d/.test(value)) {
      setSelectedParticipantBatchId("all");
      setFollowUpScope("all");
      setHideWaitingParticipants(false);
      setHideRepeaterParticipants(false);
      setHideDuplicateParticipants(false);
      setResponseFilters({ ...emptyResponseFilters });
      setSelectedParticipantIds([]);
    }
  }

  function closeOpenedWorkshop() {
    currentResponseWorkshopRef.current = null;
    setPaymentEntryId(null);
    setShowManualEntry(false);
    setManualEntryError("");
    setSelectedWorkshopId(null);
    setSelectedParticipantBatchId("all");
    setSelectedParticipantIds([]);
    setShowParticipants(false);
  }

  const handledUrlWorkshopRef = useRef(false);
  useEffect(() => {
    if (handledUrlWorkshopRef.current || !records.length) return;
    const urlParams = new URLSearchParams(window.location.search);
    const targetEditId = urlParams.get("edit");
    const targetWorkshopId = urlParams.get("workshopId") || urlParams.get("id");
    if (targetEditId) {
      const found = records.find((r) => r.id === targetEditId);
      if (found) {
        handledUrlWorkshopRef.current = true;
        window.history.replaceState(window.history.state, "", consumeWorkshopPanelUrl(window.location.href));
        editRecord(found);
      }
    } else if (targetWorkshopId) {
      const found = records.find((r) => r.id === targetWorkshopId);
      if (found) {
        handledUrlWorkshopRef.current = true;
        window.history.replaceState(window.history.state, "", consumeWorkshopPanelUrl(window.location.href));
        void openWorkshop(found);
      }
    }
  }, [records]);

  function deleteRecord(id: string) {
    saveRecords(records.filter((record) => record.id !== id));
    deleteBuilderForm(id);
    if (selectedWorkshopId === id) setSelectedWorkshopId(null);
    setDeleteTarget(null);
    setMessage("Workshop deleted.");
  }

  async function deleteRegistrationResponse(id: string) {
    const response = await fetch("/api/crm/registrations/sync", {
      body: JSON.stringify({ ids: [id] }),
      headers: { "Content-Type": "application/json" },
      method: "DELETE"
    });
    if (!response.ok) {
      setMessage("Registration could not be deleted. Please try again.");
      return;
    }
    const result = await response.json() as { registrations?: RegistrationEntry[] };
    const next = Array.isArray(result?.registrations)
      ? result.registrations
      : registrations.filter((entry) => entry.id !== id);
    setRegistrations(next);
    writeLocalCache(REGISTRATION_STORAGE_KEY, next);
    setDeleteResponseTarget(null);
    setMessage("Registration response deleted.");
  }

  async function updateRegistrationFollowUp(status: RegistrationEntry["confirmationStatus"], note: string) {
    if (!followUpTarget || !status) return;
    const response = await fetch("/api/admin/registration-follow-up", {
      body: JSON.stringify({ registrationId: followUpTarget.id, status, note }),
      headers: { "Content-Type": "application/json" },
      method: "PATCH"
    });
    const result = await response.json().catch(() => ({})) as { error?: string; registration?: RegistrationEntry };
    if (!response.ok || !result.registration) throw new Error(result.error || "Could not update follow-up.");
    const next = registrations.map((entry) => entry.id === result.registration?.id ? result.registration : entry);
    setRegistrations(next);
    writeLocalCache(REGISTRATION_STORAGE_KEY, next);
    setFollowUpTarget(null);
    setMessage(result.registration.mfwSyncStatus === "synced"
      ? "Confirmation updated and participant enrolled in MFW."
      : result.registration.mfwSyncStatus === "failed"
        ? `Confirmation updated. MFW enrollment needs retry: ${result.registration.mfwSyncError || "Sync failed."}`
        : "Confirmation and call note updated.");
  }

  async function removeDuplicateRegistrationResponses() {
    if (!duplicateParticipantIds.length || removingDuplicates) return;
    setRemovingDuplicates(true);
    try {
      const response = await fetch("/api/crm/registrations/sync", {
        body: JSON.stringify({ ids: duplicateParticipantIds }),
        headers: { "Content-Type": "application/json" },
        method: "DELETE"
      });
      if (!response.ok) throw new Error("Remove request failed.");
      const result = await response.json() as { registrations?: RegistrationEntry[] };
      const removedIds = new Set(duplicateParticipantIds);
      const next = Array.isArray(result.registrations)
        ? result.registrations
        : registrations.filter((entry) => !removedIds.has(entry.id));
      setRegistrations(next);
      writeLocalCache(REGISTRATION_STORAGE_KEY, next);
      setHideDuplicateParticipants(false);
      setRemoveDuplicatesOpen(false);
      setMessage(`${duplicateParticipantIds.length} duplicate registrations permanently removed.`);
    } catch {
      setMessage("Duplicate registrations could not be removed. Please try again.");
    } finally {
      setRemovingDuplicates(false);
    }
  }

  async function confirmSelectedRegistrations() {
    if (!selectedWorkshop || !selectedConfirmableParticipants.length || bulkConfirming) return;
    setBulkConfirming(true);
    try {
      const response = await fetch("/api/admin/registration-confirmations", {
        body: JSON.stringify({
          registrationIds: selectedConfirmableParticipants.map((entry) => entry.id),
          workshopId: selectedWorkshop.id
        }),
        headers: { "Content-Type": "application/json" },
        method: "PATCH"
      });
      const result = await response.json().catch(() => ({})) as { confirmed?: number; error?: string; scope?: string; registrations?: RegistrationEntry[] };
      if (!response.ok || !Array.isArray(result.registrations)) throw new Error(result.error || "Confirmation failed.");
      const updatedRegistrations = result.scope === "workshop"
        ? [...registrations.filter(entry => entry.workshopId !== selectedWorkshop.id), ...result.registrations]
        : result.registrations;
      setRegistrations(updatedRegistrations);
      writeLocalCache(REGISTRATION_STORAGE_KEY, updatedRegistrations);
      setSelectedParticipantIds([]);
      setBulkConfirmOpen(false);
      const count = result.confirmed ?? selectedConfirmableParticipants.length;
      setMessage(`${count} participant${count === 1 ? "" : "s"} confirmed. MFW enrollment is processing. WhatsApp follows the workshop delivery settings.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Selected registrations could not be confirmed. Please try again.");
    } finally {
      setBulkConfirming(false);
    }
  }

  async function assignSelectedParticipantsToMfw() {
    if (!selectedWorkshop || !selectedMfwAssignableParticipants.length || bulkMfwAssigning) return;
    setBulkMfwAssigning(true);
    try {
      const response = await fetch("/api/admin/registration-mfw", {
        body: JSON.stringify({
          registrationIds: selectedMfwAssignableParticipants.map((entry) => entry.id),
          workshopId: selectedWorkshop.id
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST"
      });
      const result = await response.json().catch(() => ({})) as { error?: string; queued?: number; scope?: string; registrations?: RegistrationEntry[] };
      if (!response.ok || !Array.isArray(result.registrations)) throw new Error(result.error || "MFW assignment failed.");
      const updatedRegistrations = result.scope === "workshop"
        ? [...registrations.filter((entry) => entry.workshopId !== selectedWorkshop.id), ...result.registrations]
        : result.registrations;
      setRegistrations(updatedRegistrations);
      writeLocalCache(REGISTRATION_STORAGE_KEY, updatedRegistrations);
      setSelectedParticipantIds([]);
      setBulkMfwOpen(false);
      const count = result.queued ?? selectedMfwAssignableParticipants.length;
      setMessage(`${count} participant${count === 1 ? "" : "s"} queued for MFW assignment.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Selected participants could not be assigned to MFW. Please try again.");
    } finally {
      setBulkMfwAssigning(false);
    }
  }

  async function resendSelectedConfirmationWhatsApp() {
    if (!selectedWorkshop || !selectedWhatsAppParticipants.length || bulkWhatsAppSending) return;
    setBulkWhatsAppSending(true);
    setBulkWhatsAppProgress(0);
    let sent = 0;
    const failedIds: string[] = [];
    let lastError = "";
    const recipients = [...selectedWhatsAppParticipants];
    try {
      for (const [index, entry] of recipients.entries()) {
        try {
          const response = await fetch("/api/admin/registration-whatsapp", {
            body: JSON.stringify({ registrationId: entry.id, workshopId: selectedWorkshop.id, resendConfirmation: true }),
            headers: { "Content-Type": "application/json" }, method: "POST"
          });
          const result = await response.json() as { error?: string; sent?: boolean; registration?: RegistrationEntry };
          if (!response.ok || !result.registration) throw new Error(result.error || "WhatsApp resend failed.");
          setRegistrations((current) => {
            const next = current.map((item) => item.id === entry.id ? result.registration! : item);
            writeLocalCache(REGISTRATION_STORAGE_KEY, next);
            return next;
          });
          if (result.sent) sent++;
          else { failedIds.push(entry.id); lastError = result.registration.confirmationWhatsappError || "Delivery failed."; }
        } catch (error) {
          failedIds.push(entry.id);
          lastError = error instanceof Error ? error.message : "Delivery failed.";
        }
        setBulkWhatsAppProgress(index + 1);
      }
      setSelectedParticipantIds(failedIds);
      setBulkWhatsAppOpen(false);
      setMessage(`Confirmation WhatsApp: ${sent} sent, ${failedIds.length} failed.${failedIds.length ? ` Failed participants remain selected. ${lastError}` : ""}`);
    } finally {
      setBulkWhatsAppSending(false);
    }
  }

  function participantWhatsAppForm(entry: RegistrationEntry) {
    const forms = readLocalArray<BuilderForm>(FORMS_STORAGE_KEY);
    return forms.find(form => form.workshopId === entry.workshopId && form.batch === entry.batch)
      || forms.find(form => form.workshopId === entry.workshopId);
  }

  function openManualWhatsApp(entries: RegistrationEntry[]) {
    setManualDrafts(entries.filter(entry => entry.confirmationStatus === "confirmed" && entry.registrationStatus !== "waiting").map(entry => ({
      id: entry.id, name: entry.fullName, mobile: entry.mobile,
      message: renderManualWhatsApp(entry, participantWhatsAppForm(entry))
    })));
  }

  async function retryRegistrationWhatsApp(registrationId: string) {
    try {
      const response = await fetch("/api/admin/registration-whatsapp", {
        body: JSON.stringify({ registrationId }),
        headers: { "Content-Type": "application/json" },
        method: "POST"
      });
      const result = await response.json() as { error?: string; registration?: RegistrationEntry };
      if (!response.ok || !result.registration) throw new Error(result.error || "WhatsApp retry failed.");
      setRegistrations((current) => current.map((entry) => entry.id === registrationId ? result.registration as RegistrationEntry : entry));
      const deliveryError = result.registration.registrationStatus === "waiting" ? result.registration.waitingWhatsappError || result.registration.referrerWaitingWhatsappError : result.registration.confirmationWhatsappError;
      setMessage(deliveryError || "WhatsApp delivery checked and updated.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "WhatsApp delivery could not be retried.");
    }
  }

  async function updateMedicalReport(entry: RegistrationEntry, status: "yes" | "no") {
    if (medicalReportSavingId) return;
    setMedicalReportSavingId(entry.id);
    try {
      const response = await fetch("/api/admin/registration-medical-report", {
        body: JSON.stringify({ registrationId: entry.id, status }),
        headers: { "Content-Type": "application/json" },
        method: "PATCH"
      });
      const result = await response.json().catch(() => ({})) as { error?: string; registration?: RegistrationEntry };
      if (!response.ok || !result.registration) throw new Error(result.error || "Medical report status could not be updated.");
      const next = registrations.map((item) => item.id === entry.id ? result.registration as RegistrationEntry : item);
      setRegistrations(next);
      writeLocalCache(REGISTRATION_STORAGE_KEY, next);
      setMessage(`Medical report marked ${status === "yes" ? "Yes" : "No"} for ${entry.fullName}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Medical report status could not be updated.");
    } finally {
      setMedicalReportSavingId(null);
    }
  }

  function sendResponseSummaryOnWhatsApp() {
    if (!selectedWorkshop) return;

    const regularParticipants = filteredParticipants.filter((entry) => !entry.isRepeater);
    const summaryRepeaters = filteredParticipants.filter((entry) => entry.isRepeater);
    const regularWaiting = regularParticipants.filter((entry) => entry.registrationStatus === "waiting").length;
    const repeaterHealthPartners = summaryRepeaters.filter((entry) => hasHealthPartnerReference(entry, selectedReferenceAnswerKeys)).length;
    const message = [
      "Workshop Registration Summary",
      "",
      `Workshop: ${selectedWorkshop.name}`,
      `Registration dates: ${responseDateRangeLabel(responseFilters)}`,
      ...(selectedParticipantBatchId !== "all" ? [`Batch: ${selectedWorkshop.batches?.find((batch) => batch.id === selectedParticipantBatchId)?.name || selectedParticipantBatchId}`] : []),
      ...(responseFilters.fromTime || responseFilters.toTime ? [`Time filter: ${responseFilters.fromTime || "00:00"} to ${responseFilters.toTime || "23:59"}`] : []),
      ...(activeResponseFilterCount(responseFilters) > 0 ? ["Summary based on applied advanced filters."] : []),
      "",
      "Without Repeater:-",
      `Total Registrations: ${regularParticipants.length}`,
      `Total Confirmed: ${regularParticipants.length - regularWaiting}`,
      `Total Waiting: ${regularWaiting}`,
      "",
      "Repeater Data:-",
      `Total Registrations: ${summaryRepeaters.length}`,
      `Health Partner: ${repeaterHealthPartners}`,
      `Without Health Partner: ${summaryRepeaters.length - repeaterHealthPartners}`
    ].join("\n");

    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
    setMessage("Workshop registration summary is ready to share.");
  }

  function buildWorkshopRecord(id: string): WorkshopRecord {
    const existing = records.find((record) => record.id === id);
    const now = new Date().toISOString();
    const batches = existing?.batches?.length ? existing.batches : [{
      id: `batch-${id}-${generateId()}`,
      name: batch.trim() || "Main Batch",
      facilitator,
      status: "open" as const,
      introductionSessions: [],
      createdAt: now,
      updatedAt: now
    }];
    const assignedSalesPerson = salesPeople.find((person) => person.id === assignedSalesPersonIds[0]);
    return {
      assignedSalesPersonIds: transferLeadToCrm ? assignedSalesPersonIds : [],
      assignedSalesPersonCode: transferLeadToCrm && assignedSalesPerson ? assignedSalesPerson.salesPersonCode || salesPersonCodeFromId(assignedSalesPerson.id) : undefined,
      assignedSalesPersonId: transferLeadToCrm && assignedSalesPerson ? assignedSalesPerson.id : undefined,
      assignedSalesPersonName: transferLeadToCrm && assignedSalesPerson ? assignedSalesPerson.name : undefined,
      batch: batch.trim() || "Main Batch",
      batches,
      discountCodeEod,
      discountDescription,
      discountType,
      discountValue,
      facilitator,
      feesWithTax,
      id,
      isPaid,
      isPartPaymentAllow: allowsPartPayment({ isPaid, isPartPaymentAllow, minimumPartPayment }),
      leadAssignmentRules: transferLeadToCrm ? leadAssignmentRules.map((rule, priority) => ({ ...rule, priority })) : [],
      maxOrderQty,
      pawSyncEnabled: connectPaw,
      mfwEnrollmentEnabled,
      mfwMedicalFormToken: mfwEnrollmentEnabled ? medicalToken.trim() || undefined : undefined,
      mfwWorkshopEventId: mfwEnrollmentEnabled ? mfwWorkshopEventId : undefined,
      mfwWorkshopTitle: mfwEnrollmentEnabled ? mfwWorkshopTitle : undefined,
      minOrderQty,
      minimumPartPayment: isPaid ? minimumPartPayment.trim() : "",
      name,
      orderQtyTitle,
      productGroup: group,
      tag: normalizeWorkshopTag(tag).tag,
      tags: normalizeWorkshopTag(tag).tags,
      transferLeadToCrm,
      type
    };
  }

  function resetBuilderForm() {
    setFormTitle("Workshop Registration");
    setFormTagline("");
    setFormDescription("Please fill in your details to confirm your seat.");
    setFormSubmitButtonText("Confirm Registration");
    setFormLogoUrl("");
    setFormMode("classic");
    setFormTheme(defaultTheme);
    setFormFields(defaultBuilderFields());
    setFormHighlights([]);
    setFormOtpRequired(false);
    setFormRequireAttendanceForConfirmation(false);
    setFormRequiredAttendanceSessionId("");
    setFormWaitingMode(false);
    setFormRegistrationCapacity("");
    setFormWaitingTitle("Waiting List Registration");
    setFormWaitingMessage("Seats are currently full. Your registration will be added to the waiting list.");
    setFormRepeaterSourceWorkshopIds([]);
    setFormRepeaterWaitingMode(true);
    setRepeaterWorkshopQuery("");
    setWhatsappGroupUrl("");
    setManualWhatsappTemplate(DEFAULT_MANUAL_WHATSAPP_TEMPLATE);
    setManualWhatsappStartDate("");
    setWhatsappSenderId("");
    setWhatsappConfirmationEnabled(false);
    setWhatsappConfirmationButtonValues(undefined);
    setWhatsappConfirmationTemplate("");
    setWhatsappConfirmationMediaUrl("");
    setWhatsappConfirmationBodyValues(undefined);
    setWhatsappConfirmationHeaderType("none");
    setWhatsappConfirmationLanguage("");
    setWhatsappWaitingButtonValues(undefined);
    setWhatsappWaitingTemplate("");
    setWhatsappWaitingMediaUrl("");
    setWhatsappWaitingBodyValues(undefined);
    setWhatsappWaitingHeaderType("none");
    setWhatsappWaitingLanguage("");
    setWhatsappReferrerWaitingButtonValues(undefined);
    setWhatsappReferrerWaitingTemplate("");
    setWhatsappReferrerWaitingMediaUrl("");
    setWhatsappReferrerWaitingBodyValues(undefined);
    setWhatsappReferrerWaitingHeaderType("none");
    setWhatsappReferrerWaitingLanguage("");
  }

  function buildRegistrationForm(record: WorkshopRecord): BuilderForm {
    return {
      id: `form-${record.id}-main`,
      workshopId: record.id,
      workshopName: record.name,
      workshopSlug: workshopSlug(record.name) || record.id,
      batch: record.batch || "Main Batch",
      title: formTitle.trim() || `${record.name} Registration`,
      tagline: formTagline.trim() || undefined,
      description: sanitizeRichTextHtml(formDescription),
      mode: formMode,
      theme: { ...defaultTheme, ...formTheme, logoUrl: formLogoUrl || undefined },
      paid: record.isPaid,
      fee: Number(record.feesWithTax || 0),
      partPayment: Boolean(record.isPartPaymentAllow),
      otpRequired: formOtpRequired,
      requireAttendanceForConfirmation: formRequireAttendanceForConfirmation,
      attendanceOnlyConfirmation: formRequireAttendanceForConfirmation,
      requiredAttendanceSessionId: formRequireAttendanceForConfirmation ? formRequiredAttendanceSessionId || undefined : undefined,
      waitingMode: formWaitingMode,
      registrationCapacity: Math.max(0, Number(formRegistrationCapacity) || 0) || undefined,
      waitingTitle: formWaitingTitle.trim() || undefined,
      waitingMessage: formWaitingMessage.trim() || undefined,
      repeaterSourceWorkshopIds: formRepeaterSourceWorkshopIds,
      repeaterWaitingMode: formRepeaterWaitingMode,
      highlights: formHighlights.map((item) => item.trim()).filter(Boolean),
      whatsappGroupUrl: whatsappGroupUrl.trim() || undefined,
      whatsappSenderId: whatsappSenderId || undefined,
      whatsappConfirmationEnabled,
      manualWhatsappTemplate: manualWhatsappTemplate.trim() || DEFAULT_MANUAL_WHATSAPP_TEMPLATE,
      manualWhatsappStartDate: manualWhatsappStartDate.trim(),
      whatsappConfirmationButtonValues,
      whatsappConfirmationTemplate: whatsappConfirmationTemplate.trim() || undefined,
      whatsappConfirmationMediaUrl: whatsappConfirmationMediaUrl.trim() || undefined,
      whatsappConfirmationBodyValues,
      whatsappConfirmationHeaderType,
      whatsappConfirmationLanguage: whatsappConfirmationLanguage.trim() || undefined,
      whatsappWaitingButtonValues,
      whatsappWaitingTemplate: whatsappWaitingTemplate.trim() || undefined,
      whatsappWaitingMediaUrl: whatsappWaitingMediaUrl.trim() || undefined,
      whatsappWaitingBodyValues,
      whatsappWaitingHeaderType,
      whatsappWaitingLanguage: whatsappWaitingLanguage.trim() || undefined,
      whatsappReferrerWaitingButtonValues,
      whatsappReferrerWaitingTemplate: whatsappReferrerWaitingTemplate.trim() || undefined,
      whatsappReferrerWaitingMediaUrl: whatsappReferrerWaitingMediaUrl.trim() || undefined,
      whatsappReferrerWaitingBodyValues,
      whatsappReferrerWaitingHeaderType,
      whatsappReferrerWaitingLanguage: whatsappReferrerWaitingLanguage.trim() || undefined,
      submitButtonText: formSubmitButtonText.trim() || undefined,
      fields: ensureLocationFields(normalizeCoreFieldRequirements(formFields)),
      updatedAt: new Date().toISOString()
    };
  }

  function buildSavedForms(record: WorkshopRecord) {
    const forms = readLocalArray<BuilderForm>(FORMS_STORAGE_KEY);
    const existing = forms.find((item) => item.workshopId === record.id);
    const form = { ...buildRegistrationForm(record), allowReferralConfirmation: existing?.allowReferralConfirmation, referralCodes: existing?.referralCodes, eligibilityWaitingMessage: existing?.eligibilityWaitingMessage };
    return [form, ...forms.filter((item) => item.id !== form.id && item.workshopId !== record.id)];
  }

  function loadBuilderForm(record: WorkshopRecord) {
    try {
      const forms = readLocalArray<BuilderForm>(FORMS_STORAGE_KEY);
      const savedForm = forms.find((item) => item.workshopId === record.id || item.workshopSlug === workshopSlug(record.name));
      if (!savedForm) {
        setFormTitle(`${record.name} Registration`);
        setFormTagline("");
        setFormDescription("Please fill in your details to confirm your seat.");
        setFormSubmitButtonText(record.isPaid ? "Register & Pay" : "Confirm Registration");
        setFormLogoUrl("");
        setFormMode("classic");
        setFormTheme(defaultTheme);
        setFormFields(defaultBuilderFields());
        setFormHighlights([]);
        setFormOtpRequired(false);
        setFormRequireAttendanceForConfirmation(false);
        setFormRequiredAttendanceSessionId("");
        setFormWaitingMode(false);
        setFormRegistrationCapacity("");
        setFormWaitingTitle("Waiting List Registration");
        setFormWaitingMessage("Seats are currently full. Your registration will be added to the waiting list.");
        setFormRepeaterSourceWorkshopIds([]);
        setFormRepeaterWaitingMode(true);
        setRepeaterWorkshopQuery("");
        setWhatsappGroupUrl("");
        setManualWhatsappTemplate(DEFAULT_MANUAL_WHATSAPP_TEMPLATE);
        setManualWhatsappStartDate("");
        setWhatsappSenderId("");
    setWhatsappConfirmationEnabled(false);
        setWhatsappConfirmationButtonValues(undefined);
    setWhatsappConfirmationTemplate("");
    setWhatsappConfirmationMediaUrl("");
    setWhatsappConfirmationBodyValues(undefined);
    setWhatsappConfirmationHeaderType("none");
    setWhatsappConfirmationLanguage("");
        setWhatsappWaitingButtonValues(undefined);
    setWhatsappWaitingTemplate("");
    setWhatsappWaitingMediaUrl("");
    setWhatsappWaitingBodyValues(undefined);
    setWhatsappWaitingHeaderType("none");
    setWhatsappWaitingLanguage("");
        setWhatsappReferrerWaitingButtonValues(undefined);
    setWhatsappReferrerWaitingTemplate("");
    setWhatsappReferrerWaitingMediaUrl("");
    setWhatsappReferrerWaitingBodyValues(undefined);
    setWhatsappReferrerWaitingHeaderType("none");
    setWhatsappReferrerWaitingLanguage("");
        return;
      }
      setFormTitle(savedForm.title || `${record.name} Registration`);
      setFormTagline(savedForm.tagline ?? "");
      setFormDescription(savedForm.description || "");
      setFormSubmitButtonText(savedForm.submitButtonText || (savedForm.paid ? "Register & Pay" : "Confirm Registration"));
      setFormLogoUrl(savedForm.theme?.logoUrl ?? "");
      setFormMode(savedForm.mode ?? "classic");
      setFormTheme({ ...defaultTheme, ...savedForm.theme, logoUrl: undefined });
      setFormFields(savedForm.fields?.length ? ensureLocationFields(normalizeCoreFieldRequirements(savedForm.fields)) : defaultBuilderFields());
      setFormHighlights(savedForm.highlights ?? []);
      setFormOtpRequired(Boolean(savedForm.otpRequired));
      setFormRequireAttendanceForConfirmation(Boolean(savedForm.attendanceOnlyConfirmation));
      setFormRequiredAttendanceSessionId(savedForm.requiredAttendanceSessionId ?? "");
      setFormWaitingMode(Boolean(savedForm.waitingMode));
      setFormRegistrationCapacity(savedForm.registrationCapacity ? String(savedForm.registrationCapacity) : "");
      setFormWaitingTitle(savedForm.waitingTitle || "Waiting List Registration");
      setFormWaitingMessage(savedForm.waitingMessage || "Seats are currently full. Your registration will be added to the waiting list.");
      setFormRepeaterSourceWorkshopIds(savedForm.repeaterSourceWorkshopIds ?? []);
      setFormRepeaterWaitingMode(savedForm.repeaterWaitingMode !== false);
      setRepeaterWorkshopQuery("");
      setWhatsappGroupUrl(savedForm.whatsappGroupUrl ?? "");
      setManualWhatsappTemplate(savedForm.manualWhatsappTemplate || DEFAULT_MANUAL_WHATSAPP_TEMPLATE);
      setManualWhatsappStartDate(savedForm.manualWhatsappStartDate ?? "");
      setWhatsappSenderId(savedForm.whatsappSenderId || "");
      setWhatsappConfirmationEnabled(Boolean(savedForm.whatsappConfirmationEnabled));
      setWhatsappConfirmationButtonValues(savedForm?.whatsappConfirmationButtonValues);
      setWhatsappConfirmationTemplate(savedForm.whatsappConfirmationTemplate ?? "");
      setWhatsappConfirmationMediaUrl(savedForm.whatsappConfirmationMediaUrl ?? "");
      setWhatsappConfirmationBodyValues(savedForm.whatsappConfirmationBodyValues);
      setWhatsappConfirmationHeaderType(savedForm.whatsappConfirmationHeaderType ?? "none");
      setWhatsappConfirmationLanguage(savedForm.whatsappConfirmationLanguage ?? "");
      setWhatsappWaitingButtonValues(savedForm?.whatsappWaitingButtonValues);
      setWhatsappWaitingTemplate(savedForm.whatsappWaitingTemplate ?? "");
      setWhatsappWaitingMediaUrl(savedForm.whatsappWaitingMediaUrl ?? "");
      setWhatsappWaitingBodyValues(savedForm.whatsappWaitingBodyValues);
      setWhatsappWaitingHeaderType(savedForm.whatsappWaitingHeaderType ?? "none");
      setWhatsappWaitingLanguage(savedForm.whatsappWaitingLanguage ?? "");
      setWhatsappReferrerWaitingButtonValues(savedForm?.whatsappReferrerWaitingButtonValues);
      setWhatsappReferrerWaitingTemplate(savedForm.whatsappReferrerWaitingTemplate ?? "");
      setWhatsappReferrerWaitingMediaUrl(savedForm.whatsappReferrerWaitingMediaUrl ?? "");
      setWhatsappReferrerWaitingBodyValues(savedForm.whatsappReferrerWaitingBodyValues);
      setWhatsappReferrerWaitingHeaderType(savedForm.whatsappReferrerWaitingHeaderType ?? "none");
      setWhatsappReferrerWaitingLanguage(savedForm.whatsappReferrerWaitingLanguage ?? "");
    } catch {
      resetBuilderForm();
    }
  }

  async function updateSelectedWaitingMode(enabled: boolean) {
    if (!selectedWorkshop) return;
    const forms = readLocalArray<BuilderForm>(FORMS_STORAGE_KEY);
    const existing = forms.find((item) => item.workshopId === selectedWorkshop.id || item.workshopSlug === workshopSlug(selectedWorkshop.name));
    const updated = existing
      ? { ...existing, waitingMode: enabled, updatedAt: new Date().toISOString() }
      : { ...buildRegistrationForm(selectedWorkshop), waitingMode: enabled };
    const saved = await saveLiveState({ forms: [updated, ...forms.filter((item) => item.id !== updated.id && item.workshopId !== selectedWorkshop.id)] });
    if (saved) {
      setFormWaitingMode(enabled);
      setMessage(enabled ? "Waiting Mode is ON. New registrations will join the waiting list." : "Waiting Mode is OFF. New registrations will be confirmed normally.");
    } else {
      setMessage("Could not update Waiting Mode. Please try again.");
    }
  }

  function deleteBuilderForm(id: string) {
    try {
      const forms = readLocalArray<BuilderForm>(FORMS_STORAGE_KEY);
      void saveLiveState({ forms: forms.filter((item) => item.workshopId !== id) });
    } catch {
      // ignore storage cleanup failures
    }
  }

  function updateFormField(id: string, patch: Partial<BuilderField>) {
    setFormFields((current) => current.map((field) => field.id === id ? { ...field, ...patch } : field));
  }

  const locationButtons = locationRoles.filter(role => !formFields.some(field => field.role === role)).map(role => (
    <button
      className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-bold capitalize text-slate-700 hover:border-emerald-300 hover:bg-emerald-50"
      key={role}
      onClick={() => setFormFields(current => ensureLocationFields(current, [role]))}
      type="button"
    >
      <Plus className="size-3.5" />{role}
    </button>
  ));

  function addFormField(fieldType: BuilderFieldType) {
    const meta = fieldTypeMeta[fieldType];
    setFormFields((current) => [
      ...current,
      {
        id: generateId(),
        type: fieldType,
        label: meta.label,
        required: false,
        options: meta.hasOptions ? ["Option 1", "Option 2"] : undefined
      }
    ]);
  }

  function moveFormField(index: number, direction: -1 | 1) {
    setFormFields((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function duplicateFormField(id: string) {
    setFormFields((current) => {
      const index = current.findIndex((field) => field.id === id);
      if (index < 0) return current;
      const next = [...current];
      next.splice(index + 1, 0, { ...current[index], id: generateId(), role: undefined });
      return next;
    });
  }

  function removeFormField(id: string) {
    setFormFields((current) => ensureLocationFields(current.filter((field) => field.id !== id)));
  }

  function exportCsv() {
    const headers = ["Workshop", "Tag", "Type", "Facilitator", "Product Group", "Paid", "Batch", "Fee", "CRM"];
    const rows = filteredRecords.map((record) => [
      record.name,
      record.tag || (Array.isArray(record.tags) ? record.tags.join(", ") : ""),
      record.type,
      record.facilitator,
      record.productGroup,
      record.isPaid ? "Paid" : "Free",
      record.batch || "Main Batch",
      record.feesWithTax || "0",
      record.transferLeadToCrm ? "Yes" : "No"
    ]);
    const csv = [headers, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "workshop-master-list.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setMessage(`Exported ${filteredRecords.length} workshop records.`);
  }

  function exportSelectedRegistrations() {
    if (!selectedWorkshop) return;

    const coreAnswerKeys = new Set(["Full Name", "Mobile", "Email", "City", "Payment Status", "Source"]);
    const customAnswerKeys = Array.from(new Set(
      displayedParticipants.flatMap((entry) => Object.keys((entry.answers ?? {}) as Record<string, unknown>))
    )).filter((key) => !coreAnswerKeys.has(key));
    const headers = [
      "Workshop Name",
      "Registration / Unique ID",
      "Name",
      "Mobile",
      "Email",
      "City",
      "Source",
      "Reference Name",
      "WhatsApp Verification",
      "Call Confirmation",
      "Call Note",
      "Confirmation Updated By",
      "Confirmation Updated At",
      ...(showMedicalReport ? ["Medical Report"] : []),
      "Payment Status",
      "Paid",
      "Due",
      "Submitted",
      ...customAnswerKeys
    ];
    const rows = displayedParticipants.map((entry) => [
      selectedWorkshop.name,
      entry.registrationNumber ?? "",
      entry.fullName,
      entry.mobile,
      entry.email,
      entry.city,
      entry.source ?? "Registration Link",
      referenceNameForRegistration(entry, selectedReferenceAnswerKeys),
      entry.whatsappVerificationStatus ?? "Not Required",
      entry.confirmationStatus ?? "pending",
      entry.confirmationNote ?? "",
      entry.confirmationUpdatedBy ?? "",
      entry.confirmationUpdatedAt ? formatSubmittedAt(entry.confirmationUpdatedAt) : "",
      ...(showMedicalReport ? [entry.medicalReportStatus === "yes" ? "Yes" : entry.medicalReportStatus === "no" ? "No" : ""] : []),
      registrationPaymentLabel(entry, selectedWorkshop),
      entry.amountPaid,
      entry.amountDue,
      formatSubmittedAt(entry.createdAt),
      ...customAnswerKeys.map((key) => ((entry.answers ?? {}) as Record<string, unknown>)[key] ?? "")
    ]);
    const cell = (value: unknown) => {
      const text = Array.isArray(value) ? value.join(", ") : String(value ?? "");
      return `"${text.replace(/"/g, '""')}"`;
    };
    const csv = "\ufeff" + [headers, ...rows].map((row) => row.map(cell).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const filename = selectedWorkshop.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workshop";
    link.href = url;
    link.download = `${filename}-registrations.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setMessage(`Downloaded ${displayedParticipants.length} registration responses.`);
  }

  function exportWaitingList() {
    if (!selectedWorkshop || !waitingParticipants.length) return;
    const headers = ["Workshop Name", "Waiting Number", "Name", "Mobile", "Email", "City", "Batch", "Source", "Reference Name", "Submitted"];
    const rows = waitingParticipants.map((entry) => [
      selectedWorkshop.name,
      entry.waitingPosition ?? "",
      entry.fullName,
      entry.mobile,
      entry.email,
      entry.city,
      entry.batch ?? "Main Batch",
      entry.source ?? "Registration Link",
      referenceNameForRegistration(entry, selectedReferenceAnswerKeys),
      formatSubmittedAt(entry.createdAt)
    ]);
    const cell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const csv = "\ufeff" + [headers, ...rows].map((row) => row.map(cell).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const filename = selectedWorkshop.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workshop";
    link.href = url;
    link.download = `${filename}-waiting-list.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setMessage(`Downloaded ${waitingParticipants.length} waiting registrations.`);
  }

  function exportConfirmedRegistrations() {
    if (!selectedWorkshop || !confirmedParticipants.length) return;
    const headers = ["Workshop Name", "Registration / Unique ID", "Name", "Mobile", "Email", "City", "Batch", "Source", "Reference Name", "Repeater", "Confirmation", "Confirmed Via", "Confirmation Updated By", "Confirmation Updated At", "Call Note", "Payment Status", "Paid", "Due", "Submitted"];
    const rows = confirmedParticipants.map((entry) => [
      selectedWorkshop.name,
      entry.registrationNumber ?? "",
      entry.fullName,
      entry.mobile,
      entry.email,
      entry.city,
      entry.batch ?? "Main Batch",
      entry.source ?? "Registration Link",
      referenceNameForRegistration(entry, selectedReferenceAnswerKeys),
      entry.isRepeater ? "Yes" : "No",
      entry.confirmationStatus ?? "confirmed",
      entry.confirmationSource?.replaceAll("_", " + ") ?? "",
      entry.confirmationUpdatedBy ?? "",
      entry.confirmationUpdatedAt ? formatSubmittedAt(entry.confirmationUpdatedAt) : "",
      entry.confirmationNote ?? "",
      registrationPaymentLabel(entry, selectedWorkshop),
      entry.amountPaid,
      entry.amountDue,
      formatSubmittedAt(entry.createdAt)
    ]);
    const cell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const csv = "\ufeff" + [headers, ...rows].map((row) => row.map(cell).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const filename = selectedWorkshop.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workshop";
    link.href = url;
    link.download = `${filename}-confirmed-registrations.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setMessage(`Downloaded ${confirmedParticipants.length} confirmed registrations.`);
  }

  function exportConfirmedNonRepeaterRegistrations() {
    if (!selectedWorkshop || !confirmedNonRepeaterParticipants.length) return;
    const headers = ["Workshop Name", "Registration / Unique ID", "Name", "Mobile", "Email", "City", "Batch", "Source", "Reference Name", "Repeater", "Confirmation", "Confirmed Via", "Confirmation Updated By", "Confirmation Updated At", "Call Note", "Payment Status", "Paid", "Due", "Submitted"];
    const rows = confirmedNonRepeaterParticipants.map((entry) => [
      selectedWorkshop.name,
      entry.registrationNumber ?? "",
      entry.fullName,
      entry.mobile,
      entry.email,
      entry.city,
      entry.batch ?? "Main Batch",
      entry.source ?? "Registration Link",
      referenceNameForRegistration(entry, selectedReferenceAnswerKeys),
      entry.isRepeater ? "Yes" : "No",
      entry.confirmationStatus ?? "confirmed",
      entry.confirmationSource?.replaceAll("_", " + ") ?? "",
      entry.confirmationUpdatedBy ?? "",
      entry.confirmationUpdatedAt ? formatSubmittedAt(entry.confirmationUpdatedAt) : "",
      entry.confirmationNote ?? "",
      registrationPaymentLabel(entry, selectedWorkshop),
      entry.amountPaid,
      entry.amountDue,
      formatSubmittedAt(entry.createdAt)
    ]);
    const cell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const csv = "\ufeff" + [headers, ...rows].map((row) => row.map(cell).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const filename = selectedWorkshop.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workshop";
    link.href = url;
    link.download = `${filename}-new-confirmed-registrations.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setMessage(`Downloaded ${confirmedNonRepeaterParticipants.length} new confirmed registrations (excluding repeaters).`);
  }

  return (
    <AdminPlatformShell activeLabel="Workshop Master" description="Create workshop/product masters and configure registration fields in one platform." title="Manage Workshop">
      {manualDrafts.length > 0 && <ManualWhatsAppComposer drafts={manualDrafts} onClose={() => setManualDrafts([])} />}
      {!showData ? (
      <div aria-labelledby="workshop-editor-title" aria-modal="true" className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/60 p-1.5 backdrop-blur-sm sm:p-3" role="dialog">
      <button aria-label="Close workshop editor" className="fixed right-3 top-3 z-50 grid size-10 place-items-center rounded-xl border border-slate-200 bg-white text-slate-500 shadow-lg hover:bg-slate-50 hover:text-slate-950 sm:right-5 sm:top-5" onClick={() => setShowData(true)} title="Close workshop editor" type="button"><X className="size-5" /></button>
      <form className="max-h-[calc(100dvh-0.75rem)] w-full max-w-[1600px] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl sm:max-h-[calc(100dvh-1.5rem)] md:p-5" noValidate onSubmit={submit}>
        <div className="flex flex-wrap items-center justify-between gap-3 pr-12 sm:pr-14">
          <div>
            <p className="text-sm font-bold text-slate-500" id="workshop-editor-title">Workshop editor · Form completion</p>
            <p className="text-3xl font-black text-slate-950">{progress}%</p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button className="inline-flex items-center gap-2 rounded-xl border border-emerald-300 px-4 py-2.5 text-sm font-bold text-emerald-700 hover:bg-emerald-50" onClick={duplicateCurrentFormDraft} type="button">
              <Files className="size-4" />
              Duplicate Form
            </button>
            <button className="inline-flex items-center gap-2 rounded-xl border border-indigo-300 px-4 py-2.5 text-sm font-bold text-indigo-700 hover:bg-indigo-50" onClick={() => setShowData(true)} type="button">
              <Eye className="size-4" />
              View Workshops ({records.length})
            </button>
          </div>
        </div>

        <section className="mt-6 rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
            <label className="min-w-0 flex-1">
              <span className="mb-2 block text-sm font-black text-slate-700">Select existing workshop</span>
              <select className={inputClass} onChange={(event) => { const record = records.find((item) => item.id === event.target.value); if (record) editRecord(record); }} value={editingId ?? ""}>
                <option value="">Choose a saved workshop</option>
                {records.filter((record) => !record.archived).map((record) => <option key={record.id} value={record.id}>{record.name} · {record.batches?.length || record.legacyBatchCount || 1} batches</option>)}
              </select>
            </label>
            <button className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-slate-950 px-5 text-sm font-black text-white" onClick={() => clearForm()} type="button"><Plus className="size-4" />Create new workshop</button>
          </div>
          <p className="mt-2 text-xs font-semibold text-slate-500">Create a workshop once, then manage every batch and introduction session below it.</p>
        </section>

        <section className="mt-4 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-3.5 md:p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-600">Workshop workflow</p>
              <h3 className="mt-0.5 text-lg font-black text-slate-950">Core setup</h3>
              <p className="mt-0.5 text-xs font-semibold text-slate-500">Open only the setup area you want to edit.</p>
            </div>
            <span className="rounded-full bg-white px-3 py-1 text-xs font-black text-indigo-700">{editingId ? "Edit mode" : "New workshop"}</span>
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-3">
            <FormWorkflowCard title="Workshop info" detail={name || "Workshop name"} meta={`${tag ? `Tag: ${tag} · ` : ""}${type || "Type"} · ${facilitator || "Facilitator"}`} onOpen={() => setWorkshopWorkflowPanel("info")} />
            {featureEnabled("MFW") && <FormWorkflowCard title="MFW" detail={mfwEnrollmentEnabled ? "Enrollment ON" : "Enrollment OFF"} meta={mfwWorkshopTitle || mfwWorkshopEventId || "No mapping"} onOpen={() => setWorkshopWorkflowPanel("mfw")} />}
            {featureEnabled("Pricing & CRM") && <FormWorkflowCard title="Pricing & CRM" detail={`${isPaid ? `Paid · INR ${feesWithTax || 0}` : "Free"} · CRM ${transferLeadToCrm ? "ON" : "OFF"}`} meta={`${leadAssignmentRules.length} lead rules`} onOpen={() => setWorkshopWorkflowPanel("pricing")} />}
          </div>
        </section>

        <section hidden={!featureEnabled("PAW sync")} className="mt-4 rounded-2xl border border-teal-200 bg-teal-50 p-4">
          <label className="flex items-center gap-3 text-sm font-bold text-slate-900">
            <input type="checkbox" className="size-5 accent-teal-700" checked={connectPaw} onChange={(event) => setPawSyncEnabled(event.target.checked)} />
            Connect to PAW dashboard
          </label>
          <p className="mt-2 text-sm text-slate-600">When saved, this workshop will appear in PAW within about a minute, even before anyone registers. Registrations will sync automatically. Turning this off stops future sync; existing PAW records are kept.</p>
        </section>

        <div className="hidden">
        <div className="mt-6">
          <label className="mb-2 block text-sm font-bold text-slate-600">Workshop/Product Name <span className="text-rose-500">*</span></label>
          <input className={inputClass} onChange={(event) => setName(event.target.value)} placeholder="Enter workshop or product name" value={name} />
        </div>

        <div className="mt-4">
          <label className="mb-2 block text-sm font-bold text-slate-600">Workshop Tag <span className="text-rose-500">*</span></label>
          <input className={inputClass} list="workshop-tag-suggestions-hidden" onChange={(event) => setTag(event.target.value)} placeholder="e.g. LP, BJS" required value={tag} />
          <datalist id="workshop-tag-suggestions-hidden">
            {availableTags.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>

        <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1fr_1fr_auto]">
          <SelectBox label="Workshop Type" onChange={setType} options={workshopTypes} value={type} />
          <SelectBox label="Default Facilitator" onChange={setFacilitator} options={facilitators} value={facilitator} />
          <SelectBox label="Product Group" onChange={setGroup} options={productGroups} value={group} />
          <label className="flex min-h-[74px] items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700">
            <input checked={isPaid} className="size-5 accent-indigo-600" onChange={(event) => setIsPaid(event.target.checked)} type="checkbox" />
            Is Paid?
          </label>
        </div>

        <section className={`mt-6 rounded-2xl border p-4 md:p-5 ${mfwEnrollmentEnabled ? "border-emerald-200 bg-emerald-50/60" : "border-slate-200 bg-slate-50"}`}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-700">MFW Integration · Optional</p>
              <h3 className="mt-1 text-lg font-black text-slate-950">Enroll confirmed registrations in My Fitness World</h3>
              <p className="mt-1 text-sm font-semibold leading-6 text-slate-500">When a registration is marked Confirmed, the user will be assigned to the selected MFW workshop. CFL confirmation continues even if MFW is temporarily unavailable.</p>
            </div>
            <label className="inline-flex min-h-[44px] items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-700">
              <input
                checked={mfwEnrollmentEnabled}
                className="size-5 accent-emerald-600"
                onChange={(event) => {
                  setMfwEnrollmentEnabled(event.target.checked);
                  if (!event.target.checked) setMfwError("");
                }}
                type="checkbox"
              />
              Enable MFW enrollment
            </label>
          </div>
          {mfwEnrollmentEnabled ? (
            <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
              <label className="block">
                <span className="mb-2 block text-sm font-black text-slate-700">MFW Workshop</span>
                <select
                  className={inputClass}
                  disabled={mfwLoading}
                  onChange={(event) => {
                    const selected = mfwWorkshops.find((workshop) => workshop.id === event.target.value);
                    setMfwWorkshopEventId(event.target.value);
                    setMfwWorkshopTitle(selected?.title ?? (event.target.value === mfwWorkshopEventId ? mfwWorkshopTitle : ""));
                  }}
                  value={mfwWorkshopEventId}
                >
                  <option value="">{mfwLoading ? "Loading MFW workshops..." : "Select MFW workshop"}</option>
                  {mfwWorkshopEventId && !mfwWorkshops.some((workshop) => workshop.id === mfwWorkshopEventId) ? <option value={mfwWorkshopEventId}>{mfwWorkshopTitle || mfwWorkshopEventId} · Saved mapping</option> : null}
                  {mfwWorkshops.map((workshop) => <option key={workshop.id} value={workshop.id}>{workshop.title}</option>)}
                </select>
              </label>
              <button className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-white px-4 text-sm font-black text-emerald-700 hover:bg-emerald-50 disabled:opacity-60" disabled={mfwLoading} onClick={() => void loadMfwWorkshops()} type="button">
                <RefreshCw className={`size-4 ${mfwLoading ? "animate-spin" : ""}`} />
                Refresh MFW
              </button>
              {mfwError ? <p className="text-sm font-bold text-rose-700 md:col-span-2" role="alert">{mfwError}</p> : null}
              <label className="block md:col-span-2">MFW medical form link or share token (optional)<input className={inputClass} value={medicalToken} onChange={event => setMedicalToken(medicalFormTokenFromInput(event.target.value))} /></label>
              {!mfwError && mfwWorkshopEventId ? <p className="text-xs font-bold text-emerald-700 md:col-span-2">Mapped to: {mfwWorkshopTitle || mfwWorkshopEventId}</p> : null}
            </div>
          ) : null}
        </section>

        <div className="mt-7 rounded-3xl border border-slate-200 bg-slate-50/60 p-4 md:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-indigo-600">Workshop Schedule Settings</p>
              <h3 className="mt-1 text-xl font-black text-slate-950">Pricing, discount, CRM and order rules</h3>
              <p className="mt-1 text-sm font-semibold text-slate-500">These defaults are reused when schedules and registration links are created.</p>
            </div>
            <label className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">
              <input checked={transferLeadToCrm} className="size-5 accent-indigo-600" onChange={(event) => setTransferLeadToCrm(event.target.checked)} type="checkbox" />
              Transfer lead to CRM
            </label>
          </div>

          {transferLeadToCrm ? <div className="mt-4 grid gap-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:items-center">
            <div>
              <p className="text-sm font-black text-slate-900">Default salesperson for this workshop</p>
              <p className="mt-1 text-xs font-semibold leading-5 text-slate-500">New leads are balanced among selected salespeople using open leads for this workshop. Leave all unchecked to assign manually.</p>
            </div>
            <div className="block"><SalesPeoplePicker people={salesPeople} value={assignedSalesPersonIds} onChange={setAssignedSalesPersonIds} /></div>
          </div> : null}

          {transferLeadToCrm ? <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-black text-slate-900">Auto lead assignment rules</p>
                <p className="mt-1 text-xs font-semibold leading-5 text-slate-500">Registration and workshop imports use these rules from top to bottom. All filled conditions must match. If none match, the default salesperson above is used. Existing lead owners are retained.</p>
              </div>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-600">{leadAssignmentRules.length} rules</span>
            </div>
            {leadAssignmentRules.length ? <div className="mt-3 space-y-2">
              {leadAssignmentRules.map((rule, index) => {
                const person = { name: (rule.salesPersonIds ?? (rule.salesPersonId ? [rule.salesPersonId] : [])).map((id) => salesPeople.find((item) => item.id === id)?.name || "Unavailable sales person").join(", ") };
                return <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700" key={rule.id}>
                  <span className="text-indigo-600">#{index + 1}</span>
                  <label className="inline-flex items-center gap-1"><input type="checkbox" aria-label={`Enable rule ${index + 1}`} checked={rule.enabled !== false} onChange={(event) => setLeadAssignmentRules((rules) => rules.map((item) => item.id === rule.id ? { ...item, enabled: event.target.checked } : item))} />Enabled</label><span>{rule.city ? `City: ${rule.city}` : "Any city"}</span>{rule.state ? <span>State: {rule.state}</span> : null}{rule.pincode ? <span>Pincode: {rule.pincode}</span> : null}
                  <span className="text-slate-300">•</span>
                  <span>{rule.startDate || rule.endDate ? `${rule.startDate || "Any date"} to ${rule.endDate || "Any date"}` : "Any date"}</span>
                  <span className="text-slate-300">→</span>
                  <span className="text-slate-950">{person?.name || "Unavailable sales person"}</span>
                  <div className="ml-auto flex items-center gap-1">
                    <button aria-label={`Move rule ${index + 1} up`} className="rounded-md p-1.5 text-slate-500 hover:bg-white disabled:opacity-30" disabled={index === 0} onClick={() => setLeadAssignmentRules((rules) => { const next = [...rules]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next; })} type="button"><ArrowUp className="size-4" /></button>
                    <button aria-label={`Move rule ${index + 1} down`} className="rounded-md p-1.5 text-slate-500 hover:bg-white disabled:opacity-30" disabled={index === leadAssignmentRules.length - 1} onClick={() => setLeadAssignmentRules((rules) => { const next = [...rules]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; return next; })} type="button"><ArrowDown className="size-4" /></button>
                    <button aria-label={`Remove rule ${index + 1}`} className="rounded-md p-1.5 text-rose-600 hover:bg-rose-50" onClick={() => setLeadAssignmentRules((rules) => rules.filter((item) => item.id !== rule.id))} type="button"><Trash2 className="size-4" /></button>
                  </div>
                </div>;
              })}
            </div> : null}
            <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600">City (optional)</span><input className={inputClass} onChange={(event) => setRuleCity(event.target.value)} placeholder="e.g. Ahmedabad" value={ruleCity} /></label>
              <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600">State (optional)</span><input className={inputClass} onChange={(event) => setRuleState(event.target.value)} placeholder="e.g. Gujarat" value={ruleState} /></label>
              <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600">Pincode (optional)</span><input className={inputClass} inputMode="numeric" maxLength={6} onChange={(event) => setRulePincode(event.target.value.replace(/\D/g, ""))} placeholder="e.g. 395007" value={rulePincode} /></label>
              <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600">From date (optional)</span><input className={inputClass} onChange={(event) => setRuleStartDate(event.target.value)} type="date" value={ruleStartDate} /></label>
              <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600">To date (optional)</span><input className={inputClass} min={ruleStartDate || undefined} onChange={(event) => setRuleEndDate(event.target.value)} type="date" value={ruleEndDate} /></label>
              <div className="block"><span className="mb-1 block text-xs font-bold text-slate-600">Assign to</span><SalesPeoplePicker people={salesPeople} value={ruleSalesPersonIds} onChange={setRuleSalesPersonIds} /></div>
            </div>
            <button className="mt-3 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-black text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50" disabled={(Boolean(rulePincode) && !/^\d{6}$/.test(rulePincode)) || !ruleSalesPersonIds.length || (!ruleCity.trim() && !ruleState.trim() && !rulePincode.trim() && !ruleStartDate && !ruleEndDate) || (Boolean(ruleStartDate && ruleEndDate) && ruleEndDate < ruleStartDate)} onClick={() => {
              setLeadAssignmentRules((rules) => [...rules, { id: generateId(), city: ruleCity.trim() || undefined, state: ruleState.trim() || undefined, pincode: rulePincode.trim() || undefined, enabled: true, startDate: ruleStartDate || undefined, endDate: ruleEndDate || undefined, salesPersonId: ruleSalesPersonIds[0], salesPersonIds: ruleSalesPersonIds }]);
              setRuleCity(""); setRuleState(""); setRulePincode(""); setRuleStartDate(""); setRuleEndDate(""); setRuleSalesPersonIds([]);
            }} type="button"><Plus className="size-4" />Add assignment rule</button>
          </div> : null}

          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-600">Batch</span>
              <input className={inputClass} onChange={(event) => setBatch(event.target.value)} placeholder="Main Batch" value={batch} />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-600">Fees With Tax</span>
              <input className={inputClass} disabled={!isPaid} inputMode="numeric" onChange={(event) => setFeesWithTax(event.target.value)} placeholder="0" value={feesWithTax} />
            </label>
            <label className="flex min-h-[74px] items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700">
              <input checked={isPartPaymentAllow} className="size-5 accent-indigo-600" disabled={!isPaid} onChange={(event) => togglePartPayment(event.target.checked)} type="checkbox" />
              Is Part Payment Allow?
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-600">Minimum Part Payment</span>
              <input className={inputClass} disabled={!isPaid} inputMode="numeric" onChange={(event) => changePartPaymentAmount(event.target.value)} placeholder="0" value={minimumPartPayment} />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-600">Discount Code/EOD</span>
              <input className={inputClass} onChange={(event) => setDiscountCodeEod(event.target.value)} placeholder="DISCOUNT10" value={discountCodeEod} />
            </label>
            <div>
              <span className="mb-2 block text-sm font-bold text-slate-600">Discount Type</span>
              <div className="flex min-h-[48px] items-center gap-4 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold">
                <label className="inline-flex items-center gap-2"><input checked={discountType === "percent"} className="accent-indigo-600" onChange={() => setDiscountType("percent")} type="radio" />%</label>
                <label className="inline-flex items-center gap-2"><input checked={discountType === "flat"} className="accent-indigo-600" onChange={() => setDiscountType("flat")} type="radio" />Flat Amount</label>
              </div>
            </div>
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-600">Discount Value</span>
              <input className={inputClass} inputMode="numeric" onChange={(event) => setDiscountValue(event.target.value)} placeholder="0" value={discountValue} />
            </label>
            <label className="block md:col-span-2">
              <span className="mb-2 block text-sm font-bold text-slate-600">Discount Description</span>
              <input className={inputClass} onChange={(event) => setDiscountDescription(event.target.value)} placeholder="Short note for offer" value={discountDescription} />
            </label>
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-600">Order Qty Title</span>
              <input className={inputClass} onChange={(event) => setOrderQtyTitle(event.target.value)} placeholder="Seats" value={orderQtyTitle} />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-600">Min Order Qty</span>
              <input className={inputClass} inputMode="numeric" onChange={(event) => setMinOrderQty(event.target.value)} placeholder="1" value={minOrderQty} />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-600">Max Order Qty</span>
              <input className={inputClass} inputMode="numeric" onChange={(event) => setMaxOrderQty(event.target.value)} placeholder="10" value={maxOrderQty} />
            </label>
          </div>
        </div>
        </div>

        {workshopWorkflowPanel ? (
          <div
            aria-labelledby="workshop-workflow-panel-title"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-2 backdrop-blur-sm sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setWorkshopWorkflowPanel(null);
            }}
            role="dialog"
          >
            <section className="flex max-h-[calc(100dvh-1rem)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
              <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-indigo-600">Workshop workflow</p>
                  <h4 className="text-lg font-black text-slate-950" id="workshop-workflow-panel-title">
                    {workshopWorkflowPanel === "info" ? "Workshop info" : workshopWorkflowPanel === "mfw" ? "MFW enrollment" : "Pricing, CRM and order rules"}
                  </h4>
                </div>
                <button aria-label="Close workshop workflow panel" className="grid size-9 place-items-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-950" onClick={() => setWorkshopWorkflowPanel(null)} type="button"><X className="size-4" /></button>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {workshopWorkflowPanel === "info" ? (
                  <div className="grid gap-4 lg:grid-cols-3">
                    <label className="block lg:col-span-2">
                      <span className="mb-2 block text-sm font-bold text-slate-600">Workshop/Product Name <span className="text-rose-500">*</span></span>
                      <input className={inputClass} onChange={(event) => setName(event.target.value)} placeholder="Enter workshop or product name" value={name} />
                    </label>
                    <label className="block">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-sm font-bold text-slate-700">Workshop Tag <span className="text-rose-500">*</span></span>
                        <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-black text-rose-600 uppercase tracking-wide">Compulsory</span>
                      </div>
                      <input
                        className={`${inputClass} font-bold text-indigo-900 placeholder:font-normal`}
                        list="workshop-tag-suggestions"
                        onChange={(event) => setTag(event.target.value)}
                        placeholder="e.g. LP, BJS, HFW"
                        required
                        value={tag}
                      />
                      <datalist id="workshop-tag-suggestions">
                        {availableTags.map((t) => (
                          <option key={t} value={t} />
                        ))}
                      </datalist>
                      <p className="mt-1 text-[11px] text-slate-400">Used for search (e.g. searching LP or BJS).</p>
                    </label>
                    {availableTags.length > 0 ? (
                      <div className="-mt-1 flex flex-wrap items-center gap-1.5 lg:col-span-3">
                        <span className="text-xs font-semibold text-slate-400">Quick select tag:</span>
                        {availableTags.map((t) => (
                          <button
                            className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${tag === t ? "bg-indigo-600 text-white shadow-sm" : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700"}`}
                            key={t}
                            onClick={() => setTag(t)}
                            type="button"
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    <SelectBox label="Workshop Type" onChange={setType} options={workshopTypes} value={type} />
                    <SelectBox label="Default Facilitator" onChange={setFacilitator} options={facilitators} value={facilitator} />
                    <SelectBox label="Product Group" onChange={setGroup} options={productGroups} value={group} />
                    <label className="flex min-h-[54px] items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700">
                      <input checked={isPaid} className="size-5 accent-indigo-600" onChange={(event) => setIsPaid(event.target.checked)} type="checkbox" />
                      Is Paid?
                    </label>
                  </div>
                ) : null}

                {workshopWorkflowPanel === "mfw" ? (
                  <div className={`rounded-2xl border p-4 md:p-5 ${mfwEnrollmentEnabled ? "border-emerald-200 bg-emerald-50/60" : "border-slate-200 bg-slate-50"}`}>
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="max-w-2xl">
                        <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-700">MFW Integration · Optional</p>
                        <h3 className="mt-1 text-lg font-black text-slate-950">Enroll confirmed registrations in My Fitness World</h3>
                        <p className="mt-1 text-sm font-semibold leading-6 text-slate-500">Confirmed users will be assigned to the selected MFW workshop.</p>
                      </div>
                      <label className="inline-flex min-h-[44px] items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-700">
                        <input checked={mfwEnrollmentEnabled} className="size-5 accent-emerald-600" onChange={(event) => { setMfwEnrollmentEnabled(event.target.checked); if (!event.target.checked) setMfwError(""); }} type="checkbox" />
                        Enable MFW enrollment
                      </label>
                    </div>
                    {mfwEnrollmentEnabled ? (
                      <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                        <label className="block">
                          <span className="mb-2 block text-sm font-black text-slate-700">MFW Workshop</span>
                          <select className={inputClass} disabled={mfwLoading} onChange={(event) => { const selected = mfwWorkshops.find((workshop) => workshop.id === event.target.value); setMfwWorkshopEventId(event.target.value); setMfwWorkshopTitle(selected?.title ?? (event.target.value === mfwWorkshopEventId ? mfwWorkshopTitle : "")); }} value={mfwWorkshopEventId}>
                            <option value="">{mfwLoading ? "Loading MFW workshops..." : "Select MFW workshop"}</option>
                            {mfwWorkshopEventId && !mfwWorkshops.some((workshop) => workshop.id === mfwWorkshopEventId) ? <option value={mfwWorkshopEventId}>{mfwWorkshopTitle || mfwWorkshopEventId} · Saved mapping</option> : null}
                            {mfwWorkshops.map((workshop) => <option key={workshop.id} value={workshop.id}>{workshop.title}</option>)}
                          </select>
                        </label>
                        <button className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-white px-4 text-sm font-black text-emerald-700 hover:bg-emerald-50 disabled:opacity-60" disabled={mfwLoading} onClick={() => void loadMfwWorkshops()} type="button">
                          <RefreshCw className={`size-4 ${mfwLoading ? "animate-spin" : ""}`} />
                          Refresh MFW
                        </button>
                        {mfwError ? <p className="text-sm font-bold text-rose-700 md:col-span-2" role="alert">{mfwError}</p> : null}
                        <label className="block md:col-span-2">MFW medical form link or share token (optional)<input className={inputClass} value={medicalToken} onChange={event => setMedicalToken(medicalFormTokenFromInput(event.target.value))} /></label>
              {!mfwError && mfwWorkshopEventId ? <p className="text-xs font-bold text-emerald-700 md:col-span-2">Mapped to: {mfwWorkshopTitle || mfwWorkshopEventId}</p> : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {workshopWorkflowPanel === "pricing" ? (
                  <div className="grid gap-4">
                    <label className="inline-flex min-h-[44px] w-fit items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">
                      <input checked={transferLeadToCrm} className="size-5 accent-indigo-600" onChange={(event) => setTransferLeadToCrm(event.target.checked)} type="checkbox" />
                      Transfer lead to CRM
                    </label>
                    {transferLeadToCrm ? <div className="grid gap-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:items-center">
                      <div>
                        <p className="text-sm font-black text-slate-900">Default salesperson for this workshop</p>
                        <p className="mt-1 text-xs font-semibold leading-5 text-slate-500">Select multiple names to balance open leads for this workshop.</p>
                      </div>
                      <div className="block"><SalesPeoplePicker people={salesPeople} value={assignedSalesPersonIds} onChange={setAssignedSalesPersonIds} /></div>
                    </div> : null}
                    {transferLeadToCrm ? <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div><p className="text-sm font-black text-slate-900">Auto lead assignment rules</p><p className="mt-1 text-xs font-semibold leading-5 text-slate-500">Registration and workshop imports use these rules from top to bottom. All filled conditions must match. Otherwise, the default salesperson is used. Existing lead owners are retained.</p></div>
                        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-600">{leadAssignmentRules.length} rules</span>
                      </div>
                      {leadAssignmentRules.length ? <div className="mt-3 space-y-2">
                        {leadAssignmentRules.map((rule, index) => {
                          const person = { name: (rule.salesPersonIds ?? (rule.salesPersonId ? [rule.salesPersonId] : [])).map((id) => salesPeople.find((item) => item.id === id)?.name || "Unavailable sales person").join(", ") };
                          return <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700" key={rule.id}><span className="text-indigo-600">#{index + 1}</span><label className="inline-flex items-center gap-1"><input type="checkbox" aria-label={`Enable rule ${index + 1}`} checked={rule.enabled !== false} onChange={(event) => setLeadAssignmentRules((rules) => rules.map((item) => item.id === rule.id ? { ...item, enabled: event.target.checked } : item))} />Enabled</label><span>{rule.city ? `City: ${rule.city}` : "Any city"}</span>{rule.state ? <span>State: {rule.state}</span> : null}{rule.pincode ? <span>Pincode: {rule.pincode}</span> : null}<span className="text-slate-300">•</span><span>{rule.startDate || rule.endDate ? `${rule.startDate || "Any date"} to ${rule.endDate || "Any date"}` : "Any date"}</span><span className="text-slate-300">→</span><span className="text-slate-950">{person?.name || "Unavailable sales person"}</span><div className="ml-auto flex items-center gap-1"><button aria-label={`Move rule ${index + 1} up`} className="rounded-md p-1.5 text-slate-500 hover:bg-white disabled:opacity-30" disabled={index === 0} onClick={() => setLeadAssignmentRules((rules) => { const next = [...rules]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next; })} type="button"><ArrowUp className="size-4" /></button><button aria-label={`Move rule ${index + 1} down`} className="rounded-md p-1.5 text-slate-500 hover:bg-white disabled:opacity-30" disabled={index === leadAssignmentRules.length - 1} onClick={() => setLeadAssignmentRules((rules) => { const next = [...rules]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; return next; })} type="button"><ArrowDown className="size-4" /></button><button aria-label={`Remove rule ${index + 1}`} className="rounded-md p-1.5 text-rose-600 hover:bg-rose-50" onClick={() => setLeadAssignmentRules((rules) => rules.filter((item) => item.id !== rule.id))} type="button"><Trash2 className="size-4" /></button></div></div>;
                        })}
                      </div> : null}
                      <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                        <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600">City (optional)</span><input className={inputClass} onChange={(event) => setRuleCity(event.target.value)} placeholder="e.g. Ahmedabad" value={ruleCity} /></label>
                        <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600">State (optional)</span><input className={inputClass} onChange={(event) => setRuleState(event.target.value)} placeholder="e.g. Gujarat" value={ruleState} /></label>
              <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600">Pincode (optional)</span><input className={inputClass} inputMode="numeric" maxLength={6} onChange={(event) => setRulePincode(event.target.value.replace(/\D/g, ""))} placeholder="e.g. 395007" value={rulePincode} /></label>
              <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600">From date (optional)</span><input className={inputClass} onChange={(event) => setRuleStartDate(event.target.value)} type="date" value={ruleStartDate} /></label>
                        <label className="block"><span className="mb-1 block text-xs font-bold text-slate-600">To date (optional)</span><input className={inputClass} min={ruleStartDate || undefined} onChange={(event) => setRuleEndDate(event.target.value)} type="date" value={ruleEndDate} /></label>
                        <div className="block"><span className="mb-1 block text-xs font-bold text-slate-600">Assign to</span><SalesPeoplePicker people={salesPeople} value={ruleSalesPersonIds} onChange={setRuleSalesPersonIds} /></div>
                      </div>
                      <button className="mt-3 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-black text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50" disabled={(Boolean(rulePincode) && !/^\d{6}$/.test(rulePincode)) || !ruleSalesPersonIds.length || (!ruleCity.trim() && !ruleState.trim() && !rulePincode.trim() && !ruleStartDate && !ruleEndDate) || (Boolean(ruleStartDate && ruleEndDate) && ruleEndDate < ruleStartDate)} onClick={() => { setLeadAssignmentRules((rules) => [...rules, { id: generateId(), city: ruleCity.trim() || undefined, state: ruleState.trim() || undefined, pincode: rulePincode.trim() || undefined, enabled: true, startDate: ruleStartDate || undefined, endDate: ruleEndDate || undefined, salesPersonId: ruleSalesPersonIds[0], salesPersonIds: ruleSalesPersonIds }]); setRuleCity(""); setRuleState(""); setRulePincode(""); setRuleStartDate(""); setRuleEndDate(""); setRuleSalesPersonIds([]); }} type="button"><Plus className="size-4" />Add assignment rule</button>
                    </div> : null}
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                      <label className="block"><span className="mb-2 block text-sm font-bold text-slate-600">Batch</span><input className={inputClass} onChange={(event) => setBatch(event.target.value)} placeholder="Main Batch" value={batch} /></label>
                      <label className="block"><span className="mb-2 block text-sm font-bold text-slate-600">Fees With Tax</span><input className={inputClass} disabled={!isPaid} inputMode="numeric" onChange={(event) => setFeesWithTax(event.target.value)} placeholder="0" value={feesWithTax} /></label>
                      <label className="flex min-h-[74px] items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700"><input checked={isPartPaymentAllow} className="size-5 accent-indigo-600" disabled={!isPaid} onChange={(event) => togglePartPayment(event.target.checked)} type="checkbox" />Is Part Payment Allow?</label>
                      <label className="block"><span className="mb-2 block text-sm font-bold text-slate-600">Minimum Part Payment</span><input className={inputClass} disabled={!isPaid} inputMode="numeric" onChange={(event) => changePartPaymentAmount(event.target.value)} placeholder="0" value={minimumPartPayment} /></label>
                      <label className="block"><span className="mb-2 block text-sm font-bold text-slate-600">Discount Code/EOD</span><input className={inputClass} onChange={(event) => setDiscountCodeEod(event.target.value)} placeholder="DISCOUNT10" value={discountCodeEod} /></label>
                      <div><span className="mb-2 block text-sm font-bold text-slate-600">Discount Type</span><div className="flex min-h-[48px] items-center gap-4 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold"><label className="inline-flex items-center gap-2"><input checked={discountType === "percent"} className="accent-indigo-600" onChange={() => setDiscountType("percent")} type="radio" />%</label><label className="inline-flex items-center gap-2"><input checked={discountType === "flat"} className="accent-indigo-600" onChange={() => setDiscountType("flat")} type="radio" />Flat Amount</label></div></div>
                      <label className="block"><span className="mb-2 block text-sm font-bold text-slate-600">Discount Value</span><input className={inputClass} inputMode="numeric" onChange={(event) => setDiscountValue(event.target.value)} placeholder="0" value={discountValue} /></label>
                      <label className="block md:col-span-2"><span className="mb-2 block text-sm font-bold text-slate-600">Discount Description</span><input className={inputClass} onChange={(event) => setDiscountDescription(event.target.value)} placeholder="Short note for offer" value={discountDescription} /></label>
                      <label className="block"><span className="mb-2 block text-sm font-bold text-slate-600">Order Qty Title</span><input className={inputClass} onChange={(event) => setOrderQtyTitle(event.target.value)} placeholder="Seats" value={orderQtyTitle} /></label>
                      <label className="block"><span className="mb-2 block text-sm font-bold text-slate-600">Min Order Qty</span><input className={inputClass} inputMode="numeric" onChange={(event) => setMinOrderQty(event.target.value)} placeholder="1" value={minOrderQty} /></label>
                      <label className="block"><span className="mb-2 block text-sm font-bold text-slate-600">Max Order Qty</span><input className={inputClass} inputMode="numeric" onChange={(event) => setMaxOrderQty(event.target.value)} placeholder="10" value={maxOrderQty} /></label>
                    </div>
                  </div>
                ) : null}
              </div>
              <footer className="flex shrink-0 justify-end border-t border-slate-100 bg-white px-4 py-3">
                <button className="inline-flex min-h-9 items-center rounded-lg bg-slate-950 px-4 text-sm font-black text-white hover:bg-slate-800" onClick={() => setWorkshopWorkflowPanel(null)} type="button">Done</button>
              </footer>
            </section>
          </div>
        ) : null}

        <div className="mt-5 rounded-2xl border border-emerald-100 bg-emerald-50/40 p-3.5 md:p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-700">Registration Form Builder</p>
              <h3 className="mt-0.5 text-lg font-black text-slate-950">Form workflow setup</h3>
              <p className="mt-0.5 text-xs font-semibold text-slate-500">Open one setup panel at a time. The page stays compact while all settings remain available.</p>
            </div>
            <span className="rounded-full bg-white px-3 py-1 text-xs font-black text-emerald-700">{formFields.length} fields</span>
          </div>

          <div className="mt-4 grid gap-2 md:grid-cols-5">
            {featureEnabled("Basics") && <FormWorkflowCard title="Basics" detail={formTitle || "Untitled form"} meta={formMode === "classic" ? "Classic" : formMode === "steps" ? "Multi-step" : "Guided"} onOpen={() => setFormWorkflowPanel("basics")} />}
            {featureGroups.Automation.some(item => featureEnabled(item)) && <FormWorkflowCard title="Automation" detail={`${formWaitingMode ? "Waiting ON" : "Waiting OFF"} · ${formOtpRequired ? "OTP ON" : "OTP OFF"}`} meta={`${formRepeaterSourceWorkshopIds.length} repeater source${formRepeaterSourceWorkshopIds.length === 1 ? "" : "s"}`} onOpen={() => setFormWorkflowPanel("automation")} />}
            {featureEnabled("Fields") && <FormWorkflowCard title="Fields" detail={`${formFields.length} fields`} meta={`${formFields.filter((field) => field.required).length} required`} onOpen={() => setFormWorkflowPanel("fields")} />}
            {featureEnabled("Included") && <FormWorkflowCard title="Included" detail={`${formHighlights.filter(Boolean).length} items`} meta="Workshop highlights" onOpen={() => setFormWorkflowPanel("includes")} />}
            {featureEnabled("Preview") && <FormWorkflowCard title="Preview" detail="Public form" meta={isPaid ? "Paid" : "Free"} onOpen={() => setFormWorkflowPanel("preview")} />}
          </div>

          {editingAnalytics && featureEnabled("Form analytics") ? (
            <FormAnalyticsSummary analytics={editingAnalytics} fields={formFields} />
          ) : null}

          <div className="hidden">
            <div className="min-w-0">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-600">Form Title</span>
              <input className={inputClass} onChange={(event) => setFormTitle(event.target.value)} placeholder="Workshop Registration" value={formTitle} />
            </label>
            <FormLogoUploader value={formLogoUrl} onChange={setFormLogoUrl} />
            <label className="block md:col-span-2">
              <span className="mb-2 block text-sm font-bold text-slate-600">Form Tagline</span>
              <input
                className={inputClass}
                onChange={(event) => setFormTagline(event.target.value)}
                placeholder="Short subtitle shown below the form title"
                value={formTagline}
              />
              <span className="mt-1 block text-xs font-semibold text-slate-400">Shown below the title on the public registration form.</span>
            </label>
            <div className="md:col-span-2">
              <FormExperienceControls
                mode={formMode}
                onModeChange={setFormMode}
                onThemeChange={(patch) => setFormTheme((current) => ({ ...current, ...patch }))}
                theme={formTheme}
              />
            </div>
            <div className="block md:col-span-2">
              <span className="mb-2 block text-sm font-bold text-slate-600">Form Description</span>
              <RichTextEditor onChange={setFormDescription} value={formDescription} />
            </div>
            <label className="block md:col-span-2">
              <span className="mb-2 block text-sm font-bold text-slate-600">Submit Button Text</span>
              <input className={inputClass} maxLength={60} onChange={(event) => setFormSubmitButtonText(event.target.value)} placeholder={isPaid ? "Register & Pay" : "Confirm Registration"} value={formSubmitButtonText} />
              <span className="mt-1 block text-xs font-semibold text-slate-400">Shown on the final button of the public registration form.</span>
            </label>
            <label className="block md:col-span-2">
              <span className="mb-2 block text-sm font-bold text-slate-600">WhatsApp Group Invite Link</span>
              <input className={inputClass} onChange={(event) => setWhatsappGroupUrl(event.target.value)} placeholder="https://chat.whatsapp.com/xxxxxxxx" value={whatsappGroupUrl} />
              <span className="mt-1 block text-xs font-semibold text-slate-400">After registration, the thank-you page can redirect to this group link after 5 seconds.</span>
            </label>
            <ManualWhatsAppSettings template={manualWhatsappTemplate} startDate={manualWhatsappStartDate} onTemplate={setManualWhatsappTemplate} onStartDate={setManualWhatsappStartDate} />
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 md:col-span-2">
              <label className="flex min-h-[48px] items-center justify-between gap-4">
                <span>
                  <span className="block text-sm font-black text-slate-700">Send registration status on WhatsApp</span>
                  <span className="mt-0.5 block text-xs font-semibold text-slate-500">Uses separate templates for confirmed participants, waiting participants and valid waiting referrers.</span>
                </span>
                <input checked={whatsappConfirmationEnabled} className="size-5 shrink-0 accent-emerald-600" onChange={(event) => setWhatsappConfirmationEnabled(event.target.checked)} type="checkbox" />
              </label>
              <WhatsAppSenderSelector value={whatsappSenderId} onChange={setWhatsappSenderId} />
              {whatsappConfirmationEnabled ? (
                <div className="mt-3 grid gap-3 md:grid-cols-3">
                  <label className="block"><span className="mb-2 block text-xs font-bold text-slate-600">Participant Confirmation Template</span><input className={inputClass} onChange={(event) => setWhatsappConfirmationTemplate(event.target.value)} placeholder="registration_confirmed" value={whatsappConfirmationTemplate} /><span className="mt-3 block text-xs font-bold text-slate-600">Header image / document / video URL (optional)</span><input aria-label="WhatsappConfirmation header media URL" className={`${inputClass} mt-1`} onChange={(event) => setWhatsappConfirmationMediaUrl(event.target.value)} placeholder="https://... (public file URL)" type="url" value={whatsappConfirmationMediaUrl} /><span className="mt-1 block text-xs font-normal text-slate-500">Required when your approved template has a media header. Use the file for this template.</span><WhatsAppTemplateOptions values={whatsappConfirmationBodyValues} onChange={setWhatsappConfirmationBodyValues} headerType={whatsappConfirmationHeaderType} onHeaderTypeChange={setWhatsappConfirmationHeaderType} language={whatsappConfirmationLanguage} onLanguageChange={setWhatsappConfirmationLanguage} /><WhatsAppTemplateButtons values={whatsappConfirmationButtonValues ?? (whatsappConfirmationTemplate === "hf_39_confirmation" ? ["https://shorturl.at/Wgcr4"] : undefined)} onChange={setWhatsappConfirmationButtonValues} /></label>
                  <label className="block"><span className="mb-2 block text-xs font-bold text-slate-600">Participant Waiting Template</span><input className={inputClass} onChange={(event) => setWhatsappWaitingTemplate(event.target.value)} placeholder="registration_waiting" value={whatsappWaitingTemplate} /><span className="mt-3 block text-xs font-bold text-slate-600">Header image / document / video URL (optional)</span><input aria-label="WhatsappWaiting header media URL" className={`${inputClass} mt-1`} onChange={(event) => setWhatsappWaitingMediaUrl(event.target.value)} placeholder="https://... (public file URL)" type="url" value={whatsappWaitingMediaUrl} /><span className="mt-1 block text-xs font-normal text-slate-500">Required when your approved template has a media header. Use the file for this template.</span><WhatsAppTemplateOptions values={whatsappWaitingBodyValues} onChange={setWhatsappWaitingBodyValues} headerType={whatsappWaitingHeaderType} onHeaderTypeChange={setWhatsappWaitingHeaderType} language={whatsappWaitingLanguage} onLanguageChange={setWhatsappWaitingLanguage} /><WhatsAppTemplateButtons values={whatsappWaitingButtonValues} onChange={setWhatsappWaitingButtonValues} /></label>
                  <label className="block"><span className="mb-2 block text-xs font-bold text-slate-600">Referrer Waiting Template</span><input className={inputClass} onChange={(event) => setWhatsappReferrerWaitingTemplate(event.target.value)} placeholder="referrer_registration_waiting" value={whatsappReferrerWaitingTemplate} /><span className="mt-3 block text-xs font-bold text-slate-600">Header image / document / video URL (optional)</span><input aria-label="WhatsappReferrerWaiting header media URL" className={`${inputClass} mt-1`} onChange={(event) => setWhatsappReferrerWaitingMediaUrl(event.target.value)} placeholder="https://... (public file URL)" type="url" value={whatsappReferrerWaitingMediaUrl} /><span className="mt-1 block text-xs font-normal text-slate-500">Required when your approved template has a media header. Use the file for this template.</span><WhatsAppTemplateOptions values={whatsappReferrerWaitingBodyValues} onChange={setWhatsappReferrerWaitingBodyValues} headerType={whatsappReferrerWaitingHeaderType} onHeaderTypeChange={setWhatsappReferrerWaitingHeaderType} language={whatsappReferrerWaitingLanguage} onLanguageChange={setWhatsappReferrerWaitingLanguage} /><WhatsAppTemplateButtons values={whatsappReferrerWaitingButtonValues} onChange={setWhatsappReferrerWaitingButtonValues} /></label>
                </div>
              ) : null}
            </div>
            <label className="flex min-h-[58px] items-center justify-between gap-4 rounded-xl border border-emerald-100 bg-white px-4 py-3 md:col-span-2">
              <span>
                <span className="block text-sm font-black text-slate-700">WhatsApp OTP Verification</span>
                <span className="mt-0.5 block text-xs font-semibold text-slate-400">Turn on when participants must verify a WhatsApp OTP before submitting this registration form.</span>
              </span>
              <input checked={formOtpRequired} className="size-5 shrink-0 accent-emerald-600" onChange={(event) => setFormOtpRequired(event.target.checked)} type="checkbox" />
            </label>
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4 md:col-span-2">
              <label className="flex min-h-[48px] items-center justify-between gap-4">
                <span>
                  <span className="block text-sm font-black text-slate-800">Confirm only attended participants</span>
                  <span className="mt-0.5 block text-xs font-semibold text-slate-500">When ON, only mobile numbers found in the selected attendance form are confirmed. Everyone else joins the waiting list.</span>
                </span>
                <input
                  checked={formRequireAttendanceForConfirmation}
                  className="size-5 shrink-0 accent-sky-600"
                  onChange={(event) => {
                    setFormRequireAttendanceForConfirmation(event.target.checked);
                    if (!event.target.checked) setFormRequiredAttendanceSessionId("");
                  }}
                  type="checkbox"
                />
              </label>
              {formRequireAttendanceForConfirmation ? (
                <label className="mt-3 block">
                  <span className="mb-2 block text-xs font-black text-slate-600">Required Attendance Form</span>
                  <select className={inputClass} onChange={(event) => setFormRequiredAttendanceSessionId(event.target.value)} value={formRequiredAttendanceSessionId}>
                    <option value="">Select attendance form</option>
                    {attendanceSessions.map((session) => <option key={session.id} value={session.id}>{session.workshopName} · {session.title} · {session.sessionDate}</option>)}
                  </select>
                  {!attendanceSessions.length ? <span className="mt-2 block text-xs font-bold text-rose-600">Create an attendance form first, then return here to select it.</span> : null}
                </label>
              ) : null}
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 md:col-span-2">
              <label className="flex min-h-[48px] items-center justify-between gap-4">
                <span>
                  <span className="block text-sm font-black text-slate-800">Waiting Mode</span>
                  <span className="mt-0.5 block text-xs font-semibold text-slate-500">When enabled, every new form submission goes directly to the waiting list.</span>
                </span>
                <input checked={formWaitingMode} className="size-5 shrink-0 accent-amber-600" onChange={(event) => setFormWaitingMode(event.target.checked)} type="checkbox" />
              </label>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-xs font-black text-slate-600">Registration Capacity</span>
                  <input className={inputClass} inputMode="numeric" min={1} onChange={(event) => setFormRegistrationCapacity(event.target.value.replace(/\D/g, ""))} placeholder="No limit" value={formRegistrationCapacity} />
                </label>
                <label className="block">
                  <span className="mb-2 block text-xs font-black text-slate-600">Waiting Heading</span>
                  <input className={inputClass} maxLength={80} onChange={(event) => setFormWaitingTitle(event.target.value)} placeholder="Waiting List Registration" value={formWaitingTitle} />
                </label>
                <label className="block md:col-span-2">
                  <span className="mb-2 block text-xs font-black text-slate-600">Waiting Message</span>
                  <input className={inputClass} maxLength={240} onChange={(event) => setFormWaitingMessage(event.target.value)} value={formWaitingMessage} />
                </label>
              </div>
            </div>
            <div className="rounded-xl border border-violet-200 bg-violet-50/70 p-4 md:col-span-2">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <span>
                  <span className="block text-sm font-black text-slate-800">Repeater Source Workshops</span>
                  <span className="mt-0.5 block text-xs font-semibold text-slate-500">Participants matching a selected workshop by mobile number will be marked as repeaters.</span>
                </span>
                <span className="rounded-full bg-white px-3 py-1 text-xs font-black text-violet-700">{formRepeaterSourceWorkshopIds.length} selected</span>
              </div>
              <label className="mt-3 flex min-h-[48px] items-center justify-between gap-4 rounded-xl border border-violet-100 bg-white px-3 py-2">
                <span>
                  <span className="block text-sm font-black text-slate-800">Repeater Waiting Mode</span>
                  <span className="mt-0.5 block text-xs font-semibold text-slate-500">{formRepeaterWaitingMode ? "ON: repeaters go to Waiting · Repeater review." : "OFF: repeaters stay confirmed and keep the Repeater status."}</span>
                </span>
                <input checked={formRepeaterWaitingMode} className="size-5 shrink-0 accent-violet-600" onChange={(event) => setFormRepeaterWaitingMode(event.target.checked)} type="checkbox" />
              </label>
                <WorkshopTagFilter {...repeaterTagFilter} />
              <label className="relative mt-3 block">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                <input className={`${inputClass} pl-10`} onChange={(event) => setRepeaterWorkshopQuery(event.target.value)} placeholder="Search past workshops" value={repeaterWorkshopQuery} />
              </label>
              <div className="mt-2 max-h-56 overflow-y-auto rounded-xl border border-violet-100 bg-white">
                {repeaterWorkshops
                  .map((workshop) => {
                    const checked = formRepeaterSourceWorkshopIds.includes(workshop.id);
                    return (
                      <label className="flex cursor-pointer items-center gap-3 border-b border-slate-100 px-3 py-3 last:border-0 hover:bg-violet-50" key={workshop.id}>
                        <input
                          checked={checked}
                          className="size-4 accent-violet-600"
                          onChange={(event) => setFormRepeaterSourceWorkshopIds((current) => event.target.checked
                            ? [...new Set([...current, workshop.id])]
                            : current.filter((id) => id !== workshop.id))}
                          type="checkbox"
                        />
                        <span className="min-w-0 flex-1 text-sm font-bold text-slate-700">{workshop.name}</span>
                        {workshop.archived ? <span className="text-[10px] font-black uppercase text-slate-400">Past</span> : null}
                      </label>
                    );
                  })}
                {!repeaterWorkshops.length ? <p className="px-4 py-6 text-center text-sm font-bold text-slate-500">No other workshop found.</p> : null}
              </div>
              {formRepeaterSourceWorkshopIds.length ? <button className="mt-3 text-xs font-black text-rose-600 hover:underline" onClick={() => setFormRepeaterSourceWorkshopIds([])} type="button">Clear selection</button> : null}
            </div>
          </div>

          {editingAnalytics && featureEnabled("Form analytics") ? (
            <FormAnalyticsSummary analytics={editingAnalytics} fields={formFields} />
          ) : null}

          <div className="mt-4 space-y-2">
            {formFields.map((field, index) => (
              <FieldEditor
                field={field}
                fields={formFields}
                index={index}
                key={field.id}
                onChange={(patch) => updateFormField(field.id, patch)}
                onDuplicate={() => duplicateFormField(field.id)}
                onMoveDown={() => moveFormField(index, 1)}
                onMoveUp={() => moveFormField(index, -1)}
                onRemove={() => removeFormField(field.id)}
                total={formFields.length}
              />
            ))}
          </div>

          <div className="mt-3 border-t border-emerald-100 pt-3">
            <p className="mb-2 text-xs font-black uppercase tracking-[0.12em] text-slate-500">Add field</p>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              {locationButtons}
              {addableTypes.map((fieldType) => (
                <button
                  className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-bold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50 sm:min-h-0"
                  key={fieldType}
                  onClick={() => addFormField(fieldType)}
                  type="button"
                >
                  <Plus className="size-3.5" />
                  {fieldTypeMeta[fieldType].label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 border-t border-emerald-100 pt-3">
            <p className="mb-2 text-xs font-black uppercase tracking-[0.12em] text-slate-500">What's Included</p>
            <div className="space-y-2">
              {formHighlights.map((item, index) => (
                <div className="flex gap-2" key={index}>
                  <input
                    className={inputClass}
                    onChange={(event) => setFormHighlights((current) => current.map((value, itemIndex) => itemIndex === index ? event.target.value : value))}
                    placeholder="e.g. Certificate of completion"
                    value={item}
                  />
                  <button className="grid size-11 shrink-0 place-items-center rounded-xl text-rose-500 hover:bg-rose-50" onClick={() => setFormHighlights((current) => current.filter((_, itemIndex) => itemIndex !== index))} type="button">
                    <Trash2 className="size-4" />
                  </button>
                </div>
              ))}
              <button className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-500 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700" onClick={() => setFormHighlights((current) => [...current, ""])} type="button">
                <Plus className="size-3.5" />
                Add Item
              </button>
            </div>
          </div>
            </div>

            <WorkshopFormLivePreview
              description={formDescription}
              fields={formFields}
              highlights={formHighlights}
              logoUrl={formLogoUrl}
              mode={formMode}
              paid={isPaid}
              submitButtonText={formSubmitButtonText}
              theme={formTheme}
              title={formTitle || `${name || "Workshop"} Registration`}
              tagline={formTagline}
            />
          </div>
        </div>

        {formWorkflowPanel ? (
          <div
            aria-labelledby="form-workflow-panel-title"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-2 backdrop-blur-sm sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setFormWorkflowPanel(null);
            }}
            role="dialog"
          >
            <section className="flex max-h-[calc(100dvh-1rem)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
              <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-700">Form workflow</p>
                  <h4 className="text-lg font-black text-slate-950" id="form-workflow-panel-title">
                    {formWorkflowPanel === "basics" ? "Basics" : formWorkflowPanel === "automation" ? "Automation rules" : formWorkflowPanel === "fields" ? "Form fields" : formWorkflowPanel === "includes" ? "What's included" : "Live preview"}
                  </h4>
                </div>
                <button aria-label="Close form workflow panel" className="grid size-9 place-items-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-950" onClick={() => setFormWorkflowPanel(null)} type="button"><X className="size-4" /></button>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {formWorkflowPanel === "basics" ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="block">
                      <span className="mb-2 block text-sm font-bold text-slate-600">Form Title</span>
                      <input className={inputClass} onChange={(event) => setFormTitle(event.target.value)} placeholder="Workshop Registration" value={formTitle} />
                    </label>
                    <FormLogoUploader value={formLogoUrl} onChange={setFormLogoUrl} />
                    <label className="block md:col-span-2">
                      <span className="mb-2 block text-sm font-bold text-slate-600">Form Tagline</span>
                      <input className={inputClass} onChange={(event) => setFormTagline(event.target.value)} placeholder="Short subtitle shown below the form title" value={formTagline} />
                    </label>
                    <div className="md:col-span-2">
                      <FormExperienceControls mode={formMode} onModeChange={setFormMode} onThemeChange={(patch) => setFormTheme((current) => ({ ...current, ...patch }))} theme={formTheme} />
                    </div>
                    <div className="block md:col-span-2">
                      <span className="mb-2 block text-sm font-bold text-slate-600">Form Description</span>
                      <RichTextEditor onChange={setFormDescription} value={formDescription} />
                    </div>
                    <label className="block md:col-span-2">
                      <span className="mb-2 block text-sm font-bold text-slate-600">Submit Button Text</span>
                      <input className={inputClass} maxLength={60} onChange={(event) => setFormSubmitButtonText(event.target.value)} placeholder={isPaid ? "Register & Pay" : "Confirm Registration"} value={formSubmitButtonText} />
                    </label>
                  </div>
                ) : null}

                {formWorkflowPanel === "automation" ? (
                  <div className="grid gap-3">
                    <label style={featureEnabled("WhatsApp invite") ? undefined : {display:"none"}} className="block">
                      <span className="mb-2 block text-sm font-bold text-slate-600">WhatsApp Group Invite Link</span>
                      <input className={inputClass} onChange={(event) => setWhatsappGroupUrl(event.target.value)} placeholder="https://chat.whatsapp.com/xxxxxxxx" value={whatsappGroupUrl} />
                    </label>
                    <ManualWhatsAppSettings template={manualWhatsappTemplate} startDate={manualWhatsappStartDate} onTemplate={setManualWhatsappTemplate} onStartDate={setManualWhatsappStartDate} />
                    <div style={featureEnabled("Status messages") ? undefined : {display:"none"}} className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
                      <label className="flex min-h-[48px] items-center justify-between gap-4">
                        <span>
                          <span className="block text-sm font-black text-slate-700">Send registration status on WhatsApp</span>
                          <span className="mt-0.5 block text-xs font-semibold text-slate-500">Confirmed and waiting participants receive separate templates.</span>
                        </span>
                        <input checked={whatsappConfirmationEnabled} className="size-5 shrink-0 accent-emerald-600" onChange={(event) => setWhatsappConfirmationEnabled(event.target.checked)} type="checkbox" />
                      </label>
                      <WhatsAppSenderSelector value={whatsappSenderId} onChange={setWhatsappSenderId} />
              {whatsappConfirmationEnabled ? (
                        <div className="mt-3 grid gap-3 md:grid-cols-3">
                          <label className="block"><span className="mb-2 block text-xs font-bold text-slate-600">Participant Confirmation Template</span><input className={inputClass} onChange={(event) => setWhatsappConfirmationTemplate(event.target.value)} placeholder="registration_confirmed" value={whatsappConfirmationTemplate} /><span className="mt-3 block text-xs font-bold text-slate-600">Header image / document / video URL (optional)</span><input aria-label="WhatsappConfirmation header media URL" className={`${inputClass} mt-1`} onChange={(event) => setWhatsappConfirmationMediaUrl(event.target.value)} placeholder="https://... (public file URL)" type="url" value={whatsappConfirmationMediaUrl} /><span className="mt-1 block text-xs font-normal text-slate-500">Required when your approved template has a media header. Use the file for this template.</span><WhatsAppTemplateOptions values={whatsappConfirmationBodyValues} onChange={setWhatsappConfirmationBodyValues} headerType={whatsappConfirmationHeaderType} onHeaderTypeChange={setWhatsappConfirmationHeaderType} language={whatsappConfirmationLanguage} onLanguageChange={setWhatsappConfirmationLanguage} /><WhatsAppTemplateButtons values={whatsappConfirmationButtonValues ?? (whatsappConfirmationTemplate === "hf_39_confirmation" ? ["https://shorturl.at/Wgcr4"] : undefined)} onChange={setWhatsappConfirmationButtonValues} /></label>
                          <label className="block"><span className="mb-2 block text-xs font-bold text-slate-600">Participant Waiting Template</span><input className={inputClass} onChange={(event) => setWhatsappWaitingTemplate(event.target.value)} placeholder="registration_waiting" value={whatsappWaitingTemplate} /><span className="mt-3 block text-xs font-bold text-slate-600">Header image / document / video URL (optional)</span><input aria-label="WhatsappWaiting header media URL" className={`${inputClass} mt-1`} onChange={(event) => setWhatsappWaitingMediaUrl(event.target.value)} placeholder="https://... (public file URL)" type="url" value={whatsappWaitingMediaUrl} /><span className="mt-1 block text-xs font-normal text-slate-500">Required when your approved template has a media header. Use the file for this template.</span><WhatsAppTemplateOptions values={whatsappWaitingBodyValues} onChange={setWhatsappWaitingBodyValues} headerType={whatsappWaitingHeaderType} onHeaderTypeChange={setWhatsappWaitingHeaderType} language={whatsappWaitingLanguage} onLanguageChange={setWhatsappWaitingLanguage} /><WhatsAppTemplateButtons values={whatsappWaitingButtonValues} onChange={setWhatsappWaitingButtonValues} /></label>
                          <label className="block"><span className="mb-2 block text-xs font-bold text-slate-600">Referrer Waiting Template</span><input className={inputClass} onChange={(event) => setWhatsappReferrerWaitingTemplate(event.target.value)} placeholder="referrer_registration_waiting" value={whatsappReferrerWaitingTemplate} /><span className="mt-3 block text-xs font-bold text-slate-600">Header image / document / video URL (optional)</span><input aria-label="WhatsappReferrerWaiting header media URL" className={`${inputClass} mt-1`} onChange={(event) => setWhatsappReferrerWaitingMediaUrl(event.target.value)} placeholder="https://... (public file URL)" type="url" value={whatsappReferrerWaitingMediaUrl} /><span className="mt-1 block text-xs font-normal text-slate-500">Required when your approved template has a media header. Use the file for this template.</span><WhatsAppTemplateOptions values={whatsappReferrerWaitingBodyValues} onChange={setWhatsappReferrerWaitingBodyValues} headerType={whatsappReferrerWaitingHeaderType} onHeaderTypeChange={setWhatsappReferrerWaitingHeaderType} language={whatsappReferrerWaitingLanguage} onLanguageChange={setWhatsappReferrerWaitingLanguage} /><WhatsAppTemplateButtons values={whatsappReferrerWaitingButtonValues} onChange={setWhatsappReferrerWaitingButtonValues} /></label>
                        </div>
                      ) : null}
                    </div>
                    <label style={featureEnabled("OTP verification") ? undefined : {display:"none"}} className="flex min-h-[52px] items-center justify-between gap-4 rounded-xl border border-emerald-100 bg-white px-4 py-3">
                      <span><span className="block text-sm font-black text-slate-700">WhatsApp OTP Verification</span><span className="mt-0.5 block text-xs font-semibold text-slate-400">Require OTP before final registration submit.</span></span>
                      <input checked={formOtpRequired} className="size-5 shrink-0 accent-emerald-600" onChange={(event) => setFormOtpRequired(event.target.checked)} type="checkbox" />
                    </label>
                    <div style={featureEnabled("Attendance confirmation") ? undefined : {display:"none"}} className="rounded-xl border border-sky-200 bg-sky-50/70 p-4">
                      <label className="flex min-h-[48px] items-center justify-between gap-4">
                        <span><span className="block text-sm font-black text-slate-800">Confirm only attended participants</span><span className="mt-0.5 block text-xs font-semibold text-slate-500">Others join waiting until attendance is matched.</span></span>
                        <input checked={formRequireAttendanceForConfirmation} className="size-5 shrink-0 accent-sky-600" onChange={(event) => { setFormRequireAttendanceForConfirmation(event.target.checked); if (!event.target.checked) setFormRequiredAttendanceSessionId(""); }} type="checkbox" />
                      </label>
                      {formRequireAttendanceForConfirmation ? (
                        <label className="mt-3 block">
                          <span className="mb-2 block text-xs font-black text-slate-600">Required Attendance Form</span>
                          <select className={inputClass} onChange={(event) => setFormRequiredAttendanceSessionId(event.target.value)} value={formRequiredAttendanceSessionId}>
                            <option value="">Select attendance form</option>
                            {attendanceSessions.map((session) => <option key={session.id} value={session.id}>{session.workshopName} · {session.title} · {session.sessionDate}</option>)}
                          </select>
                        </label>
                      ) : null}
                    </div>
                    <div style={featureEnabled("Waiting list") ? undefined : {display:"none"}} className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                      <label className="flex min-h-[48px] items-center justify-between gap-4">
                        <span><span className="block text-sm font-black text-slate-800">Waiting Mode</span><span className="mt-0.5 block text-xs font-semibold text-slate-500">Send every new form submission to waiting.</span></span>
                        <input checked={formWaitingMode} className="size-5 shrink-0 accent-amber-600" onChange={(event) => setFormWaitingMode(event.target.checked)} type="checkbox" />
                      </label>
                      <div className="mt-3 grid gap-3 md:grid-cols-2">
                        <label className="block"><span className="mb-2 block text-xs font-black text-slate-600">Registration Capacity</span><input className={inputClass} inputMode="numeric" min={1} onChange={(event) => setFormRegistrationCapacity(event.target.value.replace(/\D/g, ""))} placeholder="No limit" value={formRegistrationCapacity} /></label>
                        <label className="block"><span className="mb-2 block text-xs font-black text-slate-600">Waiting Heading</span><input className={inputClass} maxLength={80} onChange={(event) => setFormWaitingTitle(event.target.value)} placeholder="Waiting List Registration" value={formWaitingTitle} /></label>
                        <label className="block md:col-span-2"><span className="mb-2 block text-xs font-black text-slate-600">Waiting Message</span><input className={inputClass} maxLength={240} onChange={(event) => setFormWaitingMessage(event.target.value)} value={formWaitingMessage} /></label>
                      </div>
                    </div>
                    <div style={featureEnabled("Repeater rules") ? undefined : {display:"none"}} className="rounded-xl border border-violet-200 bg-violet-50/70 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <span><span className="block text-sm font-black text-slate-800">Repeater Source Workshops</span><span className="mt-0.5 block text-xs font-semibold text-slate-500">Matching participants are marked as repeaters.</span></span>
                        <span className="rounded-full bg-white px-3 py-1 text-xs font-black text-violet-700">{formRepeaterSourceWorkshopIds.length} selected</span>
                      </div>
                      <label className="mt-3 flex min-h-[48px] items-center justify-between gap-4 rounded-xl border border-violet-100 bg-white px-3 py-2">
                        <span><span className="block text-sm font-black text-slate-800">Repeater Waiting Mode</span><span className="mt-0.5 block text-xs font-semibold text-slate-500">{formRepeaterWaitingMode ? "ON: repeaters go to Waiting · Repeater review." : "OFF: repeaters stay confirmed and keep the Repeater status."}</span></span>
                        <input checked={formRepeaterWaitingMode} className="size-5 shrink-0 accent-violet-600" onChange={(event) => setFormRepeaterWaitingMode(event.target.checked)} type="checkbox" />
                      </label>
                <WorkshopTagFilter {...repeaterTagFilter} />
                      <label className="relative mt-3 block">
                        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                        <input className={`${inputClass} pl-10`} onChange={(event) => setRepeaterWorkshopQuery(event.target.value)} placeholder="Search past workshops" value={repeaterWorkshopQuery} />
                      </label>
                      <div className="mt-2 max-h-56 overflow-y-auto rounded-xl border border-violet-100 bg-white">
                        {repeaterWorkshops.map((workshop) => {
                          const checked = formRepeaterSourceWorkshopIds.includes(workshop.id);
                          return (
                            <label className="flex cursor-pointer items-center gap-3 border-b border-slate-100 px-3 py-3 last:border-0 hover:bg-violet-50" key={workshop.id}>
                              <input checked={checked} className="size-4 accent-violet-600" onChange={(event) => setFormRepeaterSourceWorkshopIds((current) => event.target.checked ? [...new Set([...current, workshop.id])] : current.filter((id) => id !== workshop.id))} type="checkbox" />
                              <span className="min-w-0 flex-1 text-sm font-bold text-slate-700">{workshop.name}</span>
                              {workshop.archived ? <span className="text-[10px] font-black uppercase text-slate-400">Past</span> : null}
                            </label>
                          );
                        })}
                      </div>
                      {formRepeaterSourceWorkshopIds.length ? <button className="mt-3 text-xs font-black text-rose-600 hover:underline" onClick={() => setFormRepeaterSourceWorkshopIds([])} type="button">Clear selection</button> : null}
                    </div>
                  </div>
                ) : null}

                {formWorkflowPanel === "fields" ? (
                  <>
                    <div className="space-y-2">
                      {formFields.map((field, index) => (
                        <FieldEditor field={field} fields={formFields} index={index} key={field.id} onChange={(patch) => updateFormField(field.id, patch)} onDuplicate={() => duplicateFormField(field.id)} onMoveDown={() => moveFormField(index, 1)} onMoveUp={() => moveFormField(index, -1)} onRemove={() => removeFormField(field.id)} total={formFields.length} />
                      ))}
                    </div>
                    <div className="mt-3 border-t border-emerald-100 pt-3">
                      <p className="mb-2 text-xs font-black uppercase tracking-[0.12em] text-slate-500">Add field</p>
                      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                        {locationButtons}
                        {addableTypes.map((fieldType) => (
                          <button className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-bold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50" key={fieldType} onClick={() => addFormField(fieldType)} type="button"><Plus className="size-3.5" />{fieldTypeMeta[fieldType].label}</button>
                        ))}
                      </div>
                    </div>
                  </>
                ) : null}

                {formWorkflowPanel === "includes" ? (
                  <div className="space-y-2">
                    {formHighlights.map((item, index) => (
                      <div className="flex gap-2" key={index}>
                        <input className={inputClass} onChange={(event) => setFormHighlights((current) => current.map((value, itemIndex) => itemIndex === index ? event.target.value : value))} placeholder="e.g. Certificate of completion" value={item} />
                        <button className="grid size-11 shrink-0 place-items-center rounded-xl text-rose-500 hover:bg-rose-50" onClick={() => setFormHighlights((current) => current.filter((_, itemIndex) => itemIndex !== index))} type="button"><Trash2 className="size-4" /></button>
                      </div>
                    ))}
                    <button className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-500 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700" onClick={() => setFormHighlights((current) => [...current, ""])} type="button"><Plus className="size-3.5" />Add Item</button>
                  </div>
                ) : null}

                {formWorkflowPanel === "preview" ? (
                  <WorkshopFormLivePreview description={formDescription} fields={formFields} highlights={formHighlights} logoUrl={formLogoUrl} mode={formMode} paid={isPaid} submitButtonText={formSubmitButtonText} theme={formTheme} title={formTitle || `${name || "Workshop"} Registration`} tagline={formTagline} />
                ) : null}
              </div>
              <footer className="flex shrink-0 justify-end border-t border-slate-100 bg-white px-4 py-3">
                <button className="inline-flex min-h-9 items-center rounded-lg bg-slate-950 px-4 text-sm font-black text-white hover:bg-slate-800" onClick={() => setFormWorkflowPanel(null)} type="button">Done</button>
              </footer>
            </section>
          </div>
        ) : null}

        <div className="sticky bottom-3 z-20 mt-5 flex flex-wrap justify-end gap-2 rounded-xl border border-slate-200 bg-white/95 p-2 shadow-lg shadow-slate-900/10 backdrop-blur">
          <button className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50" onClick={() => clearForm()} type="button">
            <RefreshCw className="size-4" />
            Clear
          </button>
          <button disabled={savingWorkshop} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700" type="submit">
            <Save className="size-4" />
            {savingWorkshop ? "Saving..." : editingId ? "Update" : "Save"}
          </button>
        </div>
      </form>
      </div>
      ) : null}

      {showData ? (
        <section aria-labelledby="workshop-list-title" className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-black text-slate-950" id="workshop-list-title">Workshop Master List</h2>
            <button
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-bold text-white hover:bg-emerald-800"
              onClick={() => {
                clearForm();
                setShowData(false);
              }}
              type="button"
            >
              <Plus className="size-4" />
              Create Workshop
            </button>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <MiniStat label="Total" value={records.length} />
            <MiniStat label="Paid" value={paidCount} />
            <MiniStat label="Free" value={freeCount} />
            <MiniStat label="Historical" value={historicalCount} />
          </div>

          <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <div aria-label="Workshop status" className="grid grid-cols-2 gap-1 sm:flex sm:flex-wrap" role="group">
              {(["active", "historical", "all", "untagged"] as const).map((scope) => (
                <button
                  aria-pressed={recordScope === scope}
                  className={`min-h-10 rounded-lg px-3 text-sm font-bold capitalize ${recordScope === scope ? "bg-slate-950 text-white" : "bg-white text-slate-600 hover:bg-slate-100"}`}
                  key={scope}
                  onClick={() => setRecordScope(scope)}
                  type="button"
                >
                  {scope === "untagged" ? `Untagged (${untaggedCount})` : scope}
                </button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,12rem)_auto] sm:items-end">
              <label className="block min-w-0 text-xs font-bold text-slate-600">
                Search workshops
                <span className="relative mt-1 block">
                  <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                  <input
                    className="h-11 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm font-normal text-slate-900"
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Name, tag, type or facilitator"
                    type="search"
                    value={search}
                  />
                </span>
              </label>
              <WorkshopTagFilter {...workshopTagFilter} />
              <button
                className="min-h-11 justify-self-start rounded-lg px-3 text-sm font-semibold text-slate-600 hover:bg-slate-200 disabled:opacity-50"
                disabled={!search && !workshopTagFilter.tag && recordScope === "active"}
                onClick={() => {
                  setSearch("");
                  workshopTagFilter.setTag("");
                  setRecordScope("active");
                }}
                type="button"
              >
                Reset filters
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <p aria-live="polite" className="text-sm text-slate-600">
              Showing <strong className="text-slate-900">{filteredRecords.length}</strong> of {records.length} workshops
            </p>
            <div className="flex flex-wrap gap-2">
              <button className={workshopListButton} onClick={() => setAnalyticsPanel("cohort")} type="button">
                <BarChart3 className="size-4" />
                Cohort comparison
              </button>
              <button className={workshopListButton} onClick={() => setAnalyticsPanel("overlap")} type="button">
                <UsersRound className="size-4" />
                Workshop overlap
              </button>
              <button className={workshopListButton} onClick={exportCsv} type="button">
                <Download className="size-4" />
                Export CSV
              </button>
            </div>
          </div>

          <div aria-label="Workshop list" className="mt-3 overflow-x-auto rounded-xl border border-slate-200" role="region" tabIndex={0}>
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
                <tr>{["Workshop", "Actions", "Tag", "Type", "Facilitator", "Group", "Payment", "Batch"].map((head) => <th className="whitespace-nowrap px-3 py-3" key={head} scope="col">{head}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.length ? filteredRecords.map((record) => (
                  <tr className="hover:bg-slate-50 focus-within:bg-slate-50 [contain-intrinsic-size:auto_64px] [content-visibility:auto]" key={record.id}>
                    <td className="min-w-[12rem] px-3 py-3">
                      {record.archived ? <a className="text-left font-black text-amber-700 underline-offset-4 hover:underline" href="/historical-data">{record.name}</a> : <button className="text-left font-black text-indigo-700 underline-offset-4 hover:underline" onClick={() => openWorkshop(record)} type="button">{record.name}</button>}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex gap-1">
                        {record.archived ? (
                          <a aria-label={`View ${record.name} historical data`} className={`${workshopRowButton} text-amber-700 hover:bg-amber-50`} href="/historical-data" title="View historical data"><Archive className="size-4" /></a>
                        ) : (
                          <>
                            <button aria-label="Edit registration link" className={`${workshopRowButton} text-slate-600 hover:bg-slate-100`} onClick={() => setLinkWorkshop(record)} title="Edit registration link" type="button"><Link2 className="size-4" /></button>
                            <button aria-label="Edit workshop" className={`${workshopRowButton} text-slate-600 hover:bg-slate-100`} onClick={() => editRecord(record)} title="Edit" type="button"><Edit3 className="size-4" /></button>
                            <button aria-label="Duplicate workshop form" className={`${workshopRowButton} text-slate-600 hover:bg-slate-100`} onClick={() => startDraftFromRecord(record)} title="Duplicate workshop form" type="button"><Files className="size-4" /></button>
                            <button aria-label="Delete workshop" className={`${workshopRowButton} text-rose-700 hover:bg-rose-50`} onClick={() => setDeleteTarget(record)} title="Delete" type="button"><Trash2 className="size-4" /></button>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      {record.tag || (record.tags && record.tags.length > 0) ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(record.tags && record.tags.length > 0 ? record.tags : [record.tag!]).map((t, idx) => (
                            <button
                              className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-black text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-100"
                              key={idx}
                              onClick={() => setSearch(t)}
                              title={`Filter by tag "${t}"`}
                              type="button"
                            >
                              {t}
                            </button>
                          ))}
                          <button
                            className="inline-flex size-6 items-center justify-center rounded text-slate-400 transition hover:bg-indigo-50 hover:text-indigo-600"
                            onClick={() => openQuickTagModal(record)}
                            aria-label="Edit tag"
                            title="Edit tag"
                            type="button"
                          >
                            <Edit3 className="size-3.5" />
                          </button>
                        </div>
                      ) : (
                        <button
                          className="inline-flex items-center gap-1 rounded-lg border border-dashed border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-black text-amber-700 transition hover:border-amber-400 hover:bg-amber-100"
                          onClick={() => openQuickTagModal(record)}
                          title="Assign tag to this workshop"
                          type="button"
                        >
                          <Plus className="size-3" />
                          <span className="whitespace-nowrap">Add tag</span>
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-3">{record.type}</td>
                    <td className="px-3 py-3">{record.facilitator}</td>
                    <td className="px-3 py-3">{record.productGroup}</td>
                    <td className="px-3 py-3">
                      <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${record.paymentUnknown ? "bg-amber-50 text-amber-700" : record.isPaid ? "bg-indigo-50 text-indigo-800" : "bg-emerald-50 text-emerald-700"}`}>
                        {record.paymentUnknown ? "Unknown" : record.isPaid ? "Paid" : "Free"}
                      </span>
                    </td>
                    <td className="px-3 py-3">{record.legacyBatchCount ? `${record.legacyBatchCount} batches` : record.batch || "Main Batch"}</td>
                  </tr>
                )) : <tr><td className="px-4 py-8 text-center text-slate-500" colSpan={8}>{records.length ? "No workshops match the current filters." : "No workshop records yet."}</td></tr>}
              </tbody>
            </table>
          </div>

          {analyticsPanel ? (
            <div
              aria-labelledby="workshop-analytics-title"
              aria-modal="true"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-1.5 backdrop-blur-sm sm:p-3"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setAnalyticsPanel(null);
              }}
              role="dialog"
            >
              <section className="flex max-h-[calc(100dvh-0.75rem)] w-full max-w-[1500px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:max-h-[calc(100dvh-1.5rem)]">
                <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-4 py-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.18em] text-indigo-600">Workshop analytics</p>
                    <h4 className="mt-0.5 text-lg font-black text-slate-950" id="workshop-analytics-title">{analyticsPanel === "cohort" ? "Cohort comparison" : "Workshop participant overlap"}</h4>
                  </div>
                  <button aria-label="Close analytics" className="grid size-10 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-950" onClick={() => setAnalyticsPanel(null)} type="button"><X className="size-5" /></button>
                </header>
                <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-5 sm:px-5">
                  {analyticsPanel === "cohort" ? <WorkshopCohortCompare registrations={registrations} workshops={records} /> : (
                    <MultiWorkshopOverlap
                      attendanceEntries={attendanceEntries}
                      attendanceSessions={attendanceSessions}
                      registrations={registrations}
                      workshops={records}
                    />
                  )}
                </div>
              </section>
            </div>
          ) : null}

          {selectedWorkshop ? (
            <div
              aria-labelledby="opened-workshop-title"
              aria-modal="true"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-1.5 backdrop-blur-sm sm:p-3"
              onMouseDown={(event) => {
                if (event.target !== event.currentTarget) return;
                closeOpenedWorkshop();
              }}
              role="dialog"
            >
              <section
                className={`flex max-h-[calc(100dvh-0.75rem)] w-full max-w-[1600px] flex-col overflow-hidden overscroll-contain rounded-2xl border border-slate-200 bg-white shadow-2xl sm:max-h-[calc(100dvh-1.5rem)] ${showParticipants ? "h-[calc(100dvh-0.75rem)] sm:h-[calc(100dvh-1.5rem)]" : ""}`}
                ref={workshopDialogRef}
              >
              <div className="grid shrink-0 gap-2 border-b border-slate-200 bg-white px-3 py-2 lg:grid-cols-[minmax(260px,1fr)_auto] lg:items-start">
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="shrink-0 text-[10px] font-black uppercase tracking-[0.18em] text-emerald-700">Workshop responses</p>
                    <span className="h-px min-w-4 flex-1 bg-slate-200" />
                  </div>
                  <h4 className="mt-1 truncate text-lg font-black text-slate-950" id="opened-workshop-title">{selectedWorkshop.name}</h4>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold text-slate-500">
                    <span>{selectedWorkshop.type}</span>
                    <span aria-hidden="true" className="text-slate-300">•</span>
                    <span>{selectedWorkshop.facilitator}</span>
                    <span aria-hidden="true" className="text-slate-300">•</span>
                    <span>{selectedWorkshop.productGroup}</span>
                    {(selectedWorkshop.tag || (selectedWorkshop.tags && selectedWorkshop.tags.length > 0)) ? (
                      <>
                        <span aria-hidden="true" className="text-slate-300">•</span>
                        <span className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-black text-indigo-700">
                          Tag: {selectedWorkshop.tag || selectedWorkshop.tags?.join(", ")}
                        </span>
                      </>
                    ) : null}
                    {selectedWorkshop.batches?.length ? (
                      <label className="inline-flex items-center gap-1.5 font-black text-slate-600">
                        <span>Batch</span>
                        <select
                          className="min-h-8 max-w-52 rounded-lg border border-slate-200 bg-slate-50 px-2 text-[11px] font-bold text-slate-800 outline-none focus:border-emerald-500"
                          onChange={(event) => {
                            setSelectedParticipantBatchId(event.target.value);
                            setSelectedParticipantIds([]);
                          }}
                          value={selectedParticipantBatchId}
                        >
                          <option value="all">All batches</option>
                          {selectedWorkshop.batches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                        </select>
                      </label>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 lg:justify-end">
                  <button
                    aria-label="Refresh workshop responses"
                    aria-busy={refreshingResponses}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-black text-slate-700 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-50"
                    disabled={refreshingResponses}
                    onClick={() => void refreshWorkshopResponses()}
                    title="Reload responses while keeping your current filters"
                    type="button"
                  >
                    <RefreshCw className={`size-3.5 ${refreshingResponses ? "animate-spin" : ""}`} />
                    {refreshingResponses ? "Refreshing…" : "Refresh"}
                  </button>
                  <button type="button" className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-black text-white hover:bg-emerald-700" aria-expanded={showManualEntry} onClick={() => { setShowManualEntry((value) => !value); setManualEntryError(""); }}>
                    <Plus className="size-3.5" /> Add entry
                  </button>

                  <label className={`inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-black ${formWaitingMode ? "border-amber-300 bg-amber-100 text-amber-900" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
                    <input checked={formWaitingMode} className="size-4 accent-amber-600" onChange={(event) => void updateSelectedWaitingMode(event.target.checked)} type="checkbox" />
                    Waiting {formWaitingMode ? "ON" : "OFF"}
                  </label>
                  <button
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-black text-white hover:bg-emerald-700"
                    onClick={sendResponseSummaryOnWhatsApp}
                    title="Share workshop registration summary on WhatsApp"
                    type="button"
                  >
                    <MessageCircle className="size-3.5" />
                    Share summary
                  </button>
                  <button
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-black text-slate-700 hover:bg-slate-50"
                    onClick={exportSelectedRegistrations}
                    title="Download this workshop's registration responses as an Excel-compatible CSV"
                    type="button"
                  >
                    <Download className="size-3.5" />
                    Excel
                  </button>
                  <button
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-black text-amber-900 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={!waitingParticipants.length}
                    onClick={exportWaitingList}
                    title="Download only waiting-list registrations"
                    type="button"
                  >
                    <Download className="size-3.5" />
                    Waiting CSV
                  </button>
                  <button
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-black text-emerald-800 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={!confirmedParticipants.length}
                    onClick={exportConfirmedRegistrations}
                    title="Download only confirmed registrations"
                    type="button"
                  >
                    <Download className="size-3.5" />
                    Confirmed CSV
                  </button>
                  <button
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-2.5 text-[11px] font-black text-teal-900 hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={!confirmedNonRepeaterParticipants.length}
                    onClick={exportConfirmedNonRepeaterRegistrations}
                    title="Download confirmed registrations excluding repeaters"
                    type="button"
                  >
                    <Download className="size-3.5" />
                    New Confirmed CSV
                  </button>
                  <a
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 text-[11px] font-black text-indigo-700 hover:bg-indigo-50"
                    href={`/process/import-data-workshop-wise?workshopId=${encodeURIComponent(selectedWorkshop.id)}`}
                    title={`Bulk import registrations into ${selectedWorkshop.name}`}
                  >
                    <Upload className="size-3.5" />
                    Import
                  </a>
                  <button
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 text-[11px] font-black text-white hover:bg-indigo-700"
                    onClick={() => setShowParticipants((value) => !value)}
                    type="button"
                  >
                    <UsersRound className="size-3.5" />
                    {showParticipants ? "Hide responses" : `Responses (${selectedParticipants.length})`}
                  </button>
                  <button
                    aria-label="Close workshop details"
                    className="grid size-8 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                    onClick={closeOpenedWorkshop}
                    ref={workshopCloseButtonRef}
                    type="button"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </div>

              {responseRefreshMessage ? <p className="shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700" role="status">{responseRefreshMessage}</p> : null}

              {showManualEntry && (
                <form onSubmit={addManualEntry} className="shrink-0 max-h-[55dvh] overflow-y-auto border-b border-emerald-200 bg-emerald-50/50 p-3" aria-label="Add manual workshop enquiry">
                  <p className="text-sm font-black text-slate-900">Add enquiry — {selectedWorkshop.name}</p>
                  <p className="mt-1 text-xs text-slate-600">Saved to the waiting list for follow-up. Confirm the enquiry when ready.</p>
                  <fieldset disabled={savingManualEntry} className="mt-3 grid gap-3 sm:grid-cols-3">
                    <label className="text-xs font-bold">Full name *<input autoFocus name="fullName" required maxLength={150} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100" /></label>
                    <label className="text-xs font-bold">Mobile number *<input name="mobile" type="tel" inputMode="tel" required placeholder="10-digit mobile or +91" maxLength={20} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100" /></label>
                    <label className="text-xs font-bold">Email<input name="email" type="email" maxLength={254} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100" /></label>
                    <label className="text-xs font-bold">City<input name="city" maxLength={100} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100" /></label>
                    {selectedWorkshop.batches?.length ? <label className="text-xs font-bold">Batch<select name="batchId" required defaultValue={selectedParticipantBatchId === "all" ? "" : selectedParticipantBatchId} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"><option value="">Select batch</option>{selectedWorkshop.batches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label> : null}
                    <label className="text-xs font-bold">Enquiry note<textarea name="note" maxLength={2000} rows={2} className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100" /></label>
                  </fieldset>
                  {selectedWorkshop.isPaid ? <NewEntryPayment key={selectedWorkshop.id} fee={amountInPaise(selectedWorkshop.feesWithTax) ?? 0} disabled={savingManualEntry} /> : null}
                  {manualEntryError && <p role="alert" className="mt-2 text-sm font-semibold text-red-700">{manualEntryError}</p>}
                  <div className="mt-3 flex gap-2"><button type="submit" disabled={savingManualEntry} className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-black text-white disabled:opacity-50">{savingManualEntry ? "Saving…" : "Save entry"}</button><button type="button" disabled={savingManualEntry} onClick={() => setShowManualEntry(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold">Cancel</button></div>
                </form>
              )}

              <div className="flex shrink-0 flex-wrap items-center gap-x-1 border-b border-slate-200 bg-slate-50/80 px-3 py-1.5">
                <OperationalStat label="Users" value={displayedParticipants.length} />
                <OperationalStat label="Free" tone="success" value={displayedParticipants.filter((entry) => registrationPaymentLabel(entry, selectedWorkshop) === "Free").length} />
                <OperationalStat label="Paid" tone="success" value={displayedParticipants.filter((entry) => registrationPaymentLabel(entry, selectedWorkshop) === "Paid").length} />
                <OperationalStat label="Due" value={displayedParticipants.filter((entry) => registrationPaymentLabel(entry, selectedWorkshop) === "Due").length} />
                <OperationalStat
                  active={followUpScope === "confirmed"}
                  label="Confirmed"
                  onClick={() => {
                    setShowParticipants(true);
                    setFollowUpScope("confirmed");
                    setHideWaitingParticipants(false);
                    setSelectedParticipantIds([]);
                  }}
                  value={confirmedParticipants.length}
                  tone="success"
                />
                <OperationalStat
                  active={followUpScope === "confirmed_new"}
                  label="New Confirmed"
                  onClick={() => {
                    setShowParticipants(true);
                    setFollowUpScope("confirmed_new");
                    setHideWaitingParticipants(false);
                    setSelectedParticipantIds([]);
                  }}
                  value={confirmedNonRepeaterParticipants.length}
                  tone="success"
                />
                <OperationalStat
                  active={followUpScope === "waiting"}
                  label="Waiting"
                  onClick={() => {
                    setShowParticipants(true);
                    setFollowUpScope("waiting");
                    setHideWaitingParticipants(false);
                    setSelectedParticipantIds([]);
                  }}
                  value={selectedParticipants.filter((entry) => entry.registrationStatus === "waiting").length}
                  tone="warning"
                />
                <OperationalStat
                  active={followUpScope === "repeaters"}
                  label="Repeaters"
                  onClick={() => {
                    setShowParticipants(true);
                    setFollowUpScope("repeaters");
                    setHideWaitingParticipants(false);
                    setSelectedParticipantIds([]);
                  }}
                  value={repeaterParticipants.length}
                  tone="info"
                />
                {activeParticipantFilterCount ? <OperationalStat label="Saved filters" value={activeParticipantFilterCount} tone="info" /> : null}
                {formWaitingMode ? (
                  <p className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-black text-amber-900">
                    <AlertCircle className="size-3.5" />
                    New submissions join the waiting list
                  </p>
                ) : null}
              </div>

              {showParticipants ? (
                <div className="flex min-h-0 flex-1 flex-col bg-white">
                  {selectedWorkshop?.transferLeadToCrm && selectedParticipants.some(entry => crmLabels[entry.id] && !crmLabels[entry.id].startsWith("Assigned ·")) ? (
                    <div role="alert" className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
                      Automatic CRM recovery checks every 5 minutes. See each response for its current assignment.
                      <button type="button" disabled={recoveringCrm} onClick={() => void recoverWorkshopCrm()} className="ml-2 underline disabled:opacity-50">{recoveringCrm ? "Recovering…" : "Check and recover now"}</button>
                    </div>
                  ) : null}

                  <div className="flex shrink-0 flex-col gap-2 border-b border-slate-200 px-3 py-2 xl:flex-row xl:items-center">
                    <div aria-label="Response status" className="flex shrink-0 gap-1 overflow-x-auto" role="group">
                      {([
                        ["needs_follow_up", "Needs follow-up"],
                        ["completed", "Completed"],
                        ["confirmed", `Confirmed (${confirmedParticipants.length})`],
                        ["confirmed_new", `New Confirmed (${confirmedNonRepeaterParticipants.length})`],
                        ["waiting", `Waiting List (${waitingParticipants.length})`],
                        ["repeaters", `Repeaters (${repeaterParticipants.length})`],
                        ["all", "All responses"]
                      ] satisfies Array<readonly [FollowUpScope, string]>).map(([value, label]) => (
                        <button
                          aria-pressed={followUpScope === value}
                          className={`min-h-8 shrink-0 rounded-lg px-2.5 text-[11px] font-black ${followUpScope === value ? "bg-slate-950 text-white" : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
                          key={value}
                          onClick={() => {
                            setFollowUpScope(value);
                            if (value === "waiting") setHideWaitingParticipants(false);
                            if (value === "repeaters") {
                              setHideWaitingParticipants(false);
                              setHideRepeaterParticipants(false);
                            }
                            setSelectedParticipantIds([]);
                          }}
                          type="button"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <label className="relative block min-w-0 flex-1 xl:min-w-64">
                      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                      <input
                        aria-label="Search responses by name or mobile number"
                        className="min-h-8 w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-9 text-xs font-semibold text-slate-800 outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
                        onChange={(event) => searchWorkshopParticipants(event.target.value)}
                        placeholder="Search by name or mobile number"
                        ref={participantSearchRef}
                        type="search"
                        value={participantSearch}
                      />
                      {participantSearch ? (
                        <button
                          aria-label="Clear response search"
                          className="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          onClick={() => {
                            setParticipantSearch("");
                            window.requestAnimationFrame(() => participantSearchRef.current?.focus());
                          }}
                          type="button"
                        >
                          <X className="size-4" />
                        </button>
                      ) : null}
                    </label>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <AdvancedResponseFilters filters={responseFilters} onChange={setResponseFilters} questions={participantQuestions} resultCount={displayedParticipants.length} totalCount={selectedParticipants.length} />
                      <details className="group relative">
                        <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-black text-slate-600 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
                          <LayoutList className="size-3.5" />
                          View options
                          <ChevronDown className="size-3.5 transition group-open:rotate-180" />
                        </summary>
                        <div className="absolute right-0 z-30 mt-1.5 w-[min(310px,calc(100vw-2rem))] space-y-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xl">
                          <div className="flex items-center justify-between gap-2 px-1">
                            <p className="text-[11px] font-black text-slate-800">Visible responses</p>
                            <p className="text-[10px] font-bold text-emerald-700">Auto-saved</p>
                          </div>
                          <DuplicateResponseFilter checked={hideDuplicateParticipants} onChange={setHideDuplicateParticipants} rawCount={searchedParticipants.length} visibleCount={displayedParticipants.length} />
                          <label className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-3 text-xs font-black ${hideWaitingParticipants ? "border-amber-300 bg-amber-50 text-amber-900" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
                            <input
                              checked={hideWaitingParticipants}
                              className="size-4 accent-amber-600"
                              onChange={(event) => {
                                const checked = event.target.checked;
                                setHideWaitingParticipants(checked);
                                if (checked) setFollowUpScope("all");
                                if (checked) setSelectedParticipantIds((current) => current.filter((id) => !waitingParticipants.some((entry) => entry.id === id)));
                              }}
                              type="checkbox"
                            />
                            <EyeOff className="size-3.5" />
                            Hide waiting list ({waitingParticipants.length})
                          </label>
                          <label className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-3 text-xs font-black ${hideRepeaterParticipants ? "border-violet-300 bg-violet-50 text-violet-900" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
                            <input
                              checked={hideRepeaterParticipants}
                              className="size-4 accent-violet-600"
                              onChange={(event) => {
                                const checked = event.target.checked;
                                setHideRepeaterParticipants(checked);
                                if (checked && followUpScope === "repeaters") setFollowUpScope("all");
                                if (checked) setSelectedParticipantIds((current) => current.filter((id) => !repeaterParticipants.some((entry) => entry.id === id)));
                              }}
                              type="checkbox"
                            />
                            <EyeOff className="size-3.5" />
                            Hide repeaters ({repeaterParticipants.length})
                          </label>
                          <div className="border-t border-slate-100 pt-2">
                            <button
                              className="inline-flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-xs font-black text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:text-slate-400 disabled:hover:bg-transparent"
                              disabled={!duplicateParticipantIds.length}
                              onClick={() => setRemoveDuplicatesOpen(true)}
                              title="Permanently remove older duplicate registrations"
                              type="button"
                            >
                              <Trash2 className="size-3.5" />
                              Remove duplicates ({duplicateParticipantIds.length})
                            </button>
                          </div>
                        </div>
                      </details>
                    </div>
                  </div>
                  <div className="shrink-0 border-b border-slate-200 px-3 py-2">
                    <button className="min-h-8 rounded-lg border border-emerald-300 px-3 text-xs font-black text-emerald-800 disabled:opacity-50" disabled={bulkWhatsAppSending} onClick={() => setSelectedParticipantIds(selectedParticipants.filter((entry) => entry.confirmationStatus === "confirmed" && entry.registrationStatus !== "waiting").map((entry) => entry.id))} type="button">Select all confirmed</button>
                  </div>
                  {responseSalesMessage ? <p className="shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800" role="status">{responseSalesMessage}</p> : null}
                  {selectedParticipantIds.length ? (
                    <div className="shrink-0 border-b border-indigo-200 bg-indigo-50 px-3 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="text-xs font-black text-indigo-950" htmlFor="response-sales-person">Assign selected to</label>
                        <select id="response-sales-person" className="min-h-9 rounded-lg border border-indigo-200 bg-white px-3 text-sm font-semibold" disabled={assigningResponseSales} value={responseSalesPersonId} onChange={(event) => setResponseSalesPersonId(event.target.value)}>
                          <option value="">Select sales person</option>
                          {salesPeople.filter((person) => person.isActive !== false).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                        </select>
                        <button className="inline-flex min-h-9 items-center gap-2 rounded-lg bg-indigo-600 px-3 text-xs font-black text-white hover:bg-indigo-700 disabled:opacity-50" disabled={assigningResponseSales || !responseSalesPersonId} onClick={assignSelectedResponsesToSales} type="button"><UsersRound className="size-4" />{assigningResponseSales ? "Assigning…" : `Assign selected (${selectedParticipantIds.length})`}</button>
                      </div>
                      <p className="mt-2 text-xs text-indigo-900">Existing CRM leads will transfer to this sales person. New responses will be added as leads.</p>
                      {!salesPeople.some((person) => person.isActive !== false) ? <p className="mt-1 text-xs font-bold text-amber-800">Add an active sales person in Sales Person settings first.</p> : null}
                    </div>
                  ) : null}
                  {selectedParticipantIds.length ? (
                    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50 px-3 py-2">
                      <p className="text-xs font-black text-emerald-900">{selectedParticipantIds.length} participant{selectedParticipantIds.length === 1 ? "" : "s"} selected</p>
                      <div className="flex flex-wrap gap-1.5">
                        <button className="min-h-8 rounded-lg border border-emerald-300 bg-white px-2.5 text-[11px] font-black text-emerald-800 hover:bg-emerald-100" onClick={() => setSelectedParticipantIds([])} type="button">Clear</button>
                        {selectedWhatsAppParticipants.length ? (
                          <button className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-emerald-700 px-2.5 text-[11px] font-black text-white disabled:opacity-50" disabled={bulkWhatsAppSending} onClick={() => setBulkWhatsAppOpen(true)} type="button"><MessageCircle className="size-3.5" />{bulkWhatsAppSending ? `Sending ${bulkWhatsAppProgress}/${selectedWhatsAppParticipants.length}...` : `Resend via API (${selectedWhatsAppParticipants.length})`}</button>
                        ) : null}
                        {selectedConfirmableParticipants.length ? (
                          <button className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-amber-600 px-2.5 text-[11px] font-black text-white hover:bg-amber-700" onClick={() => setBulkConfirmOpen(true)} type="button">
                            <CheckSquare className="size-3.5" />
                            Confirm selected ({selectedConfirmableParticipants.length})
                          </button>
                        ) : null}
                        {selectedWhatsAppParticipants.length ? <button type="button" className="min-h-8 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-bold text-emerald-800" onClick={() => openManualWhatsApp(selectedWhatsAppParticipants)}>Manual WhatsApp ({selectedWhatsAppParticipants.length})</button> : null}
                        {selectedMfwAssignableParticipants.length ? (
                          <button className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 text-[11px] font-black text-white hover:bg-indigo-700" onClick={() => setBulkMfwOpen(true)} type="button">
                            <RefreshCw className="size-3.5" />
                            Assign to MFW ({selectedMfwAssignableParticipants.length})
                          </button>
                        ) : null}
                        <button className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-emerald-700 px-2.5 text-[11px] font-black text-white hover:bg-emerald-800" onClick={() => setShareSelectedOpen(true)} type="button"><Share2 className="size-3.5" />Share selected</button>
                      </div>
                    </div>
                  ) : null}
                  <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
                  <table className="workshop-response-table w-full min-w-[1260px] text-left text-xs">
                    <caption className="sr-only">Workshop registration responses</caption>
                    <thead className="text-[10px] uppercase text-slate-500">
                      <tr>
                        <th className="sticky top-0 z-30 w-10 min-w-10 bg-slate-50 px-2 py-2.5 lg:left-0">
                          <input
                            aria-label="Select all visible responses"
                            checked={displayedParticipants.length > 0 && displayedParticipants.every((entry) => selectedParticipantIds.includes(entry.id))}
                            className="size-4 accent-emerald-600"
                            onChange={(event) => setSelectedParticipantIds((current) => event.target.checked
                              ? Array.from(new Set([...current, ...displayedParticipants.map((entry) => entry.id)]))
                              : current.filter((id) => !displayedParticipants.some((entry) => entry.id === id)))}
                            type="checkbox"
                          />
                        </th>
                        <th className="sticky top-0 z-30 w-[76px] min-w-[76px] bg-slate-50 px-2 py-2.5 lg:left-10">Action</th>
                        <th className="sticky top-0 z-30 min-w-[190px] border-r border-slate-200 bg-slate-50 px-2.5 py-2.5 shadow-[8px_0_16px_-16px_rgba(15,23,42,0.65)] lg:left-[116px]">User</th>
                        {["Contact", "CRM assignment", "City", "Source", "Reference", "WhatsApp", "Confirmation", "MFW", ...(showMedicalReport ? ["Medical Report"] : []), "Call note", "Payment", "Submitted"].map((head) => <th className="sticky top-0 z-20 bg-slate-50 px-2.5 py-2.5" key={head}>{head}</th>)}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
	                      {displayedParticipants.length ? displayedParticipants.map((entry) => (
	                        <tr className="group hover:bg-emerald-50/40" key={entry.id}>
                          <td className="w-10 min-w-10 bg-white px-2 py-2.5 group-hover:bg-emerald-50 lg:sticky lg:left-0 lg:z-10">
                            <input aria-label={`Select ${entry.fullName}`} checked={selectedParticipantIds.includes(entry.id)} className="size-4 accent-emerald-600" onChange={(event) => setSelectedParticipantIds((current) => event.target.checked ? [...new Set([...current, entry.id])] : current.filter((id) => id !== entry.id))} type="checkbox" />
                          </td>
                          <td className="w-[76px] min-w-[76px] bg-white px-2 py-2.5 group-hover:bg-emerald-50 lg:sticky lg:left-10 lg:z-10">
                            <div className="flex gap-1">
                            <button aria-label={`Update follow-up for ${entry.fullName}`} className="grid size-8 place-items-center rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100" onClick={() => setFollowUpTarget(entry)} title="Update confirmation and call note" type="button"><PhoneCall className="size-3.5" /></button>
                            <button
                              aria-label={`Delete response from ${entry.fullName}`}
                              className="grid size-8 place-items-center rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100"
                              onClick={() => setDeleteResponseTarget(entry)}
                              title="Delete response"
                              type="button"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                            </div>
                          </td>
	                          <td className="min-w-[190px] border-r border-slate-100 bg-white px-2.5 py-2.5 font-black text-slate-950 shadow-[8px_0_16px_-16px_rgba(15,23,42,0.65)] group-hover:bg-emerald-50 lg:sticky lg:left-[116px] lg:z-10">
                              <button type="button" onClick={() => setResponseDetailTarget(entry)} className="text-left font-black text-emerald-800 underline decoration-emerald-300 underline-offset-2 hover:text-emerald-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600" aria-label={`View registration response for ${entry.fullName}`}>{entry.fullName}</button>
                              <div className="mt-1 flex max-w-[220px] flex-wrap gap-1">
                                {entry.registrationStatus === "waiting" ? <span className={`w-fit rounded-full px-2 py-0.5 text-[10px] font-black ${entry.waitingReason === "repeater_review" ? "bg-indigo-100 text-indigo-800" : "bg-amber-100 text-amber-800"}`}>WL-{entry.waitingPosition ?? "-"} · {entry.waitingReason === "repeater_review" ? "Repeater" : entry.waitingReason === "attendance_pending" ? "Attendance" : entry.waitingReason === "eligibility_pending" ? "Eligibility" : entry.waitingReason === "session_mismatch" ? "Session" : entry.waitingReason === "invalid_referral" ? "Referral" : entry.waitingReason === "capacity" ? "Capacity" : "Manual"}</span> : null}
                                {entry.isRepeater ? <span className="w-fit rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-black text-violet-800">Repeater</span> : null}
                                {entry.registrationStatus !== "waiting" && entry.registrationNumber ? <span className="w-fit rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black text-emerald-800" title="Registration / Unique ID">{entry.registrationNumber}</span> : null}
                              </div>
                              {entry.registrationStatus !== "waiting" && entry.confirmationSource ? <span className="mt-1 block text-[10px] font-bold text-emerald-700">Confirmed via {entry.confirmationSource.replaceAll("_", " + ")}</span> : null}
                            </td>
	                          <td className="min-w-[150px] px-2.5 py-2.5">
                            <p className="font-bold text-slate-700">{entry.mobile}</p>
                            <p className="mt-0.5 max-w-[180px] truncate text-[10px] text-slate-500" title={entry.email || "No email provided"}>{entry.email || "No email"}</p>
                          </td>
                          <td className="min-w-[165px] px-2.5 py-2.5">
                            <span className={`rounded-full px-2 py-1 text-[10px] font-black ${crmLabels[entry.id]?.startsWith("Assigned ·") ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                              {crmLabels[entry.id] || "Assignment unverified"}
                            </span>
                            {entry.crmAssignmentStatus === "failed" && !crmLabels[entry.id]?.startsWith("Assigned ·") && <p className="mt-1 text-xs text-rose-700">{entry.crmAssignmentReason}</p>}
                          </td>
                          <td className="min-w-[86px] px-2.5 py-2.5">{entry.city || "-"}</td>
                          <td className="px-2.5 py-2.5"><RegistrationSourceBadge source={entry.source} /></td>
                          <td className="min-w-[130px] max-w-[190px] whitespace-normal px-2.5 py-2.5 text-[11px] font-bold leading-4 text-slate-700">{referenceNameForRegistration(entry, selectedReferenceAnswerKeys) || "-"}</td>
                          <td className="min-w-[130px] px-2.5 py-2.5">
                            <WhatsAppVerificationBadge status={entry.whatsappVerificationStatus} />
                            <div className="mt-1 flex items-center gap-1.5">
                              <span className={`text-[10px] font-black ${registrationWhatsAppStatus(entry) === "sent" ? "text-emerald-700" : registrationWhatsAppStatus(entry) === "failed" ? "text-rose-700" : "text-slate-500"}`}>
                                {registrationWhatsAppStatus(entry)}
                              </span>
                              {registrationWhatsAppStatus(entry) === "failed" ? <span className="max-w-64 text-[10px] text-rose-700" role="note">{entry.registrationStatus === "waiting" ? entry.waitingWhatsappError || entry.referrerWaitingWhatsappError : entry.confirmationWhatsappError}</span> : null}
                              {registrationWhatsAppStatus(entry) !== "sent" ? <button aria-label={`Retry WhatsApp for ${entry.fullName}`} className="grid size-7 place-items-center rounded-md bg-emerald-50 text-emerald-700 hover:bg-emerald-100" onClick={() => void retryRegistrationWhatsApp(entry.id)} title="Retry registration WhatsApp" type="button"><MessageCircle className="size-3.5" /></button> : null}
                              {entry.confirmationStatus === "confirmed" && entry.registrationStatus !== "waiting" ? <button type="button" className="mt-1 rounded-lg border border-emerald-200 px-2 py-1 text-xs font-bold text-emerald-700" aria-label={`Send WhatsApp manually to ${entry.fullName}`} onClick={() => openManualWhatsApp([entry])}>Send WhatsApp</button> : null}
                            </div>
                          </td>
                          <td className="min-w-[130px] px-2.5 py-2.5">
                            <RegistrationConfirmationBadge status={entry.confirmationStatus} statusOptions={statusOptions} />
                            {entry.confirmationUpdatedBy ? <p className="mt-1 max-w-[150px] text-[10px] leading-4 text-slate-500">{entry.confirmationUpdatedBy}{entry.confirmationUpdatedAt ? ` · ${formatSubmittedAt(entry.confirmationUpdatedAt)}` : ""}</p> : null}
                          </td>
                          <td className="px-2.5 py-2.5"><MfwSyncBadge entry={entry} />{(entry.medicalBookingKey || entry.medicalSlotAccess) && <div>{entry.medicalBookingReceipt ? `Medical: ${new Date(entry.medicalBookingReceipt.startsAt).toLocaleString("en-IN",{ timeZone:"Asia/Kolkata" })} · ${entry.medicalBookingReceipt.id}` : entry.medicalBookingState === "choose_slot" ? "Another slot required" : entry.medicalBookingState === "review" ? "Verify booking in MFW" : "Medical booking pending"}</div>}</td>
                          {showMedicalReport ? (
                            <td className="min-w-[145px] px-2.5 py-2.5">
                              <div aria-label={`Medical report status for ${entry.fullName}`} className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                                {(["yes", "no"] as const).map((status) => {
                                  const active = entry.medicalReportStatus === status;
                                  return <button
                                    aria-pressed={active}
                                    className={`min-h-7 rounded-md px-2.5 text-[10px] font-black transition disabled:cursor-wait disabled:opacity-60 ${active ? status === "yes" ? "bg-emerald-600 text-white shadow-sm" : "bg-rose-600 text-white shadow-sm" : "text-slate-600 hover:bg-white"}`}
                                    disabled={medicalReportSavingId === entry.id}
                                    key={status}
                                    onClick={() => void updateMedicalReport(entry, status)}
                                    type="button"
                                  >{status === "yes" ? "Yes" : "No"}</button>;
                                })}
                              </div>
                              {entry.medicalReportUpdatedAt ? <p className="mt-1 text-[9px] text-slate-400">Updated {formatSubmittedAt(entry.medicalReportUpdatedAt)}</p> : null}
                            </td>
                          ) : null}
                          <td className="min-w-[150px] max-w-[220px] whitespace-normal px-2.5 py-2.5 text-[11px] leading-4 text-slate-600">{entry.confirmationNote || "-"}</td>
                          <td className="min-w-[150px] px-2.5 py-2.5">
                            <span className={`rounded-full px-3 py-1 text-xs font-black ${registrationPaymentLabel(entry, selectedWorkshop) !== "Due" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                              {registrationPaymentLabel(entry, selectedWorkshop)}
                            </span>
                            {selectedWorkshop.isPaid ? (
                              <div className="mt-2 space-y-2">
                                <PaymentAmounts {...paymentBalance(entry, selectedWorkshop.feesWithTax)} />
                                {paymentEntryId === entry.id ? (
                                  <ExistingEntryPayment
                                    entry={entry}
                                    onClose={() => setPaymentEntryId(null)}
                                    onUpdate={updatePaymentRegistration}
                                    workshopId={selectedWorkshop.id}
                                    workshopFee={selectedWorkshop.feesWithTax}
                                  />
                                ) : (
                                  <button
                                    aria-label={`Add payment for ${entry.fullName}`}
                                    className="rounded-lg border border-emerald-200 px-2 py-1 text-xs font-bold text-emerald-800 disabled:opacity-50"
                                    disabled={paymentBalance(entry, selectedWorkshop.feesWithTax).pending === 0}
                                    onClick={() => setPaymentEntryId(entry.id)}
                                    type="button"
                                  >Add Payment</button>
                                )}
                              </div>
                            ) : null}
                          </td>
                          <td className="min-w-[130px] whitespace-normal px-2.5 py-2.5 text-[11px] leading-4">{formatSubmittedAt(entry.createdAt)}</td>
                        </tr>
	                      )) : (
	                        <tr>
	                          <td className="px-4 py-10 text-center text-slate-500" colSpan={showMedicalReport ? 15 : 14}>
	                            {participantSearch ? "No response found for this name or mobile number." : "No users registered in this workshop yet."}
	                          </td>
	                        </tr>
                      )}
                    </tbody>
                  </table></div>
                </div>
              ) : null}
              </section>
            </div>
          ) : null}
        </section>
      ) : null}

      {message ? (
        <div
          aria-live="polite"
          className={`fixed right-3 top-16 z-[70] flex max-w-[min(420px,calc(100vw-24px))] items-start gap-2 rounded-xl border px-3 py-2.5 text-sm font-bold shadow-2xl backdrop-blur sm:right-5 ${/please|failed|error|could not/i.test(message) ? "border-rose-200 bg-rose-50/95 text-rose-800" : "border-emerald-200 bg-emerald-50/95 text-emerald-800"}`}
          role="status"
        >
          {/please|failed|error|could not/i.test(message) ? <AlertCircle className="mt-0.5 size-4 shrink-0" /> : <Check className="mt-0.5 size-4 shrink-0" />}
          <span className="min-w-0 flex-1">{message}</span>
          <button aria-label="Dismiss notification" className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-black/5" onClick={() => setMessage("")} type="button"><X className="size-3.5" /></button>
        </div>
      ) : null}

      {linkWorkshop ? <RegistrationLinkModal workshop={linkWorkshop} onClose={() => setLinkWorkshop(null)} /> : null}
      {responseDetailTarget ? <RegistrationResponseModal entry={responseDetailTarget} onClose={() => setResponseDetailTarget(null)} onSaved={(registration) => {
        setRegistrations((current) => {
          const next = current.map((entry) => entry.id === registration.id ? registration : entry);
          writeLocalCache(REGISTRATION_STORAGE_KEY, next);
          return next;
        });
        setResponseDetailTarget(registration);
        setMessage("Registration response updated.");
      }} /> : null}
      {followUpTarget ? <FollowUpModal statusOptions={statusOptions} entry={followUpTarget} onClose={() => setFollowUpTarget(null)} onSave={updateRegistrationFollowUp} /> : null}
      {shareSelectedOpen && selectedWorkshop ? (
        <ShareSelectedResponsesModal
          entries={selectedParticipants.filter((entry) => selectedParticipantIds.includes(entry.id))}
          onClose={() => setShareSelectedOpen(false)}
          onCreated={() => {
            setShareSelectedOpen(false);
            setSelectedParticipantIds([]);
          }}
          workshop={selectedWorkshop}
        />
      ) : null}
      <ConfirmDialog
        confirmDisabled={bulkWhatsAppSending || selectedWhatsAppParticipants.length === 0}
        confirmLabel={bulkWhatsAppSending ? `Sending ${bulkWhatsAppProgress}...` : `Send to ${selectedWhatsAppParticipants.length} participants`}
        description="Send the workshop confirmation template again, including to participants who already received it. Waiting-list participants are excluded. Keep this page open until sending finishes."
        onCancel={() => { if (!bulkWhatsAppSending) setBulkWhatsAppOpen(false); }}
        onConfirm={() => void resendSelectedConfirmationWhatsApp()}
        open={bulkWhatsAppOpen}
        title="Resend confirmation WhatsApp?"
      >
        {selectedWhatsAppParticipants.length} confirmed participants will receive the confirmation message again.
      </ConfirmDialog>
      <ConfirmDialog
        confirmDisabled={bulkConfirming || selectedConfirmableParticipants.length === 0}
        confirmLabel={bulkConfirming ? "Confirming..." : `Confirm ${selectedConfirmableParticipants.length} Participants`}
        description="Selected people will be marked confirmed. Waiting-list participants will also become registrations. MFW enrollment and confirmation WhatsApp will run after confirmation."
        onCancel={() => {
          if (!bulkConfirming) setBulkConfirmOpen(false);
        }}
        onConfirm={() => void confirmSelectedRegistrations()}
        open={bulkConfirmOpen}
        title="Confirm selected participants?"
      >
        {selectedConfirmableParticipants.length} selected participant{selectedConfirmableParticipants.length === 1 ? "" : "s"} will be confirmed.
      </ConfirmDialog>
      <ConfirmDialog
        confirmLabel={bulkMfwAssigning ? "Assigning..." : `Assign ${selectedMfwAssignableParticipants.length} to MFW`}
        description="Selected confirmed participants will be queued for My Fitness World enrollment. Failed enrollments will be retried. If MFW reports that another person owns the REG ID, a new REG ID will be generated and the previous ID retained in history. Existing waiting-list inconsistencies will be repaired."
        onCancel={() => {
          if (!bulkMfwAssigning) setBulkMfwOpen(false);
        }}
        onConfirm={() => void assignSelectedParticipantsToMfw()}
        open={bulkMfwOpen}
        title="Assign selected participants to MFW?"
      >
        {selectedMfwAssignableParticipants.length} selected participant{selectedMfwAssignableParticipants.length === 1 ? "" : "s"} will be assigned to My Fitness World.
      </ConfirmDialog>
      <ConfirmDialog
        confirmLabel="Delete Workshop"
        description="This removes the workshop master and its linked registration form."
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget ? deleteRecord(deleteTarget.id) : undefined}
        open={Boolean(deleteTarget)}
        title="Delete workshop?"
      >
        {deleteTarget ? `${deleteTarget.name} · ${deleteTarget.facilitator}` : null}
      </ConfirmDialog>
      <ConfirmDialog
        confirmLabel="Delete Response"
        description="This removes this participant response from the workshop response list."
        onCancel={() => setDeleteResponseTarget(null)}
        onConfirm={() => deleteResponseTarget ? void deleteRegistrationResponse(deleteResponseTarget.id) : undefined}
        open={Boolean(deleteResponseTarget)}
        title="Delete response?"
      >
        {deleteResponseTarget ? `${deleteResponseTarget.fullName} · ${deleteResponseTarget.mobile}` : null}
      </ConfirmDialog>
      <ConfirmDialog
        confirmLabel={removingDuplicates ? "Removing..." : `Remove ${duplicateParticipantIds.length} Duplicates`}
        description="The newest registration for each matching mobile, email or name will be kept. Older duplicates will be permanently deleted."
        onCancel={() => {
          if (!removingDuplicates) setRemoveDuplicatesOpen(false);
        }}
        onConfirm={() => void removeDuplicateRegistrationResponses()}
        open={removeDuplicatesOpen}
        title="Remove duplicate registrations?"
      >
        This action affects only {selectedWorkshop?.name || "the selected workshop"} and cannot be undone.
      </ConfirmDialog>

      {quickTagWorkshop ? (
        <div
          aria-labelledby="quick-tag-modal-title"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setQuickTagWorkshop(null);
              setQuickTagValue("");
            }
          }}
          role="dialog"
        >
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl animate-in fade-in zoom-in-95 duration-200">
            <header className="flex items-center justify-between border-b border-slate-100 bg-gradient-to-r from-indigo-50/60 via-purple-50/40 to-slate-50 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="grid size-9 place-items-center rounded-xl bg-indigo-600 text-white shadow-sm shadow-indigo-200">
                  <Tag className="size-4" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900" id="quick-tag-modal-title">
                    {quickTagWorkshop.tag || (quickTagWorkshop.tags && quickTagWorkshop.tags.length > 0) ? "Edit Workshop Tag" : "Assign Workshop Tag"}
                  </h3>
                  <p className="max-w-[240px] truncate text-xs font-semibold text-slate-500">
                    {quickTagWorkshop.name}
                  </p>
                </div>
              </div>
              <button
                aria-label="Close tag modal"
                className="grid size-8 place-items-center rounded-lg border border-slate-200 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                onClick={() => {
                  setQuickTagWorkshop(null);
                  setQuickTagValue("");
                }}
                type="button"
              >
                <X className="size-4" />
              </button>
            </header>

            <form
              className="p-5"
              onSubmit={(e) => {
                e.preventDefault();
                void saveQuickTag();
              }}
            >
              <label className="block">
                <span className="text-xs font-black uppercase tracking-wider text-slate-600">
                  Tag Identifier <span className="text-rose-500">*</span>
                </span>
                <input
                  autoFocus
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-bold uppercase text-slate-900 outline-none transition placeholder:font-normal placeholder:normal-case placeholder:text-slate-400 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-100"
                  onChange={(e) => setQuickTagValue(e.target.value)}
                  placeholder="e.g. LP, BJS, HEALTH, ONLINE"
                  value={quickTagValue}
                />
              </label>

              {/* Quick Suggestion Chips */}
              <div className="mt-3">
                <p className="mb-1.5 text-[11px] font-bold text-slate-400">Common / Existing Tags:</p>
                <div className="flex flex-wrap gap-1.5">
                  {Array.from(new Set(["LP", "BJS", ...availableTags])).map((tagChip) => (
                    <button
                      className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-black transition ${
                        quickTagValue.trim().toUpperCase() === tagChip.toUpperCase()
                          ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                      }`}
                      key={tagChip}
                      onClick={() => setQuickTagValue(tagChip)}
                      type="button"
                    >
                      {tagChip}
                    </button>
                  ))}
                </div>
              </div>

              {/* Preview Info Box */}
              {quickTagValue.trim() ? (
                <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3">
                  <p className="text-[11px] font-bold text-indigo-700">Preview & Instant Link:</p>
                  <p className="mt-1 text-xs text-slate-600">
                    Assigning will link this workshop to:{" "}
                    <span className="inline-flex items-center rounded-md border border-indigo-200 bg-white px-2 py-0.5 text-xs font-black text-indigo-700 shadow-sm">
                      {quickTagValue.trim().toUpperCase()}
                    </span>
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    It will immediately show in dashboard tag counts and the dedicated <span className="font-semibold text-slate-700">/workshop-tag/{quickTagValue.trim().toUpperCase()}</span> page.
                  </p>
                </div>
              ) : null}

              <div className="mt-5 flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
                <button
                  className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 transition hover:bg-slate-50"
                  onClick={() => {
                    setQuickTagWorkshop(null);
                    setQuickTagValue("");
                  }}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-950 px-5 py-2.5 text-sm font-black text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-40"
                  disabled={!quickTagValue.trim()}
                  type="submit"
                >
                  <Check className="size-4" />
                  <span>Save & Link Tag</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </AdminPlatformShell>
  );
}

function RegistrationResponseModal({ entry, onClose, onSaved }: {
  entry: RegistrationEntry;
  onClose: () => void;
  onSaved: (registration: RegistrationEntry) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const answerFields = Object.entries(entry.answers ?? {}).filter(([label]) =>
    label !== "Registration Type" && !registrationUtmFields.some(([, trackingLabel]) => label === trackingLabel)
  );

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    const mobile = String(fields.get("mobile") ?? "").trim();
    const answers = Object.fromEntries(answerFields.flatMap(([label, value], index) => {
      const answer = String(fields.get(`answer-${index}`) ?? "");
      return answer === (value ?? "") ? [] : [[label, answer]];
    }));
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/admin/registration-response", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          registrationId: entry.id,
          fullName: fields.get("fullName"),
          mobile: mobile === entry.mobile ? undefined : mobile,
          answers
        })
      });
      const result = await response.json() as { error?: string; message?: string; registration?: RegistrationEntry };
      if (!response.ok || !result.registration) throw new Error(result.error || result.message || "Could not save the registration response.");
      onSaved(result.registration);
      setEditing(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the registration response.");
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) { if (event.key === "Escape" && !saving) onClose(); }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, saving]);

  const details: [string, string][] = [
    ["Full name", entry.fullName], ["Mobile", entry.mobile], ["Email", entry.email], ["City", entry.city],
    ...Object.entries(entry.answers ?? {})
  ];

  return (
    <div aria-modal="true" aria-labelledby="registration-response-title" className="fixed inset-0 z-50 grid place-items-end bg-slate-950/55 sm:place-items-center sm:p-4" role="dialog" onClick={saving ? undefined : onClose}>
      <section className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-xl" onClick={(event) => event.stopPropagation()}>
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 p-5">
          <div><p className="text-xs font-black uppercase tracking-wider text-emerald-700">Registration response</p><h2 className="mt-1 text-xl font-black text-slate-950" id="registration-response-title">{entry.fullName}</h2><p className="mt-1 text-sm text-slate-500">{entry.workshopTitle} · {formatSubmittedAt(entry.createdAt)}</p></div>
          <button aria-label="Close registration response" disabled={saving} className="grid size-9 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50" onClick={onClose} type="button"><X className="size-4" /></button>
        </header>
        {editing ? (
          <form className="flex min-h-0 flex-1 flex-col overflow-hidden" onSubmit={save}>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">
            <fieldset className="min-w-0 space-y-4" disabled={saving}>
              <label className="block text-sm font-bold">Full name
                <input autoFocus className="mt-1 block w-full rounded-lg border border-slate-300 p-2 font-normal" defaultValue={entry.fullName} name="fullName" required />
              </label>
              <label className="block text-sm font-bold">Mobile number
                <input className="mt-1 block w-full rounded-lg border border-slate-300 p-2 font-normal" defaultValue={entry.mobile} name="mobile" type="tel" />
                <span className="mt-1 block text-xs font-normal text-slate-500">Include the country code for international numbers.</span>
              </label>
              {answerFields.map(([label, value], index) => (
                <label className="block text-sm font-bold" key={label}>{label}
                  <textarea className="mt-1 block w-full rounded-lg border border-slate-300 p-2 font-normal" defaultValue={value} name={`answer-${index}`} rows={2} />
                </label>
              ))}
            </fieldset>
            </div>
            {error ? <p className="px-5 pb-3 text-sm text-rose-700" role="alert">{error}</p> : null}
            <footer className="flex shrink-0 justify-end gap-2 border-t border-slate-200 p-4">
              <button className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold" disabled={saving} onClick={() => { setEditing(false); setError(""); }} type="button">Cancel</button>
              <button className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50" disabled={saving} type="submit">{saving ? "Saving…" : "Save changes"}</button>
            </footer>
          </form>
        ) : (
          <>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5"><dl className="divide-y divide-slate-100">{details.map(([label, value], index) => <div className="py-3 first:pt-0" key={`${label}-${index}`}><dt className="text-xs font-bold text-slate-500">{label}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm font-semibold text-slate-900">{value == null || String(value).trim() === "" ? "Not provided" : String(value)}</dd></div>)}</dl>{!Object.keys(entry.answers ?? {}).length ? <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-500">No additional answers were saved for this registration.</p> : null}</div>
            <footer className="flex shrink-0 justify-end border-t border-slate-200 p-4">
              <button className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white" onClick={() => setEditing(true)} type="button">Edit response</button>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}

function FollowUpModal({
  statusOptions,
  entry,
  onClose,
  onSave
}: {
  statusOptions: IntroductionStatus[];
  entry: RegistrationEntry;
  onClose: () => void;
  onSave: (status: RegistrationEntry["confirmationStatus"], note: string) => Promise<void>;
}) {
  const [status, setStatus] = useState<RegistrationEntry["confirmationStatus"]>(entry.confirmationStatus ?? "pending");
  const [note, setNote] = useState(entry.confirmationNote ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setSaving(true);
    setError("");
    try {
      await onSave(status, note);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update follow-up.");
      setSaving(false);
    }
  }

  return (
    <div aria-modal="true" className="fixed inset-0 z-50 grid place-items-end bg-slate-950/55 p-0 sm:place-items-center sm:p-4" role="dialog">
      <section className="w-full max-w-xl rounded-t-2xl bg-white shadow-2xl sm:rounded-lg">
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 p-5">
          <div><p className="text-xs font-black uppercase text-emerald-700">Participant follow-up</p><h2 className="mt-1 text-xl font-black">{entry.fullName}</h2><p className="mt-1 text-sm font-bold text-slate-500">{entry.mobile}</p></div>
          <button aria-label="Close follow-up editor" className="grid size-9 place-items-center rounded-lg border border-slate-200 text-slate-500" onClick={onClose} type="button"><X className="size-4" /></button>
        </header>
        <div className="p-5">
          {error ? <p className="mb-4 rounded-lg bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">{error}</p> : null}
          <label className="block text-sm font-black text-slate-700">Confirmation
            <select className={`${inputClass} mt-2`} onChange={(event) => setStatus(event.target.value as RegistrationEntry["confirmationStatus"])} value={status}>
              {statusOptions.filter(option => option.active || option.id === status).map(option => <option key={option.id} value={option.id}>{option.label}{option.active ? "" : " (inactive)"}</option>)}
              {!statusOptions.some(option => option.id === status) ? <option value={status}>{status}</option> : null}
            </select>
          </label>
          <label className="mt-4 block text-sm font-black text-slate-700">Call note
            <textarea className={`${inputClass} mt-2 min-h-32 resize-none`} maxLength={2000} onChange={(event) => setNote(event.target.value)} placeholder="Add call outcome or follow-up details..." value={note} />
          </label>
          <button className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-black text-white disabled:opacity-60" disabled={saving} onClick={() => void save()} type="button"><Save className="size-4" />{saving ? "Saving..." : "Save follow-up"}</button>
        </div>
      </section>
    </div>
  );
}

function ShareSelectedResponsesModal({
  entries,
  onClose,
  onCreated,
  workshop
}: {
  entries: RegistrationEntry[];
  onClose: () => void;
  onCreated: () => void;
  workshop: WorkshopRecord;
}) {
  const [recipientName, setRecipientName] = useState("");
  const [recipientContact, setRecipientContact] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [createdLink, setCreatedLink] = useState("");
  const [copied, setCopied] = useState("");

  async function createLink() {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/admin/response-access", {
        body: JSON.stringify({
          accessCode,
          active: true,
          expiresAt: expiresAt ? new Date(expiresAt).toISOString() : "",
          permissions: { exportCsv: false, manageConfirmations: true, revealContact: true, viewAnswers: false },
          recipientContact,
          recipientName,
          registrationIds: entries.map((entry) => entry.id),
          workshopIds: [workshop.id]
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST"
      });
      const result = await response.json().catch(() => ({})) as { error?: string; path?: string };
      if (!response.ok || !result.path) throw new Error(result.error || "Could not create sharing link.");
      setCreatedLink(`${window.location.origin}${result.path}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create sharing link.");
    } finally {
      setSaving(false);
    }
  }

  async function copy(value: string, label: string) {
    await navigator.clipboard.writeText(value);
    setCopied(label);
  }

  return (
    <div aria-modal="true" className="fixed inset-0 z-50 grid place-items-end bg-slate-950/55 p-0 sm:place-items-center sm:p-4" role="dialog">
      <section className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white shadow-2xl sm:rounded-lg">
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 p-5">
          <div><p className="text-xs font-black uppercase text-emerald-700">Restricted response access</p><h2 className="mt-1 text-xl font-black">Share {entries.length} selected participant{entries.length === 1 ? "" : "s"}</h2><p className="mt-1 text-sm font-bold text-slate-500">{workshop.name}</p></div>
          <button aria-label="Close share dialog" className="grid size-9 place-items-center rounded-lg border border-slate-200 text-slate-500" onClick={createdLink ? onCreated : onClose} type="button"><X className="size-4" /></button>
        </header>
        <div className="p-5">
          {error ? <p className="mb-4 rounded-lg bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">{error}</p> : null}
          {createdLink ? (
            <div>
              <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm font-black text-emerald-800">Secure link created. Only the selected participants are included.</p>
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4"><p className="break-all font-mono text-xs font-bold text-slate-700">{createdLink}</p><button className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-slate-950 px-3 text-xs font-black text-white" onClick={() => void copy(createdLink, "Link copied")} type="button"><Copy className="size-4" />{copied === "Link copied" ? copied : "Copy link"}</button></div>
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-4"><p className="text-xs font-black uppercase text-amber-800">Access code</p><p className="mt-1 font-mono text-lg font-black">{accessCode}</p><button className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg border border-amber-300 bg-white px-3 text-xs font-black" onClick={() => void copy(accessCode, "Code copied")} type="button"><Copy className="size-4" />{copied === "Code copied" ? copied : "Copy code"}</button></div>
              <button className="mt-5 min-h-12 w-full rounded-lg bg-emerald-700 px-4 text-sm font-black text-white" onClick={onCreated} type="button">Done</button>
            </div>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-black text-slate-700">Recipient name<input className={`${inputClass} mt-2`} maxLength={150} onChange={(event) => setRecipientName(event.target.value)} placeholder="Person or team name" value={recipientName} /></label>
                <label className="text-sm font-black text-slate-700">Mobile or email<input className={`${inputClass} mt-2`} maxLength={200} onChange={(event) => setRecipientContact(event.target.value)} placeholder="Optional" value={recipientContact} /></label>
                <label className="text-sm font-black text-slate-700">Access code<input className={`${inputClass} mt-2`} maxLength={32} minLength={4} onChange={(event) => setAccessCode(event.target.value)} placeholder="Minimum 4 characters" value={accessCode} /></label>
                <label className="text-sm font-black text-slate-700">Expires on<input className={`${inputClass} mt-2`} min={new Date().toISOString().slice(0, 16)} onChange={(event) => setExpiresAt(event.target.value)} type="datetime-local" value={expiresAt} /></label>
              </div>
              <p className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-xs font-bold leading-5 text-slate-600">The recipient can see contact details and update confirmation status and call notes for these selected participants only.</p>
              <button className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-black text-white disabled:opacity-50" disabled={saving || !recipientName.trim() || accessCode.trim().length < 4 || entries.length === 0} onClick={() => void createLink()} type="button"><Share2 className="size-4" />{saving ? "Creating..." : "Create secure sharing link"}</button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

function workshopSlug(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function registrationSlug(workshop: WorkshopRecord) {
  return publicFormSlug("r", workshop.id);
}

function readMasterNames(key: string, defaults: string[]) {
  try {
    const records = readLocalArray<{ name?: string }>(key);
    const names = records.map((record) => record.name?.trim()).filter(Boolean) as string[];
    return names.length ? names : defaults;
  } catch {
    return defaults;
  }
}

function compressImage(file: File, maxWidth: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new window.Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        canvas.width = img.width * scale;
        canvas.height = img.height * scale;
        const context = canvas.getContext("2d");
        if (!context) {
          reject(new Error("Canvas not supported"));
          return;
        }
        context.drawImage(img, 0, 0, canvas.width, canvas.height);
        const outputType = file.type === "image/jpeg" || file.type === "image/jpg" ? "image/jpeg" : "image/png";
        resolve(outputType === "image/jpeg" ? canvas.toDataURL(outputType, IMAGE_QUALITY) : canvas.toDataURL(outputType));
      };
      img.onerror = reject;
      img.src = reader.result as string;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function buildFormPages(fields: BuilderField[], mode: BuilderFormMode) {
  if (mode === "classic") return [{ fields, title: "" }];
  if (mode === "guided") {
    let sectionTitle = "";
    return fields.flatMap((field) => {
      if (field.type === "heading") {
        sectionTitle = field.label;
        return [];
      }
      return [{ fields: [field], title: sectionTitle }];
    });
  }

  const pages: Array<{ fields: BuilderField[]; title: string }> = [];
  let current = { fields: [] as BuilderField[], title: "Your details" };
  fields.forEach((field) => {
    if (field.type === "heading") {
      if (current.fields.length) pages.push(current);
      current = { fields: [], title: field.label || `Step ${pages.length + 1}` };
      return;
    }
    current.fields.push(field);
  });
  if (current.fields.length) pages.push(current);
  return pages.length ? pages : [{ fields: [], title: "Your details" }];
}

function FormExperienceControls({
  mode,
  onModeChange,
  onThemeChange,
  theme
}: {
  mode: BuilderFormMode;
  onModeChange: (mode: BuilderFormMode) => void;
  onThemeChange: (patch: Partial<BuilderTheme>) => void;
  theme: BuilderTheme;
}) {
  const modes: Array<{ icon: typeof LayoutList; label: string; value: BuilderFormMode }> = [
    { icon: LayoutList, label: "Classic", value: "classic" },
    { icon: Route, label: "Multi-step", value: "steps" },
    { icon: Sparkles, label: "Guided", value: "guided" }
  ];

  return (
    <details className="group rounded-xl border border-slate-200 bg-slate-50/70">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-3 marker:content-none">
        <span className="flex items-center gap-2"><span className="grid size-8 place-items-center rounded-lg bg-white text-emerald-700 shadow-sm"><Palette className="size-4" /></span><span><span className="block text-sm font-black text-slate-800">Experience & Theme</span><span className="block text-[11px] font-semibold text-slate-500">{modes.find((item) => item.value === mode)?.label} · {formFonts.find((font) => font.value === theme.fontFamily)?.label || "Custom"}</span></span></span>
        <ChevronDown className="size-4 text-slate-400 transition group-open:rotate-180" />
      </summary>
      <div className="border-t border-slate-200 px-3.5 pb-3.5 pt-3">
      <div>
        <span className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-slate-400">Form experience</span>
        <div className="grid grid-cols-3 gap-2">
          {modes.map((item) => {
            const Icon = item.icon;
            return <button className={`flex min-h-[52px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-black transition ${mode === item.value ? "border-emerald-400 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`} key={item.value} onClick={() => onModeChange(item.value)} type="button"><Icon className="size-4" />{item.label}</button>;
          })}
        </div>
        {mode === "steps" ? <p className="mt-2 text-xs font-semibold text-slate-500">Section Heading fields create separate steps.</p> : null}
        {mode === "guided" ? <p className="mt-2 text-xs font-semibold text-slate-500">Customers see one question at a time with keyboard-friendly navigation.</p> : null}
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <span className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-slate-400">Theme presets</span>
          <div className="grid grid-cols-2 gap-2">
            {themePresets.map((preset) => <button className="flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-left text-xs font-bold text-slate-700 hover:border-emerald-300" key={preset.label} onClick={() => onThemeChange(preset)} type="button"><span className="size-4 shrink-0 rounded-full border border-white shadow ring-1 ring-slate-200" style={{ backgroundColor: preset.accent }} />{preset.label}</button>)}
          </div>
        </div>
        <label>
          <span className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-slate-400">Font style</span>
          <select className={inputClass} onChange={(event) => onThemeChange({ fontFamily: event.target.value })} value={theme.fontFamily}>{formFonts.map((font) => <option key={font.label} value={font.value}>{font.label}</option>)}</select>
        </label>
        <label>
          <span className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-slate-400">Accent color</span>
          <span className="flex min-h-[48px] items-center gap-3 rounded-xl border border-slate-200 bg-white px-3"><input className="size-7 cursor-pointer border-0 bg-transparent p-0" onChange={(event) => onThemeChange({ accent: event.target.value })} type="color" value={theme.accent} /><span className="text-xs font-black uppercase text-slate-600">{theme.accent}</span></span>
        </label>
        <label>
          <span className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-slate-400">Page background</span>
          <span className="flex min-h-[48px] items-center gap-3 rounded-xl border border-slate-200 bg-white px-3"><input className="size-7 cursor-pointer border-0 bg-transparent p-0" onChange={(event) => onThemeChange({ backgroundColor: event.target.value })} type="color" value={theme.backgroundColor || "#f1f5f9"} /><span className="text-xs font-black uppercase text-slate-600">{theme.backgroundColor}</span></span>
        </label>
        <label>
          <span className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-slate-400">Field corners</span>
          <select className={inputClass} onChange={(event) => onThemeChange({ fieldRadius: event.target.value as BuilderTheme["fieldRadius"] })} value={theme.fieldRadius || "rounded"}><option value="soft">Soft</option><option value="rounded">Rounded</option><option value="square">Compact</option></select>
        </label>
        <label>
          <span className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-slate-400">Logo size</span>
          <span className="flex min-h-[48px] items-center gap-3 rounded-xl border border-slate-200 bg-white px-3">
            <input
              aria-label="Logo size"
              className="h-2 flex-1 accent-emerald-600"
              max={240}
              min={72}
              onChange={(event) => onThemeChange({ logoSize: Number(event.target.value) })}
              step={4}
              type="range"
              value={theme.logoSize || defaultTheme.logoSize || 140}
            />
            <span className="w-12 text-right text-xs font-black text-slate-600">{theme.logoSize || defaultTheme.logoSize || 140}px</span>
          </span>
        </label>
        <div>
          <span className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-slate-400">Logo position</span>
          <div className="grid grid-cols-3 rounded-xl border border-slate-200 bg-white p-1">
            {(["left", "center", "right"] as const).map((value) => (
              <button
                className={`rounded-lg px-3 py-2.5 text-xs font-black capitalize ${(theme.logoAlign || defaultTheme.logoAlign) === value ? "bg-slate-950 text-white" : "text-slate-500"}`}
                key={value}
                onClick={() => onThemeChange({ logoAlign: value })}
                type="button"
              >
                {value}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="mb-2 block text-xs font-black uppercase tracking-[0.14em] text-slate-400">Content alignment</span>
          <div className="grid grid-cols-2 rounded-xl border border-slate-200 bg-white p-1"><button className={`rounded-lg px-3 py-2.5 text-xs font-black ${theme.align === "left" ? "bg-slate-950 text-white" : "text-slate-500"}`} onClick={() => onThemeChange({ align: "left" })} type="button">Left</button><button className={`rounded-lg px-3 py-2.5 text-xs font-black ${theme.align === "center" ? "bg-slate-950 text-white" : "text-slate-500"}`} onClick={() => onThemeChange({ align: "center" })} type="button">Center</button></div>
        </div>
      </div>
      </div>
    </details>
  );
}

function FormWorkflowCard({ detail, meta, onOpen, title }: { detail: string; meta: string; onOpen: () => void; title: string }) {
  return (
    <button
      className="group flex min-h-[82px] cursor-pointer flex-col items-start justify-between rounded-xl border border-emerald-100 bg-white px-3 py-2.5 text-left shadow-sm transition hover:border-emerald-300 hover:bg-emerald-50 focus:outline-none focus:ring-4 focus:ring-emerald-100"
      onClick={onOpen}
      type="button"
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="text-sm font-black text-slate-900">{title}</span>
        <ChevronDown className="-rotate-90 size-4 text-slate-400 transition group-hover:text-emerald-700" />
      </span>
      <span className="mt-2 line-clamp-1 text-xs font-bold text-slate-600">{detail}</span>
      <span className="mt-1 text-[10px] font-black uppercase tracking-[0.12em] text-slate-400">{meta}</span>
    </button>
  );
}

function FormAnalyticsSummary({ analytics, fields }: { analytics: FormAnalyticsRecord; fields: BuilderField[] }) {
  const conversion = analytics.starts ? Math.round((analytics.completions / analytics.starts) * 100) : 0;
  const topDropOff = Object.entries(analytics.dropOffByField ?? {}).sort((a, b) => b[1] - a[1])[0];
  const dropOffLabel = topDropOff ? fields.find((field) => field.id === topDropOff[0])?.label || "Unknown field" : "No drop-off yet";
  return (
    <div className="mt-5 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4">
      <div className="flex items-center gap-2"><BarChart3 className="size-4 text-indigo-700" /><p className="text-sm font-black text-slate-800">Form performance</p></div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[{ label: "Views", value: analytics.views }, { label: "Started", value: analytics.starts }, { label: "Completed", value: analytics.completions }, { label: "Conversion", value: `${conversion}%` }].map((metric) => <div className="rounded-xl border border-indigo-100 bg-white px-3 py-3" key={metric.label}><p className="text-lg font-black text-indigo-800">{metric.value}</p><p className="text-[11px] font-bold text-slate-500">{metric.label}</p></div>)}
      </div>
      <p className="mt-3 text-xs font-bold text-slate-600">Top drop-off: <span className="text-slate-950">{dropOffLabel}{topDropOff ? ` (${topDropOff[1]})` : ""}</span></p>
    </div>
  );
}

function WorkshopFormLivePreview({
  description,
  fields,
  highlights,
  logoUrl,
  mode,
  paid,
  submitButtonText,
  tagline,
  theme,
  title
}: {
  description: string;
  fields: BuilderField[];
  highlights: string[];
  logoUrl: string;
  mode: BuilderFormMode;
  paid: boolean;
  submitButtonText: string;
  tagline: string;
  theme: BuilderTheme;
  title: string;
}) {
  const [device, setDevice] = useState<"desktop" | "mobile">("mobile");
  const [previewPage, setPreviewPage] = useState(0);
  const visibleHighlights = highlights.map((item) => item.trim()).filter(Boolean);
  const displayLogoUrl = logoUrl || BRAND_LOGO_SRC;
  const pages = useMemo(() => buildFormPages(fields, mode), [fields, mode]);
  const activePage = pages[Math.min(previewPage, Math.max(0, pages.length - 1))] ?? { fields, title: "" };
  const accent = theme.accent || defaultTheme.accent;
  const radiusClass = theme.fieldRadius === "square" ? "rounded-md" : theme.fieldRadius === "soft" ? "rounded-lg" : "rounded-xl";
  const logoAlign = theme.logoAlign || defaultTheme.logoAlign || "center";
  const logoSize = Math.min(Math.max(theme.logoSize || defaultTheme.logoSize || 140, 72), 240);
  const logoPositionClass = logoAlign === "center" ? "mx-auto" : logoAlign === "right" ? "ml-auto" : "";

  useEffect(() => {
    setPreviewPage((current) => Math.min(current, Math.max(0, pages.length - 1)));
  }, [pages.length]);

  return (
    <aside className="xl:sticky xl:top-20 xl:self-start">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-700">Live Preview</p>
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
          <button aria-label="Desktop preview" className={`grid size-8 place-items-center rounded-md ${device === "desktop" ? "bg-slate-950 text-white" : "text-slate-500"}`} onClick={() => setDevice("desktop")} type="button"><Monitor className="size-4" /></button>
          <button aria-label="Mobile preview" className={`grid size-8 place-items-center rounded-md ${device === "mobile" ? "bg-slate-950 text-white" : "text-slate-500"}`} onClick={() => setDevice("mobile")} type="button"><Smartphone className="size-4" /></button>
        </div>
      </div>
      <div className="rounded-2xl border border-slate-200 p-2.5 shadow-[0_12px_30px_-22px_rgba(15,23,42,0.5)]" style={{ backgroundColor: theme.backgroundColor || defaultTheme.backgroundColor }}>
        <div className={`mx-auto overflow-hidden border border-slate-200 shadow-sm transition-all ${device === "mobile" ? "max-w-[320px] rounded-[28px]" : "w-full rounded-2xl"}`} style={{ backgroundColor: theme.surfaceColor || "#ffffff", fontFamily: theme.fontFamily }}>
          <div className="h-2" style={{ backgroundColor: accent }} />
          <div className="max-h-[calc(100vh-10rem)] overflow-y-auto p-4">
            {displayLogoUrl ? <img alt="Coach For Life" className={`mb-3 h-auto max-w-full object-contain ${logoPositionClass}`} src={displayLogoUrl} style={{ width: logoSize }} /> : null}
            <p className="text-[10px] font-black uppercase tracking-[0.2em]" style={{ color: accent }}>CFL Workshop Registration</p>
            <h4 className="mt-2 text-2xl font-black leading-tight text-slate-950">{title || "Workshop Registration"}</h4>
            {tagline.trim() ? <p className="mt-2 text-sm font-bold text-slate-600">{tagline.trim()}</p> : null}
            {description ? <div className="rich-text-content mt-3 text-sm leading-relaxed text-slate-500" dangerouslySetInnerHTML={{ __html: sanitizeRichTextHtml(description) }} /> : null}
            <span className={`mt-4 inline-flex px-4 py-2 text-sm font-black text-white shadow-sm ${radiusClass}`} style={{ backgroundColor: accent }}>{paid ? "Paid Registration" : "Free Registration"}</span>

            {mode !== "classic" && pages.length > 1 ? (
              <div className="mt-5">
                <div className="mb-2 flex items-center justify-between text-[11px] font-black text-slate-500"><span>{mode === "guided" ? "Question" : "Step"} {previewPage + 1} of {pages.length}</span><span>{Math.round(((previewPage + 1) / pages.length) * 100)}%</span></div>
                <div className="h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full transition-all" style={{ backgroundColor: accent, width: `${((previewPage + 1) / pages.length) * 100}%` }} /></div>
              </div>
            ) : null}

            {activePage.title ? <h5 className="mt-5 text-lg font-black text-slate-900">{activePage.title}</h5> : null}
            <div className="mt-5 space-y-3">
              {activePage.fields.map((field) => <PreviewField field={field} key={field.id} radiusClass={radiusClass} />)}
            </div>

            {mode === "classic" && visibleHighlights.length ? (
              <div className="mt-5 border p-4" style={{ borderColor: `${accent}22`, backgroundColor: `${accent}0d`, borderRadius: theme.fieldRadius === "square" ? 6 : 14 }}>
                <p className="mb-3 text-sm font-black text-slate-800">What&apos;s included</p>
                <ul className="space-y-2">{visibleHighlights.map((item) => <li className="flex items-start gap-2 text-sm font-semibold text-slate-700" key={item}><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-white" style={{ backgroundColor: accent }}><Check className="size-3" /></span>{item}</li>)}</ul>
              </div>
            ) : null}

            <div className="mt-5 flex gap-2">
              {mode !== "classic" && previewPage > 0 ? <button className={`border border-slate-200 px-4 py-3 text-sm font-black text-slate-600 ${radiusClass}`} onClick={() => setPreviewPage((value) => Math.max(0, value - 1))} type="button">Back</button> : null}
              <button className={`flex flex-1 items-center justify-center px-4 py-3 text-sm font-black uppercase text-white shadow-sm ${radiusClass}`} onClick={() => setPreviewPage((value) => Math.min(pages.length - 1, value + 1))} style={{ backgroundColor: accent }} type="button">{mode !== "classic" && previewPage < pages.length - 1 ? "Continue" : (submitButtonText.trim() || (paid ? "Register & Pay" : "Confirm Registration"))}</button>
            </div>
            <p className="mt-3 text-center text-xs font-semibold text-slate-400">Progress saves automatically.</p>
          </div>
        </div>
      </div>
    </aside>
  );
}

function PreviewField({ field, radiusClass = "rounded-xl" }: { field: BuilderField; radiusClass?: string }) {
  if (field.type === "heading") {
    return <h5 className="border-t border-slate-100 pt-3 text-base font-black text-slate-900">{field.label || "Section heading"}</h5>;
  }

  const options = field.options?.filter(Boolean) ?? [];
  const isChoice = field.type === "dropdown" || field.type === "radio" || field.type === "checkbox";

  return (
    <div>
      <label className="mb-1.5 block text-sm font-black text-slate-700">
        {field.label || fieldTypeMeta[field.type].label}
        {field.required ? <span className="text-emerald-600"> *</span> : null}
      </label>
      {isChoice ? (
        <div className="space-y-2">
          {(options.length ? options : ["Option 1", "Option 2"]).map((option) => (
            <div className={`flex items-center gap-2 border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-600 ${radiusClass}`} key={option}>
              <span className={`grid size-4 shrink-0 place-items-center border border-slate-300 bg-white ${field.type === "checkbox" ? "rounded" : "rounded-full"}`} />
              {option}
            </div>
          ))}
          {field.allowOther ? (
            <input
              className={`w-full border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-400 ${radiusClass}`}
              disabled
              placeholder="Other"
            />
          ) : null}
        </div>
      ) : (
        <input
          className={`w-full border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-400 ${radiusClass}`}
          disabled
          placeholder={field.placeholder || fieldTypeMeta[field.type].label}
        />
      )}
    </div>
  );
}

function RichTextEditor({ onChange, value }: { onChange: (value: string) => void; value: string }) {
  const editorRef = useRef<HTMLDivElement>(null);
  const isEditingRef = useRef(false);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (isEditingRef.current && document.activeElement === editor) return;
    const safeValue = sanitizeRichTextHtml(value);
    if (editor.innerHTML !== safeValue) {
      editor.innerHTML = safeValue;
    }
  }, [value]);

  function syncValue() {
    onChange(sanitizeRichTextHtml(editorRef.current?.innerHTML ?? ""));
  }

  function runCommand(command: "bold" | "italic" | "underline" | "insertUnorderedList" | "insertOrderedList" | "foreColor", payload?: string) {
    editorRef.current?.focus();
    document.execCommand(command, false, payload);
    syncValue();
  }

  function pastePlainText(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain");
    document.execCommand("insertText", false, text);
    syncValue();
  }

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-100 bg-slate-50 px-2 py-2">
        <button className="grid size-9 place-items-center rounded-lg text-slate-700 hover:bg-white" onClick={() => runCommand("bold")} title="Bold" type="button">
          <Bold className="size-4" />
        </button>
        <button className="grid size-9 place-items-center rounded-lg text-slate-700 hover:bg-white" onClick={() => runCommand("italic")} title="Italic" type="button">
          <Italic className="size-4" />
        </button>
        <button className="grid size-9 place-items-center rounded-lg text-slate-700 hover:bg-white" onClick={() => runCommand("underline")} title="Underline" type="button">
          <Underline className="size-4" />
        </button>
        <button className="grid size-9 place-items-center rounded-lg text-slate-700 hover:bg-white" onClick={() => runCommand("insertUnorderedList")} title="Bullet list" type="button">
          <List className="size-4" />
        </button>
        <button className="grid size-9 place-items-center rounded-lg text-slate-700 hover:bg-white" onClick={() => runCommand("insertOrderedList")} title="Numbered list" type="button">
          <ListOrdered className="size-4" />
        </button>
        <span className="mx-1 h-6 w-px bg-slate-200" />
        <Palette className="ml-1 size-4 text-slate-400" />
        {richTextColors.map((color) => (
          <button
            aria-label={`Text color ${color}`}
            className="size-7 rounded-full border-2 border-white shadow-sm ring-1 ring-slate-200"
            key={color}
            onClick={() => runCommand("foreColor", color)}
            style={{ backgroundColor: color }}
            type="button"
          />
        ))}
      </div>
      <div
        className="rich-text-editor min-h-[72px] px-3 py-2 text-sm font-semibold leading-5 text-slate-800 outline-none focus:ring-2 focus:ring-emerald-100"
        contentEditable
        onBlur={() => {
          isEditingRef.current = false;
          syncValue();
        }}
        onFocus={() => {
          isEditingRef.current = true;
        }}
        onInput={syncValue}
        onPaste={pastePlainText}
        ref={editorRef}
        role="textbox"
        suppressContentEditableWarning
      />
      <p className="border-t border-slate-100 px-3 py-1.5 text-[10px] font-semibold text-slate-400">Enter adds a line · toolbar formats text.</p>
    </div>
  );
}

function FormLogoUploader({ onChange, value }: { onChange: (value: string) => void; value: string }) {
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleFile(file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      onChange(await compressImage(file, MAX_LOGO_WIDTH));
    } catch {
      // Keep the existing logo if the browser cannot process the selected image.
    }
  }

  return (
    <div>
      <span className="mb-2 block text-sm font-bold text-slate-600">Form Logo</span>
      <div className="flex min-h-[56px] items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2">
        {value ? (
          <img alt="Form logo preview" className="size-10 rounded-lg object-cover ring-1 ring-slate-200" src={value} />
        ) : (
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-400">
            <Image className="size-5" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black text-slate-700">{value ? "Logo selected" : "No logo selected"}</p>
          <p className="text-xs font-semibold text-slate-400">Shown at the top of the public registration form.</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50" onClick={() => inputRef.current?.click()} type="button">
            Change
          </button>
          {value ? (
            <button className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-100" onClick={() => onChange("")} type="button">
              Remove
            </button>
          ) : null}
        </div>
      </div>
      <input accept="image/*" className="hidden" onChange={(event) => handleFile(event.target.files?.[0])} ref={inputRef} type="file" />
    </div>
  );
}

function RegistrationLinkModal({ workshop, onClose }: { workshop: WorkshopRecord; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
      if (event.key !== "Tab") return;
      const elements = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]'
      ) ?? []).filter((element) => element.getClientRects().length > 0);
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, []);

  const [paid, setPaid] = useState(workshop.isPaid);
  const [fee, setFee] = useState(workshop.feesWithTax ?? "");
  const [partPayment, setPartPayment] = useState(Boolean(workshop.isPartPaymentAllow));
  const [batch, setBatch] = useState(workshop.batch ?? "Main Batch");
  const [venue, setVenue] = useState("");
  const [published, setPublished] = useState(true);
  const [publishUntil, setPublishUntil] = useState("");
  const [redirectButtonText, setRedirectButtonText] = useState("");
  const [redirectUrl, setRedirectUrl] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [utmSource, setUtmSource] = useState("");
  const [utmMedium, setUtmMedium] = useState("");
  const [utmCampaign, setUtmCampaign] = useState("");
  const [otpRequired, setOtpRequired] = useState(false);
  const [otpFallbackEnabled, setOtpFallbackEnabled] = useState(false);
  const [otpFallbackCode, setOtpFallbackCode] = useState("");
  const [otpFallbackCodeHash, setOtpFallbackCodeHash] = useState("");
  const [waitingMode, setWaitingMode] = useState(false);
  const [waitingTitle, setWaitingTitle] = useState("Waiting List Registration");
  const [waitingMessage, setWaitingMessage] = useState("Seats are currently full. Your registration will be added to the waiting list.");
  const [registrationDomains, setRegistrationDomains] = useState<string[]>([]);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "failed">("idle");
  const [linkSettingsLoaded, setLinkSettingsLoaded] = useState(false);
  const shortSlug = useMemo(() => registrationSlug(workshop), [workshop]);

  const link = useMemo(() => {
    if (typeof window === "undefined") return "";
    const query = new URLSearchParams();
    if (utmSource.trim()) query.set("utm_source", utmSource.trim());
    if (utmMedium.trim()) query.set("utm_medium", utmMedium.trim());
    if (utmCampaign.trim()) query.set("utm_campaign", utmCampaign.trim());
    return buildRegistrationUrl({ baseUrl: customBaseUrl, slug: shortSlug, query: query.toString() });
  }, [customBaseUrl, shortSlug, utmSource, utmMedium, utmCampaign]);
  const qrUrl = link ? `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=12&data=${encodeURIComponent(link)}` : "";
  const linkExpired = publishUntil ? new Date(publishUntil).getTime() <= Date.now() : false;
  const linkStatus = !published ? "Unpublished" : linkExpired ? "Expired" : "Published";
  const linkStatusClass = published && !linkExpired ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700";
  const selectedDomainOption = customBaseUrl
    ? registrationDomains.includes(normalizeBaseUrl(customBaseUrl)) ? normalizeBaseUrl(customBaseUrl) : "__custom"
    : "";

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const configs = readLocalObject<Record<string, RegistrationLinkConfig>>(REGISTRATION_LINK_CONFIG_STORAGE_KEY);
      const forms = readLocalArray<BuilderForm>(FORMS_STORAGE_KEY);
      const savedForm = forms.find((item) => item.workshopId === workshop.id || item.workshopSlug === workshopSlug(workshop.name));
      const existing = configs[shortSlug] ?? Object.values(configs).find((config) => config.id === workshop.id);
      if (existing) {
        setBatch(existing.batch || "Main Batch");
        setFee(existing.fee ? String(existing.fee) : "");
        setPaid(Boolean(existing.paid));
        setPartPayment(Boolean(existing.partPayment));
        setVenue(existing.venue === "TBA" ? "" : existing.venue || "");
        setPublished(existing.published !== false);
        setPublishUntil(existing.publishUntil || "");
        setCustomBaseUrl(existing.customBaseUrl || "");
        setRedirectUrl(existing.redirectUrl || "");
        setRedirectButtonText(existing.redirectButtonText || "");
        setUtmSource(existing.utmSource || "");
        setUtmMedium(existing.utmMedium || "");
        setUtmCampaign(existing.utmCampaign || "");
      }
      setOtpRequired(resolveRegistrationOtpRequired(existing?.otpRequired, savedForm?.otpRequired));
      setOtpFallbackEnabled(Boolean(savedForm?.otpFallbackEnabled));
      setOtpFallbackCodeHash(savedForm?.otpFallbackCodeHash || "");
      setOtpFallbackCode("");
      setWaitingMode(Boolean(savedForm?.waitingMode));
      setWaitingTitle(savedForm?.waitingTitle || "Waiting List Registration");
      setWaitingMessage(savedForm?.waitingMessage || "Seats are currently full. Your registration will be added to the waiting list.");
    } catch {
      // Use defaults if saved link settings are not readable.
    } finally {
      setLinkSettingsLoaded(true);
    }
  }, [shortSlug, workshop.id]);

  useEffect(() => {
    async function loadRegistrationDomains() {
      try {
        const response = await fetch("/api/integrations/settings", { cache: "no-store" });
        const data = await response.json();
        const domains = Array.isArray(data?.settings?.registrationDomains) ? data.settings.registrationDomains : [];
        setRegistrationDomains(domains.map((domain: string) => normalizeBaseUrl(domain)).filter(Boolean));
      } catch {
        setRegistrationDomains([]);
      }
    }
    void loadRegistrationDomains();
  }, []);

  const saveRegistrationLink = useCallback(async () => {
    if (typeof window === "undefined") return false;
    if (!linkSettingsLoaded) return false;
    try {
      setSaveStatus("saving");
      if (redirectUrl.trim()) {
        const url = new URL(redirectUrl.trim());
        if (!["https:", "http:"].includes(url.protocol)) throw new Error("Invalid redirect URL");
      }
      const forms = readLocalArray<BuilderForm>(FORMS_STORAGE_KEY);
      const existingForm = forms.find((item) => item.workshopId === workshop.id || item.workshopSlug === workshopSlug(workshop.name));
      if (otpRequired && otpFallbackEnabled && !existingForm) {
        setSaveStatus("failed");
        return false;
      }
      if (otpRequired && otpFallbackEnabled && !otpFallbackCodeHash && otpFallbackCode.length !== 6) {
        setSaveStatus("failed");
        return false;
      }
      let securedFallbackHash = otpFallbackCodeHash;
      if (otpRequired && otpFallbackEnabled && otpFallbackCode.length === 6 && existingForm) {
        const response = await fetch("/api/otp/fallback-config", {
          body: JSON.stringify({ code: otpFallbackCode, formId: existingForm.id }),
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          method: "POST"
        });
        const result = await response.json();
        if (!response.ok || !result?.hash) {
          setSaveStatus("failed");
          return false;
        }
        securedFallbackHash = result.hash;
      }
      const configs = readLocalObject<Record<string, RegistrationLinkConfig>>(REGISTRATION_LINK_CONFIG_STORAGE_KEY);
      configs[shortSlug] = {
        redirectUrl: redirectUrl.trim() || undefined,
        redirectButtonText: redirectButtonText.trim() || undefined,
        utmSource: utmSource.trim() || undefined,
        utmMedium: utmMedium.trim() || undefined,
        utmCampaign: utmCampaign.trim() || undefined,
        batch: batch.trim() || "Main Batch",
        customBaseUrl: normalizeBaseUrl(customBaseUrl) || undefined,
        facilitator: workshop.facilitator || "CFL Facilitator",
        fee: paid ? Number(fee) || 0 : 0,
        id: workshop.id,
        otpRequired,
        otpFallbackEnabled: otpRequired && otpFallbackEnabled,
        paid,
        partPayment,
        publishUntil: publishUntil || undefined,
        published,
        slug: shortSlug,
        title: workshop.name,
        venue: venue.trim() || "TBA"
      };
      const nextForms = existingForm ? [{ ...existingForm, otpRequired, otpFallbackEnabled: otpRequired && otpFallbackEnabled, otpFallbackCodeHash: otpRequired && otpFallbackEnabled ? securedFallbackHash : undefined, waitingMode, waitingTitle: waitingTitle.trim() || undefined, waitingMessage: waitingMessage.trim() || undefined, updatedAt: new Date().toISOString() }, ...forms.filter((item) => item.id !== existingForm.id)] : forms;
      const saved = await saveLiveState({ forms: nextForms, registrationLinks: configs });
      if (!saved) {
        setSaveStatus("failed");
        return false;
      }
      onClose();
      return true;
    } catch {
      setSaveStatus("failed");
      return false;
    }
  }, [redirectButtonText, redirectUrl, utmSource, utmMedium, utmCampaign, batch, customBaseUrl, fee, linkSettingsLoaded, onClose, otpFallbackCode, otpFallbackCodeHash, otpFallbackEnabled, otpRequired, paid, partPayment, publishUntil, published, shortSlug, venue, waitingMessage, waitingMode, waitingTitle, workshop]);

  async function copyLink() {
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(link);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      const textarea = document.createElement("textarea");
      textarea.value = link;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      textarea.style.top = "0";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, textarea.value.length);
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
      textarea.remove();
    }

    setCopyStatus(copied ? "copied" : "failed");
    window.setTimeout(() => setCopyStatus("idle"), 2400);
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-hidden bg-slate-950/40 p-3 sm:p-4">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="registration-link-title" className="registration-link-dialog flex max-h-[calc(100dvh-2rem)] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 p-4 sm:p-5">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-600">Edit Registration Link</p>
            <h3 id="registration-link-title" className="mt-1 break-words text-xl font-black text-slate-950">{workshop.name}</h3>
            <p className="mt-1 text-xs font-bold text-slate-500">{saveStatus === "failed" ? "Could not save. Please try again." : "Change batch, venue, payment and QR anytime."}</p>
          </div>
          <button ref={closeRef} aria-label="Close registration link settings" className="grid size-10 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50" onClick={onClose} type="button"><X className="size-4" /></button>
        </div>

        <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain p-4 sm:p-5">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-black text-slate-800">Link Publish Status</p>
                <p className="mt-1 text-xs font-semibold text-slate-500">Set an expiry time to automatically close this registration link.</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-black ${linkStatusClass}`}>{linkStatus}</span>
            </div>
            <div className="mt-4 grid items-start gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
              <button
                className={`inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 py-2.5 text-sm font-black text-white ${published ? "bg-rose-600 hover:bg-rose-700" : "bg-emerald-600 hover:bg-emerald-700"}`}
                onClick={() => setPublished((value) => !value)}
                type="button"
              >
                {published ? "Unpublish Link" : "Publish Link"}
              </button>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-600">Publish Until</span>
                <input className={inputClass} onChange={(event) => setPublishUntil(event.target.value)} type="datetime-local" value={publishUntil} />
                <span className="mt-1 block text-xs font-semibold text-slate-500">Leave blank if the link should not expire automatically.</span>
              </label>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-600">Batch</span>
              <input className={inputClass} onChange={(event) => setBatch(event.target.value)} placeholder="Main Batch" value={batch} />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-bold text-slate-600">Venue</span>
              <input className={inputClass} onChange={(event) => setVenue(event.target.value)} placeholder="Online / City / Address" value={venue} />
            </label>
          </div>

          <div className="rounded-2xl border border-slate-200 p-4">
            <div className="flex flex-wrap gap-3">
              <button
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold ${!paid ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
                aria-pressed={!paid}
                onClick={() => setPaid(false)}
                type="button"
              >
                Free Registration
              </button>
              <button
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold ${paid ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
                aria-pressed={paid}
                onClick={() => setPaid(true)}
                type="button"
              >
                Paid Registration
              </button>
            </div>

            {paid ? (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-600">Fee (INR)</span>
                  <input className={inputClass} inputMode="numeric" onChange={(event) => setFee(event.target.value)} placeholder="0" value={fee} />
                </label>
                <label className="flex min-h-[44px] items-center gap-3 self-end rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700">
                  <input checked={partPayment} className="size-5 accent-emerald-600" onChange={(event) => setPartPayment(event.target.checked)} type="checkbox" />
                  Allow part payment
                </label>
              </div>
            ) : null}
          </div>

          <label className="flex min-h-[58px] items-center justify-between gap-4 rounded-2xl border border-emerald-100 bg-emerald-50/60 px-4 py-3">
            <span>
              <span className="block text-sm font-black text-slate-800">WhatsApp OTP Required</span>
              <span className="mt-0.5 block text-xs font-semibold text-slate-500">Participants must verify their WhatsApp number before registering.</span>
            </span>
            <input checked={otpRequired} className="size-5 shrink-0 accent-emerald-600" onChange={(event) => setOtpRequired(event.target.checked)} type="checkbox" />
          </label>

          {otpRequired ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
              <label className="flex min-h-[48px] items-center justify-between gap-4">
                <span>
                  <span className="block text-sm font-black text-slate-800">Workshop Fallback OTP</span>
                  <span className="mt-0.5 block text-xs font-semibold text-slate-500">Use a private backup code when WhatsApp OTP is not delivered.</span>
                </span>
                <input checked={otpFallbackEnabled} className="size-5 shrink-0 accent-amber-600" onChange={(event) => setOtpFallbackEnabled(event.target.checked)} type="checkbox" />
              </label>
              {otpFallbackEnabled ? (
                <label className="mt-3 block">
                  <span className="mb-2 block text-sm font-bold text-slate-600">6-digit Fallback OTP</span>
                  <input
                    autoComplete="new-password"
                    className={inputClass}
                    inputMode="numeric"
                    maxLength={6}
                    onChange={(event) => setOtpFallbackCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder={otpFallbackCodeHash ? "Configured — enter a new code to replace" : "Enter 6-digit code"}
                    type="password"
                    value={otpFallbackCode}
                  />
                  <span className="mt-1 block text-xs font-semibold text-slate-500">The saved code is hidden and is valid only after an OTP request.</span>
                </label>
              ) : null}
            </div>
          ) : null}

          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
            <label className="flex min-h-[48px] items-center justify-between gap-4">
              <span>
                <span className="block text-sm font-black text-slate-800">Waiting Mode</span>
                <span className="mt-0.5 block text-xs font-semibold text-slate-500">When enabled, registrations join the waiting list.</span>
              </span>
              <input checked={waitingMode} className="size-5 shrink-0 accent-amber-600" onChange={(event) => setWaitingMode(event.target.checked)} type="checkbox" />
            </label>
            <div className="mt-3 grid gap-3">
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-600">Waiting Heading</span>
                <input className={inputClass} maxLength={80} onChange={(event) => setWaitingTitle(event.target.value)} value={waitingTitle} />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-600">Waiting Message</span>
                <textarea className={`${inputClass} resize-none`} maxLength={240} onChange={(event) => setWaitingMessage(event.target.value)} rows={3} value={waitingMessage} />
              </label>
            </div>
          </div>

          <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-4">
            <p className="text-sm font-black text-slate-800">UTM Tracking Link</p>
            <p className="mt-1 text-xs font-semibold text-slate-500">Add a source to track where registrations come from. The shareable link and QR update automatically. Leave blank for a standard link.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-600">UTM Source</span>
                <input className={inputClass} maxLength={200} onChange={(event) => setUtmSource(event.target.value)} placeholder="instagram, whatsapp" value={utmSource} />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-600">UTM Medium (optional)</span>
                <input className={inputClass} maxLength={200} onChange={(event) => setUtmMedium(event.target.value)} placeholder="social, paid, email" value={utmMedium} />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-600">UTM Campaign (optional)</span>
                <input className={inputClass} maxLength={200} onChange={(event) => setUtmCampaign(event.target.value)} placeholder="fat_loss_october" value={utmCampaign} />
              </label>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
            <div className="min-w-0">
            <div className="mb-3 grid gap-3">
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-600">Registration Domain</span>
                <select
                  className={inputClass}
                  onChange={(event) => {
                    if (event.target.value === "__custom") return;
                    setCustomBaseUrl(event.target.value);
                  }}
                  value={selectedDomainOption}
                >
                  <option value="">Current dashboard domain</option>
                  {registrationDomains.map((domain) => (
                    <option key={domain} value={domain}>{domain}</option>
                  ))}
                  {customBaseUrl && selectedDomainOption === "__custom" ? <option value="__custom">Custom domain</option> : null}
                </select>
                <span className="mt-1 block text-xs font-semibold text-slate-500">Add reusable subdomains in Settings. Leave current dashboard domain if no custom subdomain is connected.</span>
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-600">Custom Domain</span>
                <input className={inputClass} onChange={(event) => setCustomBaseUrl(event.target.value)} placeholder="https://register.cflb.in" value={customBaseUrl} />
              </label>
            </div>
            <label className="mb-4 block text-sm font-bold text-slate-600">After registration redirect URL
              <input type="url" value={redirectUrl} onChange={event => setRedirectUrl(event.target.value)} placeholder="https://chat.whatsapp.com/... or https://your-site.com/thank-you" className="mt-2 block w-full rounded-xl border p-3" />
              <span className="mt-1 block text-xs font-normal">Opens automatically after successful registration. Leave empty to use the form's WhatsApp group.</span>
            </label>
            <label className="mb-4 block text-sm font-bold text-slate-600">Redirect button text
              <input value={redirectButtonText} onChange={event => setRedirectButtonText(event.target.value)} placeholder="e.g. Join our group / આગળ વધો" className="mt-2 block w-full rounded-xl border p-3" />
            </label>
            <span className="mb-2 block text-sm font-bold text-slate-600">Shareable Link</span>
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2">
              <span className="w-full break-all px-2 text-sm font-semibold text-slate-700">{link}</span>
              <button className="inline-flex items-center gap-2 rounded-lg bg-slate-950 px-3 py-2 text-sm font-bold text-white hover:bg-slate-800" onClick={copyLink} type="button">
                <Copy className="size-4" />
                {copyStatus === "copied" ? "Copied" : "Copy"}
              </button>
              <a className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50" href={link} rel="noreferrer" target="_blank">
                <ExternalLink className="size-4" />
                Open
              </a>
            </div>
            <p className="mt-2 text-xs font-semibold text-slate-500">
              {copyStatus === "failed" ? "Copy was blocked. Select the link and copy it manually." : "Short link saved. Open the link or scan the QR code to view the registration form."}
            </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 text-center">
              <div className="mx-auto mb-3 flex items-center justify-center gap-2 text-sm font-black text-slate-700">
                <QrCode className="size-4" />
                Registration QR
              </div>
              {qrUrl ? <img alt="Registration QR code" className="mx-auto size-44 rounded-xl border border-slate-100 bg-white p-2" src={qrUrl} /> : null}
              {qrUrl ? (
                <a className="mt-3 inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-black text-slate-700 hover:bg-slate-50" download={`qr-${shortSlug}.png`} href={qrUrl}>
                  <Download className="size-3.5" />
                  Download QR
                </a>
              ) : null}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-col-reverse gap-3 border-t border-slate-100 bg-white p-4 sm:flex-row sm:items-center sm:justify-end sm:p-5">
          <button className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-black text-slate-700 hover:bg-slate-50" onClick={onClose} type="button">
            Cancel
          </button>
          <button
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-black text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
            disabled={!linkSettingsLoaded || saveStatus === "saving"}
            onClick={() => void saveRegistrationLink()}
            type="button"
          >
            <Save className="size-4" />
            {saveStatus === "saving" ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </div>
    </div>
  );
}

function FieldEditor({
  field,
  fields,
  index,
  onChange,
  onDuplicate,
  onMoveDown,
  onMoveUp,
  onRemove,
  total
}: {
  field: BuilderField;
  fields: BuilderField[];
  index: number;
  onChange: (patch: Partial<BuilderField>) => void;
  onDuplicate: () => void;
  onMoveDown: () => void;
  onMoveUp: () => void;
  onRemove: () => void;
  total: number;
}) {
  const meta = fieldTypeMeta[field.type];
  const Icon = field.type === "email" ? Mail : field.type === "mobile" ? Smartphone : field.type === "heading" ? Heading : field.type === "checkbox" ? CheckSquare : field.type === "radio" ? Circle : Type;
  const lockedRole = field.role === "name" || field.role === "mobile";
  const options = field.options?.length ? field.options : ["Option 1", "Option 2"];
  const sourceFields = fields.slice(0, index).filter((item) => item.type !== "heading");
  const visibilitySource = sourceFields.find((item) => item.id === field.visibility?.fieldId);
  const updateOption = (optionIndex: number, value: string) => {
    onChange({ options: options.map((option, currentIndex) => currentIndex === optionIndex ? value : option).filter((option) => option.trim()) });
  };
  const removeOption = (optionIndex: number) => {
    const next = options.filter((_, currentIndex) => currentIndex !== optionIndex);
    onChange({ options: next.length ? next : ["Option 1"] });
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-slate-300">
      <div className="flex items-center gap-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600">
          <Icon className="size-4" />
        </span>
        <input
          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
          onChange={(event) => onChange({ label: event.target.value })}
          placeholder="Field label"
          value={field.label}
        />
        <span className="hidden rounded-md bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-500 sm:inline">{meta.label}</span>
        <div className="hidden items-center gap-0.5 sm:flex">
          <IconButton disabled={index === 0} onClick={onMoveUp} title="Move up"><ArrowUp className="size-3.5" /></IconButton>
          <IconButton disabled={index === total - 1} onClick={onMoveDown} title="Move down"><ArrowDown className="size-3.5" /></IconButton>
          <IconButton onClick={onDuplicate} title="Duplicate"><Copy className="size-3.5" /></IconButton>
          <IconButton disabled={lockedRole} onClick={onRemove} title={lockedRole ? "Core field" : "Delete"} tone="danger"><Trash2 className="size-3.5" /></IconButton>
        </div>
      </div>

      {isHeightField(field.type, field.label) ? (
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:pl-11">
          <input
            aria-label="Height preview in feet"
            className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-500"
            disabled
            placeholder="Feet"
          />
          <input
            aria-label="Height preview in inches"
            className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-500"
            disabled
            placeholder="Inches"
          />
          <span className="col-span-2 flex min-h-[42px] items-center justify-between rounded-lg border border-emerald-100 bg-emerald-50 px-3 text-xs font-black text-emerald-700 sm:col-span-1 sm:min-w-[104px] sm:justify-center">
            <span className="sm:hidden">Centimeters</span>
            -- cm
          </span>
        </div>
      ) : field.type !== "heading" ? (
        <div className="mt-1.5 sm:pl-10">
          <input
            className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 text-sm font-semibold outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-100"
            onChange={(event) => onChange({ placeholder: event.target.value })}
            placeholder="Placeholder text"
            value={field.placeholder ?? ""}
          />
        </div>
      ) : null}

      {meta.hasOptions ? (
        <div className="mt-2 space-y-1 sm:pl-10">
          <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-400">Options</p>
          {options.map((option, optionIndex) => (
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1" key={`${field.id}-option-${optionIndex}`}>
              <span className="grid size-6 shrink-0 place-items-center rounded-md bg-white text-[10px] font-black text-slate-500">{optionIndex + 1}</span>
              <input
                className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                onChange={(event) => updateOption(optionIndex, event.target.value)}
                placeholder={`Option ${optionIndex + 1}`}
                value={option}
              />
              <button className="grid size-7 shrink-0 place-items-center rounded-md text-rose-500 hover:bg-rose-50" onClick={() => removeOption(optionIndex)} type="button">
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-dashed border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-black text-slate-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700"
              onClick={() => onChange({ options: [...options, `Option ${options.length + 1}`] })}
              type="button"
            >
              <Plus className="size-3.5" />
              Add Option
            </button>
            <label className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-black text-slate-600">
              <input checked={Boolean(field.allowOther)} className="size-4 accent-emerald-600" onChange={(event) => onChange({ allowOther: event.target.checked })} type="checkbox" />
              Add Other text option
            </label>
          </div>
        </div>
      ) : null}

      {field.type !== "heading" && field.visibility ? (
        <div className="mt-2 sm:pl-10">
            <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-black text-indigo-800"><Route className="size-3.5" />Display logic</div>
                <button aria-label="Remove display logic" className="grid size-8 place-items-center rounded-lg text-rose-500 hover:bg-rose-50" onClick={() => onChange({ visibility: undefined })} type="button"><X className="size-4" /></button>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                <select className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 outline-none" onChange={(event) => onChange({ visibility: { ...field.visibility!, fieldId: event.target.value } })} value={field.visibility.fieldId}>
                  {sourceFields.map((item) => <option key={item.id} value={item.id}>{item.label || "Untitled field"}</option>)}
                </select>
                <select className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 outline-none" onChange={(event) => onChange({ visibility: { ...field.visibility!, operator: event.target.value as NonNullable<BuilderField["visibility"]>["operator"] } })} value={field.visibility.operator}>
                  <option value="equals">Equals</option><option value="not_equals">Does not equal</option><option value="contains">Contains</option><option value="answered">Is answered</option><option value="not_answered">Is not answered</option>
                </select>
                {field.visibility.operator === "answered" || field.visibility.operator === "not_answered" ? <div className="grid place-items-center rounded-lg border border-dashed border-indigo-200 px-3 py-2 text-xs font-bold text-indigo-500">No value needed</div> : visibilitySource?.options?.length ? (
                  <select className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 outline-none" onChange={(event) => onChange({ visibility: { ...field.visibility!, value: event.target.value } })} value={field.visibility.value ?? ""}><option value="">Select value</option>{visibilitySource.options.map((option) => <option key={option} value={option}>{option}</option>)}</select>
                ) : <input className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 outline-none" onChange={(event) => onChange({ visibility: { ...field.visibility!, value: event.target.value } })} placeholder="Match value" value={field.visibility.value ?? ""} />}
              </div>
            </div>
        </div>
      ) : null}

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 sm:pl-10">
        <div className="flex flex-wrap items-center gap-3">
          {field.type !== "heading" && !field.visibility ? (
            <button className="inline-flex min-h-7 items-center gap-1 rounded-md text-[11px] font-black text-indigo-600 hover:text-indigo-800 disabled:cursor-not-allowed disabled:opacity-40" disabled={!sourceFields.length} onClick={() => sourceFields[0] && onChange({ visibility: { fieldId: sourceFields[0].id, operator: "equals", value: "" } })} type="button"><Route className="size-3" />Display logic</button>
          ) : null}
        {field.type !== "heading" ? <label className="inline-flex min-h-7 items-center gap-1.5 text-[11px] font-bold text-slate-600">
          <input checked={Boolean(field.required)} className="size-4 accent-emerald-600" disabled={lockedRole} onChange={(event) => onChange({ required: event.target.checked })} type="checkbox" />
          Required
        </label> : null}
        </div>
        <div className="flex items-center gap-0.5 sm:hidden">
          <IconButton disabled={index === 0} onClick={onMoveUp} title="Move up"><ArrowUp className="size-4" /></IconButton>
          <IconButton disabled={index === total - 1} onClick={onMoveDown} title="Move down"><ArrowDown className="size-4" /></IconButton>
          <IconButton onClick={onDuplicate} title="Duplicate"><Copy className="size-4" /></IconButton>
          <IconButton disabled={lockedRole} onClick={onRemove} title={lockedRole ? "Core field" : "Delete"} tone="danger"><Trash2 className="size-4" /></IconButton>
        </div>
      </div>
    </div>
  );
}

function WorkshopHierarchyManager({ workshop, registrations, onChange }: { workshop: WorkshopRecord; registrations: RegistrationEntry[]; onChange: (batches: WorkshopBatch[]) => Promise<void> }) {
  const legacyBatch = useMemo<WorkshopBatch>(() => {
    const now = new Date().toISOString();
    return { id: `batch-${workshop.id}-main`, name: workshop.batch || "Main Batch", facilitator: workshop.facilitator, status: "open", introductionSessions: [], createdAt: now, updatedAt: now };
  }, [workshop.batch, workshop.facilitator, workshop.id]);
  const batches = workshop.batches?.length ? workshop.batches : [legacyBatch];
  const [selectedId, setSelectedId] = useState(batches[0]?.id || "");
  const [batchDraft, setBatchDraft] = useState({ name: "", code: "", startDate: "", endDate: "", venue: "", capacity: "" });
  const [sessionDraft, setSessionDraft] = useState({ title: "Introduction Session", sessionDate: "", startTime: "", endTime: "", venue: "", capacity: "" });
  const selected = batches.find((item) => item.id === selectedId) || batches[0];
  const selectedRegistrations = selected ? registrations.filter((entry) => entry.workshopId === workshop.id && (entry.batchId ? entry.batchId === selected.id : entry.batch === selected.name)) : [];

  useEffect(() => {
    if (!batches.some((item) => item.id === selectedId)) setSelectedId(batches[0]?.id || "");
  }, [batches, selectedId]);

  async function addBatch() {
    if (!batchDraft.name.trim()) return;
    const now = new Date().toISOString();
    const next: WorkshopBatch = {
      id: `batch-${workshop.id}-${generateId()}`,
      name: batchDraft.name.trim(), code: batchDraft.code.trim() || undefined,
      startDate: batchDraft.startDate || undefined, endDate: batchDraft.endDate || undefined,
      venue: batchDraft.venue.trim() || undefined, facilitator: workshop.facilitator,
      capacity: Math.max(0, Number(batchDraft.capacity) || 0) || undefined,
      status: "draft", introductionSessions: [], createdAt: now, updatedAt: now
    };
    await onChange([...batches, next]);
    setSelectedId(next.id);
    setBatchDraft({ name: "", code: "", startDate: "", endDate: "", venue: "", capacity: "" });
  }

  async function patchBatch(patch: Partial<WorkshopBatch>) {
    if (!selected) return;
    await onChange(batches.map((item) => item.id === selected.id ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item));
  }

  async function addIntroductionSession() {
    if (!selected || !sessionDraft.title.trim() || !sessionDraft.sessionDate) return;
    const now = new Date().toISOString();
    const session: WorkshopIntroductionSession = {
      id: `intro-${selected.id}-${generateId()}`, title: sessionDraft.title.trim(), sessionDate: sessionDraft.sessionDate,
      startTime: sessionDraft.startTime || undefined, endTime: sessionDraft.endTime || undefined,
      venue: sessionDraft.venue.trim() || selected.venue, facilitator: selected.facilitator || workshop.facilitator,
      capacity: Math.max(0, Number(sessionDraft.capacity) || 0) || selected.capacity,
      status: "draft", createdAt: now, updatedAt: now
    };
    await patchBatch({ introductionSessions: [...selected.introductionSessions, session] });
    setSessionDraft({ title: "Introduction Session", sessionDate: "", startTime: "", endTime: "", venue: "", capacity: "" });
  }

  function registrationUrl(session?: WorkshopIntroductionSession) {
    const slug = workshopSlug(workshop.name) || workshop.id;
    const params = new URLSearchParams({ wid: workshop.id, batch: selected?.name || "Main Batch", batchId: selected?.id || "" });
    if (session) params.set("introSessionId", session.id);
    return `/register/${slug}?${params.toString()}`;
  }

  return <section className="mt-7 rounded-3xl border border-violet-200 bg-violet-50/40 p-4 md:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-[0.18em] text-violet-700">Batch Workspace</p><h3 className="mt-1 text-xl font-black text-slate-950">{workshop.name} batches and introduction sessions</h3><p className="mt-1 text-sm font-semibold text-slate-500">Participants, attendance and CRM activity stay linked to the selected batch and intro session.</p></div><span className="rounded-full bg-white px-3 py-1 text-xs font-black text-violet-700">{batches.length} batches</span></div>
    <div className="mt-5 grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)]">
      <div className="space-y-2">{batches.map((item) => { const count = registrations.filter((entry) => entry.workshopId === workshop.id && (entry.batchId ? entry.batchId === item.id : entry.batch === item.name)).length; return <button className={`w-full rounded-xl border p-3 text-left ${selected?.id === item.id ? "border-violet-500 bg-violet-600 text-white" : "border-slate-200 bg-white text-slate-700"}`} key={item.id} onClick={() => setSelectedId(item.id)} type="button"><span className="block font-black">{item.name}</span><span className={`mt-1 block text-xs font-bold ${selected?.id === item.id ? "text-violet-100" : "text-slate-500"}`}>{count} participants · {item.introductionSessions.length} intro sessions</span></button>; })}
        <div className="rounded-xl border border-dashed border-violet-300 bg-white p-3"><p className="text-sm font-black text-slate-800">Create another batch</p><div className="mt-3 space-y-2"><input className={inputClass} onChange={(e) => setBatchDraft({ ...batchDraft, name: e.target.value })} placeholder="Batch name" value={batchDraft.name} /><input className={inputClass} onChange={(e) => setBatchDraft({ ...batchDraft, code: e.target.value })} placeholder="Batch code" value={batchDraft.code} /><div className="grid grid-cols-2 gap-2"><input className={inputClass} onChange={(e) => setBatchDraft({ ...batchDraft, startDate: e.target.value })} type="date" value={batchDraft.startDate} /><input className={inputClass} onChange={(e) => setBatchDraft({ ...batchDraft, endDate: e.target.value })} type="date" value={batchDraft.endDate} /></div><input className={inputClass} onChange={(e) => setBatchDraft({ ...batchDraft, venue: e.target.value })} placeholder="Venue / city" value={batchDraft.venue} /><input className={inputClass} inputMode="numeric" onChange={(e) => setBatchDraft({ ...batchDraft, capacity: e.target.value })} placeholder="Capacity" value={batchDraft.capacity} /><button className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 px-3 py-3 text-sm font-black text-white disabled:opacity-50" disabled={!batchDraft.name.trim()} onClick={() => void addBatch()} type="button"><Plus className="size-4" />Add batch</button></div></div>
      </div>
      {selected ? <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h4 className="text-lg font-black text-slate-950">{selected.name}</h4><p className="text-xs font-bold text-slate-500">{selectedRegistrations.length} batch participants · stable ID {selected.id}</p></div><select className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-black" onChange={(e) => void patchBatch({ status: e.target.value as WorkshopBatch["status"] })} value={selected.status}><option value="draft">Draft</option><option value="open">Open</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><SmallData label="Start" value={selected.startDate || "Not set"} /><SmallData label="End" value={selected.endDate || "Not set"} /><SmallData label="Venue" value={selected.venue || "Not set"} /><SmallData label="Capacity" value={selected.capacity || "Unlimited"} /></div>
        <div className="mt-5 flex items-center justify-between"><div><p className="font-black text-slate-900">Introduction sessions</p><p className="text-xs font-semibold text-slate-500">Each session gets its own registration source and participant trail.</p></div><a className="text-xs font-black text-violet-700" href={registrationUrl()}>Open batch registration</a></div>
        <div className="mt-3 space-y-2">{selected.introductionSessions.map((session) => <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-center" key={session.id}><span className="grid size-10 shrink-0 place-items-center rounded-lg bg-white text-violet-700"><CalendarDays className="size-4" /></span><div className="min-w-0 flex-1"><p className="font-black text-slate-900">{session.title}</p><p className="text-xs font-semibold text-slate-500">{session.sessionDate} {session.startTime ? `· ${session.startTime}` : ""} · {session.venue || selected.venue || "Venue not set"}</p></div><a className="rounded-lg border border-violet-200 bg-white px-3 py-2 text-xs font-black text-violet-700" href={registrationUrl(session)}>Registration link</a></div>)}{!selected.introductionSessions.length ? <p className="rounded-xl border border-dashed border-slate-300 p-5 text-center text-sm font-bold text-slate-500">No introduction sessions in this batch yet.</p> : null}</div>
        <div className="mt-4 rounded-xl border border-violet-100 bg-violet-50/50 p-3"><p className="text-sm font-black text-slate-800">Add introduction session</p><div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3"><input className={inputClass} onChange={(e) => setSessionDraft({ ...sessionDraft, title: e.target.value })} placeholder="Session title" value={sessionDraft.title} /><input className={inputClass} onChange={(e) => setSessionDraft({ ...sessionDraft, sessionDate: e.target.value })} type="date" value={sessionDraft.sessionDate} /><input className={inputClass} onChange={(e) => setSessionDraft({ ...sessionDraft, venue: e.target.value })} placeholder="Venue / Zoom" value={sessionDraft.venue} /><input className={inputClass} onChange={(e) => setSessionDraft({ ...sessionDraft, startTime: e.target.value })} type="time" value={sessionDraft.startTime} /><input className={inputClass} onChange={(e) => setSessionDraft({ ...sessionDraft, endTime: e.target.value })} type="time" value={sessionDraft.endTime} /><button className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 py-3 text-sm font-black text-white disabled:opacity-50" disabled={!sessionDraft.title.trim() || !sessionDraft.sessionDate} onClick={() => void addIntroductionSession()} type="button"><Plus className="size-4" />Add intro session</button></div></div>
      </div> : null}
    </div>
  </section>;
}

function SmallData({ label, value }: { label: string; value: ReactNode }) { return <div className="rounded-xl bg-slate-50 px-3 py-2.5"><p className="text-[10px] font-black uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 text-sm font-black text-slate-700">{value}</p></div>; }

function IconButton({ children, disabled, onClick, title, tone }: { children: ReactNode; disabled?: boolean; onClick: () => void; title: string; tone?: "danger" }) {
  return (
    <button
      className={`grid size-9 place-items-center rounded-lg transition disabled:cursor-not-allowed disabled:opacity-30 ${tone === "danger" ? "text-rose-600 hover:bg-rose-50" : "text-slate-500 hover:bg-slate-100"}`}
      disabled={disabled}
      onClick={onClick}
      title={title}
      type="button"
    >
      {children}
    </button>
  );
}

const workshopListButton = "inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-950";
const workshopRowButton = "grid size-10 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white";

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-[68px] rounded-lg border border-indigo-100 bg-indigo-50 px-2.5 py-1.5 text-center">
      <p className="text-base font-black leading-none text-indigo-700">{value}</p>
      <p className="mt-1 text-[10px] font-bold text-slate-500">{label}</p>
    </div>
  );
}

function formatSubmittedAt(value?: string) {
  if (!value) return "-";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true
  });
}

function submittedAtTimestamp(value?: string) {
  const timestamp = Date.parse(value ?? "");
  return Number.isNaN(timestamp) ? Number.MIN_SAFE_INTEGER : timestamp;
}

function normalizeReferenceKey(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function isReferenceNameField(label = "", placeholder = "") {
  const normalized = normalizeReferenceKey(`${label} ${placeholder}`);
  return (
    (normalized.includes("reference") || normalized.includes("refrance") || normalized.includes("referrer") || normalized.includes("referred")) &&
    (normalized.includes("name") || normalized.includes("fullname") || normalized.includes("by"))
  );
}

function referenceNameForRegistration(entry: RegistrationEntry, referenceAnswerKeys: string[] = []) {
  const answers = entry.answers ?? {};
  const normalizedReferenceKeys = new Set(referenceAnswerKeys.map(normalizeReferenceKey));

  for (const [key, value] of Object.entries(answers)) {
    const text = String(value ?? "").trim();
    if (!text) continue;
    if (normalizedReferenceKeys.has(normalizeReferenceKey(key))) return text;
  }

  if (entry.referrerName?.trim()) return entry.referrerName.trim();

  const preferredKeys = new Set([
    "referencename",
    "refrancename",
    "referrencename",
    "referrername",
    "referredby",
    "referenceby",
    "refranceby",
    "referredname",
    "sourcename"
  ]);

  for (const [key, value] of Object.entries(answers)) {
    const normalizedKey = normalizeReferenceKey(key);
    const text = String(value ?? "").trim();
    if (!text) continue;
    if (preferredKeys.has(normalizedKey)) return text;
    if ((normalizedKey.includes("reference") || normalizedKey.includes("refrance") || normalizedKey.includes("referrer")) && normalizedKey.includes("name")) return text;
  }

  return "";
}

function hasHealthPartnerReference(entry: RegistrationEntry, referenceAnswerKeys: string[] = []) {
  if (referenceNameForRegistration(entry, referenceAnswerKeys)) return true;

  return Object.entries(entry.answers ?? {}).some(([key, value]) => {
    if (!String(value ?? "").trim()) return false;
    const normalizedKey = key.toLowerCase();
    return (
      normalizedKey.includes("healthy forever") && (normalizedKey.includes("about") || normalizedKey.includes("through"))
    ) || normalizedKey.includes("माध्यम");
  });
}

function WhatsAppVerificationBadge({ status }: { status?: RegistrationEntry["whatsappVerificationStatus"] }) {
  if (status === "verified") {
    return <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-700">Verified</span>;
  }
  if (status === "not_verified") {
    return <span className="rounded-full bg-rose-50 px-3 py-1 text-xs font-black text-rose-700">Not Verified</span>;
  }
  return <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-500">Not Required</span>;
}

function medicalFormTokenFromInput(value: string) {
  try { return new URL(value.trim()).searchParams.get("token") || value.trim(); }
  catch { return value.trim(); }
}

function MfwSyncBadge({ entry }: { entry: RegistrationEntry }) {
  if (entry.mfwSyncStatus === "synced") {
    return <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-700" title={entry.mfwWorkshopEventId}>Enrolled</span>;
  }
  if (entry.mfwSyncStatus === "failed") {
    return (
      <div className="min-w-40 max-w-64 space-y-1">
        <span className="inline-block rounded-full bg-rose-50 px-3 py-1 text-xs font-black text-rose-700">Failed</span>
        <p className="break-words text-xs text-rose-700">{entry.mfwSyncError || "MFW did not complete enrollment."}</p>
        <p className="text-xs text-slate-500">Select this participant, then use Assign to MFW to retry.</p>
      </div>
    );
  }
  if (entry.mfwSyncStatus === "pending") {
    return <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-black text-indigo-700">Assigning...</span>;
  }
  if (entry.confirmationStatus === "confirmed") {
    return <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-500">Not enabled</span>;
  }
  return <span className="text-xs font-bold text-slate-400">After confirmation</span>;
}

function RegistrationConfirmationBadge({ status = "pending", statusOptions }: { status?: RegistrationEntry["confirmationStatus"]; statusOptions: IntroductionStatus[] }) {
  const labels: Record<string, string> = {
    callback: "Call back",
    cancelled: "Cancelled",
    carried_forward: "Carried forward",
    confirmed: "Confirmed",
    no_answer: "No answer",
    not_confirmed: "Not confirmed",
    pending: "Pending",
    repeater: "Repeater"
  };
  const tone = statusOptions.some(option => option.id === status && option.isConfirmed)
    ? "bg-emerald-50 text-emerald-700"
    : status === "not_confirmed" || status === "cancelled"
      ? "bg-rose-50 text-rose-700"
      : status === "repeater"
        ? "bg-indigo-50 text-indigo-700"
        : status === "carried_forward"
          ? "bg-sky-50 text-sky-700"
          : "bg-amber-50 text-amber-700";
  return <span className={`rounded-full px-2.5 py-1 text-xs font-black ${tone}`}>{statusOptions.find(option => option.id === status)?.label || labels[status] || status}</span>;
}

function RegistrationSourceBadge({ source }: { source?: RegistrationEntry["source"] }) {
  if (source === "WhatsApp") {
    return <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-700">WhatsApp</span>;
  }
  if (source === "landing_page") {
    return <span className="rounded-full bg-sky-50 px-3 py-1 text-xs font-black text-sky-700">Landing Page</span>;
  }
  if (source === "manual") {
    return <span className="rounded-full bg-violet-50 px-3 py-1 text-xs font-black text-violet-700">Manual</span>;
  }
  return <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-600">Registration Link</span>;
}

function SelectBox({ label, onChange, options, value }: { label: string; onChange: (value: string) => void; options: string[]; value: string }) {
  return (
    <label>
      <span className="mb-2 block text-sm font-bold text-slate-600">{label}</span>
      <span className="relative block">
        <select className={`${inputClass} appearance-none pr-10`} onChange={(event) => onChange(event.target.value)} value={value}>
          <option value="">Select {label}</option>
          {options.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
      </span>
    </label>
  );
}

function SalesPeoplePicker({ people, value, onChange }: { people: { id: string; name: string; isActive?: boolean; acceptingLeads?: boolean }[]; value: string[]; onChange: (ids: string[]) => void }) {
  return <span className="block rounded-lg border border-slate-200 bg-white p-3">
    <span className="mb-2 block text-xs font-semibold text-slate-500">Select salespeople · {value.length} selected</span>
    <span className="flex max-h-40 flex-col gap-2 overflow-y-auto">
      {people.filter((person) => person.isActive !== false || value.includes(person.id)).map((person) => <span className="flex items-center gap-2 text-sm font-semibold" key={person.id}><input type="checkbox" aria-label={person.name} checked={value.includes(person.id)} onChange={(event) => onChange(event.target.checked ? [...value, person.id] : value.filter((id) => id !== person.id))} /><span>{person.name}{person.acceptingLeads === false ? " · Not accepting leads" : ""}</span></span>)}
      {value.filter((id) => !people.some((person) => person.id === id)).map((id) => <span className="flex items-center gap-2 text-sm" key={id}><input type="checkbox" aria-label="Saved salesperson unavailable" checked onChange={() => onChange(value.filter((item) => item !== id))} />Saved salesperson unavailable</span>)}
      {!people.length && !value.length ? <span className="text-sm text-slate-500">No salespeople available</span> : null}
    </span>
  </span>;
}


function PaymentAmounts({ total, received, pending }: ReturnType<typeof paymentBalance>) {
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700">
      {([["Total Amount", total], ["Received Amount", received], ["Pending Amount", pending]] as const).map(([label, amount]) => (
        <div key={label}>
          <dt className="font-semibold">{label}</dt>
          <dd className="font-black">{(amount / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" })}</dd>
        </div>
      ))}
    </dl>
  );
}

function NewEntryPayment({ fee, disabled }: { fee: number; disabled: boolean }) {
  const [amount, setAmount] = useState("");
  const paise = amountInPaise(amount) ?? 0;
  const received = paise <= fee ? paise : 0;

  return (
    <fieldset className="mt-3 flex flex-wrap items-end gap-3 rounded-lg border border-emerald-200 bg-white p-3" disabled={disabled}>
      <PaymentAmounts total={fee} received={received} pending={fee - received} />
      <label className="text-xs font-bold">
        Add Payment
        <input className={`${inputClass} mt-1 block`} inputMode="decimal" max={fee / 100} min="0" name="initialPayment" onChange={(event) => setAmount(event.target.value)} placeholder="₹0.00" step="0.01" type="number" value={amount} />
      </label>
    </fieldset>
  );
}

function ExistingEntryPayment({ entry, onClose, onUpdate, workshopId, workshopFee }: {
  entry: RegistrationEntry;
  onClose: () => void;
  onUpdate: (entry: RegistrationEntry) => void;
  workshopId: string;
  workshopFee?: string;
}) {
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const paymentId = useRef<string | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    paymentId.current ??= crypto.randomUUID();
    try {
      const response = await fetch("/api/admin/registration-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ registrationId: entry.id, workshopId, paymentId: paymentId.current, amount })
      });
      const result = await response.json();
      if (result.registration) onUpdate(result.registration);
      if (!response.ok) throw new Error(result.error || "Could not save the payment. Please try again.");
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the payment. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="min-w-40 space-y-2" onSubmit={save}>
      <label className="block text-xs font-bold">
        Add Payment
        <input
          autoFocus
          className={`${inputClass} mt-1`}
          disabled={saving}
          inputMode="decimal"
          max={paymentBalance(entry, workshopFee).pending / 100}
          min="0.01"
          onChange={(event) => { setAmount(event.target.value); paymentId.current = null; }}
          placeholder="₹0.00"
          required
          step="0.01"
          type="number"
          value={amount}
        />
      </label>
      {error ? <p className="text-xs font-semibold text-rose-700" role="alert">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button className="rounded-lg bg-emerald-600 px-2 py-1 text-xs font-bold text-white disabled:opacity-50" disabled={saving} type="submit">{saving ? "Saving…" : "Save payment"}</button>
        <button className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold" disabled={saving} onClick={onClose} type="button">Cancel</button>
      </div>
    </form>
  );
}
