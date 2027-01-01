export type ModuleKey =
  | "home"
  | "crm"
  | "sales"
  | "workshops"
  | "funnels"
  | "payments"
  | "marketing"
  | "reports"
  | "support"
  | "team"
  | "ai"
  | "settings";

export type LeadStage =
  | "New Leads"
  | "Contacted"
  | "Not Contacted but Msg Sent"
  | "Qualified"
  | "Proposal"
  | "Won"
  | "Lost";

export type LeadPriority = "Hot" | "Warm" | "Cold";

export type LeadActivityType = "created" | "note" | "call" | "whatsapp" | "assignment" | "stage" | "follow_up" | "meeting" | "scorecard" | "conversion" | "block";

export interface LeadActivity {
  id: string;
  type: LeadActivityType;
  message: string;
  createdAt: string;
  createdBy?: string;
}

export interface LeadFollowUp {
  id: string;
  dueAt: string;
  type: "Call" | "WhatsApp" | "Meeting" | "Send Information" | "Partner Call" | "Payment Follow-up";
  note: string;
  completed: boolean;
  completedAt?: string;
  createdAt: string;
}

export interface SalesTeamUser {
  // Server-side link. Linked logins use CallFlow's credential exclusively.
  callFlow?: { userId: string; tenantId: string; membershipId: string; managed: boolean };
  id: string;
  salesPersonId: string;
  name: string;
  email: string;
  mobile: string;
  passwordHash: string;
  active: boolean;
  canViewOther: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
  loginCount: number;
  permissions?: SalesPermission[];
  roles?: CrmTeamRole[];
}

export type SalesPermission = "crm_today" | "lead_details" | "follow_ups" | "sales_sessions" | "crm_analytics";
export type CrmTeamRole = "sales" | "observer";

export type PaymentStatus = "Paid" | "Due" | "Overdue" | "Failed" | "Refunded";

export type Channel = "WhatsApp" | "Email" | "SMS" | "Call" | "Landing Page";

export interface Lead {
  attendanceSessionId?: string;
  previousSalesPersonIds?: string[];
  id: string;
  name: string;
  mobile: string;
  email: string;
  city: string;
  state: string;
  country: string;
  source: string;
  stage: LeadStage;
  assignedTo: string;
  assignedSalesPersonId?: string;
  assignedSalesPersonCode?: string;
  blocked?: boolean;
  blockedAt?: string;
  blockedBy?: string;
  blockReason?: string;
  score: number;
  revenuePotential: number;
  notes: string[];
  noteFields?: import("./crm-note-fields").NoteField[];
  callHistory: string[];
  whatsappHistory: string[];
  workshopsAttended: string[];
  paymentHistory: string[];
  certificates: string[];
  familyAccounts: string[];
  tags: string[];
  createdAt: string;
  nextFollowUp: string;
  bestTime: string;
  priority?: LeadPriority;
  interest?: string;
  lostReason?: string;
  doNotCall?: boolean;
  updatedAt?: string;
  lastActivityAt?: string;
  sourceDetails?: string[];
  activities?: LeadActivity[];
  followUps?: LeadFollowUp[];
  convertedClientId?: string;
  preQualification?: {
    turnoverOption: string;
    teamSizeOption: string;
    timeFreedomOption: string;
    vintageOption: string;
  };
}

export interface Workshop {
  id: string;
  title: string;
  slug: string;
  type: "Online" | "Offline" | "Hybrid";
  price: number;
  trainer: string;
  status: "Draft" | "Live" | "Completed";
  city: string;
  startDate: string;
  capacity: number;
  registrations: number;
  waitlist: number;
  revenue: number;
  feedbackScore: number;
  tag?: string;
  tags?: string[];
}

export interface Batch {
  id: string;
  workshopId: string;
  name: string;
  startDate: string;
  endDate: string;
  capacity: number;
  attendanceRate: number;
}

export type WorkshopBatchStatus = "draft" | "open" | "completed" | "cancelled";
export type IntroductionSessionStatus = "draft" | "published" | "completed" | "cancelled";

export interface WorkshopIntroductionSession {
  id: string;
  title: string;
  sessionDate: string;
  startTime?: string;
  endTime?: string;
  venue?: string;
  zoomJoinUrl?: string;
  facilitator?: string;
  capacity?: number;
  status: IntroductionSessionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface WorkshopBatch {
  id: string;
  name: string;
  code?: string;
  startDate?: string;
  endDate?: string;
  venue?: string;
  facilitator?: string;
  capacity?: number;
  status: WorkshopBatchStatus;
  introductionSessions: WorkshopIntroductionSession[];
  createdAt: string;
  updatedAt: string;
}

export interface Payment {
  id: string;
  clientName: string;
  mobile: string;
  workshop: string;
  amount: number;
  status: PaymentStatus;
  method: string;
  dueInDays: number;
  paidAt?: string;
}

export interface Campaign {
  id: string;
  name: string;
  type: Channel;
  audience: string;
  status: "Draft" | "Active" | "Scheduled" | "Paused";
  sent: number;
  conversion: number;
  revenue: number;
}

export interface Ticket {
  id: string;
  client: string;
  subject: string;
  priority: "Low" | "Medium" | "High" | "Urgent";
  status: "Open" | "In Progress" | "Resolved";
  owner: string;
  satisfaction: number;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  city: string;
  target: number;
  achieved: number;
  conversions: number;
  calls: number;
  incentives: number;
  attendance: number;
}

export interface ActivityLog {
  id: string;
  actor: string;
  action: string;
  meta: string;
  createdAt: string;
}

export interface RevenuePoint {
  day: string;
  revenue: number;
}

export interface Kpi {
  label: string;
  value: string;
  delta: string;
  helper: string;
  tone: "mint" | "ai" | "saffron" | "slate";
}

export interface RegistrationEntry {
  crmAssignmentStatus?: "assigned" | "pending" | "failed";
  crmAssignmentReason?: string;
  crmAssignmentCheckedAt?: string;
  crmLeadId?: string;
  crmSalesPersonId?: string;
  crmSalesPersonName?: string;
  attendanceSessionId?: string;
  assignedSalesPersonId?: string;
  assignedTo?: string;
  attendanceBySession?: Record<string, { status: "checked_in" | "late" | "joined_zoom" | "completed" | "absent"; updatedAt: string; updatedBy: string }>;
  attendanceHistory?: Array<{ id: string; sessionId: string; status: string; previousStatus: string; updatedAt: string; updatedBy: string; previousEntries: AttendanceEntry[] }>;
  id: string;
  workshopId: string;
  workshopSlug: string;
  workshopTitle: string;
  fullName: string;
  mobile: string;
  email: string;
  city: string;
  facilitator?: string;
  manualPaymentIds?: string[];
  paymentMode: "Full" | "Part";
  amountPaid: number;
  amountDue: number;
  status: "Paid" | "Due";
  whatsappVerificationStatus?: "verified" | "not_verified" | "not_required";
  source?: "registration_link" | "landing_page" | "manual" | "WhatsApp";
  landingPageSlug?: string;
  createdAt: string;
  batch?: string;
  batchId?: string;
  introductionSessionId?: string;
  answers?: Record<string, string>;
  confirmationStatus?: RegistrationConfirmationStatus;
  confirmationNote?: string;
  confirmationUpdatedAt?: string;
  confirmationUpdatedBy?: string;
  isRepeater?: boolean;
  repeaterDetectedAt?: string;
  repeaterSourceRegistrationId?: string;
  repeaterSourceWorkshopId?: string;
  repeaterSourceWorkshopTitle?: string;
  carriedForwardFromRegistrationId?: string;
  carriedForwardToWorkshopId?: string;
  carriedForwardToWorkshopTitle?: string;
  confirmationHistory?: RegistrationConfirmationActivity[];
  registrationStatus?: "confirmed" | "waiting";
  waitingReason?: "eligibility_pending" | "attendance_pending" | "session_mismatch" | "invalid_referral" | "capacity" | "manual" | "repeater_review";
  confirmationSource?: "attendance" | "referral" | "attendance_and_referral" | "manual";
  requiredAttendanceSessionId?: string;
  attendanceMatched?: boolean;
  referralCode?: string;
  referralCodeId?: string;
  referrerName?: string;
  registrationNumber?: string;
  waitingPosition?: number;
  confirmationWhatsappSentAt?: string;
  confirmationWhatsappStatus?: "sent" | "failed" | "not_configured";
  confirmationWhatsappError?: string;
  waitingWhatsappSentAt?: string;
  waitingWhatsappStatus?: "sent" | "failed" | "not_configured";
  waitingWhatsappError?: string;
  referrerWaitingWhatsappSentAt?: string;
  referrerWaitingWhatsappStatus?: "sent" | "failed" | "not_configured";
  referrerWaitingWhatsappError?: string;
  mfwSyncStatus?: "not_required" | "pending" | "synced" | "failed";
  mfwSyncOnly?: boolean;
  mfwPreviousRegistrationNumbers?: string[];
  mfwSyncError?: string;
  mfwSyncedAt?: string;
  mfwUserId?: string;
  mfwParticipantId?: string;
  mfwWorkshopEventId?: string;
  medicalSlotAccess?: string;
  medicalBookingKey?: string;
  medicalBookingState?: "choose_slot" | "review";
  medicalBookingReceipt?: { id: string; startsAt: string; endsAt: string };
  medicalReportStatus?: "yes" | "no";
  medicalReportUpdatedAt?: string;
  medicalReportUpdatedBy?: string;
}

export type RegistrationConfirmationStatus =
  | "pending"
  | "confirmed"
  | "not_confirmed"
  | "no_answer"
  | "callback"
  | "cancelled"
  | "carried_forward"
  | "repeater"
  | (string & {});

export interface RegistrationConfirmationActivity {
  id: string;
  action: "status" | "note" | "carry_forward" | "repeater";
  status: RegistrationConfirmationStatus;
  note?: string;
  targetWorkshopId?: string;
  targetWorkshopTitle?: string;
  actorGrantId: string;
  actorName: string;
  createdAt: string;
}

export interface ResponseAccessPermissions {
  exportCsv: boolean;
  manageConfirmations: boolean;
  revealContact: boolean;
  viewAnswers: boolean;
}

export interface ResponseAccessGrant {
  id: string;
  token: string;
  recipientName: string;
  recipientContact?: string;
  workshopIds: string[];
  workshopNames: string[];
  registrationIds?: string[];
  permissions: ResponseAccessPermissions;
  active: boolean;
  expiresAt?: string;
  pinHash: string;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt?: string;
  accessCount: number;
}

export type ResponseAccessGrantSummary = Omit<ResponseAccessGrant, "pinHash"> & {
  hasAccessCode: boolean;
};

export type LandingPageTemplate = "wellness" | "event" | "executive";

export interface LandingPageFaq {
  id: string;
  question: string;
  answer: string;
}

export interface LandingPageRecord {
  id: string;
  workshopId: string;
  workshopName: string;
  workshopSlug: string;
  slug: string;
  headline: string;
  subheadline: string;
  description: string;
  heroImageUrl?: string;
  logoUrl?: string;
  ctaLabel: string;
  highlights: string[];
  schedule?: string;
  venue?: string;
  facilitator?: string;
  testimonialQuote?: string;
  testimonialAuthor?: string;
  faqs: LandingPageFaq[];
  template: LandingPageTemplate;
  accentColor: string;
  backgroundColor: string;
  published: boolean;
  createdAt: string;
  updatedAt: string;
}

export type BuilderFieldType =
  | "short_text"
  | "paragraph"
  | "email"
  | "mobile"
  | "number"
  | "height"
  | "date"
  | "time"
  | "dropdown"
  | "radio"
  | "checkbox"
  | "yes_no"
  | "rating"
  | "consent"
  | "heading"
  | "divider";

export type BuilderFormMode = "classic" | "steps" | "guided";

export type BuilderVisibilityOperator = "equals" | "not_equals" | "contains" | "answered" | "not_answered";

export interface BuilderFieldVisibility {
  fieldId: string;
  operator: BuilderVisibilityOperator;
  value?: string;
}

export interface BuilderField {
  id: string;
  type: BuilderFieldType;
  label: string;
  placeholder?: string;
  required?: boolean;
  options?: string[];
  allowOther?: boolean;
  visibility?: BuilderFieldVisibility;
  helpText?: string;
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  width?: "full" | "half";
  /** Maps a field to a core registration column so reports keep working. */
  role?: "name" | "mobile" | "email" | "country" | "state" | "city";
}

export interface BuilderTheme {
  fontFamily: string;
  fontSize: number;
  accent: string;
  titleBold: boolean;
  titleItalic: boolean;
  align: "left" | "center";
  backgroundColor?: string;
  surfaceColor?: string;
  fieldRadius?: "soft" | "rounded" | "square";
  bannerUrl?: string;
  logoUrl?: string;
  logoAlign?: "left" | "center" | "right";
  logoSize?: number;
}

export interface FormAnalyticsRecord {
  completions: number;
  dropOffByField: Record<string, number>;
  formId: string;
  starts: number;
  updatedAt: string;
  views: number;
  workshopId: string;
  workshopSlug: string;
}

export interface PaymentTier {
  id: string;
  label: string;
  fee: number;
}

export interface ReferralCodeConfig {
  id: string;
  code: string;
  referrerName: string;
  active: boolean;
  validFrom?: string;
  expiresAt?: string;
  maxUses?: number;
  maxUsesPerMobile?: number;
  notes?: string;
}

export interface BuilderForm {
  id: string;
  workshopId: string;
  workshopName: string;
  workshopSlug: string;
  batch: string;
  batchId?: string;
  introductionSessionId?: string;
  title: string;
  tagline?: string;
  description: string;
  mode?: BuilderFormMode;
  theme: BuilderTheme;
  paid: boolean;
  fee: number;
  partPayment: boolean;
  otpRequired?: boolean;
  otpFallbackEnabled?: boolean;
  otpFallbackCodeHash?: string;
  tiers?: PaymentTier[];
  highlights?: string[];
  whatsappGroupUrl?: string;
  whatsappSenderId?: string;
  whatsappConfirmationEnabled?: boolean;
  manualWhatsappTemplate?: string;
  manualWhatsappStartDate?: string;
  whatsappConfirmationTemplate?: string;
  whatsappConfirmationMediaUrl?: string;
  whatsappConfirmationBodyValues?: string[];
  whatsappConfirmationHeaderType?: "none" | "image" | "document" | "video";
  whatsappConfirmationLanguage?: string;
  whatsappConfirmationButtonValues?: string[];
  whatsappWaitingTemplate?: string;
  whatsappWaitingMediaUrl?: string;
  whatsappWaitingBodyValues?: string[];
  whatsappWaitingHeaderType?: "none" | "image" | "document" | "video";
  whatsappWaitingLanguage?: string;
  whatsappWaitingButtonValues?: string[];
  whatsappReferrerWaitingTemplate?: string;
  whatsappReferrerWaitingMediaUrl?: string;
  whatsappReferrerWaitingBodyValues?: string[];
  whatsappReferrerWaitingHeaderType?: "none" | "image" | "document" | "video";
  whatsappReferrerWaitingLanguage?: string;
  whatsappReferrerWaitingButtonValues?: string[];
  submitButtonText?: string;
  allowDuplicate?: boolean;
  responseLimit?: number;
  closedMessage?: string;
  requireAttendanceForConfirmation?: boolean;
  attendanceOnlyConfirmation?: boolean;
  requiredAttendanceSessionId?: string;
  allowReferralConfirmation?: boolean;
  referralCodes?: ReferralCodeConfig[];
  eligibilityWaitingMessage?: string;
  registrationCapacity?: number;
  waitingMode?: boolean;
  waitingTitle?: string;
  waitingMessage?: string;
  repeaterSourceWorkshopIds?: string[];
  repeaterWaitingMode?: boolean;
  fields: BuilderField[];
  updatedAt: string;
}

export interface AttendanceSession {
  id: string;
  workshopId: string;
  workshopName: string;
  workshopSlug: string;
  slug: string;
  title: string;
  description: string;
  sessionDate: string;
  startTime?: string;
  endTime?: string;
  whatsappThankYouTemplate?: string;
  batch?: string;
  batchId?: string;
  introductionSessionId?: string;
  facilitator?: string;
  venue?: string;
  zoomJoinUrl?: string;
  openDaysBefore?: number;
  openMinutesBefore?: number;
  lateAfterMinutes?: number;
  closeMinutesAfter?: number;
  redirectDelaySeconds?: number;
  allowDuplicate?: boolean;
  responseLimit?: number;
  closedMessage?: string;
  successMessage?: string;
  noZoomMessage?: string;
  submitButtonText?: string;
  formMode?: BuilderFormMode;
  theme?: BuilderTheme;
  minimumDurationMinutes?: number;
  published: boolean;
  fields: BuilderField[];
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceEntry {
  id: string;
  sessionId: string;
  sessionSlug: string;
  workshopId: string;
  workshopName: string;
  attendeeName: string;
  mobile: string;
  email?: string;
  city?: string;
  answers?: Record<string, string>;
  submittedAt: string;
  status?: "checked_in" | "late" | "joined_zoom" | "completed";
  checkInAt?: string;
  joinedZoomAt?: string;
  leftZoomAt?: string;
  durationMinutes?: number;
  batch?: string;
  batchId?: string;
  introductionSessionId?: string;
  source?: "attendance_form" | "manual" | "zoom_webhook";
}

export interface AttendanceTeamPermissions {
  revealContact: boolean;
  exportCsv: boolean;
  viewAnswers: boolean;
  editAttendance: boolean;
  deleteResponses: boolean;
}

export interface AttendanceTeamUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  sessionIds: string[];
  permissions: AttendanceTeamPermissions;
  active: boolean;
  expiresAt?: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
  loginCount: number;
}

export type AttendanceTeamUserSummary = Omit<AttendanceTeamUser, "passwordHash"> & {
  hasPassword: boolean;
};
