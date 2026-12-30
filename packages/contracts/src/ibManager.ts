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
  /** PF-2: the entry is a portfolio post (pushed from the Portfolio, not entered again) */
  portfolioPost?: { id: string; title: string } | null;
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

// ── IB-3: EE, TOK, Personal / Community Project, PYP Exhibition ─────────────────────────────
export type ProjectKind = "ee" | "tok" | "pp" | "cp" | "exhibition";
export const PROJECT_KINDS: ProjectKind[] = ["ee", "tok", "pp", "cp", "exhibition"];
export const PROJECT_PRESET: Record<ProjectKind, string> = {
  ee: "ib_dp",
  tok: "ib_dp",
  pp: "ib_myp",
  cp: "ib_myp",
  exhibition: "ib_pyp",
};
export const PROJECT_NAME: Record<ProjectKind, string> = {
  ee: "Extended Essay",
  tok: "Theory of Knowledge",
  pp: "Personal Project",
  cp: "Community Project",
  exhibition: "PYP Exhibition",
};
/**
 * The milestones of each project, in OGC's own words; `by` says who ticks it: the student (they
 * did it) or the supervisor (they checked it). Deadlines per milestone are the programme's.
 */
export const PROJECT_STEPS: Record<
  ProjectKind,
  { code: string; label: string; by: "learner" | "advisor" }[]
> = {
  ee: [
    { code: "topic", label: "Subject, topic and research question", by: "learner" },
    { code: "approved", label: "Supervisor agrees the research question", by: "advisor" },
    { code: "first_session", label: "First reflection session", by: "advisor" },
    { code: "research", label: "Research and outline", by: "learner" },
    { code: "interim_session", label: "Interim reflection session", by: "advisor" },
    { code: "draft", label: "Full draft handed in", by: "learner" },
    { code: "draft_feedback", label: "Feedback on the draft", by: "advisor" },
    { code: "final", label: "Final essay handed in", by: "learner" },
    { code: "final_session", label: "Final reflection session (viva voce)", by: "advisor" },
  ],
  tok: [
    { code: "prompt", label: "Exhibition prompt chosen", by: "learner" },
    { code: "objects", label: "Three objects and commentary", by: "learner" },
    { code: "exhibition", label: "Exhibition handed in", by: "learner" },
    { code: "exhibition_marked", label: "Exhibition marked", by: "advisor" },
    { code: "title", label: "Essay title chosen", by: "learner" },
    { code: "outline", label: "Essay outline", by: "learner" },
    { code: "draft_feedback", label: "Feedback on the draft", by: "advisor" },
    { code: "essay", label: "Essay handed in", by: "learner" },
  ],
  pp: [
    { code: "goal", label: "Learning goal and product goal", by: "learner" },
    { code: "criteria", label: "Success criteria and plan", by: "learner" },
    { code: "plan_checked", label: "Plan checked by the supervisor", by: "advisor" },
    { code: "journal", label: "Process journal kept", by: "learner" },
    { code: "product", label: "Product finished", by: "learner" },
    { code: "report", label: "Report handed in", by: "learner" },
    { code: "presented", label: "Presented at the exhibition", by: "advisor" },
  ],
  cp: [
    { code: "need", label: "Community need and group goal", by: "learner" },
    { code: "plan", label: "Action plan", by: "learner" },
    { code: "plan_checked", label: "Plan checked by the supervisor", by: "advisor" },
    { code: "action", label: "Action taken", by: "learner" },
    { code: "reflection", label: "Reflection on the action", by: "learner" },
    { code: "presented", label: "Presentation", by: "advisor" },
  ],
  exhibition: [
    { code: "theme", label: "Issue, central idea and lines of inquiry", by: "learner" },
    { code: "questions", label: "Research questions", by: "learner" },
    { code: "mentor_check", label: "Mentor check-in", by: "advisor" },
    { code: "action", label: "Action or product", by: "learner" },
    { code: "presented", label: "Exhibition presented", by: "advisor" },
    { code: "reflection", label: "Reflection", by: "learner" },
  ],
};
/** what is graded: EE a letter; TOK two marks out of 10; PP / CP levels 0–8 on A–C; none for PYP */
export const PROJECT_GRADES: Record<
  ProjectKind,
  { key: string; label: string; scale: "letter" | "ten" | "eight" }[]
> = {
  ee: [{ key: "grade", label: "Grade (A–E)", scale: "letter" }],
  tok: [
    { key: "exhibition", label: "Exhibition (/10)", scale: "ten" },
    { key: "essay", label: "Essay (/10)", scale: "ten" },
  ],
  pp: [
    { key: "A", label: "A Planning", scale: "eight" },
    { key: "B", label: "B Applying skills", scale: "eight" },
    { key: "C", label: "C Reflecting", scale: "eight" },
  ],
  cp: [
    { key: "A", label: "A Planning", scale: "eight" },
    { key: "B", label: "B Applying skills", scale: "eight" },
    { key: "C", label: "C Reflecting", scale: "eight" },
  ],
  exhibition: [],
};

export interface ProjectEntry {
  id: string;
  kind: "reflection" | "evidence" | "meeting" | "comment" | "note";
  body: string;
  url: string | null;
  portfolioItem: { id: string; title: string } | null;
  author: string;
  authorRole: "learner" | "teacher" | "staff";
  at: string;
}
export interface ProjectWorksheet {
  kind: ProjectKind;
  learner: { id: string; name: string };
  yearId: string;
  year: string;
  viewer: "school" | "guardian" | "learner";
  canReview: boolean;
  canWrite: boolean;
  supervisor: string | null;
  title: string | null;
  question: string | null;
  subject: string | null;
  group: string | null;
  status: "in_progress" | "submitted" | "complete";
  grades: Record<string, string | number>;
  steps: {
    code: string;
    label: string;
    by: "learner" | "advisor";
    dueOn: string | null;
    doneAt: string | null;
    doneBy: string | null;
  }[];
  entries: ProjectEntry[];
  /** the student's portfolio items, to attach as evidence (the school side and the student) */
  portfolio: { id: string; title: string }[];
}
export interface ProjectRosterRow {
  learnerId: string;
  name: string;
  grade: string | null;
  supervisor: string | null;
  title: string | null;
  group: string | null;
  status: "not_started" | "in_progress" | "submitted" | "complete";
  done: number;
  total: number;
  /** the first milestone not done, and its deadline */
  next: { label: string; dueOn: string | null } | null;
  overdue: number;
  grades: Record<string, string | number>;
  meetings: number;
  lastActivity: string | null;
}
export interface ProjectRoster {
  kind: ProjectKind;
  yearId: string | null;
  year: string | null;
  canReview: boolean;
  /** the coordinator sets the deadlines */
  canSetDeadlines: boolean;
  deadlines: Record<string, string>;
  rows: ProjectRosterRow[];
}
