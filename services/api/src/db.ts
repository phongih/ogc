/*
 * DAK — tenant-scoped data access (ADR-040 §3.4, §4). Handlers never get a raw database handle:
 * they get a transaction bound to the decided grant's organization. Row-level security on every
 * tenant table checks `app.org_id`, so a query that forgets its filter still sees nothing of
 * another organization, and a write for another organization is refused by the database.
 */
import { Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import pg from "pg";

export interface AuditEventTable {
  event_id: string;
  org_id: string;
  principal_id: string;
  request_id: string;
  iios_request_id: string | null;
  action: string;
  resource: unknown;
  outcome: "allowed" | "denied" | "failed";
  reason: string | null;
  at: Date;
  before_hash: string | null;
  after_hash: string | null;
}

export interface IdempotencyKeyTable {
  org_id: string;
  key: string;
  principal_id: string;
  route: string;
  request_hash: string;
  status_code: number;
  response: unknown;
  created_at: Date;
}

// Kysely table typing: columns with database defaults are optional on insert.
type Generated<T> = import("kysely").Generated<T>;
export interface CenterTable {
  org_id: string;
  id: string;
  name: string;
  address: Generated<string>;
  phone: Generated<string>;
  hours: Generated<string>;
  opened_at: Date | null;
  opened_by: string | null;
}
export interface RoomTable {
  org_id: string;
  center_id: string;
  name: string;
  capacity: number;
}
export interface CenterStaffTable {
  org_id: string;
  center_id: string;
  principal_id: string;
  duty: "manager" | "staff" | "teacher";
}
export interface CenterCourseTable {
  org_id: string;
  center_id: string;
  course_id: string;
}
export interface BizPlanTable {
  org_id: string;
  code: string;
  name: string;
  price_vnd: string | number; // bigint
  max_learners: number;
  max_centers: number;
  description: Generated<string>;
  active: Generated<boolean>;
  sort: Generated<number>;
  updated_by: string;
  updated_at: Generated<Date>;
}
export interface BizCustomerTable {
  org_id: string;
  customer_org: string;
  name: string;
  status: "trial" | "active" | "suspended" | "churned";
  plan_code: string | null;
  contact_name: Generated<string>;
  contact_phone: Generated<string>;
  contact_email: Generated<string>;
  tax_code: Generated<string>;
  notes: Generated<string>;
  started_on: string | Date;
  trial_ends_on: string | Date | null;
  churned_on: string | Date | null;
  paid_until: string | Date | null;
  created_by: string;
  updated_at: Generated<Date>;
}
export interface BizInvoiceTable {
  org_id: string;
  id: string;
  number: string;
  customer_org: string;
  period: string;
  plan_code: string;
  plan_name: string;
  amount_vnd: string | number; // bigint
  status: Generated<"issued" | "paid" | "void">;
  issued_on: string | Date;
  due_on: string | Date;
  paid_on: string | Date | null;
  paid_method: "transfer" | "cash" | "other" | null;
  paid_ref: string | null;
  void_reason: string | null;
  term_months: Generated<number>;
  created_by: string;
  updated_at: Generated<Date>;
}
export interface BizBankTxnTable {
  org_id: string;
  id: string;
  provider: "sepay";
  provider_id: string | number;
  txn_at: string | Date;
  gateway: Generated<string>;
  account_no: Generated<string>;
  amount_vnd: string | number;
  content: Generated<string>;
  reference: Generated<string>;
  status: "matched" | "unmatched" | "assigned" | "ignored";
  reason: "no_invoice" | "amount_short" | "ambiguous" | "not_payable" | null;
  invoice_id: string | null;
  handled_by: string | null;
  received_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface OrgPaymentAccountTable {
  org_id: string;
  bank_bin: Generated<string>;
  account_no: Generated<string>;
  account_name: Generated<string>;
  sepay_secret: Buffer | null;
  webhook_token: string;
  updated_by: string;
  updated_at: Generated<Date>;
}
export interface OrgWebhookRouteTable {
  token: string;
  org_id: string;
}
export interface BankTxnTable {
  org_id: string;
  id: string;
  provider: "sepay";
  provider_id: string | number;
  txn_at: string | Date;
  gateway: Generated<string>;
  amount_vnd: string | number;
  applied_vnd: Generated<string | number>;
  content: Generated<string>;
  reference: Generated<string>;
  status: "applied" | "unmatched" | "assigned" | "ignored";
  reason: "no_invoice" | "ambiguous" | "overpaid" | "invoice_closed" | null;
  invoice_id: string | null;
  receipt_no: string | null;
  handled_by: string | null;
  received_at: Generated<Date>;
  updated_at: Generated<Date>;
}
export interface StaffNoticeTable {
  org_id: string;
  id: Generated<string>;
  kind: "payment_received" | "payment_to_check" | "signup_request" | "subscription_paid";
  text: string;
  at: Generated<Date>;
  read: Generated<boolean>;
}
export interface SignupRequestTable {
  org_id: string;
  id: string;
  state: Generated<"pending" | "approved" | "provisioned" | "rejected" | "failed">;
  google_sub: string;
  email: string;
  contact_name: string;
  phone: string;
  org_name: string;
  center_name: string;
  center_address: Generated<string>;
  learners_hint: number | null;
  note: Generated<string>;
  terms_version: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  decided_by: string | null;
  decided_at: Date | null;
  reject_reason: string | null;
  iios_request: string | null;
  new_org_id: string | null;
  error: string | null;
}
export interface BizSettingsTable {
  org_id: string;
  bank_bin: Generated<string>;
  account_no: Generated<string>;
  account_name: Generated<string>;
  invoice_prefix: Generated<string>;
  due_days: Generated<number>;
  annual_discount_pct: Generated<number>;
  updated_by: string;
  updated_at: Generated<Date>;
}
export interface SetupDraftTable {
  org_id: string;
  id: string;
  kind: "center" | "org";
  step: Generated<number>;
  data: unknown; // jsonb
  state: Generated<"draft" | "submitted" | "done" | "discarded">;
  result: unknown; // jsonb | null
  created_by: string;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  submitted_at: Date | null;
}
export interface TeacherTable {
  org_id: string;
  id: string;
  principal_id: string | null;
  name: string;
}
export interface LearnerTable {
  org_id: string;
  id: string;
  principal_id: string | null;
  display_name: string;
  pays_own_tuition: Generated<boolean>;
  adult: Generated<boolean>;
}
export interface ClassTable {
  org_id: string;
  id: string;
  center_id: string;
  name: string;
  teacher_id: string | null;
  room: string | null;
  duration_min: Generated<number>;
  course_id: string | null;
}
export interface RosterTable {
  org_id: string;
  class_id: string;
  learner_id: string;
}
export interface SessionTable {
  org_id: string;
  id: string;
  class_id: string;
  title: string;
  at: Date;
  state: Generated<"scheduled" | "cancelled">;
  kind: Generated<"regular" | "makeup">;
  substitute_id: string | null;
  held_by: string | null;
  replaced_by: string | null;
  replaces: string | null;
  /** K12-2a: a period's own length and room (timetable sessions) */
  duration_min: number | null;
  room_override: string | null;
}
export interface AttendanceTable {
  org_id: string;
  session_id: string;
  learner_id: string;
  mark: "present" | "late" | "absent";
  marked_by: string;
  marked_at: Generated<Date>;
}

export interface GuardianLinkTable {
  org_id: string;
  guardian_principal_id: string;
  learner_id: string;
  guardian_name: string | null;
}
export interface MakeupBookingTable {
  org_id: string;
  missed_session_id: string;
  learner_id: string;
  session_id: string;
  booked_by: string;
  booked_at: Generated<Date>;
}
export interface MakeupSelfStudyTable {
  org_id: string;
  missed_session_id: string;
  learner_id: string;
  assigned_by: string;
  assigned_at: Generated<Date>;
  submitted_at: Date | null;
  note: string | null;
  returned_note: string | null;
  confirmed_at: Date | null;
  confirmed_by: string | null;
}

export interface TeacherTargetTable {
  org_id: string;
  teacher_id: string;
  employment: "full_time" | "part_time";
  target_hours: string | number; // numeric: pg returns a string
  updated_by: string;
  updated_at: Generated<Date>;
}
export interface WorkforceSettingsTable {
  org_id: string;
  under_pct: number;
  over_pct: number;
  updated_by: string;
  updated_at: Generated<Date>;
}

export interface CourseTable {
  org_id: string;
  id: string;
  code: string;
  name: string;
}
export interface StaffMemberTable {
  org_id: string;
  principal_id: string;
  display_name: string;
  role: "staff" | "admin";
}
export interface LeadTable {
  org_id: string;
  id: string;
  learner_name: string;
  course_code: string;
  center_id: string;
  source: "referral" | "walk_in" | "website" | "event" | "phone";
  referrer_name: string | null;
  campaign_id: string | null;
  channel: "zalo" | "phone" | "email" | "in_person" | null;
  needs: Generated<string[]>;
  note: Generated<string>;
  stage: "new" | "assigned" | "contacted" | "placement" | "offer" | "enrolled" | "lost";
  assigned_to: string | null;
  invoice_no: string | null;
  first_payment_vnd: string | number | null; // bigint: pg returns a string
  lost_reason: string | null;
  created_at: Date;
  referrer_principal_id?: string | null;
  referral_code?: string | null;
  origin?: string | null;
  // PB-1: a contact the person agreed to leave (migration 0034)
  contact_name?: string | null;
  contact_phone?: string | null;
  contact_consent?: string | null;
  contact_consent_at?: Date | null;
  contact_purge_at?: Date | null;
}
export interface PublicOrgTable {
  slug: string;
  org_id: string;
  name: string;
}
export interface CourseShowcaseTable {
  org_id: string;
  course_ref: string;
  is_public: boolean;
  offer: string;
  catalog_code: string | null;
  needs: string[];
  updated_by: string;
  updated_at: Date;
}
export interface BrandProfileTable {
  org_id: string;
  tagline: string;
  about: string;
  primary_color: string;
  accent_color: string;
  logo_image_id?: string | null; // BR-1 (migration 0035)
  updated_by: string;
  updated_at: Date;
}
export interface TeacherProfileTable {
  org_id: string;
  teacher_id: string;
  is_public: boolean;
  display_name: string;
  bio: string;
  updated_at: Date;
}
export interface CredentialTable {
  org_id: string;
  id: string;
  teacher_id: string | null;
  title: string;
  issuer: string;
  source: "credly_mock" | "certificate";
  badge_code: string;
  issued_on: string | Date;
  expires_on: string | Date | null;
  claimed_by: string;
  claimed_by_name: string;
  claimed_at: Date;
  status: Generated<"claimed" | "verified" | "rejected" | "withdrawn">;
  decided_by: string | null;
  decided_by_name: string | null;
  decided_at: Date | null;
  note: string | null;
  withdrawn_by_name: string | null;
  withdrawn_at: Date | null;
  withdraw_reason: string | null;
}
export interface RewardSettingsTable {
  org_id: string;
  level_size: number;
  leaderboard_enabled: boolean;
  updated_by: string;
  updated_at: Date;
}
export interface RewardRuleTable {
  org_id: string;
  kind:
    | "activity_completed"
    | "practice_scored"
    | "speaking_approved"
    | "makeup_done"
    | "mission_approved"
    | "words_reviewed"
    | "class_star";
  enabled: boolean;
  xp: number;
}
export interface BadgeRuleTable {
  org_id: string;
  kind:
    | "first_activity"
    | "perfect_score"
    | "speaking_approved"
    | "makeup_on_time"
    | "streak"
    | "level"
    | "explorer";
  enabled: boolean;
  threshold: number | null;
}
export interface CourseMissionAttemptTable {
  org_id: string;
  learner_id: string;
  course_ref: string;
  lesson_id: string;
  block_id: string;
  attempt: number;
  note: string;
  submitted_at: Date;
  status: Generated<"pending" | "approved" | "returned">;
  reviewed_at: Date | null;
  reviewed_by: string | null;
  review_note: string | null;
}
export interface LeadHistoryTable {
  org_id: string;
  lead_id: string;
  seq: number;
  stage: LeadTable["stage"];
  at: Date;
  by_name: string;
}
export interface LeadActivityTable {
  org_id: string;
  lead_id: string;
  seq: number;
  kind: "call" | "message" | "meeting" | "note";
  text: string;
  at: Date;
  by_name: string;
}
export interface AdmissionsSettingsTable {
  org_id: string;
  max: unknown;
  hot_at: number;
  warm_at: number;
  stale_days: number;
  updated_by: string;
  updated_at: Generated<Date>;
}

// Dates (`date` columns) are read as text (`::text`) — node-pg would turn them into local Dates.
export interface FeeLineTable {
  org_id: string;
  id: string;
  year: string;
  course_code: string;
  center_id: string | null;
  kind: "tuition" | "materials";
  period: string;
  from_date: string;
  to_date: string;
  due_date: string;
  amount_vnd: string | number; // bigint: pg returns a string
  status: "pending" | "approved" | "rejected" | "retired";
  proposed_by: string;
  proposed_by_name: string;
  proposed_at: Date;
  decided_by_name: string | null;
  decided_at: Date | null;
  note: string | null;
}
export interface InvoiceTable {
  org_id: string;
  id: string;
  no: string;
  center_id: string;
  learner_name: string;
  learner_id: string | null;
  lead_id: string | null;
  payer_principal_id: string | null;
  payer_name: string | null;
  subtotal_vnd: string | number;
  credit_applied_vnd: Generated<string | number>;
  issued_at: Date;
  due_date: string;
  void_reason: string | null;
  voided_at: Date | null;
}
export interface InvoiceLineTable {
  org_id: string;
  invoice_id: string;
  fee_line_id: string | null;
  /** K12-4d: a school fee item instead of a course fee line */
  k12_item_id?: string | null;
  description: string;
  amount_vnd: string | number;
}
export interface PaymentTable {
  org_id: string;
  id: string;
  invoice_id: string;
  amount_vnd: string | number;
  method: "cash" | "bank_transfer" | "card";
  receipt_no: string;
  at: Date;
  recorded_by: string;
}

export interface PartnerTable {
  org_id: string;
  id: string;
  name: string;
  courses: string[];
  near_center_ids: string[];
  retention_pct: number;
  settlement_days: number;
}
export interface PartnerRuleTable {
  org_id: string;
  id: string;
  partner_id: string;
  version: number;
  status: "pending" | "active" | "retired" | "rejected";
  cycle: "monthly" | "quarterly";
  mode: "progressive" | "retroactive";
  tiers: unknown; // jsonb: { minCount, amountVnd }[]
  attribution_window_days: number;
  clawback_window_days: number;
  proposed_by: string;
  proposed_by_name: string;
  proposed_at: Date;
  decided_by_name: string | null;
  decided_at: Date | null;
}
export interface CommissionEntryTable {
  org_id: string;
  id: string;
  partner_id: string;
  lead_id: string | null;
  lead_ref_code: string;
  learner_display_name: string;
  course_code: string;
  referred_at: Date;
  expires_at: Date;
  enrolled_at: Date | null;
  enrolled_by: string | null;
  status: "referred" | "enrolled" | "approved" | "paid" | "rejected";
  applied_rule_id: string | null;
  locked_amount_vnd: string | number | null;
  locked_tier_index: number | null;
  approved_at: Date | null;
  due_date: Date | null;
  reject_reason: string | null;
  settled_batch_id: string | null;
  updated_by_name: string;
  updated_at: Date;
}
export interface PartnerActivityTable {
  org_id: string;
  seq: number;
  at: Date;
  by_name: string;
  action: string;
  subject: string;
  detail: string | null;
}
export interface PartnerSignalMarkTable {
  org_id: string;
  signal_id: string;
  state: "snoozed" | "dismissed" | "followed";
  note: string | null;
  until: Date | null;
  by_name: string;
  at: Date;
}

export interface AuthoredCourseTable {
  org_id: string;
  ref: string;
  owner_teacher_id: string | null;
  owner_principal_id: string;
  owner_name: string;
  draft: unknown; // jsonb: CourseContent
  revision: number;
  editors: unknown; // jsonb: { id, name }[]
  pending_content: unknown | null;
  pending_by: string | null;
  pending_by_name: string | null;
  pending_at: Date | null;
  updated_at: Date;
  cover: unknown | null; // jsonb: CourseCover (0027)
}
export interface CourseAssignmentTable {
  org_id: string;
  id: string;
  learner_id: string;
  course_ref: string;
  due_on: string | null; // date (pg returns string via type parser? see db.ts)
  assigned_by: string;
  assigned_by_pid: string;
  assigned_at: Date;
  revoked_by: string | null;
  revoked_at: Date | null;
}
export interface RewardItemTable {
  org_id: string;
  id: string;
  kind: "gift" | "garden";
  name: string;
  emoji: string;
  price: number;
  stock: number | null;
  active: boolean;
  created_by: string;
  created_at: Date;
}
export interface RewardRedemptionTable {
  org_id: string;
  id: string;
  learner_id: string;
  item_id: string;
  name: string;
  emoji: string;
  kind: "gift" | "garden";
  price: number;
  status: "owned" | "requested" | "handed" | "cancelled";
  at: Date;
  decided_by: string | null;
  decided_at: Date | null;
}
export interface GardenPlotTable {
  org_id: string;
  learner_id: string;
  slot: number;
  redemption_id: string;
}
export interface WordReviewTable {
  org_id: string;
  learner_id: string;
  word_key: string;
  box: number;
  due_on: string;
  reviews: number;
  remembered: number;
  last_at: Date;
}
export interface WordReviewEventTable {
  org_id: string;
  learner_id: string;
  word_key: string;
  remembered: boolean;
  at: Date;
}
export type NotifyEvent =
  "letter" | "course_due" | "tuition_due" | "schedule_change" | "class_report";
export interface NotifyContactTable {
  org_id: string;
  principal_id: string;
  role: "guardian" | "learner";
  name: string;
  phone: string;
  events: NotifyEvent[];
  consent_at: Date;
  consent_method: "self" | "paper" | "zalo" | "in_person" | "phone";
  consent_by: string;
  age16_by: string | null;
  opted_out_at: Date | null;
  updated_at: Date;
}
export interface NotifyOutboxTable {
  org_id: string;
  id: Generated<string>;
  principal_id: string;
  phone: string;
  event: NotifyEvent;
  data: Record<string, string>;
  dedupe: string;
  status: Generated<"queued" | "sent" | "failed" | "skipped">;
  attempts: Generated<number>;
  next_try_at: Date;
  last_error: string | null;
  zalo_msg_id: string | null;
  created_at: Date;
  sent_at: Date | null;
}
export interface LearnerLetterTable {
  org_id: string;
  id: string;
  learner_id: string;
  from_pid: string;
  from_name: string;
  from_role: "teacher" | "guardian" | "staff";
  body: string;
  sticker: string | null;
  at: Date;
  read_at: Date | null;
  hidden_by: string | null;
  hidden_at: Date | null;
}
export interface SchoolMascotTable {
  org_id: string;
  name: string;
  image_id: string | null;
  moods?: Record<string, { imageId: string | null; lines: string[] }>; // BR-1 (migration 0035)
  updated_by: string;
  updated_at: Date;
}
/** AV-1: a member's avatar — a drawn character (preset) or, for adults, a small photo. */
/** EX-1: a request to be excused from one session (OGC-ADR-075). */
export interface AbsenceExcuseTable {
  org_id: string;
  id: string;
  session_id: string;
  learner_id: string;
  reason: string;
  submitted_by: string;
  submitted_role: "guardian" | "learner";
  submitted_at: Date;
  state: Generated<"pending" | "accepted" | "declined" | "withdrawn">;
  decided_by: string | null;
  decided_at: Date | null;
  decided_note: string | null;
}
/** TM-1: a lesson taught live in class (OGC-ADR-077). */
export interface LiveClassTable {
  org_id: string;
  id: string;
  class_id: string;
  session_id: string | null;
  teacher_principal: string;
  course_ref: string | null;
  course_version: number | null;
  state: unknown;
  version: Generated<number>;
  started_at: Date;
  ended_at: Date | null;
  notes: string | null;
  reached: unknown;
}
export interface LiveStarTable {
  org_id: string;
  id: string;
  live_id: string;
  learner_id: string;
  points: number;
  given_by: string;
  at: Date;
}
export interface K12ProgrammeTable {
  org_id: string;
  id: string;
  preset: string;
  kind: Generated<"core" | "enrichment">;
  name: string;
  sort: Generated<number>;
  created_by: string;
  created_at: Date;
}
export interface K12GradeTable {
  org_id: string;
  id: string;
  programme_id: string;
  number: number;
  label: string;
}
export interface K12YearTable {
  org_id: string;
  id: string;
  programme_id: string;
  label: string;
  starts_on: string;
  ends_on: string;
  is_current: Generated<boolean>;
  created_by: string;
  created_at: Date;
}
export interface K12TermTable {
  org_id: string;
  id: string;
  year_id: string;
  label: string;
  starts_on: string;
  ends_on: string;
}
export interface K12SubjectTable {
  org_id: string;
  id: string;
  programme_id: string;
  name: string;
  group_name: Generated<string>;
  grades: Generated<number[]>;
  source: Generated<"school" | "gdpt2018" | "managebac">;
  active: Generated<boolean>;
  core_subject_id: string | null;
  gdpt_assess: Generated<"score" | "comment" | null>;
  gdpt_tx: Generated<number | null>;
}
export interface K12StandardTable {
  org_id: string;
  id: string;
  subject_id: string;
  grade: number | null;
  code: string;
  description: string;
  topic: Generated<string>;
  framework: "moet2018" | "us_ca" | "cambridge" | "ib" | "school";
  source: Generated<"school" | "moet2018">;
  active: Generated<boolean>;
  sort: Generated<number>;
  created_by: string;
  created_at: Date;
}
export interface K12StandardLinkTable {
  org_id: string;
  id: string;
  from_id: string;
  to_id: string;
  relation: "equivalent" | "partial" | "broader" | "narrower";
  note: Generated<string>;
  state: Generated<"proposed" | "approved" | "rejected">;
  proposed_by: string;
  proposed_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
  decision_note: Generated<string>;
}
export interface K12StudentTable {
  org_id: string;
  learner_id: string;
  status: Generated<"active" | "graduated" | "left">;
  joined_on: string | null;
  birthday: string | null;
  gender: "male" | "female" | null;
  student_no: string | null;
  mb_consent_at: Date | null;
  left_on: string | null;
  mb_photo: string | null;
  photo_off: Generated<boolean>;
  updated_by: string;
  updated_at: Date;
}
export interface K12UnitTemplateTable {
  org_id: string;
  programme_id: string;
  template: unknown;
  updated_by: string;
  updated_at: Date;
}
export interface K12UnitTable {
  org_id: string;
  id: string;
  course_ref: string;
  title: string;
  position: number;
  weeks: number | null;
  answers: unknown;
  revision: Generated<number>;
  created_by: string;
  updated_by: string;
  updated_by_name: string;
  updated_at: Date;
  source: Generated<"ogc" | "managebac">;
  ext_id: string | null;
  ext_updated: string | null;
  detail_at: Date | null;
  starts_on: string | null;
  extra: unknown | null;
  archived_at: Date | null;
  seen_run: string | null;
  /** CP-2: the criteria the unit assesses summatively */
  summative_criteria: Generated<string[]>;
}
export interface K12UnitCommentTable {
  org_id: string;
  id: string;
  unit_id: string;
  by_id: string;
  by_name: string;
  body: string;
  at: Date;
}
export interface K12CourseTable {
  org_id: string;
  course_ref: string;
  subject_id: string;
  grade_id: string | null;
  set_by: string;
  set_at: Date;
}
export interface K12ClassCourseTable {
  org_id: string;
  class_id: string;
  course_ref: string;
  set_by: string;
  set_at: Date;
}
export interface K12MbCourseTable {
  org_id: string;
  subject_id: string;
  grade_id: string | null;
  course_ref: string;
}
export interface K12UnitClassTable {
  org_id: string;
  unit_id: string;
  class_id: string;
}
export interface K12TaskTable {
  org_id: string;
  id: string;
  class_id: string;
  source: Generated<"managebac" | "ogc">;
  ext_id: string | null;
  title: string;
  kind: "formative" | "summative" | "other";
  category: string | null;
  due_at: Date | null;
  notes: string | null;
  fetched_at: Date;
  /** CP-3: the unit and the criteria it assesses (set in OGC) */
  unit_id: string | null;
  criteria: Generated<string[]>;
  linked_by: string | null;
  linked_at: Date | null;
  created_by: string | null;
  /** K12-3b: points, DP boundaries, published to families */
  max_points: string | number | null;
  boundaries: unknown;
  published_at: Date | null;
  published_by: string | null;
  /** SP-3: ManageBac's online hand-in (enable_dropbox) */
  dropbox: Generated<boolean>;
}
export interface StaffAccessTable {
  org_id: string;
  principal_id: string;
  roles: Generated<string[]>;
  centers: Generated<string[]>;
  policy_ref: string | null;
  updated_by: string;
  updated_at: Date;
}
export interface K12FrameTable {
  org_id: string;
  id: string;
  year_id: string;
  subject_id: string;
  grade_id: string | null;
  units_min: number | null;
  units_max: number | null;
  weeks: number | null;
  summative_min: number | null;
  standards_pct: number | null;
  submit_by: string | null;
  approve_by: string | null;
  note: string | null;
  updated_by: string;
  updated_at: Date;
}
export interface K12PlanTable {
  org_id: string;
  id: string;
  year_id: string;
  subject_id: string;
  grade_id: string | null;
  course_ref: string;
  state: Generated<"draft" | "submitted" | "approved" | "archived">;
  created_by: string;
  created_at: Date;
  submitted_by: string | null;
  submitted_at: Date | null;
  decided_by: string | null;
  decided_at: Date | null;
  return_note: string | null;
}
export interface K12ResultTable {
  org_id: string;
  id: string;
  task_id: string;
  learner_id: string;
  source: Generated<"managebac" | "ogc">;
  points: string | number | null;
  max_points: string | number | null;
  mark: string | null;
  levels: Generated<unknown>;
  status: "graded" | "na" | "exempt" | "complete" | "incomplete" | "submitted";
  comment: string | null;
  graded_at: Date | null;
  fetched_at: Date | null;
  updated_by: string | null;
  updated_at: Date;
}
export interface K12TermGradeTable {
  org_id: string;
  id: string;
  class_id: string;
  term_id: string;
  learner_id: string;
  levels: Generated<unknown>;
  grade: string | null;
  comment: string | null;
  state: Generated<"draft" | "final">;
  set_by: string;
  set_at: Date;
}
export interface K12GdptMarkTable {
  org_id: string;
  id: string;
  class_id: string;
  term_id: string;
  learner_id: string;
  tx: Generated<unknown>;
  gk: string | null;
  ck: string | null;
  comment: string | null;
  state: Generated<"draft" | "final">;
  set_by: string;
  set_at: Date;
}
export interface K12HocBaTable {
  org_id: string;
  learner_id: string;
  year_id: string;
  comment: string | null;
  set_by: string;
  set_at: Date;
}
export interface K12HocBaReleaseTable {
  org_id: string;
  id: string;
  year_id: string;
  learner_id: string;
  version: number;
  card: unknown;
  hash: string;
  reason: string | null;
  released_by: string;
  released_at: Date;
}
export interface K12StudentProfileTable {
  org_id: string;
  learner_id: string;
  nickname: string | null;
  notes: string | null;
  support: string | null;
  updated_by: string;
  updated_by_name: string;
  updated_at: Date;
}
export interface K12AttendanceRulesTable {
  org_id: string;
  tardy_window: "term" | "ytd" | "30d";
  tardy_stage2: number;
  tardy_stage3: number;
  unexcused_intervention: number;
  absence_monitor: number;
  rate_concern: string | number;
  updated_by: string;
  updated_by_name: string;
  updated_at: Date;
}
export interface K12MbClassAttendanceTable {
  org_id: string;
  class_id: string;
  on_date: string;
  period: number;
  label: string;
  learner_id: string;
  mark: "present" | "late" | "absent" | "excused";
  note: string | null;
}
export interface K12MbClassDayTable {
  org_id: string;
  class_id: string;
  on_date: string;
  read_at: Date;
  marks: Generated<number>;
}
/** SP-4a: ManageBac's behaviour notes (read-only mirror) */
export interface K12MbBehaviourTable {
  org_id: string;
  ext_id: string;
  learner_id: string;
  type_label: string;
  incident_at: Date;
  details: string | null;
  next_step: string | null;
  next_step_on: string | null;
  to_parents: Generated<boolean>;
  to_student: Generated<boolean>;
  mb_updated_at: Date | null;
  fetched_at: Date;
}
/** SP-5a: portfolio items, their files (on the Shared Drive), the access per programme */
export interface K12PortfolioPostTable {
  org_id: string;
  id: string;
  title: string;
  body: string | null;
  on_date: string;
  class_id: string | null;
  year_id: string | null;
  status: Generated<"draft" | "pending" | "returned" | "published">;
  share_students: Generated<boolean>;
  share_families: Generated<boolean>;
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_name: string | null;
  reviewed_at: Date | null;
  published_at: Date | null;
  author_pid: string;
  author_name: string;
  author_role: "staff" | "teacher" | "learner";
  created_at: Date;
  updated_at: Date;
  hidden_at: Date | null;
}
export interface K12PortfolioPostLearnerTable {
  org_id: string;
  post_id: string;
  learner_id: string;
  starred: Generated<boolean>;
}
export interface K12PortfolioMediaTable {
  org_id: string;
  id: string;
  post_id: string;
  kind: "photo" | "video" | "audio" | "file" | "link";
  name: string;
  mime: string | null;
  size: string | number | null;
  state: "uploading" | "ready";
  received: Generated<string | number>;
  session: string | null;
  drive_id: string | null;
  url: string | null;
  sort: Generated<number>;
  created_at: Date;
}
export interface K12PortfolioCommentTable {
  org_id: string;
  id: string;
  post_id: string;
  learner_id: string;
  body: string;
  author_pid: string;
  author_name: string;
  author_role: "staff" | "teacher" | "learner" | "guardian";
  created_at: Date;
  hidden_at: Date | null;
}
export interface K12PortfolioTagTable {
  org_id: string;
  id: string;
  post_id: string;
  learner_id: string;
  target: "criterion" | "atl" | "learner_profile" | "standard" | "core_outcome" | "unit";
  target_id: string;
  label: string;
  level: string | null;
  set_role: "staff" | "teacher" | "learner";
  set_by: string;
  set_name: string;
  set_at: Date;
}
export interface K12TermEvidenceTable {
  org_id: string;
  class_id: string;
  term_id: string;
  learner_id: string;
  post_id: string;
  sort: Generated<number>;
  set_by: string;
  set_at: Date;
}
export interface K12PortfolioReactionTable {
  org_id: string;
  post_id: string;
  learner_id: string;
  principal_id: string;
  author_name: string;
  created_at: Date;
}
export interface K12PortfolioSettingTable {
  org_id: string;
  programme_id: string;
  student_access: "full" | "read" | "none";
  parent_access: "read" | "none";
  share_students: Generated<boolean>;
  share_families: Generated<boolean>;
  updated_by: string;
  updated_at: Date;
}
/** WF-1: the school's load standard, and each teacher's FTE */
export interface K12WorkforceSettingTable {
  org_id: string;
  standard: number;
  minimum: number;
  shortage: number;
  weeks: number | null;
  updated_by: string;
  updated_at: Date;
}
export interface K12TeacherContractTable {
  org_id: string;
  teacher_id: string;
  fte: string | number;
  note: string | null;
  updated_by: string;
  updated_at: Date;
}
/** WF-2a: rates for other duties, duties by hand, the school's exception */
export interface K12DutyRateTable {
  org_id: string;
  code: string;
  label: string;
  unit: string;
  periods: string | number;
  active: Generated<boolean>;
  updated_by: string;
  updated_at: Date;
}
export interface K12DutyItemTable {
  org_id: string;
  id: string;
  teacher_id: string;
  code: string;
  label: string | null;
  quantity: string | number;
  note: string | null;
  set_by: string;
  set_at: Date;
}
export interface K12LoadExceptionTable {
  org_id: string;
  teacher_id: string;
  periods: string | number;
  source: string | null;
  note: string | null;
  set_by: string;
  set_name: string;
  set_at: Date;
}
/** WS-1: the school's website */
export interface SiteTable {
  org_id: string;
  settings: unknown;
  updated_by: string;
  updated_name: string;
  updated_at: Date;
}
export interface SiteCategoryTable {
  org_id: string;
  id: string;
  slug: string;
  name: unknown;
  sort: Generated<number>;
}
/** WS-2: a post's fields (pages leave them empty) */
interface PostCols {
  category_id: string | null;
  post_date: string | Date | null;
  cover: unknown;
  excerpt: Generated<unknown>;
  pinned: Generated<boolean>;
  event: unknown;
}
/** WS-3: a registration for an event of the website */
export interface SiteRegistrationTable {
  org_id: string;
  id: string;
  page_id: string;
  parent_name: string;
  phone: string;
  email: string | null;
  learner_name: string;
  grade: string | null;
  guests: Generated<number>;
  note: string | null;
  consent: string;
  consent_at: Date;
  status: string;
  lead_id: string | null;
  created_at: Date;
  purge_at: Date;
}
export interface SitePageTable extends PostCols {
  kind: Generated<string>;
  org_id: string;
  id: string;
  slug: string;
  title: unknown;
  description: unknown;
  share_image: unknown;
  doc: unknown;
  rev: Generated<number>;
  version: number | null;
  changed: Generated<boolean>;
  created_at: Date;
  updated_by: string;
  updated_name: string;
  updated_at: Date;
  /** WS-5 */
  review_state: Generated<string | null>;
  review_by: Generated<string | null>;
  review_name: Generated<string | null>;
  review_at: Generated<Date | null>;
  review_note: Generated<string | null>;
}
/** WS-9: the WordPress importer */
export interface SiteWpImportTable {
  org_id: string;
  source: string;
  api_mode: string;
  lang: string;
  page: Generated<number>;
  total: Generated<number>;
  imported: Generated<number>;
  images: Generated<number>;
  warnings: Generated<unknown>;
  skipped: Generated<number>;
  image_mode: Generated<string>;
  cats: Generated<unknown>;
  status: string;
  started_name: string;
  started_at: Date;
  updated_at: Date;
}
export interface SiteWpItemTable {
  org_id: string;
  kind: string;
  wp_id: string | number;
  local_id: string;
}
export interface SiteWpAssetTable {
  org_id: string;
  src: string;
  media_id: string | null;
  reason: string | null;
  /** WS-9b */
  drive_image: Generated<string | null>;
}
/** WS-4: a school's own domain for its website (readable by every school: filter by org_id) */
export interface SiteDomainTable {
  org_id: string;
  host: string;
  token: string;
  verified_at: Date | null;
  is_primary: Generated<boolean>;
  created_at: Date;
}
export interface SiteDriveImageTable {
  org_id: string;
  id: string;
  file_id: string;
  content_type: "image/jpeg" | "image/png" | "image/webp";
  size: number;
  sha256: string;
  created_at: Date;
}
export interface SiteRedirectTable {
  org_id: string;
  from_path: string;
  target_kind: string;
  target_id: string;
  source: Generated<string>;
  created_at: Date;
}
export interface SitePageReviewTable {
  org_id: string;
  page_id: string;
  seq: number;
  action: string;
  by_id: string;
  by_name: string;
  at: Date;
  version: number | null;
  note: string | null;
}
export interface SitePageVersionTable extends PostCols {
  org_id: string;
  page_id: string;
  version: number;
  slug: string;
  title: unknown;
  description: unknown;
  share_image: unknown;
  doc: unknown;
  published_by: string;
  published_name: string;
  published_at: Date;
}
/** WF-2b: next year's plan */
export interface K12WfScenarioTable {
  org_id: string;
  id: string;
  name: string;
  note: string | null;
  retention: string | number;
  intake: unknown;
  lines: unknown;
  staff: unknown;
  hires: unknown;
  chosen: boolean;
  created_by: string;
  created_at: Date;
  updated_by: string;
  updated_name: string;
  updated_at: Date;
}
/** WF-2c: hiring */
export interface K12WfPositionTable {
  org_id: string;
  id: string;
  title: string;
  area: string | null;
  fte: string | number;
  urgency: string;
  hire_by: string | Date | null;
  reason: string | null;
  status: string;
  scenario_id: string | null;
  hire_id: string | null;
  closed_at: Date | null;
  created_by: string;
  created_name: string;
  created_at: Date;
  updated_at: Date;
}
export interface K12WfCandidateTable {
  org_id: string;
  id: string;
  position_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  source: string;
  cv_url: string | null;
  stage: string;
  interview_at: Date | null;
  added_by: string;
  added_at: Date;
  updated_at: Date;
}
export interface K12WfCandidateEventTable {
  org_id: string;
  id: string;
  candidate_id: string;
  kind: string;
  stage: string | null;
  text: string | null;
  at_time: Date | null;
  by_name: string;
  at: Date;
}
/** IB-2: MYP Community Engagement and DP CAS */
export interface K12CoreExperienceTable {
  org_id: string;
  id: string;
  kind: "ce" | "cas";
  year_id: string;
  learner_id: string;
  title: string;
  description: string | null;
  planned_hours: string | number | null;
  hours: string | number | null;
  starts_on: string | null;
  ends_on: string | null;
  outcomes: Generated<string[]>;
  strands: Generated<string[]>;
  state: "proposed" | "approved" | "needs_revision" | "complete";
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_name: string | null;
  reviewed_at: Date | null;
  author_pid: string;
  author_role: "learner" | "teacher" | "staff";
  created_at: Date;
  updated_at: Date;
  hidden_at: Date | null;
}
export interface K12CoreEntryTable {
  org_id: string;
  id: string;
  experience_id: string;
  kind: "reflection" | "evidence" | "meeting" | "comment" | "note";
  body: string;
  url: string | null;
  author_pid: string;
  author_name: string;
  author_role: "learner" | "teacher" | "staff";
  created_at: Date;
  hidden_at: Date | null;
  portfolio_post_id: string | null;
}
export interface K12CoreProgressTable {
  org_id: string;
  kind: "ce" | "cas";
  year_id: string;
  learner_id: string;
  outcomes: Generated<string[]>;
  indicator: "excellent" | "on_track" | "concern" | null;
  completed: Generated<boolean>;
  updated_by: string;
  updated_at: Date;
}
export interface K12CoreTermEvalTable {
  org_id: string;
  kind: "ce" | "cas";
  term_id: string;
  learner_id: string;
  descriptor: "excellent" | "on_track" | "concern" | null;
  comment: string | null;
  updated_by: string;
  updated_name: string;
  updated_at: Date;
}
/** IB-3: EE, TOK, Personal / Community Project, PYP Exhibition */
export type K12ProjectKind = "ee" | "tok" | "pp" | "cp" | "exhibition";
export interface K12ProjectTable {
  org_id: string;
  id: string;
  kind: K12ProjectKind;
  year_id: string;
  learner_id: string;
  title: string | null;
  question: string | null;
  subject: string | null;
  group_name: string | null;
  status: Generated<"in_progress" | "submitted" | "complete">;
  grades: Generated<Record<string, string | number>>;
  updated_by: string;
  updated_at: Date;
}
export interface K12ProjectStepTable {
  org_id: string;
  project_id: string;
  code: string;
  done_at: Date;
  done_by: string;
  done_name: string;
}
export interface K12ProjectDeadlineTable {
  org_id: string;
  year_id: string;
  kind: K12ProjectKind;
  code: string;
  due_on: string;
  set_by: string;
  set_at: Date;
}
export interface K12ProjectEntryTable {
  org_id: string;
  id: string;
  project_id: string;
  kind: "reflection" | "evidence" | "meeting" | "comment" | "note";
  body: string;
  url: string | null;
  portfolio_item_id: string | null;
  author_pid: string;
  author_name: string;
  author_role: "learner" | "teacher" | "staff";
  created_at: Date;
  hidden_at: Date | null;
}
export interface K12BoundariesTable {
  org_id: string;
  programme_id: string;
  year_id: string;
  bands: unknown;
  set_by: string;
  set_at: Date;
}
export interface K12ReportPeriodTable {
  org_id: string;
  id: string;
  year_id: string;
  term_id: string;
  label: string;
  kind: "interim" | "term" | "final";
  seq: Generated<number>;
  closes_on: string | null;
  releases_on: string | null;
  sections: Generated<unknown>;
  updated_by: string;
  updated_at: Date;
  letter: unknown | null;
}
export interface K12ReportCommentTable {
  org_id: string;
  period_id: string;
  learner_id: string;
  kind: Generated<"homeroom">;
  comment: string;
  set_by: string;
  set_at: Date;
}
export interface K12ReportAtlSkillTable {
  org_id: string;
  period_id: string;
  class_id: string;
  skills: string[];
  set_by: string;
  set_at: Date;
}
export interface K12ReportAtlTable {
  org_id: string;
  period_id: string;
  class_id: string;
  learner_id: string;
  skill: string;
  level: string;
  set_by: string;
  set_at: Date;
}
export interface K12ReportCoreTable {
  org_id: string;
  period_id: string;
  learner_id: string;
  kind: string;
  data: unknown;
  comment: string | null;
  set_by: string;
  set_at: Date;
}
export interface K12QaThresholdTable {
  org_id: string;
  version: string;
  from_date: string;
  vals: unknown;
  set_by: string;
  set_at: Date;
}
export interface K12QaReportTable {
  org_id: string;
  id: string;
  programme_id: string;
  scope: "term" | "year";
  year_id: string;
  term_id: string | null;
  label: string;
  version: string;
  thresholds: unknown;
  metrics: unknown;
  note: string;
  created_by: string;
  created_at: Date;
}
export interface K12ContactEntryTable {
  org_id: string;
  id: string;
  learner_id: string;
  kind: "note" | "daily" | "reply";
  parent_id: string | null;
  author_pid: string;
  author_role: "teacher" | "staff" | "guardian";
  author_name: string;
  body: string;
  on_date: string | null;
  created_at: Date;
  hidden_at: Date | null;
  hidden_by: string | null;
}
export interface K12ContactReadTable {
  org_id: string;
  entry_id: string;
  principal_id: string;
  read_at: Date;
}
export interface K12ContactMeetingTable {
  org_id: string;
  id: string;
  learner_id: string;
  teacher_id: string;
  requested_by_pid: string;
  requested_by_role: "teacher" | "guardian";
  requested_by_name: string;
  topic: string;
  options: Date[] | string[];
  state: "requested" | "confirmed" | "declined" | "cancelled";
  chosen_at: Date | null;
  place: string | null;
  note: string | null;
  decided_by: string | null;
  decided_at: Date | null;
  created_at: Date;
}
export interface K12ConferenceTable {
  org_id: string;
  id: string;
  name: string;
  kind: "parent_teacher" | "three_way";
  programme_ids: string[];
  windows: unknown; // jsonb: [{ start, end }]
  slot_min: number;
  buffer_min: number;
  opens_at: Date | null;
  closes_at: Date | null;
  max_per_learner: number | null;
  respect_timetable: boolean;
  note: string | null;
  notify_email: boolean;
  invited_at: Date | null;
  state: "draft" | "open" | "closed" | "completed" | "cancelled";
  created_by: string;
  created_at: Date;
  updated_at: Date;
}
export interface K12ConferenceTeacherTable {
  org_id: string;
  conference_id: string;
  teacher_id: string;
  room: string | null;
  meeting_url: string | null;
}
export interface K12ConferenceSlotTable {
  org_id: string;
  id: string;
  conference_id: string;
  teacher_id: string;
  starts_at: Date;
  ends_at: Date;
  state: "open" | "blocked";
  blocked_reason: string | null;
  source: "generated" | "manual";
}
export interface K12ConferenceBookingTable {
  org_id: string;
  id: string;
  conference_id: string;
  slot_id: string;
  teacher_id: string;
  learner_id: string;
  booked_by_pid: string;
  booked_by_role: "guardian" | "staff" | "teacher";
  booked_by_name: string;
  channel: "web" | "miniapp" | "staff";
  mode: "in_person" | "online";
  question: string | null;
  state: "booked" | "checked_in" | "completed" | "no_show" | "cancelled";
  cancel_reason: string | null;
  cancelled_by: string | null;
  created_at: Date;
  checked_in_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  shared_at: Date | null;
  shared_by: string | null;
}
export interface K12ConferenceEntryTable {
  org_id: string;
  id: string;
  booking_id: string;
  kind: "note" | "parent_view" | "action";
  body: string;
  shared: boolean;
  owner: "school" | "family" | "learner" | null;
  due_on: string | null;
  done_at: Date | null;
  author_pid: string;
  author_name: string;
  created_at: Date;
  updated_at: Date;
  hidden_at: Date | null;
}
export interface K12ConferenceMailTable {
  org_id: string;
  id: string;
  conference_id: string;
  booking_id: string | null;
  kind: "invite" | "confirm" | "cancel" | "reminder" | "notes";
  guardian_pid: string;
  learner_ids: string[];
  state: "queued" | "sent" | "skipped" | "failed";
  reason: string | null;
  attempts: number;
  next_at: Date;
  created_at: Date;
  sent_at: Date | null;
}
export interface ChatThreadTable {
  org_id: string;
  id: string;
  kind: "direct" | "group" | "channel";
  title: string | null;
  about: string | null;
  direct_key: string | null;
  audience: unknown;
  post_policy: "all" | "posters";
  last_seq: string | number;
  last_at: Date | null;
  created_by: string;
  created_at: Date;
  archived_at: Date | null;
}
export interface ChatMemberTable {
  org_id: string;
  thread_id: string;
  principal_id: string;
  role: "owner" | "poster" | "member";
  source: "manual" | "audience";
  last_read_seq: string | number;
  joined_at: Date;
  left_at: Date | null;
}
export interface ChatMessageTable {
  org_id: string;
  id: string;
  thread_id: string;
  seq: string | number;
  author_pid: string;
  author_name: string;
  kind: "text" | "announcement" | "action" | "decision" | "meeting" | "poll";
  body: string;
  blocks: unknown;
  confirm: boolean;
  created_at: Date;
  edited_at: Date | null;
  deleted_at: Date | null;
  deleted_by: string | null;
}
export interface ChatConfirmTable {
  org_id: string;
  message_id: string;
  principal_id: string;
  at: Date;
}
export interface ChatFileTable {
  org_id: string;
  id: string;
  thread_id: string;
  message_id: string;
  author_pid: string;
  kind: "photo" | "video" | "audio" | "file";
  name: string;
  mime: string;
  size: string | number;
  received: Generated<string | number>;
  state: Generated<"uploading" | "ready">;
  session: string | null;
  drive_id: string | null;
  sort: Generated<number>;
  created_at: Date;
  trashed_at: Date | null;
}
export interface ChatMeetingTable {
  org_id: string;
  id: string;
  thread_id: string;
  message_id: string;
  title: string;
  starts_at: Date;
  ends_at: Date;
  location: string | null;
  join_url: string | null;
  notes: string | null;
  notes_by: string | null;
  notes_at: Date | null;
  creator_pid: string;
  created_at: Date;
  cancelled_at: Date | null;
}
export interface ChatMeetingRsvpTable {
  org_id: string;
  meeting_id: string;
  principal_id: string;
  answer: "yes" | "no" | "maybe";
  at: Date;
}
export interface ChatDecisionTable {
  org_id: string;
  id: string;
  thread_id: string;
  message_id: string;
  title: string;
  decision: string | null;
  context: string | null;
  owner_pid: string;
  creator_pid: string;
  status: Generated<"proposed" | "agreed" | "withdrawn">;
  agreed_at: Date | null;
  meeting_id: string | null;
  created_at: Date;
}
export interface ChatActionTable {
  org_id: string;
  id: string;
  thread_id: string;
  message_id: string;
  title: string;
  detail: string | null;
  assignee_pid: string;
  creator_pid: string;
  due_on: string | null;
  priority: Generated<"low" | "medium" | "high" | "urgent">;
  status: Generated<"not_started" | "in_progress" | "blocked" | "done" | "cancelled">;
  blocked_reason: string | null;
  decision_id: string | null;
  meeting_id: string | null;
  created_at: Date;
  updated_at: Date;
  done_at: Date | null;
}
export interface ChatPollTable {
  org_id: string;
  id: string;
  thread_id: string;
  message_id: string;
  question: string;
  options: unknown;
  multi: boolean;
  anonymous: boolean;
  hide_results: boolean;
  closes_at: Date | null;
  closed_at: Date | null;
  creator_pid: string;
  created_at: Date;
}
export interface ChatPollVoteTable {
  org_id: string;
  poll_id: string;
  principal_id: string;
  choices: number[];
  at: Date;
}
export interface ChatDigestTable {
  org_id: string;
  principal_id: string;
  off: Generated<boolean>;
  sent_at: Date | null;
}
export interface K12ConductTable {
  org_id: string;
  id: string;
  learner_id: string;
  year_id: string;
  term_id: string | null;
  rating: string;
  comment: string | null;
  set_by: string;
  set_at: Date;
}
export interface K12BehaviourTable {
  org_id: string;
  id: string;
  learner_id: string;
  kind: "positive" | "concern" | "profile";
  category: string;
  on_date: string | Date;
  body: string;
  follow_up: string | null;
  state: "open" | "resolved" | null;
  shared: boolean;
  author_pid: string;
  author_name: string;
  created_at: Date;
  updated_at: Date;
  hidden_at: Date | null;
}
export interface K12AwardTypeTable {
  org_id: string;
  id: string;
  programme_id: string | null;
  name: string;
  scope: "term" | "year";
  min_average: string | number | null;
  min_each: string | number | null;
  min_conduct: string | null;
  description: string;
  active: boolean;
  updated_by: string;
  updated_at: Date;
}
export interface K12AwardTable {
  org_id: string;
  id: string;
  type_id: string;
  learner_id: string;
  year_id: string;
  term_id: string | null;
  state: "nominated" | "approved" | "rejected";
  note: string | null;
  nominated_by: string;
  nominated_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
}
export interface K12AchievementTable {
  org_id: string;
  id: string;
  learner_id: string;
  title: string;
  level: string;
  on_date: string | Date;
  issuer: string | null;
  body: string | null;
  shared: boolean;
  author_pid: string;
  author_name: string;
  created_at: Date;
  hidden_at: Date | null;
}
export interface K12HouseTable {
  org_id: string;
  id: string;
  name: string;
  color: string;
  active: boolean;
}
export interface K12HouseMemberTable {
  org_id: string;
  learner_id: string;
  house_id: string;
}
export interface K12HousePointTable {
  org_id: string;
  id: string;
  learner_id: string;
  house_id: string;
  points: number;
  reason: string;
  author_pid: string;
  author_name: string;
  created_at: Date;
}
export interface K12FeeItemTable {
  org_id: string;
  id: string;
  year_id: string;
  grade_ids: string[];
  category: string;
  name: string;
  amount_vnd: string | number;
  period: string;
  due_date: string | Date;
  optional: boolean;
  status: "pending" | "approved" | "rejected" | "retired";
  proposed_by: string;
  proposed_by_name: string;
  proposed_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
}
export interface K12FeeOptinTable {
  org_id: string;
  item_id: string;
  learner_id: string;
  set_by: string;
  set_at: Date;
}
export interface K12FeeDiscountTable {
  org_id: string;
  id: string;
  year_id: string;
  learner_id: string;
  kind: "percent" | "amount";
  value: string | number;
  applies_to: "tuition" | "all";
  reason: string;
  note: string | null;
  status: "pending" | "approved" | "rejected" | "retired";
  proposed_by: string;
  proposed_by_name: string;
  proposed_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
}
export interface K12ReportApprovalTable {
  org_id: string;
  period_id: string;
  learner_id: string;
  hash: string;
  approved_by: string;
  approved_at: Date;
}
export interface K12ReportReleaseTable {
  org_id: string;
  id: string;
  period_id: string;
  learner_id: string;
  version: number;
  card: unknown;
  hash: string;
  reason: string | null;
  approved_by: string;
  approved_at: Date;
  released_by: string;
  released_at: Date;
}
export interface K12CriterionTable {
  org_id: string;
  id: string;
  subject_id: string;
  code: string;
  name: string;
  scale: "myp_0_8" | "pyp_5" | "dp_1_7" | "letter_a_e";
  sort: Generated<number>;
  source: Generated<"school" | "ib_myp">;
  active: Generated<boolean>;
  updated_by: string;
  updated_at: Date;
}
export interface K12PositionTable {
  org_id: string;
  id: string;
  principal_id: string;
  kind: "academic_manager" | "coordinator" | "qa" | "subject_lead";
  programme_id: string | null;
  moet: Generated<boolean>;
  subject_id: string | null;
  subject_group: string | null;
  appointed_by: string;
  appointed_at: Date;
  ended_by: string | null;
  ended_at: Date | null;
}
export interface K12PhotoBasisTable {
  org_id: string;
  id: string;
  source: string;
  recorded_by: string;
  recorded_at: Date;
}
export interface K12GuardianPhoneTable {
  org_id: string;
  guardian: string;
  phone: string;
  source: Generated<"managebac" | "manual">;
  updated_at: Date;
  updated_by: string | null;
}
export interface K12MbStageTable {
  org_id: string;
  kind: "student" | "parent" | "membership";
  ext_id: string;
  data: unknown;
  fetched_at: Date;
}
export interface K12EnrolmentTable {
  org_id: string;
  learner_id: string;
  year_id: string;
  grade_id: string;
  created_by: string;
  created_at: Date;
}
export interface K12HomeroomTable {
  org_id: string;
  id: string;
  year_id: string;
  grade_id: string;
  name: string;
  teacher_id: string | null;
}
export interface K12HomeroomMemberTable {
  org_id: string;
  year_id: string;
  learner_id: string;
  homeroom_id: string;
}
export interface K12AdvisorTable {
  org_id: string;
  year_id: string;
  learner_id: string;
  role: "homeroom" | "cas" | "ee" | "tok" | "ce" | "pp" | "cp" | "exhibition" | "advisor";
  teacher_id: string;
  /** IB-1: who set it: the school in OGC, or the ManageBac read */
  source: Generated<"ogc" | "managebac">;
  updated_by: string | null;
  updated_at: Date | null;
}
export interface K12ClassTable {
  org_id: string;
  class_id: string;
  year_id: string;
  subject_id: string;
  grade_id: string | null;
}
export interface K12ClassTeacherTable {
  org_id: string;
  class_id: string;
  teacher_id: string;
  role: "co_teacher" | "observer" | "student_teacher";
}
export interface K12PromotionTable {
  org_id: string;
  id: string;
  from_year_id: string;
  to_year_id: string;
  moved: number;
  kept: number;
  graduated: number;
  done_by: string;
  done_at: Date;
}
export interface K12PeriodTable {
  org_id: string;
  id: string;
  programme_id: string;
  label: string;
  starts_at: string;
  ends_at: string;
  kind: "lesson" | "break";
}
export interface K12HolidayTable {
  org_id: string;
  id: string;
  year_id: string;
  label: string;
  starts_on: string;
  ends_on: string;
  added_by: string;
}
export interface K12TimetableTable {
  org_id: string;
  id: string;
  year_id: string;
  label: string;
  cycle: "weekly" | "rotation";
  weekdays: number[];
  cycle_days: number;
  starts_on: string;
  ends_on: string;
  generated_at: Date | null;
  generated_by: string | null;
  sessions: Generated<number>;
  created_by: string;
  created_at: Date;
}
export interface K12SlotTable {
  org_id: string;
  timetable_id: string;
  day: number;
  period_id: string;
  class_id: string;
  room: string | null;
}
export interface K12SessionTable {
  org_id: string;
  session_id: string;
  timetable_id: string;
  on_date: string;
  day: number;
  period_id: string;
}
export interface K12HomeroomAttendanceTable {
  org_id: string;
  homeroom_id: string;
  on_date: string;
  learner_id: string;
  mark: "present" | "late" | "absent" | "excused";
  note: string | null;
  marked_by: string;
  marked_at: Date;
  /** SP-2a: "managebac" marks are mirrored; "ogc" ones are never overwritten by ManageBac */
  source: Generated<"ogc" | "managebac">;
}
export interface K12MbConnectionTable {
  org_id: string;
  host: string;
  token_box: Buffer;
  school_name: string | null;
  grants: Generated<number>;
  set_by: string;
  set_at: Date;
  last_import: unknown | null;
  last_people: unknown | null;
  sync_nightly: Generated<boolean>;
  last_sync: unknown | null;
}
export interface K12ExtTable {
  org_id: string;
  source: Generated<"managebac">;
  kind:
    | "programme"
    | "year"
    | "term"
    | "subject"
    | "teacher"
    | "class"
    | "homeroom"
    | "student"
    | "guardian"
    | "staff"
    | "skip";
  ext_id: string;
  ogc_id: string;
}
export interface K12ContentStandardTable {
  org_id: string;
  course_ref: string;
  lesson_id: string;
  block_id: Generated<string>;
  standard_id: string;
  added_by: string;
  added_at: Date;
}
export interface MemberRemovedTable {
  org_id: string;
  principal_id: string;
  removed_at: Generated<Date>;
}
export interface OrgPackageTable {
  org_id: string;
  customer_org: string;
  packages: string[];
  max_learners: number | null;
  updated_by: string;
  updated_at: Date;
}
export interface K12DpaTable {
  org_id: string;
  id: string;
  signed_on: string;
  version: string;
  reference: string;
  signatory: string;
  recorded_by: string;
  recorded_at: Date;
}
export interface LiveDisplayTable {
  org_id: string;
  id: string;
  live_id: string;
  key_hash: string;
  role: "slides" | "board" | "answers";
  label: Generated<string>;
  created_by: string;
  created_at: Date;
  revoked_at: Date | null;
}
export interface StudyPassTable {
  org_id: string;
  id: string;
  token_hash: string;
  course_ref: string;
  lead_id: string;
  created_at: Date;
  expires_at: Date;
}
export interface LiveAnswerTable {
  org_id: string;
  id: string;
  live_id: string;
  ask_id: string;
  learner_id: string;
  choice: number | null;
  text: string | null;
  correct: boolean | null;
  ms: number;
  sent_by: string;
  at: Date;
}
export interface MemberAvatarTable {
  org_id: string;
  principal_id: string;
  role: "staff" | "teacher" | "guardian" | "learner";
  preset: string | null;
  content_type: "image/jpeg" | "image/png" | "image/webp" | null;
  bytes: Buffer | null;
  updated_at: Date;
}
export interface MediaImageTable {
  org_id: string;
  id: string;
  content_type: "image/jpeg" | "image/png" | "image/webp";
  bytes: Buffer;
  sha256: string;
  uploaded_by: string;
  created_at: Generated<Date>;
}
export interface CourseVersionTable {
  org_id: string;
  course_ref: string;
  version: number;
  content: unknown; // jsonb: CourseContent, immutable
  submitted_by: string;
  approved_by: string;
  published_at: Date;
  note: string | null;
}
export interface CourseReviewTable {
  org_id: string;
  course_ref: string;
  seq: number;
  at: Date;
  by_name: string;
  action: "submitted" | "withdrawn" | "approved" | "returned";
  version: number | null;
  note: string | null;
}

export interface ClassCourseLinkTable {
  org_id: string;
  id: string;
  class_id: string;
  course_ref: string;
  status: "proposed" | "linked" | "rejected" | "unlinked";
  prep_hours: string | number;
  proposed_by: string | null;
  proposed_at: Date | null;
  decided_by: string | null;
  decided_at: Date | null;
  reason: string | null;
}
export interface CourseProgressTable {
  org_id: string;
  learner_id: string;
  course_ref: string;
  version: number;
}
export interface CourseLessonDoneTable {
  org_id: string;
  learner_id: string;
  course_ref: string;
  lesson_id: string;
  at: Date;
  score: number | null;
  answers: unknown;
  reflections: unknown;
  speaking: unknown;
}
export interface CourseSpeakingAttemptTable {
  org_id: string;
  learner_id: string;
  course_ref: string;
  lesson_id: string;
  block_id: string;
  attempt: number;
  choices: unknown;
  score: number;
  submitted_at: Date;
  status: "pending" | "approved" | "returned";
  reviewed_at: Date | null;
  reviewed_by: string | null;
  note: string | null;
}
export interface ReferralCodeTable {
  code: string;
  org_id: string;
  principal_id: string;
}
export interface ReferralProgramTable {
  org_id: string;
  enabled: boolean;
  reward_pct: string | number;
  cap_vnd: string | number;
  updated_by: string;
  updated_at: Generated<Date>;
}
export interface ReferralCampaignTable {
  org_id: string;
  id: string;
  name: string;
  active: boolean;
  bonus_pct: string | number;
}
export interface ReferralClickTable {
  org_id: string;
  code: string;
  clicks: Generated<number>;
}
export interface ReferralRewardTable {
  org_id: string;
  lead_id: string;
  status: "confirmed" | "rejected";
  reward_vnd: string | number | null;
  pct: string | number | null;
  at: Date;
  by_name: string;
  reason: string | null;
}
export interface WalletEntryTable {
  org_id: string;
  id: string;
  principal_id: string;
  at: Date;
  kind: "credit" | "applied";
  amount_vnd: string | number;
  note: string;
  lead_id: string | null;
  invoice_id: string | null;
}
export interface PlacementResultTable {
  org_id: string;
  learner_id: string;
  cefr_band: string;
  reading: number;
  use_of_english: number;
  speaking: number;
}
export interface EngineRuleTable {
  org_id: string;
  id: string;
  kind: string;
  category: string;
  name: string;
  description: string;
  enabled: boolean;
  priority: string;
  cooldown_min: number;
  params: unknown;
  actions: string[];
  updated_by: string | null;
  updated_at: Date | null;
}
export interface EngineEventTable {
  org_id: string;
  id: string;
  rule_id: string;
  rule_name: string;
  kind: string;
  priority: string;
  at: Date;
  subject: unknown;
  evidence: string;
}
export interface EngineActionTable {
  org_id: string;
  id: string;
  event_id: string;
  rule_name: string;
  action: string;
  target: string;
  at: Date;
}
export interface EngineFiredTable {
  org_id: string;
  rule_id: string;
  key: string;
  at: Date;
}
export interface EngineNotificationTable {
  org_id: string;
  id: string;
  recipient: string;
  event_id: string;
  priority: string;
  text: string;
  at: Date;
  read: boolean;
}
export interface EngineJobTable {
  org_id: string;
  runs: number;
  last_run_at: Date | null;
  last_duration_ms: number | null;
  last_detected: number;
  last_new_events: number;
  last_skipped: number;
  seq: string | number;
}
export interface SettlementBatchTable {
  org_id: string;
  id: string;
  partner_id: string;
  cycle_key: string;
  cycle_label: string;
  status: "draft" | "sent" | "paid" | "cancelled";
  created_by: string;
  created_by_name: string;
  created_at: Date;
  sent_by_name: string | null;
  sent_at: Date | null;
  due_date: Date | null;
  paid_by_name: string | null;
  paid_at: Date | null;
  payment_ref: string | null;
  cancel_reason: string | null;
}
export interface SettlementBatchEntryTable {
  org_id: string;
  batch_id: string;
  entry_id: string;
}

export interface AppearanceSettingTable {
  org_id: string;
  principal_id: string; // '' = organization default
  background: unknown; // jsonb: { kind: "preset", id } | { kind: "image", imageId } | null
  theme: "system" | "light" | "dark";
  motion: Generated<"auto" | "off">;
  updated_by: string;
  updated_at: Generated<Date>;
}
export interface AppearanceImageTable {
  org_id: string;
  id: string;
  owner_principal_id: string; // '' = organization image
  content_type: "image/jpeg" | "image/png" | "image/webp";
  bytes: Buffer;
  sha256: string;
  uploaded_by: string;
  created_at: Generated<Date>;
}
export interface AppearanceVideoTable {
  org_id: string;
  id: string;
  owner_principal_id: string; // '' = organization video
  content_type: "video/mp4" | "video/webm";
  bytes: Buffer;
  poster: Buffer | null;
  sha256: string;
  uploaded_by: string;
  created_at: Generated<Date>;
}
export interface DB {
  appearance_setting: AppearanceSettingTable;
  appearance_video: AppearanceVideoTable;
  appearance_image: AppearanceImageTable;
  media_image: MediaImageTable;
  member_avatar: MemberAvatarTable;
  absence_excuse: AbsenceExcuseTable;
  live_class: LiveClassTable;
  live_star: LiveStarTable;
  live_answer: LiveAnswerTable;
  study_pass: StudyPassTable;
  live_display: LiveDisplayTable;
  org_package: OrgPackageTable;
  k12_dpa: K12DpaTable;
  member_removed: MemberRemovedTable;
  k12_content_standard: K12ContentStandardTable;
  k12_mb_connection: K12MbConnectionTable;
  k12_ext: K12ExtTable;
  k12_homeroom_attendance: K12HomeroomAttendanceTable;
  k12_period: K12PeriodTable;
  k12_holiday: K12HolidayTable;
  k12_timetable: K12TimetableTable;
  k12_slot: K12SlotTable;
  k12_session: K12SessionTable;
  k12_programme: K12ProgrammeTable;
  k12_grade: K12GradeTable;
  k12_year: K12YearTable;
  k12_term: K12TermTable;
  k12_subject: K12SubjectTable;
  k12_student: K12StudentTable;
  k12_mb_stage: K12MbStageTable;
  k12_photo_basis: K12PhotoBasisTable;
  k12_position: K12PositionTable;
  k12_criterion: K12CriterionTable;
  k12_frame: K12FrameTable;
  k12_plan: K12PlanTable;
  k12_result: K12ResultTable;
  k12_term_grade: K12TermGradeTable;
  k12_gdpt_mark: K12GdptMarkTable;
  k12_hoc_ba: K12HocBaTable;
  k12_student_profile: K12StudentProfileTable;
  k12_attendance_rules: K12AttendanceRulesTable;
  k12_mb_class_attendance: K12MbClassAttendanceTable;
  k12_mb_class_day: K12MbClassDayTable;
  k12_mb_behaviour: K12MbBehaviourTable;
  k12_core_experience: K12CoreExperienceTable;
  k12_project: K12ProjectTable;
  k12_project_step: K12ProjectStepTable;
  k12_project_deadline: K12ProjectDeadlineTable;
  k12_project_entry: K12ProjectEntryTable;
  k12_core_entry: K12CoreEntryTable;
  k12_core_progress: K12CoreProgressTable;
  k12_core_term_eval: K12CoreTermEvalTable;
  k12_workforce_setting: K12WorkforceSettingTable;
  k12_teacher_contract: K12TeacherContractTable;
  k12_duty_rate: K12DutyRateTable;
  k12_duty_item: K12DutyItemTable;
  k12_load_exception: K12LoadExceptionTable;
  k12_wf_scenario: K12WfScenarioTable;
  site: SiteTable;
  site_page: SitePageTable;
  site_page_version: SitePageVersionTable;
  site_page_review: SitePageReviewTable;
  site_wp_import: SiteWpImportTable;
  site_wp_item: SiteWpItemTable;
  site_wp_asset: SiteWpAssetTable;
  site_drive_image: SiteDriveImageTable;
  site_domain: SiteDomainTable;
  site_redirect: SiteRedirectTable;
  site_category: SiteCategoryTable;
  site_registration: SiteRegistrationTable;
  k12_wf_position: K12WfPositionTable;
  k12_wf_candidate: K12WfCandidateTable;
  k12_wf_candidate_event: K12WfCandidateEventTable;
  k12_portfolio_post: K12PortfolioPostTable;
  k12_portfolio_post_learner: K12PortfolioPostLearnerTable;
  k12_portfolio_media: K12PortfolioMediaTable;
  k12_portfolio_comment: K12PortfolioCommentTable;
  k12_portfolio_reaction: K12PortfolioReactionTable;
  k12_portfolio_tag: K12PortfolioTagTable;
  k12_term_evidence: K12TermEvidenceTable;
  k12_portfolio_setting: K12PortfolioSettingTable;
  k12_hoc_ba_release: K12HocBaReleaseTable;
  k12_boundaries: K12BoundariesTable;
  k12_report_period: K12ReportPeriodTable;
  k12_report_comment: K12ReportCommentTable;
  k12_report_approval: K12ReportApprovalTable;
  k12_qa_threshold: K12QaThresholdTable;
  k12_qa_report: K12QaReportTable;
  k12_contact_entry: K12ContactEntryTable;
  k12_contact_read: K12ContactReadTable;
  k12_contact_meeting: K12ContactMeetingTable;
  k12_conference: K12ConferenceTable;
  k12_conference_teacher: K12ConferenceTeacherTable;
  k12_conference_slot: K12ConferenceSlotTable;
  k12_conference_booking: K12ConferenceBookingTable;
  k12_conference_entry: K12ConferenceEntryTable;
  k12_conference_mail: K12ConferenceMailTable;
  chat_thread: ChatThreadTable;
  chat_member: ChatMemberTable;
  chat_message: ChatMessageTable;
  chat_confirm: ChatConfirmTable;
  chat_file: ChatFileTable;
  chat_digest: ChatDigestTable;
  chat_meeting: ChatMeetingTable;
  chat_meeting_rsvp: ChatMeetingRsvpTable;
  chat_decision: ChatDecisionTable;
  chat_action: ChatActionTable;
  chat_poll: ChatPollTable;
  chat_poll_vote: ChatPollVoteTable;
  k12_conduct: K12ConductTable;
  k12_behaviour: K12BehaviourTable;
  k12_award_type: K12AwardTypeTable;
  k12_award: K12AwardTable;
  k12_achievement: K12AchievementTable;
  k12_house: K12HouseTable;
  k12_house_member: K12HouseMemberTable;
  k12_house_point: K12HousePointTable;
  k12_fee_item: K12FeeItemTable;
  k12_fee_optin: K12FeeOptinTable;
  k12_fee_discount: K12FeeDiscountTable;
  k12_report_core: K12ReportCoreTable;
  k12_report_atl_skill: K12ReportAtlSkillTable;
  k12_report_atl: K12ReportAtlTable;
  k12_report_release: K12ReportReleaseTable;
  k12_course: K12CourseTable;
  k12_class_course: K12ClassCourseTable;
  k12_mb_course: K12MbCourseTable;
  k12_unit_class: K12UnitClassTable;
  k12_task: K12TaskTable;
  k12_unit_template: K12UnitTemplateTable;
  k12_unit: K12UnitTable;
  k12_unit_comment: K12UnitCommentTable;
  k12_guardian_phone: K12GuardianPhoneTable;
  k12_enrolment: K12EnrolmentTable;
  k12_homeroom: K12HomeroomTable;
  k12_homeroom_member: K12HomeroomMemberTable;
  k12_advisor: K12AdvisorTable;
  k12_class: K12ClassTable;
  k12_class_teacher: K12ClassTeacherTable;
  k12_promotion: K12PromotionTable;
  k12_standard: K12StandardTable;
  k12_standard_link: K12StandardLinkTable;
  school_mascot: SchoolMascotTable;
  learner_letter: LearnerLetterTable;
  notify_contact: NotifyContactTable;
  notify_outbox: NotifyOutboxTable;
  word_review: WordReviewTable;
  word_review_event: WordReviewEventTable;
  reward_item: RewardItemTable;
  reward_redemption: RewardRedemptionTable;
  garden_plot: GardenPlotTable;
  course_assignment: CourseAssignmentTable;
  center: CenterTable;
  room: RoomTable;
  center_staff: CenterStaffTable;
  center_course: CenterCourseTable;
  setup_draft: SetupDraftTable;
  biz_plan: BizPlanTable;
  biz_customer: BizCustomerTable;
  biz_invoice: BizInvoiceTable;
  biz_settings: BizSettingsTable;
  biz_bank_txn: BizBankTxnTable;
  org_payment_account: OrgPaymentAccountTable;
  org_webhook_route: OrgWebhookRouteTable;
  bank_txn: BankTxnTable;
  staff_notice: StaffNoticeTable;
  signup_request: SignupRequestTable;
  teacher: TeacherTable;
  learner: LearnerTable;
  class: ClassTable;
  roster: RosterTable;
  session: SessionTable;
  attendance: AttendanceTable;
  guardian_link: GuardianLinkTable;
  makeup_booking: MakeupBookingTable;
  makeup_selfstudy: MakeupSelfStudyTable;
  teacher_target: TeacherTargetTable;
  workforce_settings: WorkforceSettingsTable;
  course: CourseTable;
  staff_member: StaffMemberTable;
  staff_access: StaffAccessTable;
  lead: LeadTable;
  lead_history: LeadHistoryTable;
  lead_activity: LeadActivityTable;
  admissions_settings: AdmissionsSettingsTable;
  fee_line: FeeLineTable;
  invoice: InvoiceTable;
  invoice_line: InvoiceLineTable;
  payment: PaymentTable;
  partner: PartnerTable;
  partner_rule: PartnerRuleTable;
  commission_entry: CommissionEntryTable;
  partner_activity: PartnerActivityTable;
  partner_signal_mark: PartnerSignalMarkTable;
  settlement_batch: SettlementBatchTable;
  settlement_batch_entry: SettlementBatchEntryTable;
  authored_course: AuthoredCourseTable;
  course_version: CourseVersionTable;
  course_review: CourseReviewTable;
  class_course_link: ClassCourseLinkTable;
  course_progress: CourseProgressTable;
  course_lesson_done: CourseLessonDoneTable;
  placement_result: PlacementResultTable;
  engine_rule: EngineRuleTable;
  engine_event: EngineEventTable;
  engine_action: EngineActionTable;
  engine_fired: EngineFiredTable;
  engine_notification: EngineNotificationTable;
  engine_job: EngineJobTable;
  course_speaking_attempt: CourseSpeakingAttemptTable;
  referral_code: ReferralCodeTable;
  referral_program: ReferralProgramTable;
  referral_campaign: ReferralCampaignTable;
  referral_click: ReferralClickTable;
  referral_reward: ReferralRewardTable;
  wallet_entry: WalletEntryTable;
  public_org: PublicOrgTable;
  course_showcase: CourseShowcaseTable;
  brand_profile: BrandProfileTable;
  teacher_profile: TeacherProfileTable;
  credential: CredentialTable;
  reward_settings: RewardSettingsTable;
  course_mission_attempt: CourseMissionAttemptTable;
  reward_rule: RewardRuleTable;
  badge_rule: BadgeRuleTable;
  audit_event: Omit<AuditEventTable, "event_id" | "at"> & {
    event_id: Generated<string>;
    at: Generated<Date>;
  };
  idempotency_key: Omit<IdempotencyKeyTable, "created_at"> & { created_at: Generated<Date> };
}

export type Db = Kysely<DB>;
export type TenantTx = Transaction<DB>;

export function connect(url: string, max = 10): Db {
  const pool = new pg.Pool({ connectionString: url, max });
  // an idle connection the server closes (restart, admin shutdown 57P01, a test dropping its
  // database) is only logged: the pool replaces it; unhandled, it would stop the process
  pool.on("error", (e: Error & { code?: string }) => {
    console.error(`db: idle connection lost (${e.code ?? e.message})`);
  });
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
}

export interface TenantScope {
  orgId: string;
  principalId: string;
  requestId: string;
}

/** Run `fn` in one transaction scoped to `scope.orgId` (RLS). Nothing commits if it throws. */
export async function withTenant<T>(
  db: Db,
  scope: TenantScope,
  fn: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(scope.orgId)) throw new Error("dak: organization id is not a uuid");
  return db.transaction().execute(async (tx) => {
    await sql`select set_config('app.org_id', ${scope.orgId}, true),
                     set_config('app.principal_id', ${scope.principalId}, true),
                     set_config('app.request_id', ${scope.requestId}, true)`.execute(tx);
    return fn(tx);
  });
}
