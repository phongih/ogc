/*
 * AI-1 (owner 29/12): Attendance Intelligence for K-12 schools — from homeroom days (one mark a
 * learner a school day: ManageBac's mirror, SP-2a, or OGC's own). Learned from EduOS (code only).
 *  - attendance rate = (present + late) / recorded days; absence days = absent (unexcused) +
 *    excused; one day counts once.
 *  - Each learner gets explainable warnings by the school's rules, for human review only — never
 *    an automatic sanction. Defaults follow SNA's tardy procedure (late twice in the term: the
 *    coordinator calls the family; three times: a parent meeting with the Head / Deputy Head of
 *    School) and proposed thresholds for absence; the school changes them.
 */
export type IntelLevel = "intervention" | "monitor" | "normal";
export type IntelCode =
  "TARDY_STAGE3" | "TARDY_STAGE2" | "UNEXCUSED_ABSENCE" | "FREQUENT_ABSENCE" | "LOW_ATTENDANCE";
export interface AttendanceRules {
  /** where late days are counted: the current term, the school year, the last 30 days */
  tardyWindow: "term" | "ytd" | "30d";
  /** late days → the coordinator calls the family (monitor) */
  tardyStage2: number;
  /** late days → a parent meeting with the Head / Deputy Head of School (intervention) */
  tardyStage3: number;
  /** unexcused absence days in the year → contact the family (intervention) */
  unexcusedIntervention: number;
  /** absence days (excused + unexcused) in the year → the homeroom teacher follows up (monitor) */
  absenceMonitor: number;
  /** attendance rate (%) under which, after 10 recorded days → review with the coordinator */
  rateConcern: number;
}
export const DEFAULT_ATTENDANCE_RULES: AttendanceRules = {
  tardyWindow: "term",
  tardyStage2: 2,
  tardyStage3: 3,
  unexcusedIntervention: 3,
  absenceMonitor: 5,
  rateConcern: 90,
};
export const INTEL_STEPS: Record<
  IntelCode,
  { level: Exclude<IntelLevel, "normal">; step: string }
> = {
  TARDY_STAGE3: { level: "intervention", step: "Head / Deputy Head of School parent meeting" },
  UNEXCUSED_ABSENCE: { level: "intervention", step: "Contact the family about unexcused absence" },
  TARDY_STAGE2: { level: "monitor", step: "Coordinator calls the family" },
  FREQUENT_ABSENCE: { level: "monitor", step: "Homeroom teacher follows up" },
  LOW_ATTENDANCE: { level: "monitor", step: "Review with the coordinator" },
};
export interface IntelWarning {
  code: IntelCode;
  value: number;
  threshold: number;
}
export interface IntelStudent {
  learnerId: string;
  name: string;
  programme: string;
  grade: string | null;
  homeroom: string | null;
  rate: number | null;
  recorded: number;
  present: number;
  late: number;
  /** late days in the rules' window */
  lateWindow: number;
  unexcused: number;
  excused: number;
  /** SP-2b: class periods missed (ManageBac's class attendance): absent, excused */
  periodsAbsent: number;
  periodsExcused: number;
  level: IntelLevel;
  warnings: IntelWarning[];
}
export interface IntelGroup {
  id: string;
  label: string;
  programmeId: string;
  students: number;
  rate: number | null;
  intervention: number;
  monitor: number;
}
export interface IntelProgramme {
  id: string;
  name: string;
  term: string | null;
  students: number;
  rate: number | null;
  intervention: number;
  monitor: number;
  /** school days of the year up to the day asked, and in the whole year */
  dayOf: number;
  schoolDays: number;
  /** school days with no homeroom mark at all, or only some homerooms marked */
  notTaken: number;
  partlyTaken: number;
}
export interface AttendanceIntel {
  asOf: string;
  /** the newest homeroom mark (ManageBac's mirror or OGC's) */
  lastMark: string | null;
  programmes: IntelProgramme[];
  grades: IntelGroup[];
  totals: {
    students: number;
    rate: number | null;
    recorded: number;
    present: number;
    late: number;
    unexcused: number;
    excused: number;
    intervention: number;
    monitor: number;
    periodsAbsent: number;
    periodsExcused: number;
  };
  /** month × programme */
  months: {
    programmeId: string;
    month: string;
    rate: number | null;
    recorded: number;
    unexcused: number;
    excused: number;
    late: number;
  }[];
  centre: { code: IntelCode; students: number }[];
  students: IntelStudent[];
  rules: AttendanceRules & { canEdit: boolean; updatedBy: string | null; updatedAt: string | null };
}

/** SP-2d: period attendance of every class (ManageBac's class attendance), for the Classes tab */
export interface ClassesPeriodAttendance {
  from: string;
  to: string;
  /** class-days read from ManageBac (every class, the whole year) */
  daysRead: number;
  totals: {
    recorded: number;
    present: number;
    late: number;
    absent: number;
    excused: number;
    rate: number | null;
    classes: number;
  };
  classes: {
    classId: string;
    name: string;
    subject: string | null;
    programme: string | null;
    grade: string | null;
    teacher: string | null;
    recorded: number;
    present: number;
    late: number;
    absent: number;
    excused: number;
    rate: number | null;
    /** the latest day with a mark */
    lastDate: string | null;
  }[];
}
