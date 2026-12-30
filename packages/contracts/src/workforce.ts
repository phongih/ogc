import type { IiosGrantedContext } from "./iiosContext.js";

/*
 * Workforce · Teacher Load — ADDITIVE, SYNTHETIC, mock only (core of EduOS Workforce Planning,
 * sized for a language center). Owner decisions (22/11):
 *  - load = TEACHING HOURS in the next 7 days, from OGC's own schedule (each session's real length;
 *    a substitute's session counts for the substitute; make-up sessions count);
 *  - each teacher has their own TARGET hours / week (full-time or part-time), set by center staff;
 *    bands are % of target — under / meet / over — with org thresholds staff tune;
 *  - SUGGEST ONLY: when a class teacher, a substitute or a new class's teacher is chosen, OGC shows
 *    each candidate's load before → after and any clash, ranked; it never assigns, and going over
 *    the target only warns — it never blocks.
 */

export type Employment = "full_time" | "part_time";
export type LoadBand = "under" | "meet" | "over";

export interface WorkforceSettings {
  underPct: number; // below this % of target → under
  overPct: number; // above this % of target → over
}

export interface LoadPoint {
  hours: number;
  sessions: number;
  pct: number | null; // hours / target; null when the target is 0
  band: LoadBand;
}

export interface TeacherLoad extends LoadPoint {
  teacherId: string;
  name: string;
  employment: Employment;
  targetHours: number;
  classes: number; // classes where they are the class teacher
  breakdown: {
    label: string; // class name
    kind: "class" | "substitute" | "makeup" | "prep"; // prep: Learning Studio course prep (22/11)
    sessions: number;
    hours: number;
  }[];
}

export interface WorkforceOverview {
  windowFrom: string;
  windowTo: string;
  teachers: TeacherLoad[]; // most loaded first
  totalHours: number;
  totalTargetHours: number;
  utilizationPct: number | null; // total hours / total target
  bands: Record<LoadBand, number>;
  settings: WorkforceSettings;
}

export interface LoadCandidate {
  teacherId: string;
  name: string;
  before: LoadPoint;
  after: LoadPoint;
  clashes: string[]; // plain words; empty = fits the schedule
  note: string; // e.g. "fits, stays within target" / "would go over target (130%)"
}

export type WorkforceRefusal = "not_staff" | "not_found" | "invalid" | "access_policy";
export type WorkforceResult =
  { ok: true } | { ok: false; reason: WorkforceRefusal; detail?: string };

export interface WorkforcePort {
  // Center staff of the organization.
  getOverview(viewer: IiosGrantedContext): Promise<WorkforceOverview | null>;
  setTarget(
    viewer: IiosGrantedContext,
    teacherId: string,
    employment: Employment,
    targetHours: number,
  ): Promise<WorkforceResult>;
  updateSettings(viewer: IiosGrantedContext, next: WorkforceSettings): Promise<WorkforceResult>;
  // Suggestions — ranked candidates; nothing is assigned.
  suggestForClass(viewer: IiosGrantedContext, classId: string): Promise<LoadCandidate[] | null>;
  suggestForSession(viewer: IiosGrantedContext, sessionId: string): Promise<LoadCandidate[] | null>;
  suggestForNewClass(
    viewer: IiosGrantedContext,
    weeklyMinutes: number, // the new class's teaching minutes per week (days × length)
  ): Promise<LoadCandidate[] | null>;
}

/**
 * WF-1 (owner 30/12): a K-12 school's teacher load in timetable periods a week, after EduOS's
 * Workforce › Teacher Load (code only). Bands against the teacher's own standard (school standard
 * × FTE): over > standard; meet from the minimum to the standard; under from the shortage line to
 * the minimum; shortage below it. A teacher with no period is "non-teaching".
 */
export type K12LoadBand = "over" | "meet" | "under" | "shortage" | "none";
export interface K12WorkforceSettings {
  /** periods a week of a full-time teacher (EduOS: 32) */
  standard: number;
  /** the lower end of "meet" (EduOS: 25) */
  minimum: number;
  /** below this a teacher is short of load (EduOS: 20) */
  shortage: number;
  /** teaching weeks a year, for periods / year; null = counted from the school year's days */
  weeks: number | null;
}
export const K12_WORKFORCE_DEFAULTS: K12WorkforceSettings = {
  standard: 32,
  minimum: 25,
  shortage: 20,
  weeks: null,
};
/**
 * WF-2a (owner 30/12): other duties in periods a week (section B), after EduOS. A rate is the
 * periods a week for each duty held, each advised student, or each co-taught period. Duties
 * marked auto are read from OGC (homerooms, the IB Manager's advisors, academic roles,
 * co-teaching); the rest are entered by hand. EduOS's figures are the defaults.
 */
export type K12DutyUnit = "each" | "student" | "period";
export interface K12DutyRate {
  code: string;
  label: string;
  unit: K12DutyUnit;
  periods: number;
  active: boolean;
  /** read from OGC's data (not entered by hand) */
  auto: boolean;
}
export const K12_DUTY_DEFAULTS: K12DutyRate[] = [
  { code: "homeroom", label: "Homeroom", unit: "each", periods: 0.5, active: true, auto: true },
  { code: "coordinator", label: "Coordinator", unit: "each", periods: 1, active: true, auto: true },
  {
    code: "academic_manager",
    label: "Academic Manager",
    unit: "each",
    periods: 1,
    active: true,
    auto: true,
  },
  {
    code: "subject_lead",
    label: "Subject Lead",
    unit: "each",
    periods: 0.5,
    active: true,
    auto: true,
  },
  { code: "qa", label: "QA", unit: "each", periods: 0.5, active: true, auto: true },
  { code: "ee", label: "EE supervision", unit: "each", periods: 0.8, active: true, auto: true },
  { code: "cas", label: "CAS mentoring", unit: "each", periods: 0.5, active: true, auto: true },
  { code: "tok", label: "TOK advising", unit: "each", periods: 0.3, active: true, auto: true },
  {
    code: "ce",
    label: "Community Engagement",
    unit: "each",
    periods: 0.3,
    active: true,
    auto: true,
  },
  { code: "pp", label: "Personal Project", unit: "each", periods: 0.3, active: true, auto: true },
  { code: "cp", label: "Community Project", unit: "each", periods: 0.3, active: true, auto: true },
  {
    code: "exhibition",
    label: "PYP Exhibition mentor",
    unit: "each",
    periods: 0.3,
    active: true,
    auto: true,
  },
  { code: "advisor", label: "Advisory", unit: "each", periods: 0.3, active: true, auto: true },
  {
    code: "co_teaching",
    label: "Co-teaching",
    unit: "period",
    periods: 0.5,
    active: true,
    auto: true,
  },
  {
    code: "learning_support",
    label: "Learning support",
    unit: "each",
    periods: 1,
    active: true,
    auto: false,
  },
  {
    code: "ib_examiner",
    label: "IB examiner",
    unit: "each",
    periods: 0.3,
    active: true,
    auto: false,
  },
  {
    code: "cca",
    label: "CCA (a weekly session)",
    unit: "each",
    periods: 1,
    active: true,
    auto: false,
  },
  {
    code: "duty",
    label: "Duty roster (a weekly slot)",
    unit: "each",
    periods: 0.5,
    active: true,
    auto: false,
  },
  { code: "planning", label: "Planning", unit: "each", periods: 0.5, active: true, auto: false },
  { code: "other", label: "Other duty", unit: "each", periods: 1, active: true, auto: false },
];
export interface K12DutyLine {
  /** auto:<code> for a duty read from OGC, item:<id> for one entered by hand */
  key: string;
  code: string;
  label: string;
  source: "auto" | "manual";
  quantity: number;
  unit: K12DutyUnit;
  rate: number;
  /** quantity × rate */
  periods: number;
  /** what it is (the homerooms, the students advised, the classes co-taught…) */
  detail: string | null;
  note: string | null;
  /** the school moved it into A (the exception) */
  inA: boolean;
}
export interface K12LoadException {
  periods: number;
  /** the B duty moved into A, or null for periods added */
  source: string | null;
  note: string | null;
  by: string;
  at: string;
}

export interface K12TeacherLoad {
  teacherId: string;
  name: string;
  fte: number;
  /** this teacher's standard: school standard × FTE */
  standard: number;
  minimum: number;
  shortage: number;
  /** periods a week as the class teacher (a period shared by two classes counts once) */
  periods: number;
  /** WF-2a: A = teaching periods + the school's exception; the band and % are read on A */
  aPeriods: number;
  exception: K12LoadException | null;
  /** WF-2a: B = other duties in periods a week (beside A, not in the band) */
  dutyLines: K12DutyLine[];
  bPeriods: number;
  periodsYear: number;
  pct: number | null;
  band: K12LoadBand;
  programmes: string[];
  homeroom: string | null;
  duties: string[];
  students: number;
  classes: {
    classId: string;
    name: string;
    programme: string;
    role: "teacher" | "co_teacher" | "observer" | "student_teacher";
    /** periods a week (a rotation counted as an average week) */
    periods: number;
    periodsYear: number;
    students: number;
  }[];
}
export interface K12WorkforceView {
  settings: K12WorkforceSettings;
  canManage: boolean;
  /** periods a week of all teachers, against their standards */
  totalPeriods: number;
  totalStandard: number;
  utilizationPct: number | null;
  bands: Record<K12LoadBand, number>;
  teachers: K12TeacherLoad[];
  /** current-year classes with no period in the timetable */
  unscheduled: number;
  /** WF-2a: the school's rates for other duties (defaults merged with its changes) */
  rates: K12DutyRate[];
  /** WF-2a: B of all teachers, periods a week */
  totalB: number;
  areas: K12SubjectAreasView;
}

/** WF-2a: teaching by subject group — demand against the teachers' capacity, single points */
export interface K12SubjectArea {
  /** programme · subject group (or the subject when it has no group) */
  key: string;
  programme: string;
  group: string;
  classes: number;
  /** classes of this year with no class teacher */
  unstaffed: number;
  /** periods a week the group's classes need */
  periods: number;
  /** the teachers' standards, each in the share of their teaching that is in this group */
  capacity: number;
  utilizationPct: number | null;
  teachers: { teacherId: string; name: string; periods: number; band: K12LoadBand }[];
  subjects: {
    subjectId: string;
    name: string;
    classes: number;
    periods: number;
    teachers: number;
    /** the only teacher of the subject (nobody to cover) */
    sole: string | null;
  }[];
}
export interface K12SubjectAreasView {
  areas: K12SubjectArea[];
  /** subjects taught by one teacher only */
  sole: number;
  unstaffed: number;
}

/**
 * WF-2b (owner 30/12): next year's plan, after EduOS's Forecast & Simulation. A scenario holds
 * what the school changes from this year; OGC works out the rest from this year's classes,
 * timetable and enrolment. Suggestions only: nothing is assigned or published.
 */
export interface K12ScenarioLine {
  gradeId: string | null;
  subjectId: string;
  classes: number;
  periods: number;
}
export interface K12ScenarioStaff {
  teacherId: string;
  leaving: boolean;
  /** another FTE next year (null: as now) */
  fte: number | null;
}
export interface K12ScenarioHire {
  id: string;
  /** the subject group, as K12SubjectArea.key */
  area: string;
  label: string;
  fte: number;
}
export interface K12ScenarioInput {
  name: string;
  note: string | null;
  retention: number;
  intake: Record<string, number>;
  lines: K12ScenarioLine[];
  staff: K12ScenarioStaff[];
  hires: K12ScenarioHire[];
  chosen: boolean;
}
export interface K12Scenario extends K12ScenarioInput {
  id: string;
  updatedBy: string;
  updatedAt: string;
}
export interface K12ScenarioSummary {
  id: string;
  name: string;
  chosen: boolean;
  updatedBy: string;
  updatedAt: string;
  /** teachers' FTE short (+) or spare (−) over all groups */
  fte: number;
}
export interface K12PlanGrade {
  programme: string;
  gradeId: string;
  label: string;
  number: number;
  /** students this year */
  now: number;
  /** from the grade below × retention, plus new students */
  next: number;
  /** new students (an entry grade: all its students; this year's number unless the school sets it) */
  intake: number;
  /** a number OGC carried over: an entry grade the school has not set, or a grade whose grade below
   * has no enrolment this year */
  estimated: boolean;
  /** the first grade of the programme: its students come from intake only */
  entry: boolean;
  /** the last grade: its students leave the programme */
  last: boolean;
}
export interface K12PlanLine {
  gradeId: string | null;
  grade: string;
  subjectId: string;
  subject: string;
  classesNow: number;
  periodsNow: number;
  /** OGC's suggestion: this year's classes × next year's students / this year's */
  suggested: number;
  classes: number;
  periods: number;
  /** the school changed OGC's suggestion */
  set: boolean;
}
export interface K12PlanArea {
  key: string;
  programme: string;
  group: string;
  demandNow: number;
  /** periods a week next year */
  demand: number;
  /** teachers who stay, at next year's FTE, in the share of their periods in the group */
  supply: number;
  /** planned hires, periods a week */
  hired: number;
  /** demand − supply − hired: short (+) or spare (−) */
  gap: number;
  /** the gap in FTE (gap / the school's standard) */
  fte: number;
  lines: K12PlanLine[];
  teachers: { teacherId: string; name: string; periods: number; leaving: boolean }[];
}
export interface K12PlanView {
  scenario: K12Scenario;
  standard: number;
  grades: K12PlanGrade[];
  areas: K12PlanArea[];
  teachers: {
    teacherId: string;
    name: string;
    fte: number;
    periods: number;
    areas: string[];
    leaving: boolean;
    nextFte: number | null;
  }[];
  totals: {
    studentsNow: number;
    students: number;
    demandNow: number;
    demand: number;
    supply: number;
    hired: number;
    gap: number;
    fte: number;
    /** the same this year: this year's periods against every teacher now */
    fteNow: number;
    leaving: number;
    hireFte: number;
    /** groups short of at least half a teacher */
    short: number;
  };
}

/**
 * WF-2c (owner 30/12): hiring, after EduOS's Hiring Pipeline. Positions come from the chosen
 * plan's hires, its gaps, or by hand; candidates move through stages with a log. Candidates'
 * details are personal data: only staff who manage the workforce see them; candidates not hired
 * are erased 12 months after their position closes. Nothing is sent to candidates from OGC.
 */
export const K12_HIRING_STAGES = [
  "new",
  "screening",
  "interview",
  "offer",
  "hired",
  "rejected",
  "withdrawn",
] as const;
export type K12HiringStage = (typeof K12_HIRING_STAGES)[number];
export const K12_HIRING_SOURCES = [
  "referral",
  "website",
  "agency",
  "job_board",
  "direct",
  "other",
] as const;
export type K12HiringSource = (typeof K12_HIRING_SOURCES)[number];
export type K12PositionStatus = "open" | "on_hold" | "filled" | "closed";
export type K12Urgency = "normal" | "high" | "critical";
export interface K12Position {
  id: string;
  title: string;
  area: string | null;
  fte: number;
  urgency: K12Urgency;
  hireBy: string | null;
  reason: string | null;
  status: K12PositionStatus;
  /** from next year's plan */
  scenarioId: string | null;
  hireId: string | null;
  createdBy: string;
  createdAt: string;
  closedAt: string | null;
  /** candidates by stage */
  stages: Record<K12HiringStage, number>;
  /** the next interview (ISO), if any */
  nextInterview: string | null;
}
export interface K12HiringSuggestion {
  kind: "hire" | "gap";
  area: string;
  programme: string;
  group: string;
  label: string;
  fte: number;
  scenarioId: string;
  hireId: string | null;
}
export interface K12HiringView {
  positions: K12Position[];
  /** from the chosen plan: its hires with no position yet, and gaps nothing covers */
  plan: { id: string; name: string } | null;
  suggestions: K12HiringSuggestion[];
  /** subject groups (for a position by hand) */
  areas: string[];
  totals: { open: number; candidates: number; interviews: number; offers: number; hired: number };
}
export interface K12CandidateEvent {
  id: string;
  kind: "added" | "stage" | "note" | "interview";
  stage: K12HiringStage | null;
  text: string | null;
  atTime: string | null;
  by: string;
  at: string;
}
export interface K12Candidate {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  source: K12HiringSource;
  cvUrl: string | null;
  stage: K12HiringStage;
  interviewAt: string | null;
  addedAt: string;
  events: K12CandidateEvent[];
}
export interface K12PositionView {
  position: K12Position;
  candidates: K12Candidate[];
  /** when candidates not hired are erased (12 months after the position closes) */
  eraseOn: string | null;
}
