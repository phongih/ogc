/**
 * IB-1 (owner 30/12): IB Manager — students' advisors by programme, after ManageBac's "Assigning
 * students to advisors" (help centre): DP homeroom, CAS, EE, TOK; MYP homeroom, Community
 * Engagement (Service as Action), Personal Project (the final MYP year), Community Project (MYP
 * 3–4); PYP homeroom, Exhibition mentor (the final PYP year).
 */
import type { AdvisorRole } from "./school.js";

export const ADVISOR_LABEL: Record<AdvisorRole, string> = {
  homeroom: "Homeroom advisor",
  cas: "CAS advisor",
  ee: "Extended Essay supervisor",
  tok: "TOK teacher",
  ce: "Community Engagement advisor",
  pp: "Personal Project supervisor",
  cp: "Community Project supervisor",
  exhibition: "Exhibition mentor",
  advisor: "Advisor",
};
export const ADVISOR_SHORT: Record<AdvisorRole, string> = {
  homeroom: "Homeroom",
  cas: "CAS",
  ee: "EE",
  tok: "TOK",
  ce: "Community Engagement",
  pp: "Personal Project",
  cp: "Community Project",
  exhibition: "Exhibition",
  advisor: "Advisor",
};

/**
 * The advisor roles of a programme; with the grade's place in the programme (1 = first, of
 * `count`), only the roles that grade uses: PP in the last MYP year, CP in the two years before,
 * the Exhibition in the last PYP year.
 */
export function ibRolesFor(preset: string, place?: number, count?: number): AdvisorRole[] {
  const last = place !== undefined && count !== undefined ? place === count : true;
  const cpYears =
    place !== undefined && count !== undefined ? place >= count - 2 && place < count : true;
  if (preset === "ib_dp") return ["homeroom", "cas", "ee", "tok"];
  if (preset === "ib_myp")
    return [
      "homeroom",
      "ce",
      ...(cpYears ? (["cp"] as const) : []),
      ...(last ? (["pp"] as const) : []),
    ];
  if (preset === "ib_pyp") return ["homeroom", ...(last ? (["exhibition"] as const) : [])];
  return ["homeroom"];
}

export interface IbManagerStudent {
  learnerId: string;
  name: string;
  studentNo: string | null;
  gradeId: string | null;
  grade: string | null;
  homeroom: string | null;
  /** the roles this student's grade uses */
  roles: AdvisorRole[];
  advisors: Partial<
    Record<AdvisorRole, { teacherId: string; name: string; source: "ogc" | "managebac" }>
  >;
}
export interface IbManagerView {
  programmes: { id: string; name: string; preset: string; yearId: string; year: string }[];
  programmeId: string | null;
  yearId: string | null;
  grades: { id: string; label: string }[];
  roles: AdvisorRole[];
  students: IbManagerStudent[];
  teachers: { id: string; name: string }[];
  /** per role: students who need one, and who have one */
  coverage: { role: AdvisorRole; students: number; assigned: number }[];
  /** per advisor and role: how many students */
  load: { teacherId: string; name: string; role: AdvisorRole; students: number }[];
  canEdit: boolean;
}
export interface IbAssignResult {
  changed: number;
  skipped: { learnerId: string; reason: string }[];
}

// ── IB-2: MYP Community Engagement and DP CAS ───────────────────────────────────────────────
export type CoreKind = "ce" | "cas";
export type CoreIndicator = "excellent" | "on_track" | "concern";
export type CoreState = "proposed" | "approved" | "needs_revision" | "complete";
/**
 * The seven learning outcomes, in OGC's own short words (MYP service and DP CAS share their
 * themes): strengths and growth, a new challenge, initiative and planning, perseverance,
 * collaboration, global engagement, ethics.
 */
export const CORE_OUTCOMES: { code: string; label: string }[] = [
  { code: "LO1", label: "Strengths and growth" },
  { code: "LO2", label: "A new challenge" },
  { code: "LO3", label: "Initiative and planning" },
  { code: "LO4", label: "Perseverance" },
  { code: "LO5", label: "Working with others" },
  { code: "LO6", label: "Global engagement" },
  { code: "LO7", label: "Ethical choices" },
];
export const CAS_STRANDS = ["creativity", "activity", "service"] as const;
export const CORE_PRESET: Record<CoreKind, string> = { ce: "ib_myp", cas: "ib_dp" };
export const CORE_NAME: Record<CoreKind, string> = {
  ce: "Community Engagement",
  cas: "CAS",
};

export interface CoreEntry {
  id: string;
  kind: "reflection" | "evidence" | "meeting" | "comment" | "note";
  body: string;
  url: string | null;
  author: string;
  authorRole: "learner" | "teacher" | "staff";
  at: string;
  mine: boolean;
}
export interface CoreExperience {
  id: string;
  title: string;
  description: string | null;
  plannedHours: number | null;
  hours: number | null;
  startsOn: string | null;
  endsOn: string | null;
  outcomes: string[];
  strands: string[];
  state: CoreState;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  byLearner: boolean;
  entries: CoreEntry[];
  /** the caller may edit it (the student while proposed or to revise; the school side) */
  canEdit: boolean;
}
export interface CoreWorksheet {
  kind: CoreKind;
  learner: { id: string; name: string };
  yearId: string;
  year: string;
  viewer: "school" | "guardian" | "learner";
  /** approve, mark outcomes, the indicator, term evaluations */
  canReview: boolean;
  /** propose experiences, write reflections and evidence */
  canWrite: boolean;
  advisor: string | null;
  experiences: CoreExperience[];
  progress: { outcomes: string[]; indicator: CoreIndicator | null; completed: boolean };
  terms: {
    id: string;
    label: string;
    descriptor: CoreIndicator | null;
    comment: string | null;
    by: string | null;
  }[];
}
export interface CoreRosterRow {
  learnerId: string;
  name: string;
  grade: string | null;
  advisor: string | null;
  indicator: CoreIndicator | null;
  completed: boolean;
  outcomes: number;
  experiences: number;
  toReview: number;
  plannedHours: number;
  hours: number;
  reflections: number;
  evidence: number;
  meetings: number;
  /** CAS: experiences per strand */
  strands: Record<string, number>;
  lastActivity: string | null;
}
export interface CoreRoster {
  kind: CoreKind;
  yearId: string | null;
  year: string | null;
  programmeId: string | null;
  canReview: boolean;
  rows: CoreRosterRow[];
}
