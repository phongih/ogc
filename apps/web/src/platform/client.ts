/*
 * Platform API client (ADR-040 §5: the `http` side; no mock, no fixture). Same origin: nginx
 * proxies `/v1/…` on app.ogc.eduos.vn to the API. Every call carries the grant and the
 * organization; every write carries a fresh Idempotency-Key. Domain refusals come back in the
 * contract's result shapes (ScheduleResult, RecordAttendanceResult) whatever the HTTP status.
 */
import type {
  StaffAccessView,
  CriteriaView,
  PlansView,
  MbPlanUnit,
  GradesRead,
  ClassGradebook,
  MyResults,
  ResultInput,
  ClassTermGrades,
  TermGradesStatus,
  ReportPeriodsView,
  ReportLearners,
  ReportCard,
  MyReportCards,
  ClassAtl,
  QaPeriodReport,
  QaReportsView,
  QaReportDetail,
  ContactInbox,
  ContactBookView,
  ConferencesOverview,
  ChatConfirmList,
  ChatList,
  ChatPerson,
  ChatSearchHit,
  ChatMyActions,
  ChatDecisionList,
  ChatMeetingList,
  ChatThreadView,
  ConferenceDetail,
  ConferenceEligible,
  ConferenceInvitePreview,
  FamilyConferences,
  ContactDailyView,
  ConductOverview,
  LearnerConductView,
  ConductRatingsView,
  AwardsOverview,
  AwardSuggestion,
  LearnerAwardsView,
  SchoolFeesView,
  SchoolFeeOptins,
  SchoolFeeGenerate,
  SchoolFeeImportResult,
  GdptClassMarks,
  HocBaView,
  MyHocBa,
  ReleasedHocBa,
  StudentProfile,
  AttendanceIntel,
  AttendanceRules,
  ClassAttendanceRead,
  BehaviourRead,
  StudentBehaviour,
  SchoolClassList,
  K12WorkforceView,
  K12PlanView,
  K12ScenarioInput,
  K12ScenarioSummary,
  K12HiringView,
  SiteImage,
  SitePage,
  SitePageInput,
  SiteRegistrations,
  SiteWpCheck,
  SiteWpView,
  SiteDomainsView,
  SiteDomainCheck,
  SiteWpStart,
  SiteRegistrationStatus,
  SiteSettings,
  SiteView,
  Txt,
  K12PositionView,
  IbAssignResult,
  IbManagerView,
  CoreKind,
  CoreRoster,
  ProjectKind,
  ProjectRoster,
  ProjectWorksheet,
  CoreWorksheet,
  PortfolioClassRoster,
  PortfolioCreated,
  PortfolioFeed,
  PortfolioEvidence,
  PortfolioTargets,
  ClassPortfolioEvidence,
  PortfolioSettings,
  PortfolioView,
  StudentAssignments,
  StudentAttendance,
  ClassPeriodAttendance,
  ClassesPeriodAttendance,
} from "@ogc/contracts";
import type {
  ActionLogEntry,
  EngineEvent,
  EngineNotification,
  JobStatus,
  Rule,
  RuleUpdate,
  RuleUpdateResult,
  LearnerProfile,
  MasteryConfidence,
  StudentCard,
  LearnerStudioProgress,
  MyClassCourse,
  MyLessonView,
  MyReferrals,
  ReferralLead,
  ReferralProgram,
  GrowthResult,
  GrowthMetrics,
  BrandAdmin,
  GamificationSettings,
  GamificationUpdate,
  GamificationUpdateResult,
  LearnerGamification,
  BrandProfileInput,
  BrandResult,
  CredentialClaim,
  MyPublicProfile,
  MyPublicProfileInput,
  PublicBrand,
  ShowcaseDetail,
  ShowcaseEnquiry,
  PublicLearnCourse,
  ShowcaseOrg,
  ShowcasePage,
  ShowcaseSettings,
  CourseSpeakingReviewItem,
  SpeakingReviewQueue,
  MissionReviewItem,
  MissionReviewQueue,
  StudioCourse,
  StudioOverview,
  StudioResult,
  AuthoredCourseDetail,
  AuthoredCourseSummary,
  AuthoringResult,
  CourseCoverInput,
  CourseAssignView,
  LearnerShop,
  DashboardView,
  TeachingOverview,
  Letter,
  LettersView,
  MyNotifyView,
  NotifyAdminView,
  NotifyEvent,
  MyWords,
  ShopAdmin,
  SchoolMascot,
  SchoolBranding,
  AvatarsView,
  AttendanceOverview,
  AttendanceHistory,
  MyAttendance,
  MySchedule,
  TeachClass,
  LiveSeat,
  LiveDisplay,
  ClassReport,
  MyPackages,
  EduPackage,
  SchoolOverview,
  SchoolYearDetail,
  StandardsView,
  ContentCourse,
  ContentView,
  CoverageView,
  CrosswalkView,
  GenerateResult,
  ManagebacView,
  PeoplePlan,
  StructurePlan,
  TimetableImportResult,
  StudentsPlan,
  UnitTemplateView,
  UnitTemplate,
  CourseUnitsView,
  SchoolPositions,
  StudentsRead,
  StudentsStepResult,
  HomeroomDay,
  HomeroomMonth,
  TimetableClash,
  TimetableView,
  PromotionPlan,
  ProgrammePreset,
  AdvisorRole,
  ClassTeacherRole,
  StudentStatus,
  DisplayRole,
  DisplayView,
  DisplayPulse,
  MyLiveClass,
  LiveView,
  LivePulse,
  LiveState,
  MyChild,
  ExcuseResult,
  AvatarPreset,
  ChildCourses,
  LibraryImage,
  UnsplashHit,
  CourseContent,
  AccessAdminView,
  ActivityEntry,
  BatchCandidate,
  CommissionEntry,
  Partner,
  PartnerFit,
  PartnersOverview,
  PartnersResult,
  PartnerTrend,
  ReportRow,
  SettlementBatch,
  TierRuleDraft,
  BillingResult,
  FeeLine,
  FeeLineDraft,
  Invoice,
  MyBilling,
  Payment,
  PaymentMethod,
  Receivables,
  AdmissionsDashboard,
  AdmissionsResult,
  Lead,
  LeadActivityKind,
  LeadDraft,
  LeadStage,
  ScoringSettings,
  Employment,
  LoadCandidate,
  WorkforceOverview,
  WorkforceResult,
  WorkforceSettings,
  MakeupBoard,
  MakeupItem,
  MakeupItemResult,
  MakeupOption,
  MakeupResult,
  AttendanceMark,
  PolicyInput,
  PolicyResult,
  PolicyRule,
  AttendanceSummaryRow,
  ClassAttendanceGrid,
  ClassInfo,
  QaCompliance,
  ClassTasksView,
  MbUnitsState,
  AttendanceRead,
  TasksRead,
  UnitsRead,
  UnitsReadNext,
  ClassUnitsView,
  ClassSession,
  OperationsOverview,
  RecordAttendanceResult,
  ScheduleResult,
  SessionAttendance,
} from "@ogc/contracts";
import type { PlatformSession } from "./session";

const BASE = (import.meta.env.VITE_OGC_API_BASE as string | undefined) ?? "";
/** PB-1: for links the browser loads itself (public images) */
export const API_BASE = BASE;
/** BR-1: a school's logo on its public pages (no sign-in). */
export const publicLogoUrl = (slug: string) =>
  `${API_BASE}/v1/public/showcase/${encodeURIComponent(slug)}/logo`;

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: unknown,
  ) {
    super(`api ${status}`);
  }
}

export interface Persona {
  principalId: string;
  orgId: string;
  orgName: string;
  displayName: string;
  role: string;
}

export interface MyClass {
  classId: string;
  className: string;
  centerName: string;
  learnerCount: number;
}

export interface IiosStatus {
  backend: "mock" | "kernel";
  directory: "kernel" | "seed" | "unknown";
  kernelOrgs: string[];
  devLogin: boolean;
  resolve: "ok";
  orgId: string;
  principalId: string;
  role: string;
  orgAdmin: boolean;
  activeCenter: string | null;
}

export type { StaffAccessView, StaffAccessRow, StaffRole } from "@ogc/contracts";

export interface MyAccess {
  role: string;
  orgAdmin: boolean;
  platformAdmin?: boolean;
  platformOrg?: boolean;
  iiosConsole?: boolean;
  narrowing: {
    state: string;
    name?: string;
    rules?: { action: string; readonlyFields?: string[] }[];
  };
  allowed: string[];
}

async function send(
  s: PlatformSession | null,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (s) {
    headers.authorization = `Bearer ${s.grant}`;
    headers["x-ogc-org"] = s.orgId;
  }
  if (method !== "GET") headers["idempotency-key"] = crypto.randomUUID();
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const parsed = await res.json().catch(() => null);
  return { status: res.status, body: parsed };
}

/** A read: anything but 200 is an error (401 sends the user back to sign in). */
async function read<T>(s: PlatformSession, path: string): Promise<T> {
  const r = await send(s, "GET", path);
  if (r.status !== 200) throw new ApiError(r.status, r.body);
  return r.body as T;
}

/** A write whose body is a contract result (`ok` true or false) for any 2xx–4xx answer. */
async function result<T extends { ok: boolean }>(
  s: PlatformSession,
  method: "POST" | "PUT" | "DELETE",
  path: string,
  body: unknown,
): Promise<T> {
  const r = await send(s, method, path, body);
  const b = r.body as T | null;
  if (b && typeof b === "object" && "ok" in b) return b;
  throw new ApiError(r.status, r.body);
}

/** A staff-only read: 403 (not staff) is "nothing to show", not an error. */
async function staffRead<T>(s: PlatformSession, path: string): Promise<T | null> {
  const r = await send(s, "GET", path);
  if (r.status === 403) return null;
  if (r.status !== 200) throw new ApiError(r.status, r.body);
  return r.body as T;
}

/** Public facts the API publishes (OGC-ADR-046 / -047). */
export interface PlatformHealth {
  ok: boolean;
  environment?: "staging" | "production";
  signIn?: {
    google: string;
    orgId: string;
    orgName: string;
    /** OGC-ADR-059: Zalo app id */ zalo?: string;
    /** SI-1 (OGC-ADR-086): the Microsoft 365 app's client id */ microsoft?: string;
    /** SI-1: sign-in with a code by e-mail is on */ emailCode?: boolean;
  };
  /** The public trial sign-up is open (OGC-ADR-057). */
  signup?: boolean;
}

/** Upgrade to a 12-month plan (OGC-ADR-058). */
export interface MySubscription {
  customer: {
    status: "trial" | "active" | "suspended" | "churned";
    plan: { code: string; name: string; maxLearners: number; maxCenters: number } | null;
    trialEndsOn: string | null;
    paidUntil: string | null;
    daysLeft: number | null;
  } | null;
  usage: { learners: number; centers: number };
  discountPct: number;
  termMonths: number;
  paymentsReady: boolean;
  plans: {
    code: string;
    name: string;
    description: string;
    monthlyVnd: number;
    annualVnd: number;
    fullVnd: number;
    maxLearners: number;
    maxCenters: number;
    fits: boolean;
  }[];
  invoice: {
    id: string;
    number: string;
    planCode: string;
    planName: string;
    amountVnd: number;
    status: "issued" | "paid";
    dueOn: string;
    paidOn: string | null;
    bank: { bin: string; accountNo: string; accountName: string } | null;
    vietqr: string | null;
  } | null;
}

/** Trial sign-up (OGC-ADR-057). */
export interface SignupForm {
  idToken: string;
  orgName: string;
  centerName: string;
  centerAddress: string;
  contactName: string;
  phone: string;
  learnersHint: number | null;
  note: string;
  terms: string;
}
export type SignupState = "pending" | "approved" | "provisioned" | "rejected" | "failed";
export interface SignupRequest {
  id: string;
  state: SignupState;
  email: string;
  contactName: string;
  phone: string;
  orgName: string;
  centerName: string;
  centerAddress: string;
  learnersHint: number | null;
  note: string;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  rejectReason: string | null;
  newOrgId: string | null;
  error: string | null;
}

/** User management (OGC-ADR-049). */
export type MemberRole = "admin" | "staff" | "teacher" | "learner" | "guardian";
export interface Member {
  id: string;
  name: string;
  role: MemberRole;
  email: string | null;
  signIn: "linked" | "invited" | "none";
  /** OGC-ADR-059: signs in with Zalo, or a link was sent and not used yet. */
  zalo?: "linked" | "code";
  /** K12-MB-3c: a parent's number from the school's records, masked ("•••• 670") */
  phoneMasked?: string;
  /** K12-MB-3c: the learner has a ManageBac photo; true when staff turned it off */
  photoOff?: boolean;
  classes: string[];
  children?: { learner: string; name: string; verified: boolean }[];
  /** Learners (ADR-050): the parent's consent, recorded by the center or given from an account. */
  consent?: {
    parent: boolean;
    center: {
      guardianName: string;
      method: ConsentMethod;
      note: string;
      recordedBy: string;
      recordedAt: string;
    } | null;
  } | null;
}
export type ConsentMethod = "paper" | "zalo" | "in_person" | "phone" | "other";
export interface DirectoryRequestView {
  id: string;
  kind: string;
  state: "pending" | "applied" | "rejected";
  error: string | null;
  createdAt: string;
  doneAt: string | null;
  payload: Record<string, unknown>;
}
export interface MembersView {
  centers: { id: string; name: string }[];
  members: Member[];
  /** owner 30/12: people whose access was removed, to restore */
  removed?: { id: string; name: string; role: string | null; email: string | null; at: string }[];
  classes: {
    id: string;
    name: string;
    center: string;
    teacher: string | null;
    learners: string[];
  }[];
  requests: DirectoryRequestView[];
}

/** Guardian consent: the exact text (and its hash) and, per child, whether it was given. */
export interface ConsentView {
  text: { version: string; sha256: string; body: string } | null;
  learners: { id: string; name: string; consented: boolean }[];
}

/** What a real sign-in returns: the IIOS grant and the role IIOS resolved for it. */
export interface OrgChoice {
  orgId: string;
  orgName: string | null;
}
export interface SignedIn {
  grant: string;
  expiresAt: string;
  orgId: string;
  orgName: string | null;
  principalId: string;
  displayName: string;
  role: string;
  orgAdmin: boolean;
}

// ── appearance (owner 20/12) ─────────────────────────────────────────────────────────────────
export type Background =
  | { kind: "preset"; id: string }
  | { kind: "image"; imageId: string }
  | { kind: "video"; videoId: string }
  | null;
export type ThemeChoice = "system" | "light" | "dark";
export type MotionChoice = "auto" | "off";
export interface AppearanceView {
  org: { background: Background };
  mine: { background: Background; theme: ThemeChoice; motion?: MotionChoice };
  images: { id: string; scope: "org" | "mine"; contentType: string; createdAt: string }[];
  videos?: {
    id: string;
    scope: "org" | "mine";
    contentType: string;
    hasPoster: boolean;
    createdAt: string;
  }[];
  canEditOrg: boolean;
}

/** A raw upload (video / poster bytes) with the grant. */
// ── setup wizards (OGC-ADR-051) ─────────────────────────────────────────────────────────────
export type DraftKind = "center" | "org";
export type DraftState = "draft" | "submitted" | "done" | "discarded";
export interface CenterInfoData {
  name?: string;
  address?: string;
  phone?: string;
  hours?: string;
}
export interface RoomData {
  name: string;
  capacity: number;
}
export type Duty = "manager" | "staff" | "teacher";
export interface CenterPlanData {
  info?: CenterInfoData;
  rooms?: RoomData[];
  staff?: { id: string; duty: Duty }[];
  courses?: string[];
  classes?: { name: string; course?: string; teacher?: string }[];
}
export interface OrgPlanData {
  info?: { name?: string; slug?: string; phone?: string; taxCode?: string };
  brand?: { primaryColor?: string; accentColor?: string; tagline?: string; background?: string };
  admin?: { name?: string; email?: string };
  center?: { info?: CenterInfoData; rooms?: RoomData[] };
}
export interface DraftSummary {
  id: string;
  kind: DraftKind;
  step: number;
  state: DraftState;
  name: string;
  updatedAt: string;
  result: Record<string, unknown> | null;
}
export interface Draft<D = Record<string, unknown>> extends DraftSummary {
  data: D;
  createdBy: string;
  submittedAt: string | null;
}
export interface SetupView {
  platformAdmin: boolean;
  platformOrg?: boolean;
  drafts: DraftSummary[];
  centers: {
    id: string;
    name: string;
    address: string;
    phone: string;
    hours: string;
    openedAt: string | null;
    rooms: RoomData[];
    /** UI-6 */
    classes?: number;
    learners?: number;
  }[];
  people: { id: string; name: string; role: "admin" | "staff" | "teacher" }[];
  courses: { id: string; code: string; name: string }[];
}

// ── OGC business management (OGC-ADR-053) ───────────────────────────────────────────────────
export type CustomerStatus = "trial" | "active" | "suspended" | "churned";
export interface BizPlan {
  code: string;
  name: string;
  priceVnd: number;
  maxLearners: number;
  maxCenters: number;
  description: string;
  active: boolean;
  sort: number;
}
export interface BizCustomer {
  orgId: string;
  name: string;
  status: CustomerStatus;
  planCode: string | null;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  taxCode: string;
  notes: string;
  startedOn: string;
  trialEndsOn: string | null;
  churnedOn: string | null;
  paidUntil?: string | null;
  usage: { learners: number; centers: number } | null;
  overLimit: boolean;
  trialEnded: boolean;
  outstandingVnd: number;
  overdue: boolean;
}
export interface BizSettings {
  bankBin: string;
  accountNo: string;
  accountName: string;
  invoicePrefix: string;
  dueDays: number;
  /** ADR-058: discount for paying 12 months at once (0–50 %). */
  annualDiscountPct?: number;
}
export interface BizView {
  today: string;
  settings: BizSettings;
  plans: BizPlan[];
  customers: BizCustomer[];
  candidates: { orgId: string; name: string | null; self: boolean }[];
  bank?: { sepay: boolean; unmatched: number };
  report: {
    mrrVnd: number;
    byStatus: Record<CustomerStatus, number>;
    outstandingVnd: number;
    overdueVnd: number;
    months: {
      period: string;
      invoicedVnd: number;
      collectedVnd: number;
      newCustomers: number;
      churned: number;
    }[];
  };
}
export interface BizInvoice {
  id: string;
  number: string;
  customerOrg: string;
  customerName: string;
  period: string;
  planCode: string;
  planName: string;
  amountVnd: number;
  status: "issued" | "paid" | "void";
  overdue: boolean;
  issuedOn: string;
  dueOn: string;
  paidOn: string | null;
  paidMethod: "transfer" | "cash" | "other" | null;
  paidRef: string | null;
  voidReason: string | null;
}
export interface BizInvoiceDetail extends BizInvoice {
  customer: { name: string; contactName: string; taxCode: string; email: string };
  bank: { bin: string; accountNo: string; accountName: string };
  vietqr: string | null;
}
export interface BankTxn {
  id: string;
  txnAt: string;
  gateway: string;
  amountVnd: number;
  content: string;
  reference: string;
  status: "matched" | "unmatched" | "assigned" | "ignored";
  reason: "no_invoice" | "amount_short" | "ambiguous" | "not_payable" | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
}
export interface PlatformOrgOverview {
  centers: number;
  classes: number;
  courses: number;
  teachers: number;
  learners: number;
  staff: number;
  invoices: number;
  lastActivity: string | null;
  bankAccount: boolean;
  sepay: boolean;
}
export interface PlatformOrg {
  orgId: string;
  name: string | null;
  customer: { status: CustomerStatus; plan: string | null } | null;
  overview: PlatformOrgOverview | null;
}
export interface PlatformOrgDetail extends PlatformOrg {
  /** PK-0 */
  packages?: EduPackage[];
  /** K12-MB-3a: the school's own learner limit (null = the package's) */
  maxLearners?: number | null;
  centers: {
    id: string;
    name: string;
    address: string;
    hours: string;
    openedAt: string | null;
    classes: number;
    rooms: number;
  }[];
}
export interface PlatformSystem {
  environment: string;
  backend: string;
  directory: string;
  kernelOrgs: string[];
  platformOrg: { orgId: string; name: string } | null;
  databaseMs: number;
  sepay: { ogcInvoices: boolean; lastTransferAt: string | null; toCheck: number };
  secretsKey: boolean;
  apiUptimeS: number;
}
export interface PaymentAccount {
  bankBin: string;
  accountNo: string;
  accountName: string;
  sepayOn: boolean;
  canEdit: boolean;
  secretsReady: boolean;
  webhookPath: string | null;
}
export interface TuitionTxn {
  id: string;
  txnAt: string;
  gateway: string;
  amountVnd: number;
  leftVnd: number;
  content: string;
  reference: string;
  status: "applied" | "unmatched" | "assigned" | "ignored";
  reason: "no_invoice" | "ambiguous" | "overpaid" | "invoice_closed" | null;
  invoiceNo: string | null;
  receiptNo: string | null;
}
export type CustomerInput = Pick<
  BizCustomer,
  | "name"
  | "status"
  | "planCode"
  | "contactName"
  | "contactPhone"
  | "contactEmail"
  | "taxCode"
  | "notes"
  | "trialEndsOn"
>;

async function ok(r: { status: number; body: unknown }, ...expect: number[]) {
  if (!expect.includes(r.status)) throw new ApiError(r.status, r.body);
  return r.body;
}

async function sendRaw(
  s: PlatformSession,
  method: "POST" | "PUT",
  path: string,
  type: string,
  body: Blob,
) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${s.grant}`,
      "x-ogc-org": s.orgId,
      "idempotency-key": crypto.randomUUID(),
      "content-type": type,
      accept: "application/json",
    },
    body,
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
}
const blobUrl = async (s: PlatformSession, path: string) => {
  const res = await fetch(`${BASE}${path}`, {
    headers: { authorization: `Bearer ${s.grant}`, "x-ogc-org": s.orgId },
  });
  if (!res.ok) throw new ApiError(res.status, null);
  return URL.createObjectURL(await res.blob());
};

export const platformApi = {
  appearance: (s: PlatformSession) => read<AppearanceView>(s, "/v1/appearance"),
  setMyAppearance: async (
    s: PlatformSession,
    v: { background?: Background; theme?: ThemeChoice; motion?: MotionChoice },
  ) => {
    const r = await send(s, "PUT", "/v1/appearance/mine", v);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  setOrgBackground: async (s: PlatformSession, background: Background) => {
    const r = await send(s, "PUT", "/v1/appearance/org", { background });
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  uploadBackground: async (s: PlatformSession, scope: "mine" | "org", dataUrl: string) => {
    const r = await send(s, "POST", "/v1/appearance/images", { scope, dataUrl });
    if (r.status !== 201) throw new ApiError(r.status, r.body);
    return r.body as { id: string };
  },
  deleteBackground: async (s: PlatformSession, id: string) => {
    const r = await send(s, "DELETE", `/v1/appearance/images/${encodeURIComponent(id)}`);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  uploadBackgroundVideo: async (
    s: PlatformSession,
    scope: "mine" | "org",
    file: Blob,
    type: string,
  ) => {
    const r = await sendRaw(s, "POST", `/v1/appearance/videos?scope=${scope}`, type, file);
    if (r.status !== 201) throw new ApiError(r.status, r.body);
    return r.body as { id: string };
  },
  setVideoPoster: async (s: PlatformSession, id: string, jpeg: Blob) => {
    const r = await sendRaw(
      s,
      "PUT",
      `/v1/appearance/videos/${encodeURIComponent(id)}/poster`,
      "image/jpeg",
      jpeg,
    );
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  deleteBackgroundVideo: async (s: PlatformSession, id: string) => {
    const r = await send(s, "DELETE", `/v1/appearance/videos/${encodeURIComponent(id)}`);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  backgroundVideoUrl: (s: PlatformSession, id: string) =>
    blobUrl(s, `/v1/appearance/videos/${encodeURIComponent(id)}`),
  backgroundPosterUrl: (s: PlatformSession, id: string) =>
    blobUrl(s, `/v1/appearance/videos/${encodeURIComponent(id)}/poster`),
  /** An uploaded image as an object URL (the request needs the grant, so no plain <img src>). */
  backgroundImageUrl: async (s: PlatformSession, id: string) => {
    const res = await fetch(`${BASE}/v1/appearance/images/${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${s.grant}`, "x-ogc-org": s.orgId },
    });
    if (!res.ok) throw new ApiError(res.status, null);
    return URL.createObjectURL(await res.blob());
  },
  health: async (): Promise<PlatformHealth> => {
    const r = await send(null, "GET", "/v1/health");
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as PlatformHealth;
  },
  /** Real sign-in: the Google ID token goes to IIOS through the API; IIOS decides. */
  /** With several organizations the answer is a choice (OGC-ADR-052); call again with the pick. */
  googleLogin: async (
    idToken: string,
    orgId?: string,
  ): Promise<SignedIn | { choose: OrgChoice[] }> => {
    const r = await send(null, "POST", "/v1/auth/google", orgId ? { idToken, orgId } : { idToken });
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as SignedIn | { choose: OrgChoice[] };
  },
  /** Sign-in with Zalo (OGC-ADR-059): Zalo's code + PKCE verifier (and a center's invite), or IIOS's ticket + the organization picked. */
  /** SI-1 (OGC-ADR-086): Microsoft 365 — a PKCE code, or the ticket after choosing an organization. */
  microsoftLogin: async (b: {
    code?: string;
    codeVerifier?: string;
    ticket?: string;
    orgId?: string;
  }): Promise<SignedIn | { choose: OrgChoice[]; ticket: string }> => {
    const r = await send(null, "POST", "/v1/auth/microsoft", b);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as SignedIn | { choose: OrgChoice[]; ticket: string };
  },
  /** SI-1: ask for a sign-in code by e-mail (the same answer for every address). */
  emailStart: async (email: string): Promise<void> => {
    const r = await send(null, "POST", "/v1/auth/email/start", { email });
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  emailLogin: async (b: {
    email?: string;
    code?: string;
    ticket?: string;
    orgId?: string;
  }): Promise<SignedIn | { choose: OrgChoice[]; ticket: string }> => {
    const r = await send(null, "POST", "/v1/auth/email/verify", b);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as SignedIn | { choose: OrgChoice[]; ticket: string };
  },
  /** SI-1: the Microsoft 365 tenants of the org (org admin): list, add a domain, remove a tenant. */
  msTenants: async (s: PlatformSession, op: { add?: string; remove?: string } = {}) => {
    const r = await send(s, "POST", "/v1/identity/microsoft-tenants", op);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as { tenants: { tenantId: string; domain: string; addedAt: string }[] };
  },
  zaloLogin: async (b: {
    code?: string;
    codeVerifier?: string;
    accessToken?: string;
    invite?: string;
    ticket?: string;
    orgId?: string;
  }): Promise<SignedIn | { choose: OrgChoice[]; ticket: string }> => {
    const r = await send(null, "POST", "/v1/auth/zalo", b);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as SignedIn | { choose: OrgChoice[]; ticket: string };
  },
  /** A one-time link for signing in with Zalo (staff for anyone; anyone for themselves). */
  zaloCode: async (
    s: PlatformSession,
    principalId?: string,
  ): Promise<{ code: string; expiresAt: string }> => {
    const r = await send(s, "POST", "/v1/identity/zalo-code", principalId ? { principalId } : {});
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as { code: string; expiresAt: string };
  },
  personas: async (): Promise<Persona[]> => {
    const r = await send(null, "GET", "/v1/dev/personas");
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as Persona[];
  },
  login: async (principalId: string, orgId: string) => {
    const r = await send(null, "POST", "/v1/dev/login", { principalId, orgId });
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as { grant: string; expiresAt: string; orgId: string };
  },
  myAccess: (s: PlatformSession) => read<MyAccess>(s, "/v1/me/access"),
  // AR-2: department roles of staff (org admins)
  staffRoles: (s: PlatformSession) => read<StaffAccessView>(s, "/v1/access/staff-roles"),
  setStaffRoles: (s: PlatformSession, principalId: string, roles: string[], centers: string[]) =>
    result<{ ok: boolean; reason?: string; detail?: string }>(
      s,
      "PUT",
      `/v1/access/staff/${encodeURIComponent(principalId)}/roles`,
      { roles, centers },
    ),
  /** Sign-out: IIOS revokes the grant. Best effort — the browser forgets the session anyway. */
  signout: async (s: PlatformSession): Promise<void> => {
    await fetch(`${BASE}/v1/auth/signout`, {
      method: "POST",
      headers: { authorization: `Bearer ${s.grant}` },
    }).catch(() => undefined);
  },
  // User management (OGC-ADR-049): changes are queued and applied by the directory worker.
  members: (s: PlatformSession) => read<MembersView>(s, "/v1/admin/members"),
  // The OGC Platform organization (OGC-ADR-056): super admins only.
  platformOrgs: (s: PlatformSession) => read<{ orgs: PlatformOrg[] }>(s, "/v1/platform/orgs"),
  platformOrg: (s: PlatformSession, id: string) =>
    read<PlatformOrgDetail>(s, `/v1/platform/orgs/${encodeURIComponent(id)}`),
  platformSystem: (s: PlatformSession) => read<PlatformSystem>(s, "/v1/platform/system"),
  // Trial sign-up (OGC-ADR-057).
  myTrial: (s: PlatformSession) =>
    read<{
      trial: { endsOn: string; daysLeft: number; maxLearners: number; maxCenters: number } | null;
      renewal?: { paidUntil: string; daysLeft: number };
    }>(s, "/v1/me/trial"),
  mySubscription: (s: PlatformSession) => read<MySubscription>(s, "/v1/me/subscription"),
  checkout: async (s: PlatformSession, planCode: string) =>
    ok(await send(s, "POST", "/v1/me/subscription/checkout", { planCode }), 200) as Promise<{
      ok: true;
      number: string;
      amountVnd: number;
    }>,
  signup: async (v: SignupForm) =>
    ok(await send(null, "POST", "/v1/public/signup", v), 200) as Promise<{
      ok: true;
      email: string;
    }>,
  signups: (s: PlatformSession) =>
    read<{
      signups: SignupRequest[];
      trial: { days: number; maxLearners: number; maxCenters: number };
      terms: string;
    }>(s, "/v1/platform/signups"),
  approveSignup: async (s: PlatformSession, id: string) =>
    ok(
      await send(s, "POST", `/v1/platform/signups/${encodeURIComponent(id)}/approve`, {}),
      200,
    ) as Promise<{ ok: true; orgId: string }>,
  rejectSignup: async (s: PlatformSession, id: string, reason: string) =>
    ok(
      await send(s, "POST", `/v1/platform/signups/${encodeURIComponent(id)}/reject`, { reason }),
      200,
    ),
  // Tuition paid by transfer (OGC-ADR-055).
  paymentAccount: (s: PlatformSession) => read<PaymentAccount>(s, "/v1/billing/payment-account"),
  savePaymentAccount: async (
    s: PlatformSession,
    v: { bankBin: string; accountNo: string; accountName: string; sepaySecret?: string },
  ) => ok(await send(s, "PUT", "/v1/billing/payment-account", v), 200),
  tuitionTxns: (s: PlatformSession, status = "") =>
    read<{ txns: TuitionTxn[] }>(s, `/v1/billing/bank-txns${status ? `?status=${status}` : ""}`),
  assignTuitionTxn: async (s: PlatformSession, id: string, invoiceId: string, amountVnd: number) =>
    ok(
      await send(s, "POST", `/v1/billing/bank-txns/${encodeURIComponent(id)}/assign`, {
        invoiceId,
        amountVnd,
      }),
      200,
    ),
  ignoreTuitionTxn: async (s: PlatformSession, id: string) =>
    ok(await send(s, "POST", `/v1/billing/bank-txns/${encodeURIComponent(id)}/ignore`), 200),
  // OGC business management (OGC-ADR-053): platform admins only.
  business: (s: PlatformSession) => read<BizView>(s, "/v1/business"),
  savePlan: async (s: PlatformSession, code: string, p: Omit<BizPlan, "code">) =>
    ok(await send(s, "PUT", `/v1/business/plans/${encodeURIComponent(code)}`, p), 200),
  addCustomer: async (
    s: PlatformSession,
    c: CustomerInput & { orgId: string; startedOn: string },
  ) => ok(await send(s, "POST", "/v1/business/customers", c), 201),
  saveCustomer: async (s: PlatformSession, orgId: string, c: CustomerInput) =>
    ok(await send(s, "PUT", `/v1/business/customers/${encodeURIComponent(orgId)}`, c), 200),
  bizInvoices: (
    s: PlatformSession,
    q: { period?: string; status?: string; customer?: string } = {},
  ) => {
    const p = new URLSearchParams(
      Object.entries(q).filter(([, v]) => !!v) as [string, string][],
    ).toString();
    return read<{ invoices: BizInvoice[] }>(s, `/v1/business/invoices${p ? `?${p}` : ""}`);
  },
  bizInvoice: (s: PlatformSession, id: string) =>
    read<BizInvoiceDetail>(s, `/v1/business/invoices/${encodeURIComponent(id)}`),
  issueInvoices: async (s: PlatformSession, period: string) =>
    (await ok(await send(s, "POST", "/v1/business/invoices/generate", { period }), 200)) as {
      created: number;
      skipped: number;
      numbers: string[];
    },
  bizPayInvoice: async (
    s: PlatformSession,
    id: string,
    p: { paidOn: string; method: "transfer" | "cash" | "other"; ref: string },
  ) => ok(await send(s, "POST", `/v1/business/invoices/${encodeURIComponent(id)}/pay`, p), 200),
  bizVoidInvoice: async (s: PlatformSession, id: string, reason: string) =>
    ok(
      await send(s, "POST", `/v1/business/invoices/${encodeURIComponent(id)}/void`, { reason }),
      200,
    ),
  saveBizSettings: async (s: PlatformSession, v: BizSettings) =>
    ok(await send(s, "PUT", "/v1/business/settings", v), 200),
  bankTxns: (s: PlatformSession, status = "") =>
    read<{ txns: BankTxn[] }>(s, `/v1/business/bank-txns${status ? `?status=${status}` : ""}`),
  assignBankTxn: async (s: PlatformSession, id: string, invoiceId: string) =>
    ok(
      await send(s, "POST", `/v1/business/bank-txns/${encodeURIComponent(id)}/assign`, {
        invoiceId,
      }),
      200,
    ),
  ignoreBankTxn: async (s: PlatformSession, id: string) =>
    ok(await send(s, "POST", `/v1/business/bank-txns/${encodeURIComponent(id)}/ignore`), 200),
  // Setup wizards (OGC-ADR-051): drafts on the server, then open (center) or submit (organization).
  setup: (s: PlatformSession) => read<SetupView>(s, "/v1/setup"),
  createDraft: async (s: PlatformSession, kind: DraftKind) => {
    const r = await send(s, "POST", "/v1/setup/drafts", { kind });
    if (r.status !== 201) throw new ApiError(r.status, r.body);
    return r.body as { id: string; kind: DraftKind };
  },
  draft: <D>(s: PlatformSession, id: string) =>
    read<Draft<D>>(s, `/v1/setup/drafts/${encodeURIComponent(id)}`),
  saveDraft: async (s: PlatformSession, id: string, step: number, data: object) => {
    const r = await send(s, "PUT", `/v1/setup/drafts/${encodeURIComponent(id)}`, { step, data });
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  discardDraft: async (s: PlatformSession, id: string) => {
    const r = await send(s, "DELETE", `/v1/setup/drafts/${encodeURIComponent(id)}`);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  openCenter: async (s: PlatformSession, id: string) => {
    const r = await send(s, "POST", `/v1/setup/drafts/${encodeURIComponent(id)}/open`);
    if (r.status !== 202) throw new ApiError(r.status, r.body);
    return r.body as { ok: true; center: string; classesQueued: number; classesPlanned: number };
  },
  submitOrg: async (s: PlatformSession, id: string) => {
    const r = await send(s, "POST", `/v1/setup/drafts/${encodeURIComponent(id)}/submit`);
    if (r.status !== 202) throw new ApiError(r.status, r.body);
    return r.body as { ok: true; slug: string; name: string };
  },
  checkSlug: (s: PlatformSession, value: string, draft?: string) =>
    read<{ value: string; ok: boolean; reason?: "format" | "reserved" | "taken" }>(
      s,
      `/v1/setup/slug?value=${encodeURIComponent(value)}${draft ? `&draft=${encodeURIComponent(draft)}` : ""}`,
    ),
  directoryChange: async (s: PlatformSession, kind: string, payload: Record<string, unknown>) => {
    const r = await send(s, "POST", "/v1/admin/directory", { kind, payload });
    if (r.status !== 202) throw new ApiError(r.status, r.body);
    return r.body as { ok: true; requestId: string; id?: string };
  },
  verifyGuardian: async (
    s: PlatformSession,
    guardian: string,
    learner: string,
    evidence: string,
  ) => {
    const r = await send(s, "POST", "/v1/admin/guardians/verify", { guardian, learner, evidence });
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as { ok: true };
  },
  // Consent recorded by the center for a parent without an account (ADR-050)
  recordConsent: async (
    s: PlatformSession,
    c: { learner: string; method: ConsentMethod; guardianName: string; note?: string },
  ) => {
    const r = await send(s, "POST", "/v1/admin/consents", c);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as { ok: true; already?: boolean };
  },
  revokeConsent: async (s: PlatformSession, learner: string) => {
    const r = await send(s, "POST", "/v1/admin/consents/revoke", { learner });
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as { ok: true };
  },
  // Guardian consent (A2b-3)
  consent: (s: PlatformSession) => read<ConsentView>(s, "/v1/consent"),
  giveConsent: async (s: PlatformSession, learnerId: string, version: string, sha256: string) => {
    const r = await send(s, "POST", "/v1/consent", { learnerId, version, sha256 });
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as { ok: true; already?: boolean };
  },
  // IIOS operator status (admin-only): 403 for non-admins is "nothing to show", not an error.
  iiosStatus: (s: PlatformSession) => staffRead<IiosStatus>(s, "/v1/iios/status"),

  // Schedule (staff)
  schedule: (s: PlatformSession) => read<OperationsOverview>(s, "/v1/schedule"),
  reschedule: (s: PlatformSession, sessionId: string, at: string) =>
    result<ScheduleResult>(s, "POST", `/v1/sessions/${encodeURIComponent(sessionId)}/reschedule`, {
      at,
    }),
  cancel: (s: PlatformSession, sessionId: string, replacementAt: string) =>
    result<ScheduleResult>(s, "POST", `/v1/sessions/${encodeURIComponent(sessionId)}/cancel`, {
      replacementAt,
    }),
  addSession: (s: PlatformSession, classId: string, title: string, at: string) =>
    result<ScheduleResult>(s, "POST", `/v1/classes/${encodeURIComponent(classId)}/sessions`, {
      title,
      at,
    }),
  assignTeacher: (s: PlatformSession, classId: string, teacherId: string) =>
    result<ScheduleResult>(s, "PUT", `/v1/classes/${encodeURIComponent(classId)}/teacher`, {
      teacherId,
    }),
  setSubstitute: (s: PlatformSession, sessionId: string, teacherId: string | null) =>
    result<ScheduleResult>(s, "PUT", `/v1/sessions/${encodeURIComponent(sessionId)}/substitute`, {
      teacherId,
    }),

  // Access policies (Org Admin; IIOS stores and decides, the API relays — OGC-ADR-039 option C)
  accessAdmin: async (s: PlatformSession): Promise<AccessAdminView | null> => {
    const r = await send(s, "GET", "/v1/access/admin");
    if (r.status === 403) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as AccessAdminView;
  },
  createPolicy: (s: PlatformSession, input: PolicyInput) =>
    result<PolicyResult>(s, "POST", "/v1/access/policies", input),
  revisePolicy: (
    s: PlatformSession,
    ref: string,
    expectedVersion: number,
    patch: { description?: string | null; rules?: PolicyRule[] },
  ) =>
    result<PolicyResult>(s, "PUT", `/v1/access/policies/${encodeURIComponent(ref)}`, {
      expectedVersion,
      ...patch,
    }),
  retirePolicy: (s: PlatformSession, ref: string, expectedVersion: number) =>
    result<PolicyResult>(s, "POST", `/v1/access/policies/${encodeURIComponent(ref)}/retire`, {
      expectedVersion,
    }),
  attachPolicy: (s: PlatformSession, member: string, ref: string | null) =>
    result<PolicyResult>(s, "PUT", `/v1/access/members/${encodeURIComponent(member)}/policy`, {
      policyRef: ref,
    }),

  // Make-ups (staff arrange; learners submit self-study; guardians read; class teachers confirm)
  makeupBoard: async (s: PlatformSession): Promise<MakeupBoard | null> => {
    const r = await send(s, "GET", "/v1/makeups");
    if (r.status === 403) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as MakeupBoard;
  },
  makeupOptions: async (s: PlatformSession, item: string): Promise<MakeupOption[] | null> => {
    const r = await send(s, "GET", `/v1/makeups/${encodeURIComponent(item)}/options`);
    if (r.status === 404 || r.status === 403) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as MakeupOption[];
  },
  bookMakeup: (s: PlatformSession, item: string, sessionId: string) =>
    result<MakeupResult>(s, "POST", `/v1/makeups/${encodeURIComponent(item)}/book`, { sessionId }),
  openMakeupSession: (s: PlatformSession, item: string, at: string, teacherId: string) =>
    result<MakeupResult>(s, "POST", `/v1/makeups/${encodeURIComponent(item)}/makeup-session`, {
      at,
      teacherId,
    }),
  assignSelfStudy: (s: PlatformSession, item: string) =>
    result<MakeupResult>(s, "POST", `/v1/makeups/${encodeURIComponent(item)}/self-study`, {}),
  myMakeups: (s: PlatformSession) => read<MakeupItem[]>(s, "/v1/me/makeups"),
  submitSelfStudy: (s: PlatformSession, item: string, note: string) =>
    result<MakeupItemResult>(s, "POST", `/v1/me/makeups/${encodeURIComponent(item)}/self-study`, {
      note,
    }),
  selfStudyToConfirm: (s: PlatformSession) => read<MakeupItem[]>(s, "/v1/me/makeups/to-confirm"),
  confirmSelfStudy: (s: PlatformSession, item: string) =>
    result<MakeupItemResult>(s, "POST", `/v1/makeups/${encodeURIComponent(item)}/confirm`, {}),
  returnSelfStudy: (s: PlatformSession, item: string, note: string) =>
    result<MakeupItemResult>(s, "POST", `/v1/makeups/${encodeURIComponent(item)}/return`, { note }),

  // Workforce (staff; workforce:manage for targets and thresholds) — suggestions never assign
  workforce: async (s: PlatformSession): Promise<WorkforceOverview | null> => {
    const r = await send(s, "GET", "/v1/workforce");
    if (r.status === 403) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as WorkforceOverview;
  },
  setTarget: (s: PlatformSession, teacherId: string, employment: Employment, targetHours: number) =>
    result<WorkforceResult>(
      s,
      "PUT",
      `/v1/workforce/teachers/${encodeURIComponent(teacherId)}/target`,
      {
        employment,
        targetHours,
      },
    ),
  updateWorkforceSettings: (s: PlatformSession, next: WorkforceSettings) =>
    result<WorkforceResult>(s, "PUT", "/v1/workforce/settings", next),
  suggestForClass: (s: PlatformSession, classId: string) =>
    read<LoadCandidate[]>(s, `/v1/workforce/suggest/class/${encodeURIComponent(classId)}`),
  suggestForSession: (s: PlatformSession, sessionId: string) =>
    read<LoadCandidate[]>(s, `/v1/workforce/suggest/session/${encodeURIComponent(sessionId)}`),

  // Admissions (staff; admissions:manage by center) — offer/enrolled follow Billing only
  admissionsDashboard: (s: PlatformSession) =>
    staffRead<AdmissionsDashboard>(s, "/v1/admissions/dashboard"),
  admissionsOptions: (s: PlatformSession) =>
    staffRead<{ centers: { id: string; name: string }[]; courseCodes: string[] }>(
      s,
      "/v1/admissions/options",
    ),
  leads: (s: PlatformSession) => staffRead<Lead[]>(s, "/v1/admissions/leads"),
  counselors: (s: PlatformSession) =>
    staffRead<{ principalId: string; name: string }[]>(s, "/v1/admissions/counselors"),
  admissionsSettings: (s: PlatformSession) =>
    staffRead<ScoringSettings>(s, "/v1/admissions/settings"),
  createLead: (s: PlatformSession, d: LeadDraft) =>
    result<AdmissionsResult>(s, "POST", "/v1/admissions/leads", d),
  assignLead: (s: PlatformSession, id: string, principalId: string) =>
    result<AdmissionsResult>(s, "PUT", `/v1/admissions/leads/${encodeURIComponent(id)}/assign`, {
      principalId,
    }),
  moveLead: (s: PlatformSession, id: string, stage: LeadStage, reason?: string) =>
    result<AdmissionsResult>(s, "PUT", `/v1/admissions/leads/${encodeURIComponent(id)}/stage`, {
      stage,
      ...(reason ? { reason } : {}),
    }),
  logLeadActivity: (s: PlatformSession, id: string, kind: LeadActivityKind, text: string) =>
    result<AdmissionsResult>(
      s,
      "POST",
      `/v1/admissions/leads/${encodeURIComponent(id)}/activities`,
      { kind, text },
    ),
  updateAdmissionsSettings: (s: PlatformSession, next: ScoringSettings) =>
    result<AdmissionsResult>(s, "PUT", "/v1/admissions/settings", next),

  // Partner Commissions (staff with partners:manage; an Org Admin activates rules and approves)
  partnersOverview: (s: PlatformSession) => staffRead<PartnersOverview>(s, "/v1/partners/overview"),
  partners: (s: PlatformSession) => staffRead<Partner[]>(s, "/v1/partners"),
  partnerEntries: (s: PlatformSession) => staffRead<CommissionEntry[]>(s, "/v1/partners/entries"),
  partnerActivity: (s: PlatformSession) => staffRead<ActivityEntry[]>(s, "/v1/partners/activity"),
  suggestPartners: (s: PlatformSession, leadId: string) =>
    staffRead<PartnerFit[]>(s, `/v1/partners/suggest/${encodeURIComponent(leadId)}`),
  referLead: (s: PlatformSession, leadId: string, partnerId: string) =>
    result<PartnersResult>(s, "POST", "/v1/partners/refer", { leadId, partnerId }),
  partnerEntryStep: (
    s: PlatformSession,
    id: string,
    step: "enrolled" | "reject" | "approve",
    body: object = {},
  ) =>
    result<PartnersResult>(
      s,
      "POST",
      `/v1/partners/entries/${encodeURIComponent(id)}/${step}`,
      body,
    ),
  proposePartnerRule: (s: PlatformSession, partnerId: string, d: TierRuleDraft) =>
    result<PartnersResult>(s, "POST", `/v1/partners/${encodeURIComponent(partnerId)}/rules`, d),
  decidePartnerRule: (s: PlatformSession, ruleId: string, decision: "activate" | "reject") =>
    result<PartnersResult>(
      s,
      "POST",
      `/v1/partners/rules/${encodeURIComponent(ruleId)}/${decision}`,
      {},
    ),
  actOnPartnerSignal: (
    s: PlatformSession,
    signalId: string,
    action: "follow" | "snooze" | "dismiss",
    note?: string,
  ) =>
    result<PartnersResult>(s, "POST", "/v1/partners/signals/act", {
      signalId,
      action,
      ...(note ? { note } : {}),
    }),

  partnerBatches: (s: PlatformSession) => staffRead<SettlementBatch[]>(s, "/v1/partners/batches"),
  partnerBatchCandidates: (s: PlatformSession) =>
    staffRead<BatchCandidate[]>(s, "/v1/partners/batch-candidates"),
  draftPartnerBatch: (s: PlatformSession, partnerId: string, cycleLabel: string) =>
    result<PartnersResult>(s, "POST", "/v1/partners/batches", { partnerId, cycleLabel }),
  partnerBatchStep: (
    s: PlatformSession,
    id: string,
    step: "send" | "paid" | "cancel",
    body: object = {},
  ) =>
    result<PartnersResult>(
      s,
      "POST",
      `/v1/partners/batches/${encodeURIComponent(id)}/${step}`,
      body,
    ),
  previewPartnerReport: async (s: PlatformSession, partnerId: string, csv: string) => {
    const r = await send(
      s,
      "POST",
      `/v1/partners/${encodeURIComponent(partnerId)}/report/preview`,
      { csv },
    );
    if (r.status === 403 || r.status === 404 || r.status === 422) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as ReportRow[];
  },
  applyPartnerReportRow: (
    s: PlatformSession,
    partnerId: string,
    row: Pick<ReportRow, "leadRefCode" | "reported" | "date" | "reason">,
  ) =>
    result<PartnersResult>(
      s,
      "POST",
      `/v1/partners/${encodeURIComponent(partnerId)}/report/apply`,
      row,
    ),
  partnerTrends: (s: PlatformSession) => staffRead<PartnerTrend[]>(s, "/v1/partners/trends"),

  // Decision Engine (staff) and in-app notifications (staff and teachers)
  engineRules: (s: PlatformSession) => staffRead<Rule[]>(s, "/v1/engine/rules"),
  updateEngineRule: (s: PlatformSession, id: string, patch: RuleUpdate) =>
    result<RuleUpdateResult>(s, "POST", `/v1/engine/rules/${encodeURIComponent(id)}`, patch),
  runEngine: async (s: PlatformSession) => {
    const r = await send(s, "POST", "/v1/engine/run", {});
    if (r.status === 403) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as JobStatus;
  },
  engineEvents: async (s: PlatformSession) =>
    (await staffRead<EngineEvent[]>(s, "/v1/engine/events")) ?? [],
  engineActions: async (s: PlatformSession) =>
    (await staffRead<ActionLogEntry[]>(s, "/v1/engine/actions")) ?? [],
  engineJob: (s: PlatformSession) => staffRead<JobStatus>(s, "/v1/engine/job"),
  notifications: async (s: PlatformSession) =>
    (await staffRead<EngineNotification[]>(s, "/v1/me/notifications")) ?? [],
  markNotificationRead: (s: PlatformSession, id: string) =>
    result<{ ok: boolean }>(s, "POST", `/v1/me/notifications/${encodeURIComponent(id)}/read`, {}),

  // Current Students (staff by center, class teachers) and a learner's own skill profile
  students: (s: PlatformSession) => staffRead<StudentCard[]>(s, "/v1/students"),
  mySkills: async (s: PlatformSession) => {
    const r = await send(s, "GET", "/v1/me/skills");
    if (r.status === 404 || r.status === 403) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as LearnerProfile;
  },
  myConfidence: async (s: PlatformSession) => {
    const r = await send(s, "GET", "/v1/me/confidence");
    if (r.status === 404 || r.status === 403) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as MasteryConfidence;
  },

  // Class courses (class teachers propose, staff with courses:link decide) and My Learning
  classCourses: (s: PlatformSession) => staffRead<StudioOverview>(s, "/v1/class-courses"),
  searchClassCourses: (s: PlatformSession, q: string) =>
    staffRead<StudioCourse[]>(s, `/v1/class-courses/search?q=${encodeURIComponent(q)}`),
  proposeClassCourse: (s: PlatformSession, classId: string, courseRef: string) =>
    result<StudioResult>(s, "POST", "/v1/class-courses/propose", { classId, courseRef }),
  linkClassCourse: (
    s: PlatformSession,
    classId: string,
    courseRef: string,
    prepHoursPerWeek: number,
  ) =>
    result<StudioResult>(s, "POST", "/v1/class-courses/link", {
      classId,
      courseRef,
      prepHoursPerWeek,
    }),
  classCourseStep: (
    s: PlatformSession,
    id: string,
    step: "reject" | "unlink" | "prep",
    body: object,
  ) => result<StudioResult>(s, "POST", `/v1/class-courses/${encodeURIComponent(id)}/${step}`, body),
  classCourseProgress: async (s: PlatformSession, id: string) => {
    const r = await send(s, "GET", `/v1/class-courses/${encodeURIComponent(id)}/progress`);
    if (r.status === 404 || r.status === 403) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as LearnerStudioProgress[];
  },
  myClassCourses: (s: PlatformSession) => staffRead<MyClassCourse[]>(s, "/v1/me/class-courses"),
  myClassLesson: async (s: PlatformSession, ref: string, lessonId: string) => {
    const r = await send(
      s,
      "GET",
      `/v1/me/class-courses/${encodeURIComponent(ref)}/${encodeURIComponent(lessonId)}`,
    );
    if (r.status === 404 || r.status === 403) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as MyLessonView;
  },
  completeClassLesson: (
    s: PlatformSession,
    ref: string,
    lessonId: string,
    answers: Record<string, number>,
    reflections: Record<string, string>,
    speaking: Record<string, number[]>,
    practice: Record<string, number[]>,
    missions: Record<string, string>,
  ) =>
    result<AuthoringResult & { score?: number | null; practiceScore?: number | null }>(
      s,
      "POST",
      `/v1/me/class-courses/${encodeURIComponent(ref)}/${encodeURIComponent(lessonId)}/complete`,
      { answers, reflections, speaking, practice, missions },
    ),
  retryMission: (
    s: PlatformSession,
    ref: string,
    lessonId: string,
    blockId: string,
    note: string,
  ) =>
    result<AuthoringResult>(
      s,
      "POST",
      `/v1/me/class-courses/${encodeURIComponent(ref)}/${encodeURIComponent(lessonId)}/mission/${encodeURIComponent(blockId)}`,
      { note },
    ),
  retrySpeaking: (
    s: PlatformSession,
    ref: string,
    lessonId: string,
    blockId: string,
    choices: number[],
  ) =>
    result<AuthoringResult>(
      s,
      "POST",
      `/v1/me/class-courses/${encodeURIComponent(ref)}/${encodeURIComponent(lessonId)}/speaking/${encodeURIComponent(blockId)}`,
      { choices },
    ),
  // Growth · referrals (slice 6): the referrer's page, staff's funnel, the public /join page.
  myReferrals: (s: PlatformSession) => staffRead<MyReferrals>(s, "/v1/me/referrals"),
  referralLeads: (s: PlatformSession) => staffRead<ReferralLead[]>(s, "/v1/growth/leads"),
  referralProgram: (s: PlatformSession) => staffRead<ReferralProgram>(s, "/v1/growth/program"),
  referralMetrics: (s: PlatformSession) => staffRead<GrowthMetrics>(s, "/v1/growth/metrics"),
  updateReferralProgram: (s: PlatformSession, p: ReferralProgram) =>
    result<GrowthResult>(s, "POST", "/v1/growth/program", p),
  decideReferral: (s: PlatformSession, id: string, verb: "confirm" | "reject", reason = "") =>
    result<GrowthResult>(
      s,
      "POST",
      `/v1/growth/leads/${encodeURIComponent(id)}/${verb}`,
      verb === "reject" ? { reason } : {},
    ),
  // Public course showcase (owner 23/11): staff settings + the public page (no sign-in).
  showcaseSettings: (s: PlatformSession, ref: string) =>
    staffRead<ShowcaseSettings>(s, `/v1/courses/${encodeURIComponent(ref)}/showcase`),
  /** PB-3: the school's public address (set once) */
  setPublicAddress: (s: PlatformSession, slug: string, name: string) =>
    result<{ ok: true; slug: string } | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/brand/public-address",
      { slug, name },
    ),
  /** PB-2: add a course to the school's catalog */
  addCatalogCourse: (s: PlatformSession, code: string, name: string) =>
    result<{ ok: true; code: string } | { ok: false; reason: string; detail?: string }>(
      s,
      "POST",
      "/v1/catalog/courses",
      { code, name },
    ),
  saveShowcase: (
    s: PlatformSession,
    ref: string,
    body: Pick<ShowcaseSettings, "isPublic" | "offer" | "catalogCode" | "needs">,
  ) =>
    result<{ ok: true } | { ok: false; reason: string; detail?: string }>(
      s,
      "POST",
      `/v1/courses/${encodeURIComponent(ref)}/showcase`,
      body,
    ),
  // Gamification (owner 24/11): learner / guardian rewards, staff settings (rewards:manage).
  myRewards: (s: PlatformSession) => read<LearnerGamification[]>(s, "/v1/me/rewards"),
  rewardsSettings: (s: PlatformSession) =>
    staffRead<GamificationSettings>(s, "/v1/rewards/settings"),
  updateRewardsSettings: (s: PlatformSession, patch: GamificationUpdate) =>
    result<GamificationUpdateResult>(s, "POST", "/v1/rewards/settings", patch),
  // Brand & provider profile (owner 24/11): staff brand page, a teacher's own public profile.
  brandAdmin: (s: PlatformSession) => staffRead<BrandAdmin>(s, "/v1/brand"),
  /** BR-1: the school's logo (a library image) — staff with brand:manage; null takes it away. */
  setBrandLogo: async (s: PlatformSession, imageId: string | null) => {
    const r = await send(s, "POST", "/v1/brand/logo", { imageId });
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  /** BR-1: what every member's pages wear — the logo and the main colour. */
  branding: (s: PlatformSession) => read<SchoolBranding>(s, "/v1/branding"),
  saveBrandProfile: (s: PlatformSession, p: BrandProfileInput) =>
    result<BrandResult>(s, "POST", "/v1/brand/profile", p),
  claimOrgCredential: (s: PlatformSession, c: CredentialClaim) =>
    result<BrandResult>(s, "POST", "/v1/brand/credentials", c),
  decideCredential: (
    s: PlatformSession,
    id: string,
    verb: "verify" | "reject" | "withdraw",
    body: { seen?: boolean; reason?: string },
  ) =>
    result<BrandResult>(s, "POST", `/v1/brand/credentials/${encodeURIComponent(id)}/${verb}`, body),
  myPublicProfile: (s: PlatformSession) => staffRead<MyPublicProfile>(s, "/v1/me/public-profile"),
  saveMyPublicProfile: (s: PlatformSession, p: MyPublicProfileInput) =>
    result<BrandResult>(s, "POST", "/v1/me/public-profile", p),
  claimMyCredential: (s: PlatformSession, c: CredentialClaim) =>
    result<BrandResult>(s, "POST", "/v1/me/public-profile/credentials", c),
  withdrawMyCredential: (s: PlatformSession, id: string, reason: string) =>
    result<BrandResult>(
      s,
      "POST",
      `/v1/me/public-profile/credentials/${encodeURIComponent(id)}/withdraw`,
      { reason },
    ),
  publicBrand: async (slug: string) => {
    const r = await send(null, "GET", `/v1/public/showcase/${encodeURIComponent(slug)}/profile`);
    if (r.status === 404) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as PublicBrand;
  },
  showcaseOrgs: async () => {
    const r = await send(null, "GET", "/v1/public/showcase");
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as ShowcaseOrg[];
  },
  showcasePage: async (slug: string, q: { level?: string; needs?: string[]; center?: string }) => {
    const p = new URLSearchParams();
    if (q.level) p.set("level", q.level);
    if (q.needs?.length) p.set("needs", q.needs.join(","));
    if (q.center) p.set("center", q.center);
    const r = await send(
      null,
      "GET",
      `/v1/public/showcase/${encodeURIComponent(slug)}${p.size ? `?${p}` : ""}`,
    );
    if (r.status === 404) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as ShowcasePage;
  },
  showcaseCourse: async (slug: string, ref: string) => {
    const r = await send(
      null,
      "GET",
      `/v1/public/showcase/${encodeURIComponent(slug)}/courses/${encodeURIComponent(ref)}`,
    );
    if (r.status === 404) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as ShowcaseDetail;
  },
  /** PB-4: a free course opened with the visitor's study pass (null: the pass no longer opens it) */
  publicLearn: async (
    slug: string,
    ref: string,
    pass: string,
  ): Promise<PublicLearnCourse | null> => {
    const res = await fetch(
      `${BASE}/v1/public/showcase/${encodeURIComponent(slug)}/courses/${encodeURIComponent(ref)}/learn`,
      { headers: { accept: "application/json", "x-study-pass": pass } },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
    return (await res.json()) as PublicLearnCourse;
  },
  showcaseEnquire: async (
    slug: string,
    ref: string,
    body: ShowcaseEnquiry,
  ): Promise<{ ok: true; pass?: string } | { ok: false; reason: string; detail?: string }> => {
    const r = await send(
      null,
      "POST",
      `/v1/public/showcase/${encodeURIComponent(slug)}/courses/${encodeURIComponent(ref)}/enquiries`,
      body,
    );
    const b = r.body as { ok?: boolean } | null;
    if (b && typeof b === "object" && "ok" in b) return b as { ok: true; pass?: string };
    throw new ApiError(r.status, r.body);
  },
  joinInfo: async (code: string) => {
    const r = await send(null, "GET", `/v1/public/referrals/${encodeURIComponent(code)}`);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as {
      valid: boolean;
      orgName?: string | null;
      centerNames: string[];
      courses: { code: string; title: string }[];
    };
  },
  joinLead: async (
    code: string,
    input: {
      learnerName: string;
      courseCode: string;
      centerName: string;
      campaignId: string | null;
      contactPhone?: string;
      contactName?: string;
      consent?: boolean;
    },
  ): Promise<{ ok: true } | { ok: false; reason: string; detail?: string }> => {
    const r = await send(
      null,
      "POST",
      `/v1/public/referrals/${encodeURIComponent(code)}/leads`,
      input,
    );
    const b = r.body as { ok?: boolean; reason?: string; detail?: string } | null;
    if (b && typeof b === "object" && "ok" in b) return b as { ok: true };
    if (r.status === 429)
      return {
        ok: false,
        reason: "too_many_requests",
        detail: "too many enquiries — try again later",
      };
    throw new ApiError(r.status, r.body);
  },

  // Speaking review: the class teacher decides; center staff only see the queue.
  missionReviews: (s: PlatformSession) => staffRead<MissionReviewQueue>(s, "/v1/mission-reviews"),
  decideMission: (
    s: PlatformSession,
    item: Pick<MissionReviewItem, "learnerId" | "ref" | "lessonId" | "blockId" | "attempt">,
    decision: "approve" | "return",
    note: string,
  ) =>
    result<AuthoringResult>(s, "POST", "/v1/mission-reviews/decide", {
      learnerId: item.learnerId,
      ref: item.ref,
      lessonId: item.lessonId,
      blockId: item.blockId,
      attempt: item.attempt,
      decision,
      note,
    }),
  speakingReviews: (s: PlatformSession) =>
    staffRead<SpeakingReviewQueue>(s, "/v1/speaking-reviews"),
  decideSpeaking: (
    s: PlatformSession,
    item: Pick<CourseSpeakingReviewItem, "learnerId" | "ref" | "lessonId" | "blockId" | "attempt">,
    decision: "approve" | "return",
    note: string,
  ) =>
    result<AuthoringResult>(s, "POST", "/v1/speaking-reviews/decide", {
      learnerId: item.learnerId,
      ref: item.ref,
      lessonId: item.lessonId,
      blockId: item.blockId,
      attempt: item.attempt,
      decision,
      note,
    }),

  // Course Studio (teachers and staff, courses:author) — synthetic courses
  courses: (s: PlatformSession) =>
    staffRead<{ courses: AuthoredCourseSummary[]; canCreate: boolean }>(s, "/v1/courses"),
  course: async (s: PlatformSession, ref: string) => {
    const r = await send(s, "GET", `/v1/courses/${encodeURIComponent(ref)}`);
    if (r.status === 404 || r.status === 403) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as AuthoredCourseDetail;
  },
  createCourse: (
    s: PlatformSession,
    title: string,
    level: string,
    school?: { subject: string; grade: string | null },
  ) =>
    result<AuthoringResult>(s, "POST", "/v1/courses", {
      title,
      level,
      ...(school
        ? { school: { subject: school.subject, ...(school.grade ? { grade: school.grade } : {}) } }
        : {}),
    }),
  /** K12-R-3: a programme's unit planner template */
  unitTemplate: (s: PlatformSession, programmeId: string) =>
    read<UnitTemplateView>(s, `/v1/school/unit-templates/${encodeURIComponent(programmeId)}`),
  saveUnitTemplate: (s: PlatformSession, programmeId: string, template: UnitTemplate | null) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/school/unit-templates/${encodeURIComponent(programmeId)}`,
      template ? { template } : { reset: true },
    ),
  /** K12-R-3: a course's units */
  courseUnits: (s: PlatformSession, ref: string) =>
    read<CourseUnitsView>(s, `/v1/courses/${encodeURIComponent(ref)}/units`),
  unitStep: (s: PlatformSession, ref: string, path: string, body: object) =>
    result<
      | { ok: true; id?: string; revision?: number }
      | { ok: false; reason: string; revision?: number }
    >(s, "POST", `/v1/courses/${encodeURIComponent(ref)}/units${path}`, body),
  /** K12-CS: a course's subject and grade in a K-12 school (null: none) */
  setCourseSchool: (
    s: PlatformSession,
    ref: string,
    school: { subject: string; grade: string | null } | null,
  ) =>
    result<AuthoringResult>(s, "POST", `/v1/courses/${encodeURIComponent(ref)}/school`, {
      school: school
        ? { subject: school.subject, ...(school.grade ? { grade: school.grade } : {}) }
        : null,
    }),
  saveCourseDraft: (
    s: PlatformSession,
    ref: string,
    content: CourseContent,
    baseRevision: number,
  ) =>
    result<AuthoringResult>(s, "POST", `/v1/courses/${encodeURIComponent(ref)}/draft`, {
      content,
      baseRevision,
    }),
  // C-4: a course given to single learners, with a due date; a guardian's view of their children
  courseAssignments: (s: PlatformSession, ref: string) =>
    read<CourseAssignView>(s, `/v1/courses/${encodeURIComponent(ref)}/assignments`),
  assignCourse: (s: PlatformSession, ref: string, learnerIds: string[], dueOn: string | null) =>
    result<{ ok: boolean; added?: number; reason?: string; detail?: string }>(
      s,
      "POST",
      `/v1/courses/${encodeURIComponent(ref)}/assignments`,
      { learnerIds, dueOn },
    ),
  setAssignmentDue: (s: PlatformSession, ref: string, id: string, dueOn: string | null) =>
    result<{ ok: boolean; reason?: string; detail?: string }>(
      s,
      "POST",
      `/v1/courses/${encodeURIComponent(ref)}/assignments/${encodeURIComponent(id)}/due`,
      { dueOn },
    ),
  revokeAssignment: (s: PlatformSession, ref: string, id: string) =>
    result<{ ok: boolean; reason?: string; detail?: string }>(
      s,
      "POST",
      `/v1/courses/${encodeURIComponent(ref)}/assignments/${encodeURIComponent(id)}/revoke`,
      {},
    ),
  // T-1: teacher home
  teachingOverview: (s: PlatformSession) => read<TeachingOverview>(s, "/v1/teaching/overview"),
  // D-1: center dashboard
  dashboard: (s: PlatformSession, center: string | null) =>
    read<DashboardView>(s, `/v1/dashboard${center ? `?center=${encodeURIComponent(center)}` : ""}`),
  // Z-1: reminders by Zalo
  myNotify: (s: PlatformSession) => read<MyNotifyView>(s, "/v1/me/notify"),
  saveMyNotify: (
    s: PlatformSession,
    body: { phone?: string; events?: NotifyEvent[]; consent?: boolean },
  ) => result<{ ok: boolean; detail?: string }>(s, "POST", "/v1/me/notify", body),
  myNotifyOff: (s: PlatformSession) => result<{ ok: boolean }>(s, "POST", "/v1/me/notify/off", {}),
  notifyAdmin: (s: PlatformSession) => read<NotifyAdminView>(s, "/v1/notify"),
  addNotifyContact: (
    s: PlatformSession,
    body: {
      principalId: string;
      phone: string;
      method: string;
      events?: NotifyEvent[];
      age16?: boolean;
    },
  ) => result<{ ok: boolean; detail?: string }>(s, "POST", "/v1/notify/contacts", body),
  notifyContactOff: (s: PlatformSession, pid: string) =>
    result<{ ok: boolean }>(s, "POST", `/v1/notify/contacts/${encodeURIComponent(pid)}/off`, {}),
  // L-1: letters of encouragement
  myLetters: (s: PlatformSession) => read<Letter[]>(s, "/v1/me/letters"),
  readLetter: (s: PlatformSession, id: string) =>
    result<{ ok: boolean }>(s, "POST", `/v1/me/letters/${encodeURIComponent(id)}/read`, {}),
  letters: (s: PlatformSession) => read<LettersView>(s, "/v1/letters"),
  sendLetter: (
    s: PlatformSession,
    learnerIds: string[],
    body: string,
    sticker: string | null,
    fromName: string,
  ) =>
    result<{ ok: boolean; sent?: number; detail?: string }>(s, "POST", "/v1/letters", {
      learnerIds,
      body,
      sticker,
      fromName,
    }),
  hideLetter: (s: PlatformSession, id: string) =>
    result<{ ok: boolean }>(s, "POST", `/v1/letters/${encodeURIComponent(id)}/hide`, {}),
  // W-1: words I know
  myWords: (s: PlatformSession) => read<MyWords[]>(s, "/v1/me/words"),
  reviewWord: (s: PlatformSession, key: string, remembered: boolean) =>
    result<{ ok: boolean; box?: number; dueOn?: string; reason?: string }>(
      s,
      "POST",
      "/v1/me/words/review",
      { key, remembered },
    ),
  // R-1: the reward shop and the garden
  myShop: (s: PlatformSession) => read<LearnerShop[]>(s, "/v1/me/shop"),
  buyShopItem: (s: PlatformSession, itemId: string) =>
    result<{ ok: boolean; id?: string; balance?: number; reason?: string; detail?: string }>(
      s,
      "POST",
      "/v1/me/shop/buy",
      { itemId },
    ),
  placeInGarden: (s: PlatformSession, slot: number, redemptionId: string | null) =>
    result<{ ok: boolean; reason?: string; detail?: string }>(s, "POST", "/v1/me/garden/place", {
      slot,
      redemptionId,
    }),
  shopAdmin: (s: PlatformSession) => read<ShopAdmin>(s, "/v1/rewards/shop"),
  shopDefaults: (s: PlatformSession) =>
    result<{ ok: boolean; added?: number; detail?: string }>(
      s,
      "POST",
      "/v1/rewards/shop/defaults",
      {},
    ),
  createShopItem: (
    s: PlatformSession,
    item: { kind: string; name: string; emoji: string; price: number; stock?: number | null },
  ) =>
    result<{ ok: boolean; id?: string; detail?: string }>(
      s,
      "POST",
      "/v1/rewards/shop/items",
      item,
    ),
  updateShopItem: (
    s: PlatformSession,
    id: string,
    patch: Partial<{
      name: string;
      emoji: string;
      price: number;
      stock: number | null;
      active: boolean;
    }>,
  ) =>
    result<{ ok: boolean; detail?: string }>(
      s,
      "POST",
      `/v1/rewards/shop/items/${encodeURIComponent(id)}`,
      patch,
    ),
  shopRequestStep: (s: PlatformSession, id: string, step: "hand" | "cancel") =>
    result<{ ok: boolean; detail?: string }>(
      s,
      "POST",
      `/v1/rewards/shop/requests/${encodeURIComponent(id)}/${step}`,
      {},
    ),
  mascot: (s: PlatformSession) => read<SchoolMascot>(s, "/v1/mascot"),
  setMascot: async (
    s: PlatformSession,
    m: { name: string; imageId: string | null; moods?: SchoolMascot["moods"] } | null,
  ) => {
    const r = await send(s, "PUT", "/v1/mascot", m);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  childCourses: (s: PlatformSession) => read<ChildCourses[]>(s, "/v1/me/child-courses"),
  // C-1: course covers — the school's image library and Unsplash (through the API)
  mediaImages: (s: PlatformSession) =>
    read<{ images: LibraryImage[]; unsplash: boolean }>(s, "/v1/media/images"),
  uploadMediaImage: async (s: PlatformSession, dataUrl: string) => {
    const r = await send(s, "POST", "/v1/media/images", { dataUrl });
    if (r.status !== 201) throw new ApiError(r.status, r.body);
    return r.body as { id: string };
  },
  deleteMediaImage: async (s: PlatformSession, id: string) => {
    const r = await send(s, "DELETE", `/v1/media/images/${encodeURIComponent(id)}`);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  // AV-1: members' avatars
  avatars: (s: PlatformSession) => read<AvatarsView>(s, "/v1/avatars"),
  avatarPhotoUrl: (s: PlatformSession, principal: string, v: string) =>
    blobUrl(s, `/v1/avatars/${encodeURIComponent(principal)}/photo?v=${encodeURIComponent(v)}`),
  setAvatar: async (s: PlatformSession, a: { preset: AvatarPreset } | { dataUrl: string }) => {
    const r = await send(s, "PUT", "/v1/me/avatar", a);
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  clearAvatar: async (s: PlatformSession) => {
    const r = await send(s, "DELETE", "/v1/me/avatar");
    if (r.status !== 200) throw new ApiError(r.status, r.body);
  },
  mediaImageUrl: (s: PlatformSession, id: string) =>
    blobUrl(s, `/v1/media/images/${encodeURIComponent(id)}`),
  searchUnsplash: (s: PlatformSession, q: string, page: number) =>
    read<{ results: UnsplashHit[]; totalPages: number }>(
      s,
      `/v1/media/unsplash?q=${encodeURIComponent(q)}&page=${page}`,
    ),
  setCourseCover: (s: PlatformSession, ref: string, cover: CourseCoverInput) =>
    result<AuthoringResult>(s, "POST", `/v1/courses/${encodeURIComponent(ref)}/cover`, { cover }),
  courseStep: (
    s: PlatformSession,
    ref: string,
    step: "submit" | "withdraw" | "approve" | "return",
    note?: string,
  ) =>
    result<AuthoringResult>(
      s,
      "POST",
      `/v1/courses/${encodeURIComponent(ref)}/${step}`,
      note === undefined ? {} : { note },
    ),

  // Billing (staff; billing:manage by center; an Org Admin decides fee lines) — synthetic, nothing is charged
  billingOptions: (s: PlatformSession) =>
    staffRead<{
      centers: { id: string; name: string }[];
      courseCodes: string[];
      allCenters: boolean;
    }>(s, "/v1/billing/options"),
  billingYears: (s: PlatformSession) => staffRead<string[]>(s, "/v1/billing/years"),
  feeLines: (s: PlatformSession, year: string) =>
    staffRead<FeeLine[]>(s, `/v1/billing/fee-lines?year=${encodeURIComponent(year)}`),
  proposeFeeLine: (s: PlatformSession, d: FeeLineDraft) =>
    result<BillingResult>(s, "POST", "/v1/billing/fee-lines", d),
  decideFeeLine: (
    s: PlatformSession,
    id: string,
    verb: "approve" | "reject" | "retire",
    note = "",
  ) =>
    result<BillingResult>(s, "POST", `/v1/billing/fee-lines/${encodeURIComponent(id)}/${verb}`, {
      note,
    }),
  billingPeriods: (s: PlatformSession) =>
    staffRead<{ year: string; period: string; from: string; to: string; current: boolean }[]>(
      s,
      "/v1/billing/periods",
    ),
  generateInvoices: (s: PlatformSession, year: string, period: string) =>
    result<BillingResult<{ created: number; existing: number; skippedNoLine: string[] }>>(
      s,
      "POST",
      "/v1/billing/invoices/generate",
      { year, period },
    ),
  issueFirstInvoice: (s: PlatformSession, leadId: string) =>
    result<BillingResult<{ invoiceNo: string }>>(s, "POST", "/v1/billing/invoices/first", {
      leadId,
    }),
  invoices: (s: PlatformSession) => staffRead<Invoice[]>(s, "/v1/billing/invoices"),
  recordPayment: (s: PlatformSession, id: string, amountVnd: number, method: PaymentMethod) =>
    result<BillingResult<{ receiptNo: string }>>(
      s,
      "POST",
      `/v1/billing/invoices/${encodeURIComponent(id)}/payments`,
      { amountVnd, method },
    ),
  voidInvoice: (s: PlatformSession, id: string, reason: string) =>
    result<BillingResult>(s, "POST", `/v1/billing/invoices/${encodeURIComponent(id)}/void`, {
      reason,
    }),
  payments: (s: PlatformSession) => staffRead<Payment[]>(s, "/v1/billing/payments"),
  receivables: (s: PlatformSession) => staffRead<Receivables>(s, "/v1/billing/receivables"),
  myBilling: (s: PlatformSession) => staffRead<MyBilling>(s, "/v1/me/billing"),

  myClasses: (s: PlatformSession) => read<MyClass[]>(s, "/v1/me/classes"),
  toMark: (s: PlatformSession) => read<ClassSession[]>(s, "/v1/me/to-mark"),
  classSessions: (s: PlatformSession, classId: string) =>
    read<ClassSession[]>(s, `/v1/classes/${encodeURIComponent(classId)}/sessions`),
  classSummary: (s: PlatformSession, classId: string) =>
    read<AttendanceSummaryRow[]>(
      s,
      `/v1/classes/${encodeURIComponent(classId)}/attendance-summary`,
    ),
  classInfo: (s: PlatformSession, classId: string) =>
    read<ClassInfo>(s, `/v1/classes/${encodeURIComponent(classId)}/info`),
  classUnits: (s: PlatformSession, classId: string) =>
    read<ClassUnitsView>(s, `/v1/classes/${encodeURIComponent(classId)}/units`),
  setClassCourse: (s: PlatformSession, classId: string, ref: string | null) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/classes/${encodeURIComponent(classId)}/course`,
      { ref },
    ),
  classTasks: (s: PlatformSession, classId: string) =>
    read<ClassTasksView>(s, `/v1/classes/${encodeURIComponent(classId)}/tasks`),
  // RC-1: report periods, the checks before the cards, a card
  reportPeriods: (s: PlatformSession, year: string) =>
    read<ReportPeriodsView>(s, `/v1/school/report-periods?year=${encodeURIComponent(year)}`),
  reportLearners: (s: PlatformSession, period: string) =>
    read<ReportLearners>(s, `/v1/school/report-periods/${encodeURIComponent(period)}/learners`),
  reportCard: (s: PlatformSession, period: string, learner: string) =>
    read<ReportCard>(
      s,
      `/v1/school/report-periods/${encodeURIComponent(period)}/cards/${encodeURIComponent(learner)}`,
    ),
  // RC-2: the family's released report cards
  myReportCards: (s: PlatformSession) => read<MyReportCards>(s, "/v1/me/report-cards"),
  myReportCard: (s: PlatformSession, id: string) =>
    read<ReportCard>(s, `/v1/me/report-cards/${encodeURIComponent(id)}`),
  // K12-4d: school fees
  schoolFees: (s: PlatformSession, year: string) =>
    read<SchoolFeesView>(s, `/v1/school-fees${year ? `?year=${encodeURIComponent(year)}` : ""}`),
  schoolFeeOptins: (s: PlatformSession, itemId: string) =>
    read<SchoolFeeOptins>(s, `/v1/school-fees/items/${encodeURIComponent(itemId)}/optins`),
  schoolFeeLearners: (s: PlatformSession, year: string, q: string) =>
    read<{ id: string; name: string; grade: string | null }[]>(
      s,
      `/v1/school-fees/learners?${new URLSearchParams({ year, q })}`,
    ),
  schoolFeesWrite: (s: PlatformSession, path: string, body: object) =>
    result<
      | ({ ok: true; id?: string; approved?: number } & Partial<SchoolFeeGenerate> & {
            rows?: SchoolFeeImportResult["rows"];
          })
      | { ok: false; reason: string }
    >(s, "POST", `/v1/school-fees${path}`, body),
  // K12-4c: awards
  awards: (s: PlatformSession) => read<AwardsOverview>(s, "/v1/awards"),
  awardSuggest: (s: PlatformSession, type: string, programme: string, term: string) =>
    read<AwardSuggestion[]>(
      s,
      `/v1/awards/suggest?${new URLSearchParams({ type, ...(programme ? { programme } : {}), ...(term ? { term } : {}) })}`,
    ),
  learnerAwards: (s: PlatformSession, learnerId: string) =>
    read<LearnerAwardsView>(s, `/v1/awards/learners/${encodeURIComponent(learnerId)}`),
  awardsWrite: (s: PlatformSession, path: string, body: object) =>
    result<
      | {
          ok: true;
          id?: string;
          nominated?: number;
          held?: { learnerId: string; reason: string }[];
        }
      | { ok: false; reason: string }
    >(s, "POST", `/v1/awards${path}`, body),
  // K12-4b: conduct
  conduct: (s: PlatformSession) => read<ConductOverview>(s, "/v1/conduct"),
  conductLearner: (s: PlatformSession, learnerId: string) =>
    read<LearnerConductView>(s, `/v1/conduct/learners/${encodeURIComponent(learnerId)}`),
  conductRatings: (s: PlatformSession, homeroom: string, term: string) =>
    read<ConductRatingsView>(
      s,
      `/v1/conduct/ratings?${new URLSearchParams({ homeroom, ...(term ? { term } : {}) })}`,
    ),
  conductWrite: (s: PlatformSession, path: string, body: object) =>
    result<{ ok: true; id?: string; saved?: number } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/conduct${path}`,
      body,
    ),
  // CH-1: staff chat
  chat: (s: PlatformSession) => read<ChatList>(s, "/v1/chat"),
  chatPulse: (s: PlatformSession, after: number) =>
    read<{ pulse: number }>(s, `/v1/chat/pulse?after=${after}`),
  chatThread: (s: PlatformSession, id: string, before?: number) =>
    read<ChatThreadView>(
      s,
      `/v1/chat/threads/${encodeURIComponent(id)}${before ? `?before=${before}` : ""}`,
    ),
  chatPeople: (s: PlatformSession, q: string) =>
    read<ChatPerson[]>(s, `/v1/chat/people?${new URLSearchParams({ q })}`),
  chatSearch: (s: PlatformSession, q: string) =>
    read<ChatSearchHit[]>(s, `/v1/chat/search?${new URLSearchParams({ q })}`),
  chatConfirms: (s: PlatformSession, id: string) =>
    read<ChatConfirmList>(s, `/v1/chat/messages/${encodeURIComponent(id)}/confirms`),
  chatRead: (s: PlatformSession, id: string, seq: number) =>
    result<{ ok: true }>(s, "POST", `/v1/chat/threads/${encodeURIComponent(id)}/read`, { seq }),
  chatWrite: (s: PlatformSession, path: string, body: object) =>
    result<
      | {
          ok: true;
          id?: string;
          seq?: number;
          created?: number;
          uploads?: { id: string; name: string; size: number }[];
          chunk?: number;
        }
      | { ok: false; reason: string }
    >(s, "POST", `/v1/chat${path}`, body),
  // CH-2: records (writes go through chatWrite)
  chatActions: (s: PlatformSession, all = false) =>
    read<ChatMyActions>(s, `/v1/chat/actions${all ? "?all=1" : ""}`),
  chatDecisions: (s: PlatformSession) => read<ChatDecisionList>(s, "/v1/chat/decisions"),
  chatMeetings: (s: PlatformSession, days = 14) =>
    read<ChatMeetingList>(s, `/v1/chat/meetings?days=${days}`),
  // CH-1b: the menu's count, files (chunks ride under the Portfolio's nginx block), links
  chatUnread: (s: PlatformSession) => read<{ unread: number; pulse: number }>(s, "/v1/chat/unread"),
  chatChunk: async (s: PlatformSession, fileId: string, offset: number, bytes: Blob) => {
    const r = await sendRaw(
      s,
      "PUT",
      `/v1/portfolio/files/chat/${encodeURIComponent(fileId)}/chunk?offset=${offset}`,
      "application/octet-stream",
      bytes,
    );
    return r.body as
      | { ok: true; received: number; done: boolean }
      | { ok: false; reason: string; received?: number }
      | null;
  },
  chatFileLink: async (s: PlatformSession, fileId: string) => {
    const r = await result<{ ok: true; url: string } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/chat/files/${encodeURIComponent(fileId)}/link`,
      {},
    );
    return r.ok ? `${BASE}${r.url}` : null;
  },
  // PTC-1: parent–teacher conferences
  conferences: (s: PlatformSession) => read<ConferencesOverview>(s, "/v1/conferences"),
  conference: (s: PlatformSession, id: string) =>
    read<ConferenceDetail>(s, `/v1/conferences/${encodeURIComponent(id)}`),
  conferenceEligible: (s: PlatformSession, id: string, teacher: string, q: string) =>
    read<ConferenceEligible[]>(
      s,
      `/v1/conferences/${encodeURIComponent(id)}/eligible?${new URLSearchParams({ teacher, q })}`,
    ),
  conferenceInvitePreview: (s: PlatformSession, id: string) =>
    read<ConferenceInvitePreview>(s, `/v1/conferences/${encodeURIComponent(id)}/invite`),
  familyConferences: (s: PlatformSession) => read<FamilyConferences>(s, "/v1/conferences/family"),
  conferencesWrite: (s: PlatformSession, path: string, body: object) =>
    result<
      | {
          ok: true;
          id?: string;
          created?: number;
          removed?: number;
          busy?: number;
          families?: number;
          learners?: number;
          cancelled?: number;
        }
      | { ok: false; reason: string }
    >(s, "POST", `/v1/conferences${path}`, body),
  // K12-4a: the contact book
  contactInbox: (s: PlatformSession) => read<ContactInbox>(s, "/v1/contact-book"),
  contactLearners: (s: PlatformSession, q: string) =>
    read<{ id: string; name: string }[]>(s, `/v1/contact-book/learners?q=${encodeURIComponent(q)}`),
  contactBook: (s: PlatformSession, learnerId: string) =>
    read<ContactBookView>(s, `/v1/contact-book/${encodeURIComponent(learnerId)}`),
  contactDaily: (s: PlatformSession, homeroom: string, date: string) =>
    read<ContactDailyView>(
      s,
      `/v1/contact-book/daily?${new URLSearchParams({ homeroom, ...(date ? { date } : {}) })}`,
    ),
  contactWrite: (s: PlatformSession, path: string, body: object) =>
    result<{ ok: true; id?: string; saved?: number } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/contact-book${path}`,
      body,
    ),
  // RC-3a: a class's ATL for a report period; the period's letter goes through schoolWrite
  classAtl: (s: PlatformSession, classId: string, period: string) =>
    read<ClassAtl>(
      s,
      `/v1/classes/${encodeURIComponent(classId)}/report-atl${period ? `?period=${encodeURIComponent(period)}` : ""}`,
    ),
  setClassAtl: (s: PlatformSession, classId: string, body: object) =>
    result<{ ok: true; set: number } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/classes/${encodeURIComponent(classId)}/report-atl`,
      body,
    ),
  // SP-2d: every class's period attendance (ManageBac)
  classesPeriodAttendance: (s: PlatformSession, range: "30d" | "year") =>
    read<ClassesPeriodAttendance>(s, `/v1/attendance/classes?range=${range}`),
  // AI-1: Attendance Intelligence (K-12)
  attendanceIntel: (s: PlatformSession, q: { programme: string; grade: string; asOf: string }) =>
    read<AttendanceIntel>(s, `/v1/attendance/intel?${new URLSearchParams(q)}`),
  saveAttendanceRules: (s: PlatformSession, body: AttendanceRules) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/attendance/intel/rules",
      body,
    ),
  // SP-2c: a ManageBac class's period attendance
  classPeriodAttendance: (s: PlatformSession, classId: string) =>
    read<ClassPeriodAttendance>(s, `/v1/classes/${encodeURIComponent(classId)}/period-attendance`),
  // SP-3: a learner's assignments (profile tab)
  studentAssignments: (s: PlatformSession, id: string) =>
    read<StudentAssignments>(s, `/v1/student-profile/${encodeURIComponent(id)}/assignments`),
  // SP-2b: a learner's attendance (profile tab)
  studentAttendance: (s: PlatformSession, id: string) =>
    read<StudentAttendance>(s, `/v1/student-profile/${encodeURIComponent(id)}/attendance`),
  // SP-1: a learner's profile (the school's side or the family's)
  studentProfile: (s: PlatformSession, id: string) =>
    read<StudentProfile>(s, `/v1/student-profile/${encodeURIComponent(id)}`),
  saveStudentProfile: (
    s: PlatformSession,
    id: string,
    body: { nickname: string; notes: string; support: string },
  ) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/student-profile/${encodeURIComponent(id)}`,
      body,
    ),
  // HB-2: học bạ — a homeroom's (school), the family's released ones
  hocBa: (s: PlatformSession, year: string, homeroom: string) =>
    read<HocBaView>(s, `/v1/school/hoc-ba?${new URLSearchParams({ year, homeroom })}`),
  hocBaWrite: (s: PlatformSession, path: "comment" | "release", body: object) =>
    result<
      | { ok: true; released?: number; held?: { learnerId: string; reason: string }[] }
      | { ok: false; reason: string }
    >(s, "POST", `/v1/school/hoc-ba/${path}`, body),
  myHocBa: (s: PlatformSession) => read<MyHocBa>(s, "/v1/me/hoc-ba"),
  myHocBaCard: (s: PlatformSession, id: string) =>
    read<ReleasedHocBa>(s, `/v1/me/hoc-ba/${encodeURIComponent(id)}`),
  // HB-1: a GDPT class's gradebook
  gdptMarks: (s: PlatformSession, classId: string, term: string) =>
    read<GdptClassMarks>(
      s,
      `/v1/classes/${encodeURIComponent(classId)}/gdpt-marks${term ? `?term=${encodeURIComponent(term)}` : ""}`,
    ),
  setGdptMarks: (s: PlatformSession, classId: string, path: "marks" | "mode", body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/classes/${encodeURIComponent(classId)}/gdpt-${path}`,
      body,
    ),
  // K12-3c: term grades — a class's (teachers, academic roles), the school's progress
  classTermGrades: (s: PlatformSession, classId: string, term: string) =>
    read<ClassTermGrades>(
      s,
      `/v1/classes/${encodeURIComponent(classId)}/term-grades${term ? `?term=${encodeURIComponent(term)}` : ""}`,
    ),
  setTermGrades: (s: PlatformSession, classId: string, body: object) =>
    result<{ ok: true; saved: number } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/classes/${encodeURIComponent(classId)}/term-grades`,
      body,
    ),
  schoolTermGrades: (s: PlatformSession, year: string, term: string) =>
    read<TermGradesStatus>(
      s,
      `/v1/school/term-grades?${new URLSearchParams({ year, ...(term ? { term } : {}) })}`,
    ),
  // K12-3b: the learner's (a guardian's children's) published results
  myResults: (s: PlatformSession) => read<MyResults>(s, "/v1/me/results"),
  // K12-3b: grade an OGC task; publish it to families
  gradeTask: (s: PlatformSession, classId: string, taskId: string, results: ResultInput[]) =>
    result<{ ok: true; saved: number } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/classes/${encodeURIComponent(classId)}/tasks/${encodeURIComponent(taskId)}/results`,
      { results },
    ),
  // K12-3a: a class's gradebook (the class's teachers and the academic roles)
  classGradebook: (s: PlatformSession, classId: string) =>
    read<ClassGradebook>(s, `/v1/classes/${encodeURIComponent(classId)}/gradebook`),
  // CP-3: a class's tasks: add, link to a unit and criteria, accept OGC's suggestions
  classTaskWrite: (s: PlatformSession, classId: string, path: string, body: object) =>
    result<{ ok: true; id?: string; linked?: number } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/classes/${encodeURIComponent(classId)}/tasks${path}`,
      body,
    ),
  mbUnitsState: (s: PlatformSession) => read<MbUnitsState>(s, "/v1/school/managebac/units"),
  // SP-2b: read ManageBac's class (per-period) attendance
  mbClassAttendanceStep: (s: PlatformSession, mode: "recent" | "backfill", since?: string) =>
    result<{ ok: true; classAttendance: ClassAttendanceRead } | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/school/managebac/class-attendance",
      { mode, ...(since ? { since } : {}) },
    ),
  // IB-2: MYP Community Engagement and DP CAS
  projectRoster: (s: PlatformSession, kind: ProjectKind) =>
    read<ProjectRoster>(s, `/v1/ib-projects/${kind}/roster`),
  projectDeadlines: (
    s: PlatformSession,
    kind: ProjectKind,
    body: { yearId: string; deadlines: Record<string, string | null> },
  ) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/ib-projects/${kind}/deadlines`,
      body,
    ),
  projects: (s: PlatformSession, learnerId: string) =>
    read<{ projects: ProjectWorksheet[] }>(
      s,
      `/v1/ib-projects/learners/${encodeURIComponent(learnerId)}`,
    ),
  projectAct: (s: PlatformSession, kind: ProjectKind, learnerId: string, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/ib-projects/${kind}/learners/${encodeURIComponent(learnerId)}`,
      body,
    ),
  coreRoster: (s: PlatformSession, kind: CoreKind) =>
    read<CoreRoster>(s, `/v1/ib-core/${kind}/roster`),
  coreWorksheet: (s: PlatformSession, kind: CoreKind, learnerId: string) =>
    read<CoreWorksheet>(s, `/v1/ib-core/${kind}/learners/${encodeURIComponent(learnerId)}`),
  coreAddExperience: (s: PlatformSession, kind: CoreKind, learnerId: string, body: object) =>
    result<{ ok: true; id: string } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/ib-core/${kind}/learners/${encodeURIComponent(learnerId)}/experiences`,
      body,
    ),
  coreAct: (s: PlatformSession, experienceId: string, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/ib-core/experiences/${encodeURIComponent(experienceId)}`,
      body,
    ),
  coreEntry: (s: PlatformSession, experienceId: string, body: object) =>
    result<{ ok: true; id: string } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/ib-core/experiences/${encodeURIComponent(experienceId)}/entries`,
      body,
    ),
  coreProgress: (s: PlatformSession, kind: CoreKind, learnerId: string, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/ib-core/${kind}/learners/${encodeURIComponent(learnerId)}/progress`,
      body,
    ),
  coreTerm: (s: PlatformSession, kind: CoreKind, learnerId: string, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/ib-core/${kind}/learners/${encodeURIComponent(learnerId)}/term`,
      body,
    ),
  coreApproveAll: (s: PlatformSession, kind: CoreKind, learnerIds: string[]) =>
    result<{ ok: true; approved: number; skipped: number } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/ib-core/${kind}/approve`,
      { learnerIds },
    ),
  // IB-1: IB Manager — advisors by programme
  ibManager: (s: PlatformSession, programme?: string) =>
    read<IbManagerView>(
      s,
      `/v1/ib-manager${programme ? `?programme=${encodeURIComponent(programme)}` : ""}`,
    ),
  ibAssign: (s: PlatformSession, body: object) =>
    result<({ ok: true } & IbAssignResult) | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/ib-manager/assign",
      body,
    ),
  // WF-1: teacher load in periods a week (K-12)
  k12Workforce: (s: PlatformSession) => read<K12WorkforceView>(s, "/v1/workforce/k12"),
  k12WorkforceSettings: (s: PlatformSession, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      "/v1/workforce/k12/settings",
      body,
    ),
  k12WorkforceTeacher: (s: PlatformSession, id: string, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/workforce/k12/teachers/${encodeURIComponent(id)}`,
      body,
    ),
  // WF-2a: rates for other duties, duties by hand, the school's exception
  k12WorkforceRates: (s: PlatformSession, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(s, "PUT", "/v1/workforce/k12/rates", body),
  k12WorkforceDuty: (s: PlatformSession, id: string, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/workforce/k12/teachers/${encodeURIComponent(id)}/duties`,
      body,
    ),
  k12WorkforceDutyDelete: (s: PlatformSession, id: string) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "DELETE",
      `/v1/workforce/k12/duties/${encodeURIComponent(id)}`,
      undefined,
    ),
  k12WorkforceException: (s: PlatformSession, id: string, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/workforce/k12/teachers/${encodeURIComponent(id)}/exception`,
      body,
    ),
  // WF-2b: next year's plan
  k12Scenarios: (s: PlatformSession) =>
    read<{ scenarios: K12ScenarioSummary[]; total: number }>(s, "/v1/workforce/k12/scenarios"),
  k12Scenario: (s: PlatformSession, id: string) =>
    read<K12PlanView>(s, `/v1/workforce/k12/scenarios/${encodeURIComponent(id)}`),
  k12ScenarioCreate: (s: PlatformSession, body: { name: string; copyOf?: string }) =>
    result<{ ok: true; id: string } | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/workforce/k12/scenarios",
      body,
    ),
  k12ScenarioSave: (s: PlatformSession, id: string, body: K12ScenarioInput) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/workforce/k12/scenarios/${encodeURIComponent(id)}`,
      body,
    ),
  k12ScenarioDelete: (s: PlatformSession, id: string) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "DELETE",
      `/v1/workforce/k12/scenarios/${encodeURIComponent(id)}`,
      undefined,
    ),
  // WS-1: the school website
  site: (s: PlatformSession) => read<SiteView>(s, "/v1/site"),
  siteSave: (s: PlatformSession, settings: SiteSettings) =>
    result<{ ok: true } | { ok: false; reason: string }>(s, "PUT", "/v1/site", settings),
  sitePage: (s: PlatformSession, id: string) =>
    read<SitePage>(s, `/v1/site/pages/${encodeURIComponent(id)}`),
  siteRegistrations: (s: PlatformSession, eventId: string) =>
    read<SiteRegistrations>(s, `/v1/site/events/${encodeURIComponent(eventId)}/registrations`),
  siteRegistrationSet: (s: PlatformSession, id: string, status: SiteRegistrationStatus) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/site/registrations/${encodeURIComponent(id)}`,
      { status },
    ),
  siteRegistrationDelete: (s: PlatformSession, id: string) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "DELETE",
      `/v1/site/registrations/${encodeURIComponent(id)}`,
      undefined,
    ),
  // WS-4: the school's own domain
  siteDomains: (s: PlatformSession) => read<SiteDomainsView>(s, "/v1/site/domains"),
  siteDomainAdd: (s: PlatformSession, host: string) =>
    result<({ ok: true } & SiteDomainsView) | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/site/domains",
      { host },
    ),
  siteDomainDelete: (s: PlatformSession, host: string) =>
    result<({ ok: true } & SiteDomainsView) | { ok: false; reason: string }>(
      s,
      "DELETE",
      `/v1/site/domains/${encodeURIComponent(host)}`,
      undefined,
    ),
  siteDomainCheck: (s: PlatformSession, host: string) =>
    result<
      | ({ ok: true; check: SiteDomainCheck } & SiteDomainsView)
      | { ok: false; reason: string; check?: SiteDomainCheck }
    >(s, "POST", `/v1/site/domains/${encodeURIComponent(host)}/check`, {}),
  siteDomainPrimary: (s: PlatformSession, host: string, primary: boolean) =>
    result<
      | ({ ok: true; check?: SiteDomainCheck } & SiteDomainsView)
      | { ok: false; reason: string; check?: SiteDomainCheck }
    >(s, "POST", `/v1/site/domains/${encodeURIComponent(host)}/primary`, { primary }),
  siteWp: (s: PlatformSession) => read<SiteWpView>(s, "/v1/site/wp-import"),
  siteWpCheck: (s: PlatformSession, url: string) =>
    result<SiteWpCheck | { ok: false; reason: string }>(s, "POST", "/v1/site/wp-import/check", {
      url,
    }),
  siteWpStart: (s: PlatformSession, body: SiteWpStart) =>
    result<({ ok: true } & SiteWpView) | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/site/wp-import/start",
      body,
    ),
  siteWpUndo: (s: PlatformSession) =>
    result<
      ({ ok: true; posts: number; categories: number } & SiteWpView) | { ok: false; reason: string }
    >(s, "POST", "/v1/site/wp-import/undo", {}),
  siteImageUrl: (s: PlatformSession, id: string) =>
    blobUrl(s, `/v1/site/images/${encodeURIComponent(id)}`),
  siteWpStep: (s: PlatformSession) =>
    result<({ ok: true } & SiteWpView) | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/site/wp-import/step",
      {},
    ),
  siteTemplateApply: (s: PlatformSession, key: string, body: { menu: boolean; style: boolean }) =>
    result<
      | { ok: true; pages: { id: string; slug: string }[]; homeId: string | null }
      | { ok: false; reason: string }
    >(s, "POST", `/v1/site/templates/${encodeURIComponent(key)}/apply`, body),
  siteCategories: (
    s: PlatformSession,
    categories: { id: string | null; slug: string; name: Txt }[],
  ) =>
    result<{ ok: true } | { ok: false; reason: string }>(s, "PUT", "/v1/site/categories", {
      categories,
    }),
  sitePageCreate: (
    s: PlatformSession,
    body: { slug: string; title: Txt; copyOf?: string; kind?: "page" | "post" | "event" },
  ) =>
    result<{ ok: true; id: string } | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/site/pages",
      body,
    ),
  sitePageSave: (s: PlatformSession, id: string, body: SitePageInput) =>
    result<{ ok: true; rev: number } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/site/pages/${encodeURIComponent(id)}`,
      body,
    ),
  sitePageStep: (
    s: PlatformSession,
    id: string,
    step:
      "submit" | "withdraw" | "approve" | "request-changes" | "unpublish" | "restore" | "preview",
    body: object = {},
  ) =>
    result<{ ok: true; version?: number; url?: string } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/site/pages/${encodeURIComponent(id)}/${step}`,
      body,
    ),
  sitePageDelete: (s: PlatformSession, id: string) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "DELETE",
      `/v1/site/pages/${encodeURIComponent(id)}`,
      undefined,
    ),
  siteUnsplash: (s: PlatformSession, photoId: string) =>
    result<{ ok: true; image: SiteImage; alt: string | null } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/site/unsplash/${encodeURIComponent(photoId)}`,
      {},
    ),
  // WF-2c: hiring
  k12Hiring: (s: PlatformSession) => read<K12HiringView>(s, "/v1/workforce/k12/hiring"),
  k12Position: (s: PlatformSession, id: string) =>
    read<K12PositionView>(s, `/v1/workforce/k12/hiring/positions/${encodeURIComponent(id)}`),
  k12PositionCreate: (s: PlatformSession, body: object) =>
    result<{ ok: true; id: string } | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/workforce/k12/hiring/positions",
      body,
    ),
  k12PositionSave: (s: PlatformSession, id: string, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/workforce/k12/hiring/positions/${encodeURIComponent(id)}`,
      body,
    ),
  k12PositionDelete: (s: PlatformSession, id: string) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "DELETE",
      `/v1/workforce/k12/hiring/positions/${encodeURIComponent(id)}`,
      undefined,
    ),
  k12CandidateAdd: (s: PlatformSession, positionId: string, body: object) =>
    result<{ ok: true; id: string } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/workforce/k12/hiring/positions/${encodeURIComponent(positionId)}/candidates`,
      body,
    ),
  k12CandidateSave: (s: PlatformSession, id: string, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/workforce/k12/hiring/candidates/${encodeURIComponent(id)}`,
      body,
    ),
  k12CandidateEvent: (s: PlatformSession, id: string, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/workforce/k12/hiring/candidates/${encodeURIComponent(id)}/events`,
      body,
    ),
  k12CandidateErase: (s: PlatformSession, id: string) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "DELETE",
      `/v1/workforce/k12/hiring/candidates/${encodeURIComponent(id)}`,
      undefined,
    ),
  // K12-C1: the school's classes (cards / rows)
  schoolClasses: (s: PlatformSession, range: "current" | "all") =>
    read<SchoolClassList>(s, `/v1/school/classes?range=${range}`),
  // SP-5a: a learner's portfolio
  portfolio: (s: PlatformSession, id: string) =>
    read<PortfolioView>(s, `/v1/portfolio/${encodeURIComponent(id)}`),
  portfolioPost: (s: PlatformSession, body: object) =>
    result<({ ok: true } & PortfolioCreated) | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/portfolio/posts",
      body,
    ),
  portfolioTargets: (s: PlatformSession, postId: string, learnerId?: string) =>
    read<PortfolioTargets>(
      s,
      `/v1/portfolio/posts/${encodeURIComponent(postId)}/targets${learnerId ? `?learnerId=${encodeURIComponent(learnerId)}` : ""}`,
    ),
  portfolioSetTags: (
    s: PlatformSession,
    postId: string,
    body: {
      learnerIds: string[];
      tags: { target: string; targetId: string; level?: string | null }[];
    },
  ) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/portfolio/posts/${encodeURIComponent(postId)}/tags`,
      body,
    ),
  portfolioEvidence: (s: PlatformSession, learnerId: string) =>
    read<PortfolioEvidence>(s, `/v1/portfolio/${encodeURIComponent(learnerId)}/evidence`),
  classPortfolioEvidence: (s: PlatformSession, classId: string, termId?: string) =>
    read<ClassPortfolioEvidence>(
      s,
      `/v1/portfolio/class-evidence?classId=${encodeURIComponent(classId)}${termId ? `&termId=${encodeURIComponent(termId)}` : ""}`,
    ),
  setClassPortfolioEvidence: (
    s: PlatformSession,
    body: { classId: string; termId: string; learnerId: string; postIds: string[] },
  ) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      "/v1/portfolio/class-evidence",
      body,
    ),
  portfolioToCore: (
    s: PlatformSession,
    postId: string,
    body: { learnerId: string; experienceId: string },
  ) =>
    result<{ ok: true; id: string } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/portfolio/posts/${encodeURIComponent(postId)}/core`,
      body,
    ),
  portfolioFeed: (
    s: PlatformSession,
    q: { classId?: string; status?: "all" | "pending" | "drafts"; before?: string },
  ) => {
    const p = new URLSearchParams();
    if (q.classId) p.set("classId", q.classId);
    if (q.status && q.status !== "all") p.set("status", q.status);
    if (q.before) p.set("before", q.before);
    const qs = p.toString();
    return read<PortfolioFeed>(s, `/v1/portfolio/feed${qs ? `?${qs}` : ""}`);
  },
  portfolioClass: (s: PlatformSession, classId: string) =>
    read<PortfolioClassRoster>(s, `/v1/portfolio/classes/${encodeURIComponent(classId)}`),
  portfolioComment: (
    s: PlatformSession,
    postId: string,
    body: { learnerId: string; body: string },
  ) =>
    result<{ ok: true; id: string } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/portfolio/posts/${encodeURIComponent(postId)}/comments`,
      body,
    ),
  portfolioHideComment: (s: PlatformSession, commentId: string) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/portfolio/comments/${encodeURIComponent(commentId)}/hide`,
      {},
    ),
  portfolioHeart: (s: PlatformSession, postId: string, body: { learnerId: string; on: boolean }) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/portfolio/posts/${encodeURIComponent(postId)}/heart`,
      body,
    ),
  portfolioChunk: async (s: PlatformSession, fileId: string, offset: number, bytes: Blob) => {
    const r = await sendRaw(
      s,
      "PUT",
      `/v1/portfolio/files/${encodeURIComponent(fileId)}/chunk?offset=${offset}`,
      "application/octet-stream",
      bytes,
    );
    return r.body as
      | { ok: true; received: number; done: boolean }
      | { ok: false; reason: string; received?: number }
      | null;
  },
  /** a short link (30 minutes) to show or download a file */
  portfolioLink: async (s: PlatformSession, fileId: string) => {
    const r = await result<{ ok: true; url: string } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/portfolio/files/${encodeURIComponent(fileId)}/link`,
      {},
    );
    return r.ok ? `${BASE}${r.url}` : null;
  },
  portfolioAct: (s: PlatformSession, postId: string, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/portfolio/posts/${encodeURIComponent(postId)}`,
      body,
    ),
  portfolioSettings: (s: PlatformSession) => read<PortfolioSettings>(s, "/v1/portfolio/settings"),
  savePortfolioSettings: (s: PlatformSession, body: object) =>
    result<{ ok: true } | { ok: false; reason: string }>(s, "PUT", "/v1/portfolio/settings", body),
  // SP-4a: read ManageBac's behaviour notes, page by page
  mbBehaviourStep: (s: PlatformSession, page: number) =>
    result<{ ok: true; behaviour: BehaviourRead } | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/school/managebac/behaviour",
      { page },
    ),
  // SP-4a: a learner's behaviour notes (profile tab)
  studentBehaviour: (s: PlatformSession, id: string, range: "year" | "all") =>
    read<StudentBehaviour>(
      s,
      `/v1/student-profile/${encodeURIComponent(id)}/behaviour?range=${range}`,
    ),
  // SP-2a: read ManageBac's homeroom attendance (year group × day) from an offset
  mbAttendanceStep: (s: PlatformSession, offset: number) =>
    result<{ ok: true; attendance: AttendanceRead } | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/school/managebac/attendance",
      { offset },
    ),
  // K12-3a: read ManageBac's gradebooks, class × term, from an offset
  mbGradesStep: (s: PlatformSession, offset: number) =>
    result<{ ok: true; grades: GradesRead } | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/school/managebac/grades",
      { offset },
    ),
  mbUnitsStep: (s: PlatformSession, next: UnitsReadNext) =>
    result<{ ok: true; units: UnitsRead } | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/school/managebac/units",
      { next },
    ),
  mbTasksStep: (s: PlatformSession, offset: number) =>
    result<{ ok: true; tasks: TasksRead } | { ok: false; reason: string }>(
      s,
      "POST",
      "/v1/school/managebac/tasks",
      { offset },
    ),
  classAttendanceGrid: (s: PlatformSession, classId: string) =>
    read<ClassAttendanceGrid>(s, `/v1/classes/${encodeURIComponent(classId)}/attendance-grid`),
  // AT-1: the Attendance section
  attendanceOverview: (s: PlatformSession, q: { from?: string; to?: string; center?: string }) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => !!v) as [string, string][]);
    return read<AttendanceOverview>(s, `/v1/attendance/overview${p.size ? `?${p}` : ""}`);
  },
  learnerAttendance: (s: PlatformSession, learnerId: string, month: string) =>
    read<AttendanceHistory>(
      s,
      `/v1/attendance/learners/${encodeURIComponent(learnerId)}?month=${encodeURIComponent(month)}`,
    ),
  myAttendance: (s: PlatformSession) => read<MyAttendance>(s, "/v1/me/attendance"),
  // TM-1: Teaching Mode
  liveClasses: (s: PlatformSession) => read<TeachClass[]>(s, "/v1/live/classes"),
  startLive: (s: PlatformSession, classId: string, lesson?: number) =>
    result<{ ok: true; id: string } | { ok: false; reason: string }>(s, "POST", "/v1/live", {
      classId,
      ...(lesson !== undefined ? { lesson } : {}),
    }),
  live: (s: PlatformSession, id: string) => read<LiveView>(s, `/v1/live/${encodeURIComponent(id)}`),
  /** the long poll: answers when the state moved past `after` (or after ~25 s) */
  livePulse: (s: PlatformSession, id: string, after: number) =>
    read<LivePulse>(s, `/v1/live/${encodeURIComponent(id)}/pulse?after=${after}`),
  liveState: (s: PlatformSession, id: string, patch: Partial<LiveState>) =>
    result<{ ok: true; version: number } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/live/${encodeURIComponent(id)}/state`,
      patch,
    ),
  liveStars: (s: PlatformSession, id: string, learnerIds: string[], points: number) =>
    result<{ ok: true; version: number } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/live/${encodeURIComponent(id)}/stars`,
      { learnerIds, points },
    ),
  endLive: (s: PlatformSession, id: string, notes: string) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/live/${encodeURIComponent(id)}/end`,
      {
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
    ),
  /** PK-0: the school's education packages; a super admin sets them for a school */
  myPackages: (s: PlatformSession) => read<MyPackages>(s, "/v1/me/packages"),
  setOrgPackages: (
    s: PlatformSession,
    orgId: string,
    packages: EduPackage[],
    maxLearners?: number | null,
  ) =>
    result<{ ok: true; packages: EduPackage[] } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/platform/orgs/${encodeURIComponent(orgId)}/packages`,
      { packages, ...(maxLearners !== undefined ? { maxLearners } : {}) },
    ),
  // ── K12-1 (ADR-084): the school model of the K-12 package ─────────────────────────────────
  school: (s: PlatformSession) => read<SchoolOverview>(s, "/v1/school"),
  /** K12-R-1: the academic roles */
  schoolPositions: (s: PlatformSession) => read<SchoolPositions>(s, "/v1/school/positions"),
  // CP-2: a school year's frames and year plans
  schoolPlans: (s: PlatformSession, year: string) =>
    read<PlansView>(s, `/v1/school/plans?year=${encodeURIComponent(year)}`),
  // CP-2b: this year's ManageBac units of a subject (and grade), to start a plan from
  schoolMbPlanUnits: (s: PlatformSession, year: string, subject: string, grade: string | null) =>
    read<{ units: MbPlanUnit[] }>(
      s,
      `/v1/school/plans/managebac-units?${new URLSearchParams({ year, subject, ...(grade ? { grade } : {}) })}`,
    ),
  // CP-1: assessment criteria of a programme's subjects
  schoolCriteria: (s: PlatformSession, programme: string) =>
    read<CriteriaView>(s, `/v1/school/criteria?programme=${encodeURIComponent(programme)}`),
  // QA-1a: the term's QA measures, with versioned thresholds
  qaPeriod: (s: PlatformSession, f: { programme: string; term: string; year?: boolean }) =>
    read<QaPeriodReport>(
      s,
      `/v1/school/qa/period?${new URLSearchParams({ ...(f.programme ? { programme: f.programme } : {}), ...(f.term ? { term: f.term } : {}), ...(f.year ? { scope: "year" } : {}) })}`,
    ),
  // QA-1b: saved QA reports
  qaReports: (s: PlatformSession) => read<QaReportsView>(s, "/v1/school/qa/reports"),
  qaReport: (s: PlatformSession, id: string) =>
    read<QaReportDetail>(s, `/v1/school/qa/reports/${encodeURIComponent(id)}`),
  qaCompliance: (s: PlatformSession, f: { programme: string; date: string; week: string }) =>
    read<QaCompliance>(
      s,
      `/v1/school/qa/compliance?${new URLSearchParams({ ...(f.programme ? { programme: f.programme } : {}), ...(f.date ? { date: f.date } : {}), ...(f.week ? { week: f.week } : {}) })}`,
    ),
  schoolYear: (s: PlatformSession, id: string) =>
    read<SchoolYearDetail>(s, `/v1/school/years/${encodeURIComponent(id)}`),
  schoolStandards: (s: PlatformSession, subjectId: string) =>
    read<StandardsView>(s, `/v1/school/standards?subjectId=${encodeURIComponent(subjectId)}`),
  schoolContent: (s: PlatformSession) =>
    read<{ courses: ContentCourse[] }>(s, "/v1/school/content"),
  schoolContentOf: (s: PlatformSession, ref: string) =>
    read<ContentView>(s, `/v1/school/content?course=${encodeURIComponent(ref)}`),
  schoolCoverage: (s: PlatformSession, subject: string) =>
    read<CoverageView>(s, `/v1/school/matrix/coverage?subject=${encodeURIComponent(subject)}`),
  schoolCrosswalk: (s: PlatformSession, a: string, b: string) =>
    read<CrosswalkView>(
      s,
      `/v1/school/matrix/crosswalk?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`,
    ),
  schoolTimetable: (
    s: PlatformSession,
    q: { programme?: string; year?: string; timetable?: string },
  ) =>
    read<TimetableView>(
      s,
      `/v1/school/timetable?${new URLSearchParams(Object.entries(q).filter(([, v]) => !!v) as [string, string][]).toString()}`,
    ),
  schoolHomeroomDay: (s: PlatformSession, q: { homeroom?: string; date?: string }) =>
    read<HomeroomDay>(
      s,
      `/v1/school/homeroom-attendance?${new URLSearchParams(Object.entries(q).filter(([, v]) => !!v) as [string, string][]).toString()}`,
    ),
  schoolHomeroomMonth: (s: PlatformSession, homeroom: string, month: string) =>
    read<HomeroomMonth>(
      s,
      `/v1/school/homeroom-attendance/month?homeroom=${encodeURIComponent(homeroom)}&month=${encodeURIComponent(month)}`,
    ),
  schoolManagebac: (s: PlatformSession) => read<ManagebacView>(s, "/v1/school/managebac"),
  /** K12-MB-3c: a student's photo (staff only; null: none) */
  studentPhoto: async (s: PlatformSession, learner: string): Promise<Blob | null> => {
    const res = await fetch(`${BASE}/v1/school/students/${encodeURIComponent(learner)}/photo`, {
      headers: { authorization: `Bearer ${s.grant}`, "x-ogc-org": s.orgId },
    });
    return res.ok ? await res.blob() : null;
  },
  /** K12-MB-3c: turn one student's photo off (a parent withdrew) or on again */
  studentPhotoOff: (s: PlatformSession, learner: string, off: boolean) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "PUT",
      `/v1/school/students/${encodeURIComponent(learner)}/photo`,
      { off },
    ),
  /** K12-MB-3c: a parent's number in full (audited) */
  // owner 02/01/2027: a parent's mobile typed by the org admin (null removes it)
  setGuardianPhone: async (s: PlatformSession, guardian: string, phone: string | null) => {
    const r = await send(s, "PUT", `/v1/admin/guardians/${encodeURIComponent(guardian)}/phone`, {
      phone,
    });
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as { ok: true; phoneMasked: string | null };
  },
  revealPhone: (s: PlatformSession, guardian: string) =>
    result<{ ok: true; phone: string } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/school/guardians/${encodeURIComponent(guardian)}/phone`,
      {},
    ),
  /** K12-MB-3c: the parent's own number in the school's records */
  mySchoolPhone: (s: PlatformSession) => read<{ phone: string | null }>(s, "/v1/me/school-phone"),
  /** K12-MB-sync: turn the nightly sync on/off, or run it now */
  managebacSync: (s: PlatformSession, path: string, method: "PUT" | "POST", body: object) =>
    result<{ ok: true; running?: boolean } | { ok: false; reason: string }>(s, method, path, body),
  managebacConnect: (s: PlatformSession, host: string, token: string) =>
    result<
      | { ok: true; school: string | null; grants: number }
      | { ok: false; reason: string; writes?: number }
    >(s, "PUT", "/v1/school/managebac", { host, token }),
  schoolWrite: (s: PlatformSession, path: string, body: object) =>
    result<SchoolWriteResult>(s, "POST", `/v1/school${path}`, body),
  /** TR-1: lesson reports — the family's own, or one learner's (class teacher, staff) */
  myClassReports: (s: PlatformSession) => read<ClassReport[]>(s, "/v1/me/class-reports"),
  learnerClassReports: (s: PlatformSession, id: string) =>
    read<ClassReport[]>(s, `/v1/learners/${encodeURIComponent(id)}/class-reports`),
  /** TM-3: other screens of a live lesson */
  liveDisplays: (s: PlatformSession, id: string) =>
    read<LiveDisplay[]>(s, `/v1/live/${encodeURIComponent(id)}/displays`),
  pairDisplay: (s: PlatformSession, id: string, code: string, role: DisplayRole, label: string) =>
    result<{ ok: true; id: string } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/live/${encodeURIComponent(id)}/displays`,
      { code, role, ...(label.trim() ? { label: label.trim() } : {}) },
    ),
  removeDisplay: (s: PlatformSession, id: string, did: string) =>
    result<{ ok: boolean }>(
      s,
      "POST",
      `/v1/live/${encodeURIComponent(id)}/displays/${encodeURIComponent(did)}/remove`,
      {},
    ),
  /** TM-3: a screen asks for a pairing code, then collects its key (no sign-in) */
  newDisplay: async (): Promise<{ code: string; token: string }> => {
    const r = await send(null, "POST", "/v1/public/displays", {});
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as { code: string; token: string };
  },
  claimDisplay: async (
    token: string,
  ): Promise<{ paired: false } | { paired: true; key: string; role: DisplayRole } | null> => {
    const r = await send(
      null,
      "GET",
      `/v1/public/displays/claim?token=${encodeURIComponent(token)}`,
    );
    if (r.status === 404) return null;
    if (r.status !== 200) throw new ApiError(r.status, r.body);
    return r.body as { paired: false };
  },
  displayView: async (key: string): Promise<DisplayView | null> => {
    const res = await fetch(`${BASE}/v1/public/displays/view`, {
      headers: { accept: "application/json", "x-display-key": key },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new ApiError(res.status, null);
    return (await res.json()) as DisplayView;
  },
  displayPulse: async (key: string, after: number): Promise<DisplayPulse | null> => {
    const res = await fetch(`${BASE}/v1/public/displays/pulse?after=${after}`, {
      headers: { accept: "application/json", "x-display-key": key },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new ApiError(res.status, null);
    return (await res.json()) as DisplayPulse;
  },
  /** LQ-1: questions the class answers on their devices */
  liveAsk: (
    s: PlatformSession,
    id: string,
    body:
      | {
          action: "open";
          kind: "choice" | "text";
          prompt: string;
          options: string[];
          correct: number | null;
          answers: string[];
          image: string | null;
        }
      | { action: "close" }
      | { action: "reopen" }
      | { action: "show"; show: boolean }
      | { action: "clear" },
  ) =>
    result<{ ok: true; version: number } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/live/${encodeURIComponent(id)}/ask`,
      body,
    ),
  liveAnswer: (
    s: PlatformSession,
    id: string,
    body: { askId: string; learnerId?: string; choice?: number; text?: string },
  ) =>
    result<{ ok: true } | { ok: false; reason: string }>(
      s,
      "POST",
      `/v1/live/${encodeURIComponent(id)}/answer`,
      body,
    ),
  liveSeat: (s: PlatformSession, id: string) =>
    read<LiveSeat>(s, `/v1/live/${encodeURIComponent(id)}/seat`),
  myLive: (s: PlatformSession) => read<MyLiveClass[]>(s, "/v1/me/live"),
  /** GU-2: the parent's children (a learner: themselves) */
  myChildren: (s: PlatformSession) => read<MyChild[]>(s, "/v1/me/children"),
  /** MS-1: a learner's (or a parent's children's) week; null = this week */
  mySchedule: (s: PlatformSession, week: string | null) =>
    read<MySchedule>(s, `/v1/me/schedule${week ? `?week=${encodeURIComponent(week)}` : ""}`),
  // EX-1: requests to be excused
  askExcuse: (s: PlatformSession, b: { sessionId: string; learnerId: string; reason: string }) =>
    result<ExcuseResult>(s, "POST", "/v1/me/excuses", b),
  withdrawExcuse: (s: PlatformSession, id: string) =>
    result<ExcuseResult>(s, "POST", `/v1/me/excuses/${encodeURIComponent(id)}/withdraw`, {}),
  decideExcuse: (s: PlatformSession, id: string, accept: boolean, note?: string) =>
    result<ExcuseResult>(s, "POST", `/v1/excuses/${encodeURIComponent(id)}/decide`, {
      accept,
      ...(note ? { note } : {}),
    }),
  sessionAttendance: (s: PlatformSession, sessionId: string) =>
    read<SessionAttendance>(s, `/v1/sessions/${encodeURIComponent(sessionId)}/attendance`),
  recordAttendance: (
    s: PlatformSession,
    sessionId: string,
    marks: { learnerId: string; mark: AttendanceMark }[],
  ) =>
    result<RecordAttendanceResult>(
      s,
      "PUT",
      `/v1/sessions/${encodeURIComponent(sessionId)}/attendance`,
      {
        marks,
      },
    ),
};

/** K12-1: a school write — ok (with an id, a count or a promotion plan) or a reason. */
export type SchoolWriteResult =
  | ({
      ok: true;
      id?: string;
      added?: number;
      subjects?: number;
      plan?: PromotionPlan;
      placed?: number;
      marked?: number;
      structure?: StructurePlan;
      people?: PeoplePlan;
      timetable?: TimetableImportResult;
      students?: StudentsPlan;
      read?: StudentsRead;
      step?: StudentsStepResult;
      staff?: number;
      teachers?: number;
      skipped?: number;
      failed?: number;
      unmatched?: string[];
      following?: number;
      courseRef?: string;
      units?: number;
      linked?: number;
      approved?: number;
      released?: number;
      undone?: number;
      held?: { learnerId: string; reason: string }[];
    } & Partial<GenerateResult>)
  | {
      ok: false;
      reason: string;
      /** K12-2a: a slot refused for its clashes; import rows that do not fit */
      clashes?: TimetableClash[];
      errors?: { row: number; problem: string }[];
      count?: number;
    };
export type SchoolBodies = {
  programme: { preset: ProgrammePreset; name?: string };
  student: {
    gradeId?: string;
    homeroomId?: string | null;
    advisors?: Partial<Record<AdvisorRole, string | null>>;
    remove?: true;
  };
  studentStatus: { status?: StudentStatus; joinedOn?: string | null };
  classLink:
    | {
        yearId: string;
        subjectId: string;
        gradeId?: string | null;
        teachers?: { teacherId: string; role: ClassTeacherRole }[];
      }
    | { unlink: true };
};
