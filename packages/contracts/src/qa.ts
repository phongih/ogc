/*
 * QA-0 (owner 27/12): the school's compliance board, after the three measures the school's QA
 * follows today (attendance taken, gradebooks kept, units planned). Measured per class, with the
 * evidence, to follow up — no teacher is scored or ranked. Thresholds are the weekly set of the
 * design doc (OGC_K12_Ke_hoach_chuong_trinh_va_QA §5.1), versioned so a past term keeps its own.
 */
export type QaLevel = "green" | "amber" | "red";

export const QA_THRESHOLDS = {
  version: "2026-12-v1",
  /** share of ended periods marked on the day */
  periods: { green: 0.98, amber: 0.95 },
  /** share of homerooms marked on a school day */
  homerooms: { green: 1, amber: 0.95 },
  /** a class missing attendance on this many of the last 10 school days needs a coordinator */
  recurringDays: 3,
  recurringWindow: 10,
  /** share of measured classes with a prepared unit this week */
  units: { green: 0.9, amber: 0.75 },
  /** the next unit ready this many days before it starts */
  nextUnitLeadDays: 14,
  /** days since the last grade (as EduOS: stale from 14 days) */
  gradebookStaleDays: 14,
  /** share of measured classes whose gradebook is current */
  gradebook: { green: 0.9, amber: 0.75 },
} as const;

export const levelOf = (
  ratio: number | null,
  t: { green: number; amber: number },
): QaLevel | null =>
  ratio === null ? null : ratio >= t.green ? "green" : ratio >= t.amber ? "amber" : "red";

/** Subjects assessed by portfolio or end pieces, not weekly: listed, not measured (as EduOS). */
export const QA_EXCLUDED_SUBJECTS = [
  "CAS",
  "Creativity, Activity, Service",
  "Theory of Knowledge",
  "TOK",
  "Extended Essay",
  "Personal Project",
];

export interface QaProgramme {
  id: string;
  name: string;
  preset: string;
}

export interface QaAttendanceItem {
  kind: "period" | "homeroom";
  /** the class (a period) or the homeroom */
  id: string;
  name: string;
  programme: string;
  /** a period's start; null for a homeroom */
  at: string | null;
  teachers: string[];
  status: "marked" | "partial" | "missing" | "upcoming";
  marked: number;
  total: number;
}
export interface QaAttendance {
  date: string;
  /** the day is not a school day for any programme in view */
  noSchool: boolean;
  /** QA-0b: today is no school day, so the last school day is shown (this was the day asked) */
  shiftedFrom?: string;
  periods: { total: number; marked: number; partial: number; missing: number; upcoming: number };
  homerooms: { total: number; marked: number; partial: number; missing: number };
  periodsLevel: QaLevel | null;
  homeroomsLevel: QaLevel | null;
  items: QaAttendanceItem[];
  /** classes missing attendance on several of the last school days */
  recurring: { id: string; name: string; programme: string; days: number; teachers: string[] }[];
  window: string[];
}

export type QaUnitStatus =
  "prepared" | "partial" | "not_started" | "no_unit" | "not_ready" | "excluded";
export interface QaUnitItem {
  classId: string;
  name: string;
  programme: string;
  subject: string;
  teachers: string[];
  status: QaUnitStatus;
  /** the unit running this week */
  unit: { title: string; from: string; to: string | null; source: "ogc" | "managebac" } | null;
  /** the next unit, and whether it is ready (has content) */
  next: { title: string; from: string; ready: boolean; level: QaLevel } | null;
}
export interface QaUnits {
  week: string;
  /** QA-0b: this week has no lesson (a break), so the next school week is shown */
  shiftedFrom?: string;
  counts: Record<QaUnitStatus, number>;
  ratio: number | null;
  level: QaLevel | null;
  items: QaUnitItem[];
}

/** K12-3a: a class's gradebook, by days since its last grade (EduOS's measure). */
export type QaGradebookStatus = "current" | "stale" | "not_started" | "not_ready" | "excluded";
export interface QaGradebookItem {
  classId: string;
  name: string;
  programme: string;
  subject: string;
  teachers: string[];
  status: QaGradebookStatus;
  lastGradedAt: string | null;
  days: number | null;
  /** results in the class (any status) */
  results: number;
}
export interface QaGradebook {
  available: true;
  counts: Record<QaGradebookStatus, number>;
  ratio: number | null;
  level: QaLevel | null;
  items: QaGradebookItem[];
}

export interface QaCompliance {
  thresholds: typeof QA_THRESHOLDS;
  programmes: QaProgramme[];
  /** the programme in view (null: all the caller sees) */
  programme: string | null;
  attendance: QaAttendance;
  units: QaUnits;
  /** K12-3a: days since each class's last grade (false: no grade read yet) */
  gradebook: QaGradebook | { available: false };
  generatedAt: string;
}

/*
 * QA-1a (owner 28/12): the measures of a term (design doc §5.2 quarterly, §5.3 a semester's), per
 * class (or per grade, or per group of parallel classes), with their thresholds. The thresholds
 * are versioned: the academic manager or QA sets a new version from a date; a term is measured
 * with the version in force on its first day, so terms stay comparable.
 */
export interface QaPeriodThresholds {
  version: string;
  /** a class's school weeks in the term with a unit running */
  planWeeks: { green: number; amber: number };
  /** summative tasks a class has in the term, at least */
  summativeMin: number;
  /** formative tasks for each summative one */
  formativeRatio: { green: number; amber: number };
  /** summative tasks due in one week for a learner of a grade: at most green, at most amber */
  weeklyLoad: { green: number; amber: number };
  /** units starting in the term commented on (subject lead, coordinator) before they start */
  unitReview: { green: number; amber: number };
  /** summative results graded within gradingDays of the due date */
  gradedOnTime: { green: number; amber: number };
  gradingDays: number;
  /** a semester: summative tasks of the term already due that are fully graded */
  gradebookComplete: { green: number; amber: number };
  /** a semester: units ended in the term with a reflection */
  reflection: { green: number; amber: number };
  /** a semester: parallel classes' summative counts differ by at most green, at most amber */
  parallel: { green: number; amber: number };
  /** QA-1b, the year (§5.4): MYP summative assessments of each criterion, at least */
  criterionPerYear: number;
  /** GDPT: the grade's standards met by the plans' lessons and units */
  standardsCoverage: { green: number; amber: number };
  /** IB: ATL categories (of 5) in a grade's units, at least */
  atlCategories: { green: number; amber: number };
  /** MYP: the most-used key concept's share of a subject's units, at most */
  keyConceptShare: { green: number; amber: number };
  /** the year's ended lessons with attendance taken */
  attendanceTaken: { green: number; amber: number };
}
export const QA_PERIOD_THRESHOLDS: QaPeriodThresholds = {
  version: "2026-12-v1",
  planWeeks: { green: 0.9, amber: 0.75 },
  summativeMin: 1,
  formativeRatio: { green: 2, amber: 1 },
  weeklyLoad: { green: 3, amber: 4 },
  unitReview: { green: 0.8, amber: 0.6 },
  gradedOnTime: { green: 0.9, amber: 0.75 },
  gradingDays: 14,
  gradebookComplete: { green: 1, amber: 0.95 },
  reflection: { green: 0.8, amber: 0.6 },
  parallel: { green: 1, amber: 2 },
  criterionPerYear: 2,
  standardsCoverage: { green: 0.95, amber: 0.85 },
  atlCategories: { green: 5, amber: 4 },
  keyConceptShare: { green: 0.25, amber: 0.35 },
  attendanceTaken: { green: 0.98, amber: 0.95 },
};
/** at most green → green, at most amber → amber (counts where fewer is better) */
export const levelAtMost = (
  v: number | null,
  t: { green: number; amber: number },
): QaLevel | null => (v === null ? null : v <= t.green ? "green" : v <= t.amber ? "amber" : "red");

export type QaPeriodMetricKey =
  | "planWeeks"
  | "summative"
  | "formativeRatio"
  | "weeklyLoad"
  | "unitReview"
  | "gradedOnTime"
  | "mypCriteria"
  | "gradebookComplete"
  | "reflection"
  | "parallel"
  | "frames"
  | "plansApproved"
  | "mypCriteriaYear"
  | "standardsCoverage"
  | "atlCategories"
  | "keyConcepts"
  | "attendanceTaken"
  | "nextYearPlans";
export interface QaPeriodItem {
  /** a class, a grade (weeklyLoad) or a subject × grade (parallel) */
  id: string;
  name: string;
  subject: string | null;
  teachers: string[];
  value: number | null;
  /** what the value counts, e.g. "7/8 weeks", "max 5 in week of 2026-10-12" */
  detail: string;
  level: QaLevel | null;
}
export interface QaPeriodMetric {
  key: QaPeriodMetricKey;
  /** §5.2 a quarter's (any term), §5.3 a semester's, §5.4 the school year's */
  scope: "quarter" | "semester" | "year";
  counts: Record<QaLevel | "none", number>;
  items: QaPeriodItem[];
}
export interface QaPeriodReport {
  programmes: QaProgramme[];
  programme: string | null;
  terms: { id: string; label: string; from: string; to: string; semester: boolean }[];
  term: string | null;
  semester: boolean;
  /** QA-1b: the school year's measures (§5.4) instead of a term's */
  year: { id: string; label: string; from: string; to: string } | null;
  thresholds: QaPeriodThresholds;
  /** the versions on record, newest first; who may set a new one */
  versions: { version: string; from: string; current: boolean }[];
  canSetThresholds: boolean;
  metrics: QaPeriodMetric[];
  generatedAt: string;
}

/*
 * QA-1b (owner 28/12): a QA report — the measures of a term or of the school year frozen as they
 * stood, with QA's comment, for the coordinators and the academic manager. Never changed; the
 * next one compares with the one before.
 */
export interface QaReportSummary {
  id: string;
  programme: string;
  programmeName: string;
  scope: "term" | "year";
  label: string;
  version: string;
  createdAt: string;
  createdBy: string;
  note: string;
  /** red / amber / green / none over all measures */
  counts: Record<QaLevel | "none", number>;
}
export interface QaReportsView {
  reports: QaReportSummary[];
  canWrite: boolean;
}
export interface QaReportDetail extends QaReportSummary {
  metrics: QaPeriodMetric[];
  thresholds: QaPeriodThresholds;
  /** the report before it for the same programme and scope: its counts per measure */
  previous: {
    id: string;
    label: string;
    createdAt: string;
    counts: Partial<Record<QaPeriodMetricKey, Record<QaLevel | "none", number>>>;
  } | null;
}
