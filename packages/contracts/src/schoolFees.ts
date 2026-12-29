/*
 * K12-4d (owner 29/12): a K-12 school's fees for the year, learned from EduOS's fee schedules
 * (code read only): the school year's fee items per grade (category, amount, the instalment
 * "đợt" they belong to, due date), approved by an org admin who did not propose them; optional
 * extras (bus, meals, uniform…) only for learners signed up; discounts (siblings, scholarship,
 * staff…) approved the same way; then one invoice per learner per instalment — on OGC's existing
 * invoices, so payment, VietQR, SePay and the families' Tuition page work as they do.
 */
export const SCHOOL_FEE_CATEGORIES = [
  "tuition",
  "enrolment",
  "facilities",
  "bus",
  "meal",
  "uniform",
  "activity",
  "exam",
  "boarding",
  "other",
] as const;
export type SchoolFeeCategory = (typeof SCHOOL_FEE_CATEGORIES)[number];
export type SchoolFeeStatus = "pending" | "approved" | "rejected" | "retired";
export interface SchoolFeeItem {
  id: string;
  yearId: string;
  /** the grades it applies to (empty: every grade of the year) */
  gradeIds: string[];
  category: SchoolFeeCategory;
  name: string;
  amountVnd: number;
  /** the instalment ("đợt") it is billed in, e.g. "Học kỳ 1" */
  period: string;
  dueDate: string;
  /** an extra billed only to learners signed up for it */
  optional: boolean;
  status: SchoolFeeStatus;
  proposedBy: string;
  mine: boolean;
  /** optional extras: learners signed up */
  signedUp: number;
  /** learners invoiced for it (not void) */
  invoiced: number;
}
export interface SchoolFeeDiscount {
  id: string;
  learnerId: string;
  learnerName: string;
  kind: "percent" | "amount";
  /** percent 1–100, or VND off over the year */
  value: number;
  appliesTo: "tuition" | "all";
  reason: "sibling" | "scholarship" | "staff" | "early_payment" | "other";
  note: string | null;
  status: SchoolFeeStatus;
  proposedBy: string;
  mine: boolean;
}
export interface SchoolFeesView {
  years: { id: string; label: string; programme: string }[];
  yearId: string | null;
  grades: { id: string; label: string; number: number }[];
  items: SchoolFeeItem[];
  discounts: SchoolFeeDiscount[];
  periods: string[];
  /** staff with billing:manage propose; an org admin approves (not their own) */
  canPropose: boolean;
  canApprove: boolean;
}
export interface SchoolFeeOptins {
  item: { id: string; name: string };
  learners: { id: string; name: string; grade: string | null; signedUp: boolean }[];
}
export interface SchoolFeeInvoicePlan {
  learnerId: string;
  name: string;
  grade: string | null;
  lines: { itemId: string; name: string; amountVnd: number; discountVnd: number }[];
  totalVnd: number;
}
export interface SchoolFeeGenerate {
  dryRun: boolean;
  invoices: SchoolFeeInvoicePlan[];
  /** invoice numbers created (not a dry run) */
  created: string[];
  held: {
    learnerId: string;
    name: string;
    reason: "already_invoiced" | "nothing_to_bill" | "fully_discounted";
  }[];
}

/** K12-4e: a fee schedule read from Excel in the browser (OGC's template or EduOS / iPortal's) */
export interface SchoolFeeImportItem {
  category: SchoolFeeCategory;
  name: string;
  amountVnd: number;
  period: string;
  dueDate: string;
  optional: boolean;
  gradeIds: string[];
}
export interface SchoolFeeImportResult {
  dryRun: boolean;
  /** one per item sent, in order */
  rows: { status: "new" | "exists" | "duplicate" | "invalid"; reason?: string }[];
  created: number;
}
