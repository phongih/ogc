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
