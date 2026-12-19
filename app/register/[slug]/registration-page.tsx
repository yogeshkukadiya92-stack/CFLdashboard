"use client";
import { useMedicalRegistration } from "@/components/medical-registration";
import { BirthdateInput } from "@/components/birthdate-input";
import { ageFromBirthdate, isBirthdateField, validBirthdate } from "@/lib/birthdate";

import { LocationSearchSelect } from "@/components/location-search-select";
import { HeightInput, isHeightField } from "@/components/height-input";
import { isAgeField, normalizeCoreFieldRequirements } from "@/lib/builder-field-normalization";
import { workshops as seedWorkshops } from "@/lib/data";
import { getVisibleBuilderFields } from "@/lib/builder-field-visibility";
import { registrationUtmFields, registrationUtmValue } from "@/lib/registration-utm";
import { type LiveState, hydratePublicRegistrationState, readLocalArray, readLocalObject, savePublicRegistration, writeLiveStateToLocalStorage } from "@/lib/live-state";
import { sanitizeRichTextHtml } from "@/lib/rich-text";
import { COUNTRY_OPTIONS, PHONE_COUNTRIES, countryCode, ensureLocationFields, locationRoles, statesForCountry } from "@/lib/location-options";
import { cachedCities, loadCities } from "@/lib/location-cities";
import { internationalPhone, registrationPhoneKey, phoneCallingCode } from "@/lib/phone-number";
import { resolveRegistrationOtpRequired } from "@/lib/registration-otp";
import { configuredPartPayment } from "@/lib/registration-part-payment";
import { resolveRegistrationGroupUrl } from "@/lib/registration-group";
import type { BuilderField, BuilderForm, BuilderFormMode, BuilderTheme, FormAnalyticsRecord, PaymentTier, RegistrationEntry } from "@/lib/types";
import { decodeJsonParam, formatCurrency } from "@/lib/utils";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import type { CSSProperties } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";

const REGISTRATION_STORAGE_KEY = "cfl_registrations_v1";
const WORKSHOP_MASTER_STORAGE_KEY = "cfl_workshop_master_records_v1";
const FORMS_STORAGE_KEY = "cfl_forms_v1";
const REGISTRATION_LINK_CONFIG_STORAGE_KEY = "cfl_registration_link_configs_v1";
const CLIENTS_STORAGE_KEY = "cfl_clients_v1";
const FORM_ANALYTICS_STORAGE_KEY = "cfl_form_analytics_v1";
const BRAND_LOGO_SRC = "/brand/coach-for-life-logo-horizontal.png";
const PHONE_COUNTRY_OPTIONS = PHONE_COUNTRIES.map(country => ({
  code: country.isoCode, callingCode: phoneCallingCode(country.isoCode)
})).filter(country => country.callingCode);

type WorkshopMasterRecord = { archived?: boolean; batch?: string; id: string; name: string; facilitator?: string; isPaid?: boolean; minimumPartPayment?: string | number };
type ClientRecord = { city?: string; email?: string; id: number | string; mobile?: string; name?: string };
type RazorpaySuccess = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayCheckout = { open: () => void; on: (event: string, handler: (response: { error?: { description?: string } }) => void) => void };

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckout;
  }
}
type RegistrationLinkConfig = {
  redirectUrl?: string;
  redirectButtonText?: string;
  batch?: string;
  facilitator?: string;
  fee?: number;
  id?: string;
  otpRequired?: boolean;
  otpFallbackEnabled?: boolean;
  otpFallbackCodeHash?: string;
  paid?: boolean;
  partPayment?: boolean;
  publishUntil?: string;
  published?: boolean;
  slug?: string;
  title?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  venue?: string;
};

type FormModel = {
  formId: string;
  id: string;
  slug: string;
  title: string;
  tagline?: string;
  description: string;
  mode: BuilderFormMode;
  facilitator: string;
  venue: string;
  batch: string;
  paid: boolean;
  fee: number;
  partPayment: boolean;
  minimumPartPayment?: number;
  otpRequired?: boolean;
  otpFallbackEnabled?: boolean;
  otpFallbackCodeHash?: string;
  tiers?: PaymentTier[];
  highlights?: string[];
  redirectUrl?: string;
  redirectButtonText?: string;
  whatsappGroupUrl?: string;
  submitButtonText?: string;
  registrationCapacity?: number;
  waitingMode?: boolean;
  waitingTitle?: string;
  waitingMessage?: string;
  allowDuplicate?: boolean;
  responseLimit?: number;
  closedMessage?: string;
  requireAttendanceForConfirmation?: boolean;
  requiredAttendanceSessionId?: string;
  allowReferralConfirmation?: boolean;
  eligibilityWaitingMessage?: string;
  theme: BuilderTheme;
  fields: BuilderField[];
};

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

function simpleFields(): BuilderField[] {
  return ensureLocationFields([
    { id: "name", type: "short_text", label: "Full Name", placeholder: "Your full name", required: true, role: "name" },
    { id: "mobile", type: "mobile", label: "Mobile Number", placeholder: "Mobile number", required: true, role: "mobile" },
    { id: "email", type: "email", label: "Email", placeholder: "you@example.com", required: false, role: "email" },
    { id: "country", type: "dropdown", label: "Country", required: true, options: [...COUNTRY_OPTIONS], role: "country" },
    { id: "city", type: "dropdown", label: "City", required: false, allowOther: true, role: "city" }
  ], locationRoles);
}

function slugify(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function isDarkColor(value: string | undefined) {
  const hex = value?.trim().replace("#", "");
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return false;
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  return (red * 299 + green * 587 + blue * 114) / 1000 < 150;
}

function buildPublicPages(fields: BuilderField[], mode: BuilderFormMode) {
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

function hasValidAnswer(field: BuilderField, answers: Record<string, string>, phoneCountry = "IN") {
  if (field.type === "heading" || field.type === "divider") return true;
  const value = (answers[field.id] ?? "").trim();
  if (!value) return !field.required;
  if (isBirthdateField(field)) return validBirthdate(value);
  if (field.role === "mobile") {
    return Boolean(internationalPhone(value, phoneCountry));
  }
  if (field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return false;
  if (field.minLength && value.length < field.minLength) return false;
  if (field.maxLength && value.length > field.maxLength) return false;
  if ((field.type === "number" || field.type === "rating") && field.min !== undefined && Number(value) < field.min) return false;
  if ((field.type === "number" || field.type === "rating") && field.max !== undefined && Number(value) > field.max) return false;
  return true;
}

function normalizeReferenceKey(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function isReferenceNameField(field: BuilderField) {
  const normalized = normalizeReferenceKey(`${field.label} ${field.placeholder ?? ""}`);
  return (
    (normalized.includes("reference") || normalized.includes("refrance") || normalized.includes("referrer") || normalized.includes("referred")) &&
    (normalized.includes("name") || normalized.includes("fullname") || normalized.includes("by"))
  );
}

async function loadRazorpayCheckout() {
  if (window.Razorpay) return;
  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Could not load Razorpay checkout.")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load Razorpay checkout."));
    document.head.appendChild(script);
  });
  if (!window.Razorpay) throw new Error("Razorpay checkout is unavailable.");
}

function modelFromBuilderForm(form: BuilderForm, overrides?: Partial<Pick<FormModel, "batch" | "facilitator" | "fee" | "paid" | "partPayment" | "venue">>): FormModel {
  return {
    formId: form.id,
    id: form.workshopId || form.id,
    slug: form.workshopSlug || slugify(form.workshopName) || form.id,
    title: form.title || form.workshopName || "Workshop Registration",
    tagline: form.tagline || "",
    description: form.description || "",
    mode: form.mode ?? "classic",
    facilitator: overrides?.facilitator || "",
    venue: overrides?.venue || "",
    batch: overrides?.batch || form.batch || "Main Batch",
    paid: overrides?.paid ?? Boolean(form.paid),
    fee: overrides?.fee ?? form.fee ?? 0,
    partPayment: overrides?.partPayment ?? Boolean(form.partPayment),
    otpRequired: Boolean(form.otpRequired),
    otpFallbackEnabled: Boolean(form.otpFallbackEnabled),
    otpFallbackCodeHash: form.otpFallbackCodeHash,
    tiers: form.tiers && form.tiers.length > 0 ? form.tiers : undefined,
    highlights: form.highlights && form.highlights.length > 0 ? form.highlights : undefined,
    whatsappGroupUrl: form.whatsappGroupUrl,
    submitButtonText: form.submitButtonText,
    registrationCapacity: form.registrationCapacity,
    waitingMode: Boolean(form.waitingMode),
    waitingTitle: form.waitingTitle,
    waitingMessage: form.waitingMessage,
    allowDuplicate: Boolean(form.allowDuplicate),
    responseLimit: form.responseLimit,
    closedMessage: form.closedMessage,
    requireAttendanceForConfirmation: Boolean(form.requireAttendanceForConfirmation),
    requiredAttendanceSessionId: form.requiredAttendanceSessionId,
    allowReferralConfirmation: Boolean(form.allowReferralConfirmation),
    eligibilityWaitingMessage: form.eligibilityWaitingMessage,
    theme: { ...defaultTheme, ...form.theme },
    fields: form.fields?.length ? ensureLocationFields(normalizeCoreFieldRequirements(form.fields)) : simpleFields()
  };
}

type ResolutionParams = {
  slug: string;
  batchParam: string | null;
  facilitatorParam: string | null;
  feeParam: number;
  formParam: string | null;
  paidEnabled: boolean;
  partEnabled: boolean;
  titleParam: string | null;
  venueParam: string | null;
  widParam: string | null;
};

function resolveRegistrationForm(state: LiveState | null, { batchParam, facilitatorParam, feeParam, formParam, paidEnabled, partEnabled, slug, titleParam, venueParam, widParam }: ResolutionParams) {
  const readFormArray = <T,>(key: string): T[] => {
    const value = key === FORMS_STORAGE_KEY ? state?.forms : key === WORKSHOP_MASTER_STORAGE_KEY ? state?.workshops : undefined;
    return Array.isArray(value) ? value as T[] : (typeof window === "undefined" ? [] : readLocalArray<T>(key));
  };
  const readFormObject = <T extends Record<string, unknown>,>(key: string): T =>
    state?.registrationLinks ? state.registrationLinks as T : (typeof window === "undefined" ? {} as T : readLocalObject<T>(key));
  const linkConfig = readFormObject<Record<string, RegistrationLinkConfig>>(REGISTRATION_LINK_CONFIG_STORAGE_KEY)[slug];

  let resolved: FormModel | null = null;
  let linkBlocked = false;

  if (formParam) {
    const decoded = decodeJsonParam<BuilderForm>(formParam);
    if (decoded && Array.isArray(decoded.fields)) {
      resolved = modelFromBuilderForm(decoded, {
        venue: venueParam || "",
        paid: Boolean(decoded.paid) && ((decoded.fee || 0) > 0 || Boolean(decoded.tiers && decoded.tiers.length > 0))
      });
    }
  }

  if (!resolved && titleParam) {
    resolved = {
      formId: `form-${widParam || slug}-main`,
      id: widParam || slug,
      slug,
      title: titleParam,
      description: "",
      mode: "classic",
      facilitator: facilitatorParam || "CFL Facilitator",
      venue: venueParam || "TBA",
      batch: batchParam || "Main Batch",
      paid: paidEnabled && feeParam > 0,
      fee: feeParam,
      partPayment: partEnabled,
      theme: defaultTheme,
      fields: simpleFields()
    };
  }

  if (!resolved) {
    try {
      const configs = readFormObject<Record<string, RegistrationLinkConfig>>(REGISTRATION_LINK_CONFIG_STORAGE_KEY);
      const config = configs[slug];
      if (config?.title) {
        const expiresAt = config.publishUntil ? new Date(config.publishUntil).getTime() : 0;
        linkBlocked = config.published === false || (expiresAt > 0 && expiresAt <= Date.now());
      }
      if (config?.title && !linkBlocked) {
        const fee = Number(config.fee || 0);
        const forms = readFormArray<BuilderForm>(FORMS_STORAGE_KEY);
        const records = readFormArray<WorkshopMasterRecord>(WORKSHOP_MASTER_STORAGE_KEY);
        const currentWorkshop = records.find((record) => !record.archived && record.id === config.id);
        const savedForm = forms.find((item) => item.workshopId === config.id || item.workshopSlug === slug || item.workshopSlug === config.slug);
        if (savedForm) {
          resolved = modelFromBuilderForm(savedForm, {
            batch: currentWorkshop?.batch || savedForm.batch || config.batch || "Main Batch",
            facilitator: currentWorkshop?.facilitator || config.facilitator || "CFL Facilitator",
            fee,
            paid: Boolean(config.paid) && (fee > 0 || Boolean(savedForm.tiers?.length)),
            partPayment: Boolean(config.partPayment),
            venue: config.venue || "TBA"
          });
          resolved = {
            ...resolved,
            otpRequired: resolveRegistrationOtpRequired(config.otpRequired, savedForm.otpRequired)
          };
        } else {
          resolved = {
            formId: `form-${config.id || slug}-main`,
            id: config.id || slug,
            slug: config.slug || slug,
            title: config.title,
            description: "",
            mode: "classic",
            facilitator: config.facilitator || "CFL Facilitator",
            venue: config.venue || "TBA",
            batch: currentWorkshop?.batch || config.batch || "Main Batch",
            paid: Boolean(config.paid) && fee > 0,
            fee,
            partPayment: Boolean(config.partPayment),
            otpRequired: Boolean(config.otpRequired),
            theme: defaultTheme,
            fields: simpleFields()
          };
        }
      }
    } catch {
      resolved = null;
    }
  }

  if (!resolved && !linkBlocked) {
    try {
      const records = readFormArray<WorkshopMasterRecord>(WORKSHOP_MASTER_STORAGE_KEY);
      const match = records.find((record) => !record.archived && (slugify(record.name) === slug || record.id === slug || record.id === widParam));
      if (match) {
        const forms = readFormArray<BuilderForm>(FORMS_STORAGE_KEY);
        const savedForm = forms.find((item) => item.workshopId === match.id || item.workshopSlug === slugify(match.name));
        if (savedForm) {
          resolved = modelFromBuilderForm(savedForm, {
            batch: batchParam || savedForm.batch || "Main Batch",
            facilitator: match.facilitator || "CFL Facilitator",
            fee: feeParam,
            paid: paidEnabled && (feeParam > 0 || Boolean(savedForm.tiers?.length)),
            partPayment: partEnabled,
            venue: venueParam || "TBA"
          });
        } else {
          resolved = {
            formId: `form-${match.id}-main`,
            id: match.id,
            slug: slugify(match.name) || match.id,
            title: match.name,
            description: "",
            mode: "classic",
            facilitator: match.facilitator || "CFL Facilitator",
            venue: venueParam || "TBA",
            batch: batchParam || "Main Batch",
            paid: paidEnabled && feeParam > 0,
            fee: feeParam,
            partPayment: partEnabled,
            theme: defaultTheme,
            fields: simpleFields()
          };
        }
      }
    } catch {
      resolved = null;
    }
  }

  if (!resolved && !linkBlocked) {
    const seed = seedWorkshops.find((item) => item.slug === slug);
    if (seed) {
      resolved = {
        formId: `form-${seed.id}-main`,
        id: seed.id,
        slug: seed.slug,
        title: seed.title,
        description: "",
        mode: "classic",
        facilitator: seed.trainer,
        venue: seed.city,
        batch: batchParam || "Main Batch",
        paid: seed.price > 0,
        fee: feeParam > 0 ? feeParam : seed.price,
        partPayment: partEnabled,
        theme: defaultTheme,
        fields: simpleFields()
      };
    }
  }

  if (resolved) {
    resolved = {
      ...resolved,
      redirectButtonText: readFormObject<Record<string, RegistrationLinkConfig>>(REGISTRATION_LINK_CONFIG_STORAGE_KEY)[slug]?.redirectButtonText?.trim(),
      redirectUrl: (() => {
        const value = readFormObject<Record<string, RegistrationLinkConfig>>(REGISTRATION_LINK_CONFIG_STORAGE_KEY)[slug]?.redirectUrl;
        try { const url = new URL(value || ""); return ["https:", "http:"].includes(url.protocol) ? url.href : undefined; } catch { return undefined; }
      })(),
      minimumPartPayment: configuredPartPayment(readFormArray<WorkshopMasterRecord>(WORKSHOP_MASTER_STORAGE_KEY), resolved.id, Number.MAX_SAFE_INTEGER),
      whatsappGroupUrl: resolveRegistrationGroupUrl(readFormArray<BuilderForm>(FORMS_STORAGE_KEY), resolved)
    };
  }
  return { model: linkBlocked ? null : resolved, linkConfig };
}

export default function RegistrationPage({ initialState }: { initialState: LiveState | null }) {
  const params = useParams<{ slug: string }>();
  const searchParams = useSearchParams();
  const slug = params.slug;

  const formParam = searchParams.get("f");
  const titleParam = searchParams.get("title");
  const widParam = searchParams.get("wid");
  const facilitatorParam = searchParams.get("facilitator");
  const venueParam = searchParams.get("venue");
  const batchParam = searchParams.get("batch");
  const batchIdParam = searchParams.get("batchId");
  const introductionSessionIdParam = searchParams.get("introSessionId");
  const paidEnabled = searchParams.get("paid") !== "0";
  const partEnabled = searchParams.get("part") === "1";
  const feeParam = Number(searchParams.get("fee") || 0);

  const initialResolution = useMemo(() => initialState
    ? resolveRegistrationForm(initialState, { batchParam, facilitatorParam, feeParam, formParam, paidEnabled, partEnabled, slug, titleParam, venueParam, widParam }) : null,
    [initialState, batchParam, facilitatorParam, feeParam, formParam, paidEnabled, partEnabled, slug, titleParam, venueParam, widParam]);
  const [ready, setReady] = useState(initialState !== null);
  const [model, setModel] = useState<FormModel | null>(initialResolution?.model ?? null);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [matchedClient, setMatchedClient] = useState<ClientRecord | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [paymentMode, setPaymentMode] = useState<"Full" | "Part">("Full");
  const [partAmount, setPartAmount] = useState("");
  const [selectedTierId, setSelectedTierId] = useState("");
  const [message, setMessage] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpMessage, setOtpMessage] = useState("");
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpVerifiedMobile, setOtpVerifiedMobile] = useState("");
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const [duplicateModalOpen, setDuplicateModalOpen] = useState(false);
  const medical = useMedicalRegistration();
  const [success, setSuccess] = useState(false);
  const [waitingParticipant, setWaitingParticipant] = useState<Pick<RegistrationEntry, "fullName" | "mobile"> | null>(null);
  const [waitingPosition, setWaitingPosition] = useState<number | null>(null);
  const [registrationNumber, setRegistrationNumber] = useState("");
  const [referralCode, setReferralCode] = useState("");
  const [waitingReason, setWaitingReason] = useState<RegistrationEntry["waitingReason"]>();
  const [submitting, setSubmitting] = useState(false);
  const [redirectCountdown, setRedirectCountdown] = useState(5);
  const [currentPage, setCurrentPage] = useState(0);
  const [draftRestored, setDraftRestored] = useState(false);
  const analyticsViewRef = useRef("");
  const analyticsStartedRef = useRef(false);
  const analyticsCompletedRef = useRef(false);
  const pixelRegistrationsRef = useRef(new Set<string>());
  const draftLoadedRef = useRef("");
  const lastFieldIdRef = useRef("");
  const linkConfigRef = useRef<RegistrationLinkConfig | undefined>(initialResolution?.linkConfig);

  // Resolve the form: a builder form (?f=) wins; then a self-contained simple
  // link (?title=); then saved master records; then the static seed.
  useEffect(() => {
    let cancelled = false;

    async function resolveForm() {
      const state = initialState ?? await hydratePublicRegistrationState(slug, widParam || "");
      if (cancelled) return;
      const resolved = resolveRegistrationForm(state, { batchParam, facilitatorParam, feeParam, formParam, paidEnabled, partEnabled, slug, titleParam, venueParam, widParam });
      linkConfigRef.current = resolved.linkConfig;
      setModel(resolved.model);
      setReady(true);
    }

    void resolveForm();
    return () => {
      cancelled = true;
    };
  }, [initialState, batchParam, facilitatorParam, feeParam, formParam, paidEnabled, partEnabled, slug, titleParam, venueParam, widParam]);

  useEffect(() => {
    setClients(readLocalArray<ClientRecord>(CLIENTS_STORAGE_KEY));
  }, []);

  useEffect(() => {
    if (medical.active || !success || waitingPosition || !(model?.redirectUrl || model?.whatsappGroupUrl)) {
      return;
    }

    setRedirectCountdown(5);
    const countdownTimer = window.setInterval(() => {
      setRedirectCountdown((value) => Math.max(0, value - 1));
    }, 1000);
    const redirectTimer = window.setTimeout(() => {
      window.location.href = (model.redirectUrl || model.whatsappGroupUrl) as string;
    }, 5000);

    return () => {
      window.clearInterval(countdownTimer);
      window.clearTimeout(redirectTimer);
    };
  }, [medical.active, model?.redirectUrl, model?.whatsappGroupUrl, success, waitingPosition]);

  const roleField = (role: NonNullable<BuilderField["role"]>) => model?.fields.find((field) => field.role === role) ?? null;
  const mobileFieldId = roleField("mobile")?.id;
  const hasCityDropdown = roleField("city")?.type === "dropdown";
  const selectedCountry = answers[roleField("country")?.id ?? ""] ?? "";
  const selectedState = answers[roleField("state")?.id ?? ""] ?? "";
  const [phoneCountryOverride, setPhoneCountryOverride] = useState("");
  const locationCountryCode = countryCode(selectedCountry) || "IN";
  const phoneCountry = phoneCountryOverride || (phoneCallingCode(locationCountryCode) ? locationCountryCode : "IN");
  const [cityData, setCityData] = useState<{ country: string; lists: Record<string, string[]> }>({ country: "India", lists: cachedCities("India") ?? {} });
  const [cityError, setCityError] = useState("");
  const [cityRetry, setCityRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setCityError("");
    if (hasCityDropdown && selectedCountry) loadCities(selectedCountry)
      .then(lists => { if (active) setCityData({ country: selectedCountry, lists }); })
      .catch(() => { if (active) setCityError("Cities could not load. Retry or choose Other to enter your city."); });
    return () => { active = false; };
  }, [hasCityDropdown, selectedCountry, cityRetry]);
  const cityLists = cachedCities(selectedCountry) ?? (cityData.country === selectedCountry ? cityData.lists : undefined);
  const cityLoading = Boolean(selectedCountry && !cityLists && !cityError);

  const mobileValue = mobileFieldId ? answers[mobileFieldId] ?? "" : "";
  const mobileInternational = internationalPhone(mobileValue, phoneCountry);
  const mobileDigits = mobileInternational;
  const otpVerified = Boolean(model?.otpRequired) && Boolean(mobileInternational) && otpVerifiedMobile === mobileDigits;

  // Auto-fill from a saved client when the mobile matches.
  useEffect(() => {
    const digits = registrationPhoneKey(mobileInternational);
    if (!model || digits.length < 10 || clients.length === 0) {
      setMatchedClient(null);
      return;
    }
    const found = clients.find((client) => {
      const stored = registrationPhoneKey(client.mobile);
      return stored === digits;
    });
    if (!found) {
      setMatchedClient(null);
      return;
    }
    setMatchedClient(found);
    setAnswers((prev) => {
      const next = { ...prev };
      const nameId = roleField("name")?.id;
      const emailId = roleField("email")?.id;
      const cityId = roleField("city")?.id;
      if (nameId && !next[nameId]?.trim() && found.name) next[nameId] = found.name;
      if (emailId && !next[emailId]?.trim() && found.email) next[emailId] = found.email;
      if (cityId && !next[cityId]?.trim() && found.city) next[cityId] = found.city;
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients, mobileInternational, model]);

  useEffect(() => {
    const mobile = registrationPhoneKey(mobileInternational);
    if (!model || mobile.length !== 10 || !/^[6-9]/.test(mobile)) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/public-profile-lookup?type=registration&slug=${encodeURIComponent(slug)}&mobile=${mobile}`, {
          cache: "no-store",
          signal: controller.signal
        });
        if (!response.ok) return;
        const data = await response.json() as { profile?: { city?: string; email?: string; name?: string } | null };
        if (!data.profile) return;
        setAnswers((current) => {
          const next = { ...current };
          const nameId = roleField("name")?.id;
          const emailId = roleField("email")?.id;
          const cityId = roleField("city")?.id;
          if (nameId && !next[nameId]?.trim() && data.profile?.name) next[nameId] = data.profile.name;
          if (emailId && !next[emailId]?.trim() && data.profile?.email) next[emailId] = data.profile.email;
          if (cityId && !next[cityId]?.trim() && data.profile?.city) next[cityId] = data.profile.city;
          return next;
        });
      } catch {
        // Manual entry remains available when lookup is offline.
      }
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobileInternational, model, slug]);

  useEffect(() => {
    setOtpCode("");
    setOtpMessage("");
    setOtpModalOpen(false);
    setOtpVerifiedMobile((current) => (current === mobileDigits ? current : ""));
  }, [mobileDigits]);

  const tierList = model?.tiers ?? [];
  const hasTiers = tierList.length > 0;
  const activeTier = hasTiers ? tierList.find((t) => t.id === selectedTierId) ?? tierList[0] : null;
  const fullAmount = model?.paid ? (activeTier ? activeTier.fee : model.fee) : 0;
  const fixedPartAmount = Math.min(model?.minimumPartPayment || 0, fullAmount);
  const amountPaid = paymentMode === "Full" ? fullAmount : fixedPartAmount || Math.max(0, Math.min(Number(partAmount || 0), fullAmount));
  const amountDue = Math.max(0, fullAmount - amountPaid);

  const visibleFields = useMemo(() => getVisibleBuilderFields(model?.fields ?? [], answers), [answers, model]);
  const descriptionHtml = useMemo(() => sanitizeRichTextHtml(model?.description ?? ""), [model?.description]);
  const pages = useMemo(() => buildPublicPages(visibleFields, model?.mode ?? "classic"), [model?.mode, visibleFields]);
  const activePageIndex = Math.min(currentPage, Math.max(0, pages.length - 1));
  const activePage = pages[activePageIndex] ?? { fields: visibleFields, title: "" };
  const isLastPage = activePageIndex >= pages.length - 1;
  const currentPageInvalid = activePage.fields.some((field) => !hasValidAnswer(field, answers, phoneCountry));

  function trackAnalytics(event: "view" | "start" | "complete" | "drop_off", fieldId = "") {
    if (!model) return;
    const current = readLocalArray<FormAnalyticsRecord>(FORM_ANALYTICS_STORAGE_KEY);
    const existing = current.find((item) => item.formId === model.formId);
    const record: FormAnalyticsRecord = existing
      ? { ...existing, dropOffByField: { ...(existing.dropOffByField ?? {}) } }
      : { completions: 0, dropOffByField: {}, formId: model.formId, starts: 0, updatedAt: new Date().toISOString(), views: 0, workshopId: model.id, workshopSlug: model.slug };
    if (event === "view") record.views += 1;
    if (event === "start") record.starts += 1;
    if (event === "complete") record.completions += 1;
    if (event === "drop_off" && fieldId) record.dropOffByField[fieldId] = (record.dropOffByField[fieldId] ?? 0) + 1;
    record.updatedAt = new Date().toISOString();
    writeLiveStateToLocalStorage({ formAnalytics: [record, ...current.filter((item) => item.formId !== model.formId)] });
    void fetch("/api/form-analytics", {
      body: JSON.stringify({ event, fieldId, formId: model.formId, workshopId: model.id, workshopSlug: model.slug }),
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      method: "POST"
    }).catch(() => undefined);
  }

  useEffect(() => {
    if (!model || analyticsViewRef.current === model.formId) return;
    analyticsViewRef.current = model.formId;
    analyticsStartedRef.current = false;
    analyticsCompletedRef.current = false;
    trackAnalytics("view");
    // One view per resolved public form load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model?.formId]);

  useEffect(() => {
    if (!model || draftLoadedRef.current === model.formId) return;
    draftLoadedRef.current = model.formId;
    try {
      const raw = window.localStorage.getItem(`cfl_registration_draft_${model.formId}`);
      if (!raw) return;
      const draft = JSON.parse(raw) as { answers?: Record<string, string>; currentPage?: number; partAmount?: string; paymentMode?: "Full" | "Part"; referralCode?: string; selectedTierId?: string; phoneCountry?: string };
      if (draft.answers && Object.keys(draft.answers).length) {
        setAnswers(Object.fromEntries(Object.entries(draft.answers).filter(([id]) => !model.fields.some((field) => field.id === id && (isBirthdateField(field) || isAgeField(field))))));
        setPhoneCountryOverride(draft.phoneCountry ?? "");
        setCurrentPage(Math.max(0, Number(draft.currentPage || 0)));
        setPartAmount(draft.partAmount ?? "");
        setPaymentMode(draft.paymentMode === "Part" ? "Part" : "Full");
        setSelectedTierId(draft.selectedTierId ?? "");
        setReferralCode(draft.referralCode ?? "");
        setDraftRestored(true);
        analyticsStartedRef.current = true;
      }
    } catch {
      window.localStorage.removeItem(`cfl_registration_draft_${model.formId}`);
    }
  }, [model]);

  useEffect(() => {
    if (!model || success || !Object.keys(answers).length) return;
    const saveDraft = () => {
      try {
        window.localStorage.setItem(
          `cfl_registration_draft_${model.formId}`,
          JSON.stringify({ answers, currentPage: activePageIndex, partAmount, paymentMode, referralCode, selectedTierId, phoneCountry: phoneCountryOverride })
        );
      } catch { /* A full browser cache must not interrupt typing. */ }
    };
    const timer = window.setTimeout(saveDraft, 300);
    window.addEventListener("pagehide", saveDraft);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", saveDraft);
    };
  }, [activePageIndex, answers, model, partAmount, paymentMode, referralCode, selectedTierId, success, phoneCountryOverride]);

  useEffect(() => {
    if (!model) return;
    const onPageHide = () => {
      if (!analyticsStartedRef.current || analyticsCompletedRef.current || !lastFieldIdRef.current) return;
      const body = JSON.stringify({ event: "drop_off", fieldId: lastFieldIdRef.current, formId: model.formId, workshopId: model.id, workshopSlug: model.slug });
      navigator.sendBeacon?.("/api/form-analytics", new Blob([body], { type: "application/json" }));
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [model]);

  const missingRequired = useMemo(() => {
    if (!model) return true;
    return visibleFields.some((field) => !hasValidAnswer(field, answers, phoneCountry));
  }, [answers, model, phoneCountry, visibleFields]);

  function setAnswer(id: string, value: string) {
    lastFieldIdRef.current = id;
    if (!analyticsStartedRef.current) {
      analyticsStartedRef.current = true;
      trackAnalytics("start");
    }
    if (id === roleField("country")?.id) setPhoneCountryOverride("");
    setAnswers((prev) => {
      const next = { ...prev, [id]: value };
      if (model?.fields.some(field => field.id === id && isBirthdateField(field))) {
        for (const field of model.fields.filter(isAgeField)) next[field.id] = ageFromBirthdate(value);
      }
      // Clear dependent answers when their parent changes.
      if (id === roleField("country")?.id) {
        const stateId = roleField("state")?.id;
        if (stateId) next[stateId] = "";
        const cityId = roleField("city")?.id;
        if (hasCityDropdown && cityId) next[cityId] = "";
      }
      if (id === roleField("state")?.id) {
        const cityId = roleField("city")?.id;
        if (hasCityDropdown && cityId) next[cityId] = "";
      }
      return next;
    });
  }

  function toggleCheckbox(id: string, option: string) {
    lastFieldIdRef.current = id;
    if (!analyticsStartedRef.current) {
      analyticsStartedRef.current = true;
      trackAnalytics("start");
    }
    setAnswers((prev) => {
      const selected = (prev[id] ?? "").split(" | ").filter(Boolean);
      const next = selected.includes(option) ? selected.filter((item) => item !== option) : [...selected, option];
      return { ...prev, [id]: next.join(" | ") };
    });
  }

  async function sendOtp() {
    if (!model?.otpRequired) return;
    if (!mobileInternational) {
      setOtpMessage("Select the calling code and enter a valid mobile number first.");
      return;
    }
    setOtpSending(true);
    setOtpMessage("");
    try {
      const response = await fetch("/api/otp/send", {
        body: JSON.stringify({ formId: model.formId, mobile: mobileDigits }),
        headers: { "Content-Type": "application/json" },
        method: "POST"
      });
      const data = await response.json();
      if (!response.ok || !data?.ok) {
        setOtpMessage(data?.error || "Could not send OTP. Please try again.");
        return;
      }
      setOtpMessage(
        data.setupOtp
          ? `Setup mode WhatsApp OTP: ${data.setupOtp}`
          : data.deliveryFailed && data.fallbackAvailable
            ? "WhatsApp OTP could not be delivered. Enter the fallback OTP provided by the organizer."
            : "OTP sent on WhatsApp to participant mobile."
      );
    } catch {
      setOtpMessage("Could not send OTP. Please try again.");
    } finally {
      setOtpSending(false);
    }
  }

  async function verifyOtp() {
    if (!model?.otpRequired) return false;
    if (!mobileInternational || otpCode.trim().length !== 6) {
      setOtpMessage("Enter the 6-digit OTP.");
      return false;
    }
    setOtpVerifying(true);
    setOtpMessage("");
    try {
      const response = await fetch("/api/otp/verify", {
        body: JSON.stringify({
          formId: model.formId,
          mobile: mobileDigits,
          otp: otpCode
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST"
      });
      const data = await response.json();
      if (!response.ok || !data?.ok) {
        setOtpMessage(data?.error || "Incorrect OTP.");
        return false;
      }
      setOtpVerifiedMobile(mobileDigits);
      setOtpMessage("Mobile number verified.");
      return true;
    } catch {
      setOtpMessage("Could not verify OTP. Please try again.");
      return false;
    } finally {
      setOtpVerifying(false);
    }
  }

  async function handlePrimarySubmit() {
    if (!model) return;
    if (missingRequired) {
      setMessage("Please fill all required fields and a valid mobile number with its country code.");
      return;
    }
    if (model.otpRequired && !otpVerified) {
      setMessage("");
      setOtpCode("");
      setOtpMessage("");
      setOtpModalOpen(true);
      await sendOtp();
      return;
    }
    await submitRegistration(model.otpRequired ? "verified" : "not_required");
  }

  function persistDraftAtPage(pageIndex: number) {
    if (!model || success || !Object.keys(answers).length) return;
    try {
      window.localStorage.setItem(
        `cfl_registration_draft_${model.formId}`,
        JSON.stringify({ answers, currentPage: pageIndex, partAmount, paymentMode, referralCode, selectedTierId, phoneCountry: phoneCountryOverride })
      );
    } catch { /* Continue to the next step even when browser storage is full. */ }
  }

  function goToNextPage() {
    if (currentPageInvalid) {
      setMessage("Please complete the required field before continuing.");
      return;
    }
    setMessage("");
    const nextPage = Math.min(pages.length - 1, activePageIndex + 1);
    setCurrentPage(nextPage);
    persistDraftAtPage(nextPage);
    window.requestAnimationFrame(() => window.scrollTo({ behavior: "smooth", top: 0 }));
  }

  function goToPreviousPage() {
    const previousPage = Math.max(0, activePageIndex - 1);
    setCurrentPage(previousPage);
    persistDraftAtPage(previousPage);
  }

  async function confirmOtpAndSubmit() {
    const verified = await verifyOtp();
    if (!verified) return;
    setOtpModalOpen(false);
    await submitRegistration("verified");
  }

  async function submitRegistration(whatsappVerificationStatus: RegistrationEntry["whatsappVerificationStatus"] = "not_required") {
    if (!model) return;
    if (missingRequired) {
      setMessage("Please fill all required fields and a valid mobile number with its country code.");
      return;
    }

    const name = (roleField("name")?.id ? answers[roleField("name")!.id] : "")?.trim() || "Guest";
    const email = (roleField("email")?.id ? answers[roleField("email")!.id] : "")?.trim() || "";
    const city = (roleField("city")?.id ? answers[roleField("city")!.id] : "")?.trim() || "Unknown";
    const mobile = mobileInternational;

    const extra: Record<string, string> = {};
    if (activeTier) extra["Registration Type"] = activeTier.label;
    visibleFields.forEach((field) => {
      if (field.type === "heading" || field.role) return;
      const value = (answers[field.id] ?? "").trim();
      if (!value) return;
      extra[field.label] = value;
      if (isReferenceNameField(field) && field.placeholder?.trim()) extra[field.placeholder.trim()] = value;
    });

    const registrationScope = [batchIdParam, introductionSessionIdParam].filter(Boolean).join("-") || "main";
    const responseSuffix = model.allowDuplicate ? `-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}` : "";
    const registrationId = `reg-${model.id}-${registrationScope}-${mobile || Date.now().toString(36)}${responseSuffix}`;
    const source = searchParams.get("source") === "landing-page" ? "landing_page" : "registration_link";
    const linkConfig = linkConfigRef.current;
    const configuredTracking: Record<string, string | undefined> = {
      utm_source: linkConfig?.utmSource,
      utm_medium: linkConfig?.utmMedium,
      utm_campaign: linkConfig?.utmCampaign
    };
    const trackingAnswers: Record<string, string> = {};
    for (const [parameter, label] of registrationUtmFields) {
      const value = registrationUtmValue(searchParams.get(parameter)) || registrationUtmValue(configuredTracking[parameter]);
      if (value) trackingAnswers[label] = value;
    }

    const payload: RegistrationEntry = {
      id: registrationId,
      workshopId: model.id,
      workshopSlug: model.slug,
      workshopTitle: model.title,
      fullName: name,
      mobile,
      email,
      city,
      facilitator: model.facilitator,
      paymentMode,
      amountPaid,
      amountDue,
      status: amountDue > 0 ? "Due" : "Paid",
      whatsappVerificationStatus,
      source,
      landingPageSlug: source === "landing_page" ? searchParams.get("landing") ?? undefined : undefined,
      createdAt: new Date().toISOString(),
      batch: model.batch,
      batchId: batchIdParam || undefined,
      introductionSessionId: introductionSessionIdParam || undefined,
      referralCode: referralCode.replace(/\D/g, "").slice(0, 10) || undefined,
      answers: Object.keys(extra).length || Object.keys(trackingAnswers).length ? {
        ...trackingAnswers,
        ...Object.fromEntries(Object.entries(extra).filter(([label]) => !(label in trackingAnswers)))
      } : undefined
    };

    setSubmitting(true);
    const slotSecret = crypto.randomUUID();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(slotSecret));
    payload.medicalSlotAccess = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    let payment: RazorpaySuccess | null = null;
    if (model.paid) {
      if (amountPaid < 1) {
        setSubmitting(false);
        setMessage("Please enter a valid payment amount.");
        return;
      }
      setSubmitting(true);
      setMessage("");
      try {
        const orderResponse = await fetch("/api/razorpay/order", {
          body: JSON.stringify({ amount: amountPaid, buyer: { name, email, mobile }, registration: payload, notes: { registrationId, workshopId: model.id }, receipt: registrationId }),
          headers: { "Content-Type": "application/json" },
          method: "POST"
        });
        const order = await orderResponse.json() as { amount?: number; currency?: string; error?: string | { description?: string }; id?: string; key?: string };
        if (!orderResponse.ok || !order.id || !order.key) {
          const orderError = typeof order.error === "string" ? order.error : order.error?.description;
          throw new Error(orderError || "Could not start payment. Please try again.");
        }
        await loadRazorpayCheckout();
        payment = await new Promise<RazorpaySuccess>((resolve, reject) => {
          const checkout = new window.Razorpay!({
            amount: order.amount,
            currency: order.currency || "INR",
            description: model.title,
            handler: resolve,
            key: order.key,
            modal: { ondismiss: () => reject(new Error("Payment was cancelled. Your registration has not been submitted.")) },
            name: "Coach For Life",
            notes: { registrationId, workshopId: model.id },
            order_id: order.id,
            prefill: { contact: mobile, email, name },
            theme: { color: model.theme.accent }
          });
          checkout.on("payment.failed", (response) => reject(new Error(response.error?.description || "Payment failed. Please try again.")));
          checkout.open();
        });
        const verifyResponse = await fetch("/api/razorpay/order", {
          body: JSON.stringify({ action: "verify", ...payment }),
          headers: { "Content-Type": "application/json" },
          method: "POST"
        });
        if (!verifyResponse.ok) {
          const failure = await verifyResponse.json().catch(() => ({}));
          throw new Error(failure.error || "Payment could not be verified. Please contact support before paying again.");
        }
        payload.answers = { ...payload.answers, "Razorpay Order ID": payment.razorpay_order_id, "Razorpay Payment ID": payment.razorpay_payment_id };
      } catch (reason) {
        setMessage(reason instanceof Error ? reason.message : "Could not complete payment. Please try again.");
        setSubmitting(false);
        return;
      }
    }


    try {
      const current = readLocalArray<RegistrationEntry>(REGISTRATION_STORAGE_KEY);
      const existingIndex = current.findIndex((item) => item.id === registrationId);
      if (existingIndex >= 0) current[existingIndex] = payload;
      else current.unshift(payload);
      setSubmitting(true);
      const result = await savePublicRegistration(payload, current) as false | { duplicate?: boolean; error?: string; ok?: boolean; registration?: RegistrationEntry };
      if (!result || result.ok === false) {
        if (result && result.duplicate) {
          setOtpModalOpen(false);
          setDuplicateModalOpen(true);
          setMessage("");
          return;
        }
        throw new Error(result && result.error ? result.error : "Could not complete registration.");
      }
      const saved = result && result.registration ? result.registration : payload;
      // Queue the conversion only after the API succeeds, before any success redirect.
      // Tracking must never interrupt a successfully saved registration.
      if (result.ok === true && !result.duplicate && !pixelRegistrationsRef.current.has(saved.id)) {
        try {
          if (window.fbq) {
            window.fbq("track", "CompleteRegistration", {
              content_name: model.title,
              value: 0,
              currency: "INR"
            });
            pixelRegistrationsRef.current.add(saved.id);
          }
        } catch { /* Browser tracking is optional; registration is already saved. */ }
      }
      const savedIndex = current.findIndex((item) => item.id === registrationId);
      if (savedIndex >= 0) current[savedIndex] = saved;
      try { writeLiveStateToLocalStorage({ registrations: current }); } catch { /* Registration is durable even if browser storage is full. */ }
      if (saved.registrationStatus === "confirmed" && saved.medicalSlotAccess === payload.medicalSlotAccess)
        medical.open(saved.id, slotSecret);
      setWaitingPosition(saved.registrationStatus === "waiting" ? saved.waitingPosition ?? 1 : null);
      setWaitingParticipant(saved.registrationStatus === "waiting" ? { fullName: saved.fullName || name, mobile: saved.mobile || mobile } : null);
      setWaitingReason(saved.waitingReason);
      setRegistrationNumber(saved.registrationNumber ?? "");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Could not complete registration. Please try again.");
      return;
    } finally {
      setSubmitting(false);
    }

    setSuccess(true);
    analyticsCompletedRef.current = true;
    trackAnalytics("complete");
    window.localStorage.removeItem(`cfl_registration_draft_${model.formId}`);
    setRedirectCountdown(5);
    setMessage("");
    setAnswers({});
    setOtpCode("");
    setOtpMessage("");
    setOtpModalOpen(false);
    setOtpVerifiedMobile("");
    setPartAmount("");
  }

  function submitAnotherResponse() {
    medical.reset();
    setSuccess(false);
    setMessage("");
    setWaitingPosition(null);
    setWaitingParticipant(null);
    setRegistrationNumber("");
    setWaitingReason(undefined);
    setReferralCode("");
    setCurrentPage(0);
    setAnswers({});
    setPaymentMode("Full");
    setPartAmount("");
    setOtpVerifiedMobile("");
    analyticsCompletedRef.current = false;
    analyticsStartedRef.current = false;
    window.scrollTo({ behavior: "smooth", top: 0 });
  }

  if (!ready) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-100 p-6 text-slate-950">
        <p className="text-sm font-bold text-slate-500">Loading registration…</p>
      </main>
    );
  }

  if (!model) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-100 p-6 text-slate-950">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-soft">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-amber-50 text-amber-600">
            <AlertTriangle className="size-7" />
          </span>
          <h1 className="mt-5 text-2xl font-black tracking-tight">Registration link is not active</h1>
          <p className="mt-2 text-sm font-semibold leading-6 text-slate-500">
            This workshop link has expired or was never published. Please contact the CFL team for the latest registration link.
          </p>
        </div>
      </main>
    );
  }

  const theme = model.theme;
  const displayLogoUrl = theme.logoUrl || BRAND_LOGO_SRC;
  const venue = model.venue?.trim();
  const hasVenue = Boolean(venue && !["tba", "n/a", "na"].includes(venue.toLowerCase()));
  const metaLine = [model.batch && `Batch: ${model.batch}`, model.facilitator && `Facilitator: ${model.facilitator}`, hasVenue && `Venue: ${venue}`].filter(Boolean);
  const fieldRadiusClass = theme.fieldRadius === "square" ? "rounded-md" : theme.fieldRadius === "soft" ? "rounded-lg" : "rounded-xl";
  const logoAlign = theme.logoAlign || defaultTheme.logoAlign || "center";
  const logoSize = Math.min(Math.max(theme.logoSize || defaultTheme.logoSize || 140, 72), 240);
  const logoPositionClass = logoAlign === "center" ? "mx-auto" : logoAlign === "right" ? "ml-auto" : "";
  const darkSurface = isDarkColor(theme.surfaceColor);
  const registrationStyle = {
    "--registration-border": darkSurface ? "rgba(148, 163, 184, 0.28)" : "#dbe4ee",
    "--registration-field": darkSurface ? "#172033" : "#f8fafc",
    "--registration-muted": darkSurface ? "#cbd5e1" : "#475569",
    "--registration-subdued": darkSurface ? "#94a3b8" : "#64748b",
    "--registration-text": darkSurface ? "#f8fafc" : "#0f172a",
    "--registration-title-mobile-size": `${Math.min(theme.fontSize + 10, 30)}px`,
    "--registration-title-size": `${Math.min(theme.fontSize + 16, 38)}px`,
    backgroundColor: theme.backgroundColor || defaultTheme.backgroundColor,
    colorScheme: darkSurface ? "dark" : "light",
    fontFamily: theme.fontFamily,
    fontSize: theme.fontSize
  } as CSSProperties;

  return (
    <main className="registration-public-page min-h-[100dvh] overflow-x-hidden px-3 py-3 text-slate-950 sm:px-4 sm:py-8 md:py-12" style={registrationStyle}>
      <section
        className="registration-public-card mx-auto max-w-3xl overflow-hidden rounded-2xl sm:rounded-3xl"
        style={{ backgroundColor: theme.surfaceColor || "#ffffff", boxShadow: `0 2px 0 0 ${theme.accent}22, 0 8px 30px -6px rgba(0,0,0,0.12), 0 25px 60px -15px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04)` }}
      >
        {theme.bannerUrl ? (
          <div className="relative">
            <img alt="" className="h-44 w-full object-cover sm:h-52" src={theme.bannerUrl} />
            <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, transparent 30%, ${theme.accent}18 100%)` }} />
          </div>
        ) : (
          <div className="h-2.5 rounded-t-3xl" style={{ background: `linear-gradient(90deg, ${theme.accent}, ${theme.accent}88)` }} />
        )}
        {model.waitingMode ? (
          <div className="border-b border-amber-300 bg-amber-100 px-5 py-5 text-center sm:px-8 sm:py-6">
            <div className="flex items-center justify-center gap-3 text-amber-950">
              <AlertTriangle className="size-7 shrink-0" />
              <p className="break-words text-2xl font-black uppercase tracking-normal sm:text-3xl">{model.waitingTitle || "Waiting List Registration"}</p>
            </div>
          </div>
        ) : null}
        <div className="registration-public-header relative p-5 sm:p-6 md:p-8" style={{ textAlign: theme.align }}>
          {displayLogoUrl ? (
            <img
              alt="Coach For Life"
              className={`mb-4 h-auto max-w-full object-contain sm:mb-5 ${logoPositionClass}`}
              src={displayLogoUrl}
              style={{ width: `min(${logoSize}px, 62vw)` }}
            />
          ) : null}
          <p className="text-[11px] font-black uppercase tracking-[0.2em]" style={{ color: theme.accent }}>CFL Workshop Registration</p>
          <h1
            className="registration-public-title mt-2 break-words tracking-normal"
            style={{ fontWeight: theme.titleBold ? 800 : 600, fontStyle: theme.titleItalic ? "italic" : "normal", lineHeight: 1.18 }}
          >
            {model.title}
          </h1>
          {model.tagline ? <p className="registration-public-tagline mt-2 text-base font-bold leading-6 text-slate-600">{model.tagline}</p> : null}
          {model.description ? (
            <div
              className="registration-public-description rich-text-content mt-4 break-words leading-7 text-slate-500"
              dangerouslySetInnerHTML={{ __html: descriptionHtml }}
            />
          ) : null}
          {metaLine.length ? <p className="registration-public-meta mt-4 break-words text-sm font-semibold leading-6 text-slate-400">{metaLine.join("  •  ")}</p> : null}
          <p
            className="mt-5 inline-flex rounded-xl px-4 py-2.5 text-sm font-black text-white"
            style={{ backgroundColor: theme.accent, boxShadow: `0 4px 14px -3px ${theme.accent}55` }}
          >
            {model.paid ? (hasTiers ? `Starting ${formatCurrency(Math.min(...tierList.map((t) => t.fee)))}` : `Fee: ${formatCurrency(fullAmount)}`) : "Free Registration"}
          </p>
        </div>

        {model.highlights && model.highlights.length > 0 ? (
          <div
            className="mx-6 rounded-2xl p-5 md:mx-8"
            style={{ background: `linear-gradient(135deg, ${theme.accent}06, ${theme.accent}12)`, border: `1px solid ${theme.accent}18` }}
          >
            <p className="mb-3 flex items-center gap-2 text-sm font-black text-slate-800">
              <span className="grid size-6 place-items-center rounded-lg text-white" style={{ backgroundColor: theme.accent, boxShadow: `0 2px 8px -2px ${theme.accent}88` }}>✦</span>
              What you&apos;ll get
            </p>
            <ul className="grid gap-2.5 sm:grid-cols-2">
              {model.highlights.map((item, i) => (
                <li className="flex items-start gap-2.5 text-sm font-semibold text-slate-700" key={i}>
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-white" style={{ backgroundColor: theme.accent }}>
                    <Check className="size-3" />
                  </span>
                  {item}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="registration-public-form p-5 sm:p-6 md:p-8">
          {success ? (
            <div className="rounded-2xl bg-emerald-50 px-4 py-5 text-center text-sm font-bold text-emerald-700">
              Registration completed successfully.
            </div>
          ) : (
            <>
              {model.mode !== "classic" && pages.length > 1 ? (
                <div className="mb-6">
                  <div className="mb-2 flex items-center justify-between text-xs font-black text-slate-500">
                    <span>{model.mode === "guided" ? "Question" : "Step"} {activePageIndex + 1} of {pages.length}</span>
                    <span>{Math.round(((activePageIndex + 1) / pages.length) * 100)}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full transition-all duration-300" style={{ backgroundColor: theme.accent, width: `${((activePageIndex + 1) / pages.length) * 100}%` }} /></div>
                </div>
              ) : null}

              {model.waitingMode ? (
                <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3.5 text-sm font-bold leading-6 text-amber-900">
                  <AlertTriangle className="mt-0.5 size-5 shrink-0" />
                  <span>{model.waitingMessage || "This workshop is currently accepting waiting-list registrations."}</span>
                </div>
              ) : null}

              {draftRestored ? (
                <div className="mb-5 flex items-start gap-3 rounded-xl bg-blue-50 px-4 py-3 text-sm font-bold text-blue-700">
                  <CheckCircle2 className="mt-0.5 size-5 shrink-0" />
                  <span>Your saved progress has been restored.</span>
                </div>
              ) : null}

              {matchedClient ? (
                <div className="mb-6 flex items-start gap-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">
                  <CheckCircle2 className="mt-0.5 size-5 shrink-0" />
                  <span>Welcome back, {matchedClient.name || "valued client"}! We filled in your saved details — please review.</span>
                </div>
              ) : null}

              {activePage.title ? <h2 className="mb-4 text-xl font-black text-slate-950">{activePage.title}</h2> : null}
              <div className={`grid gap-4 ${model.mode === "guided" ? "grid-cols-1" : "md:grid-cols-2"}`}>
                {activePage.fields.map((field) => (
                  <RenderField
                    accent={theme.accent}
                    field={field}
                    key={field.id}
                    onChange={(value) => setAnswer(field.id, value)}
                    onToggle={(option) => toggleCheckbox(field.id, option)}
                    radiusClass={fieldRadiusClass}
                    dependentOptions={field.role === "country" ? COUNTRY_OPTIONS : field.role === "state" ? statesForCountry(selectedCountry) : field.role === "city" ? (cityLists?.[selectedState] ?? []) : undefined}
                    loading={field.role === "city" && cityLoading}
                    phoneCountry={phoneCountry}
                    onPhoneCountryChange={setPhoneCountryOverride}
                    disabled={field.type === "dropdown" && ((field.role === "state" && !selectedCountry) || (field.role === "city" && !selectedState))}
                    value={answers[field.id] ?? ""}
                  />
                ))}
              </div>
              {cityError ? <p role="status" className="mt-2 text-sm text-amber-700">{cityError} <button type="button" className="underline" onClick={() => setCityRetry(value => value + 1)}>Retry</button></p> : null}

              {isLastPage && model.paid && hasTiers ? (
                <div className="mt-5 rounded-2xl border border-slate-100 bg-slate-50/50 p-5">
                  <p className="text-sm font-black text-slate-700">Choose your plan</p>
                  <div className="mt-3 space-y-2.5">
                    {tierList.map((tier) => {
                      const isActive = activeTier?.id === tier.id;
                      return (
                        <label
                          className="flex min-h-[52px] cursor-pointer items-center gap-3 rounded-2xl border-2 bg-white px-4 py-3.5 text-sm font-bold transition-all"
                          key={tier.id}
                          style={isActive ? { borderColor: theme.accent, backgroundColor: `${theme.accent}06`, boxShadow: `0 0 0 1px ${theme.accent}33, 0 4px 12px -4px ${theme.accent}22` } : { borderColor: "#e2e8f0" }}
                        >
                          <input
                            checked={isActive}
                            className="size-5"
                            name="payment-tier"
                            onChange={() => setSelectedTierId(tier.id)}
                            style={{ accentColor: theme.accent }}
                            type="radio"
                          />
                          <span className="flex-1">{tier.label}</span>
                          <span className="rounded-lg px-2.5 py-1 text-xs font-black text-white" style={{ backgroundColor: theme.accent }}>{formatCurrency(tier.fee)}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {isLastPage && model.paid ? (
                <div className="mt-5 rounded-xl border border-slate-200 p-4">
                  <p className="text-sm font-black text-slate-700">Payment Option</p>
                  <div className="mt-3 flex flex-wrap gap-4 text-sm font-semibold">
                    <label className="inline-flex min-h-[44px] items-center gap-3">
                      <input checked={paymentMode === "Full"} onChange={() => setPaymentMode("Full")} type="radio" style={{ accentColor: theme.accent }} className="size-5" />
                      Full Payment
                    </label>
                    {model.partPayment ? (
                      <label className="inline-flex min-h-[44px] items-center gap-3">
                        <input checked={paymentMode === "Part"} onChange={() => setPaymentMode("Part")} type="radio" style={{ accentColor: theme.accent }} className="size-5" />
                        Part Payment
                      </label>
                    ) : null}
                  </div>
                  {paymentMode === "Part" ? (
                    <input
                      className="mt-3 w-full rounded-xl border border-slate-300 px-3.5 py-3 text-sm font-semibold outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
                      inputMode="numeric"
                      onChange={(event) => setPartAmount(event.target.value)}
                      placeholder="Enter part amount"
                      aria-label="Part payment amount"
                      readOnly={fixedPartAmount > 0}
                      value={fixedPartAmount > 0 ? String(fixedPartAmount) : partAmount}
                    />
                  ) : null}
                  <div className="mt-3 grid grid-cols-2 gap-2 text-sm font-bold">
                    <div className="rounded-lg bg-emerald-50 px-3 py-2.5 text-emerald-700">Paying now: {formatCurrency(amountPaid)}</div>
                    <div className="rounded-lg bg-amber-50 px-3 py-2.5 text-amber-700">Balance due: {formatCurrency(amountDue)}</div>
                  </div>
                </div>
              ) : null}

              {isLastPage && model.allowReferralConfirmation ? (
                <label className="mt-5 block rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4">
                  <span className="block text-sm font-black text-slate-700">Reference Number <span className="font-semibold text-slate-400">(optional)</span></span>
                  <span className="mt-1 block text-xs font-semibold leading-5 text-slate-500">Enter the exact 10-digit reference WhatsApp number shared with you.</span>
                  <input className={`mt-3 w-full border border-slate-200 bg-white px-4 py-3 text-base font-semibold outline-none transition-all focus:ring-4 focus:ring-slate-100 sm:text-sm ${fieldRadiusClass}`} inputMode="numeric" maxLength={10} onChange={(event) => setReferralCode(event.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="10-digit reference number" value={referralCode} />
                </label>
              ) : null}

              {message ? <p className="mt-5 rounded-xl bg-rose-50 px-4 py-3 text-sm font-black text-rose-700">{message}</p> : null}

              <div className="mt-6 flex gap-3">
                {model.mode !== "classic" && activePageIndex > 0 ? (
                  <button className={`inline-flex min-h-[52px] items-center justify-center gap-2 border border-slate-200 px-4 text-sm font-black text-slate-600 hover:bg-slate-50 ${fieldRadiusClass}`} onClick={goToPreviousPage} type="button"><ArrowLeft className="size-4" />Back</button>
                ) : null}
                <button
                  className={`inline-flex min-h-[52px] flex-1 items-center justify-center gap-2 px-5 py-3.5 text-base font-black uppercase tracking-wide text-white transition-transform hover:scale-[1.01] active:scale-[0.99] sm:text-sm ${fieldRadiusClass}`}
                  onClick={isLastPage ? handlePrimarySubmit : goToNextPage}
                  disabled={submitting}
                  style={{ backgroundColor: theme.accent, boxShadow: `0 6px 20px -4px ${theme.accent}55, 0 2px 4px -1px ${theme.accent}33` }}
                  type="button"
                >
                  {isLastPage ? <ShieldCheck className="size-4" /> : null}
                  {isLastPage ? (submitting ? "Submitting..." : model.waitingMode ? "Join Waiting List" : (model.submitButtonText?.trim() || (model.paid ? "Register & Pay" : "Confirm Registration"))) : <>Continue<ArrowRight className="size-4" /></>}
                </button>
              </div>
              <p className="mt-3 text-center text-xs font-semibold text-slate-400">Your progress saves automatically on this device.</p>
            </>
          )}
        </div>
      </section>

      {otpModalOpen && model?.otpRequired ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-emerald-700">
                <ShieldCheck className="size-5" />
              </span>
              <div>
                <h2 className="text-xl font-black text-slate-950">WhatsApp OTP Verification</h2>
                <p className="mt-1 text-sm font-semibold text-slate-500">
                  OTP sent on WhatsApp to {mobileDigits}. Enter OTP to complete registration.
                </p>
              </div>
            </div>

            <input
              autoFocus
              className="mt-5 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-lg font-black tracking-[0.2em] text-slate-900 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
              disabled={otpSending || otpVerifying}
              inputMode="numeric"
              maxLength={6}
              onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="000000"
              value={otpCode}
            />
            {otpMessage ? <p className="mt-3 text-sm font-bold text-slate-600">{otpMessage}</p> : null}

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-black text-slate-600 hover:bg-slate-50"
                disabled={otpVerifying}
                onClick={() => setOtpModalOpen(false)}
                type="button"
              >
                Cancel
              </button>
              <button
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-black text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                disabled={otpSending || otpVerifying || otpCode.length !== 6}
                onClick={confirmOtpAndSubmit}
                type="button"
              >
                {otpSending || otpVerifying ? <Loader2 className="size-4 animate-spin" /> : null}
                {otpSending ? "Sending OTP..." : "Complete Registration"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {duplicateModalOpen ? (
        <div aria-modal="true" className="fixed inset-0 z-[60] grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm" role="dialog">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 text-center shadow-2xl">
            <span className="mx-auto grid size-16 place-items-center rounded-full bg-amber-50 text-amber-700">
              <AlertTriangle className="size-8" />
            </span>
            <h2 className="mt-5 text-2xl font-black text-slate-950">Already Registered</h2>
            <p className="mt-3 text-sm font-semibold leading-6 text-slate-600">
              Mobile number {mobileDigits} is already registered for this workshop. You cannot submit this form again with the same number.
            </p>
            <button className="mt-6 min-h-12 w-full rounded-xl bg-slate-950 px-5 text-sm font-black text-white hover:bg-slate-800" onClick={() => setDuplicateModalOpen(false)} type="button">Close</button>
          </div>
        </div>
      ) : null}

      {success ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 text-center shadow-2xl">
            <span className="mx-auto grid size-16 place-items-center rounded-full bg-emerald-50 text-emerald-700">
              <CheckCircle2 className="size-9" />
            </span>
            <h2 className="mt-5 text-2xl font-black text-slate-950">{waitingPosition ? "Added to Waiting List" : "Registration Confirmed"}</h2>
            {waitingPosition ? (
              <p className="mt-2 break-words font-bold text-emerald-700">
                {model.title}
                {model.batch ? ` · Batch ${model.batch}` : null}
              </p>
            ) : null}
            <p className="mt-2 text-sm font-bold leading-6 text-slate-500">
              {waitingPosition
                ? waitingReason === "capacity"
                  ? `Your eligibility is verified, but seats are full. You are on the waiting list as WL-${waitingPosition}.`
                  : waitingReason === "invalid_referral"
                    ? `Your registration is saved as WL-${waitingPosition}. The reference number could not be verified.`
                    : waitingReason === "session_mismatch"
                      ? `Your registration is saved as WL-${waitingPosition}. Attendance for the required introduction session was not found.`
                      : model.eligibilityWaitingMessage || `Your registration is saved in the waiting list as WL-${waitingPosition}. We will confirm it after eligibility verification.`
                : (message || "Your registration has been saved successfully.")}
            </p>
            {waitingPosition && waitingParticipant ? (
              <dl className="mt-4 space-y-2 rounded-2xl bg-slate-50 px-4 py-3 text-left text-sm">
                <div>
                  <dt className="text-xs font-semibold text-slate-500">Participant name</dt>
                  <dd className="break-words font-bold text-slate-950">{waitingParticipant.fullName}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-slate-500">Registered mobile number</dt>
                  <dd className="font-bold text-slate-950">{waitingParticipant.mobile}</dd>
                </div>
              </dl>
            ) : null}
            {!waitingPosition && medical.result}
            {!waitingPosition && registrationNumber ? <p className="mt-3 text-lg font-black text-emerald-700">Registration No. {registrationNumber}</p> : null}
            {!medical.active && (model.redirectUrl || model.whatsappGroupUrl) && !waitingPosition ? (
              <p className="mt-3 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-black text-emerald-700">
                {model.redirectUrl ? "Your next page" : "WhatsApp group"} opens in {redirectCountdown} seconds.
              </p>
            ) : null}
            {(!medical.active || medical.confirmed) && model.redirectUrl && !waitingPosition ? <a className="mt-4 inline-block font-bold text-emerald-700" href={model.redirectUrl}>{model.redirectButtonText || "Continue now"}</a> : null}
            {!waitingPosition && medical.submitButton}
            {(!medical.active || medical.confirmed) && model.whatsappGroupUrl && !waitingPosition ? (
              <a
                className="mt-5 inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-black text-white shadow-sm hover:bg-emerald-700"
                href={model.whatsappGroupUrl}
                rel="noreferrer"
                target="_blank"
              >
                {(!model.redirectUrl && model.redirectButtonText) || "Join WhatsApp Group Now"}
              </a>
            ) : null}
            {model.allowDuplicate ? (
              <button className="mt-3 min-h-[48px] w-full rounded-2xl border border-slate-200 bg-white px-5 py-3 text-sm font-black text-slate-700 hover:bg-slate-50" onClick={submitAnotherResponse} type="button">
                Submit another response
              </button>
            ) : null}
            <p className="mt-3 text-xs font-semibold text-slate-400">{model.allowDuplicate ? "Multiple responses are enabled for this form." : "One response is allowed per mobile number for this workshop batch."}</p>
          </div>
        </div>
      ) : null}
    </main>
  );
}

function RenderField({
  accent,
  field,
  onChange,
  onToggle,
  radiusClass,
  dependentOptions,
  loading,
  phoneCountry,
  onPhoneCountryChange,
  disabled,
  value
}: {
  accent: string;
  field: BuilderField;
  onChange: (value: string) => void;
  onToggle: (option: string) => void;
  radiusClass: string;
  dependentOptions?: readonly string[];
  loading?: boolean;
  phoneCountry?: string;
  onPhoneCountryChange?: (country: string) => void;
  disabled?: boolean;
  value: string;
}) {
  if (field.type === "heading") {
    return <h3 className="md:col-span-2 border-b border-slate-100 pb-1 text-base font-black text-slate-900">{field.label}</h3>;
  }

  const labelNode = (
    <span className="mb-2 block text-sm font-black text-slate-700">
      {field.label}
      {field.required ? <span style={{ color: accent }}> *</span> : null}
    </span>
  );
  const inputClass = `w-full border border-slate-200 bg-slate-50/50 px-4 py-3 text-base sm:text-sm font-semibold outline-none transition-all focus:border-slate-300 focus:bg-white focus:ring-4 focus:ring-slate-100 ${radiusClass}`;
  const wide = field.type === "paragraph" || field.type === "radio" || field.type === "checkbox";

  let control: React.ReactNode;
  if (field.type === "paragraph") {
    control = <textarea className={inputClass} onChange={(event) => onChange(event.target.value)} placeholder={field.placeholder} rows={3} value={value} />;
  } else if (isHeightField(field.type, field.label)) {
    control = <HeightInput className={inputClass} onChange={onChange} value={value} />;
  } else if (field.role === "mobile") {
    control = <div className="flex gap-2">
      <select aria-label="Mobile country code" className={`${inputClass} !w-32 shrink-0 !px-2`} value={phoneCountry} onChange={event => onPhoneCountryChange?.(event.target.value)}>
        {PHONE_COUNTRY_OPTIONS.map(country => <option key={country.code} value={country.code}>{country.code} +{country.callingCode}</option>)}
      </select>
      <input aria-label={field.label} autoComplete="tel-national" className={`${inputClass} min-w-0`} type="tel" inputMode="tel" placeholder="Mobile number" value={value} onChange={event => onChange(event.target.value)} />
    </div>;
  } else if (field.type === "dropdown" && ["country", "state", "city"].includes(field.role ?? "")) {
    control = <LocationSearchSelect
      key={`${field.id}-${disabled}-${dependentOptions?.[0] ?? ""}`}
      label={field.label}
      className={inputClass}
      disabled={disabled}
      loading={loading}
      options={dependentOptions ?? field.options ?? []}
      onChange={onChange}
      value={value}
      placeholder={disabled ? (field.role === "city" ? "Select state first" : "Select country first") : `Type to search ${field.label.toLowerCase()}…`}
    />;
  } else if (field.type === "dropdown") {
    const isOther = value.startsWith("Other: ");
    control = (
      <div className="space-y-2">
        <select className={inputClass} disabled={disabled} onChange={(event) => onChange(event.target.value === "__other" ? "Other: " : event.target.value)} value={isOther ? "__other" : value}>
          <option value="">{disabled ? (field.role === "city" ? "Select state first" : "Select country first") : loading ? "Loading cities…" : "Select…"}</option>
          {(dependentOptions ?? field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
          {field.allowOther ? <option value="__other">Other</option> : null}
        </select>
        {field.allowOther && isOther ? (
          <input
            className={inputClass}
            onChange={(event) => onChange(`Other: ${event.target.value}`)}
            placeholder="Please specify"
            value={value.replace(/^Other: /, "")}
          />
        ) : null}
      </div>
    );
  } else if (field.type === "radio" || field.type === "checkbox") {
    const selected = value.split(" | ").filter(Boolean);
    const otherValue = selected.find((item) => item.startsWith("Other: ")) ?? "";
    control = (
      <div className="space-y-2">
        {(field.options ?? []).map((option) => (
          <label className="flex min-h-[44px] items-center gap-3 text-sm font-semibold text-slate-700" key={option}>
            <input
              checked={field.type === "radio" ? value === option : selected.includes(option)}
              className="size-5"
              name={field.id}
              onChange={() => (field.type === "radio" ? onChange(option) : onToggle(option))}
              style={{ accentColor: accent }}
              type={field.type === "radio" ? "radio" : "checkbox"}
            />
            {option}
          </label>
        ))}
        {field.allowOther ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <label className="flex min-h-[40px] items-center gap-3 text-sm font-semibold text-slate-700">
              <input
                checked={field.type === "radio" ? value.startsWith("Other: ") : Boolean(otherValue)}
                className="size-5"
                name={field.id}
                onChange={() => (field.type === "radio" ? onChange("Other: ") : onToggle(otherValue || "Other: "))}
                style={{ accentColor: accent }}
                type={field.type === "radio" ? "radio" : "checkbox"}
              />
              Other
            </label>
            {(field.type === "radio" ? value.startsWith("Other: ") : Boolean(otherValue)) ? (
              <input
                className={`${inputClass} mt-2 bg-white`}
                onChange={(event) => {
                  const nextOther = `Other: ${event.target.value}`;
                  if (field.type === "radio") {
                    onChange(nextOther);
                    return;
                  }
                  const withoutOther = selected.filter((item) => !item.startsWith("Other: "));
                  onChange([...withoutOther, nextOther].filter(Boolean).join(" | "));
                }}
                placeholder="Please specify"
                value={(field.type === "radio" ? value : otherValue).replace(/^Other: /, "")}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    );
  } else if (isBirthdateField(field)) {
    control = <BirthdateInput className={inputClass} label={field.label} value={value} onChange={onChange} />;
  } else {
    const inputType = field.type === "email" ? "email" : field.type === "number" ? "number" : field.type === "date" ? "date" : "text";
    control = (
      <input
        className={inputClass}
        inputMode={field.type === "mobile" ? "tel" : field.type === "number" ? "numeric" : undefined}
        onChange={(event) => onChange(event.target.value)}
        placeholder={field.placeholder}
        type={inputType}
        value={value}
      />
    );
  }

  if (isBirthdateField(field) || isHeightField(field.type, field.label) || (field.type === "dropdown" && ["country", "state", "city"].includes(field.role ?? ""))) {
    return <div className={`block ${wide ? "md:col-span-2" : ""}`}>{labelNode}{control}</div>;
  }
  return <label className={`block ${wide ? "md:col-span-2" : ""}`}>{labelNode}{control}</label>;
}
