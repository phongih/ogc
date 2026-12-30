/*
 * SP-1 (owner 29/12): a learner's profile in a K-12 school — one page for the school (staff, the
 * academic roles, the homeroom teacher and the learner's teachers) and for the family (the
 * learner, their parents), each seeing their side. ManageBac's fields stay read-only; OGC keeps
 * its own (another name, internal notes, support needs), the school side only.
 */
export interface StudentProfileGuardian {
  /** the parent's principal id (to reveal the phone) */
  id: string;
  name: string | null;
  /** "•••• 670"; the full number by "Xem số" (audited) for those allowed */
  phoneMasked: string | null;
  canReveal: boolean;
}
export interface StudentProfileClass {
  classId: string;
  name: string;
  subject: string | null;
  programme: string | null;
  grade: string | null;
  teachers: string[];
}
export interface StudentProfile {
  side: "school" | "family";
  learner: {
    id: string;
    name: string;
    nickname: string | null;
    studentNo: string | null;
    birthday: string | null;
    gender: "male" | "female" | null;
    status: "active" | "graduated" | "left" | null;
    joinedOn: string | null;
    /** staff only: the school photo can be loaded */
    photo: boolean;
  };
  enrolments: { programme: string; grade: string | null; year: string; current: boolean }[];
  homeroom: { name: string; teacher: string | null } | null;
  advisers: { role: "homeroom" | "cas" | "pp" | "advisor"; teacher: string }[];
  kpis: {
    /** homeroom days this school year: (present + late) / recorded */
    attendance: {
      rate: number | null;
      recorded: number;
      absent: number;
      excused: number;
      late: number;
    };
    /** tasks of the learner's classes due this school year; graded (the family: published) */
    tasks: { due: number; graded: number };
    /** behaviour records in the last 30 days (the family: shared ones) */
    /** K12-4b's notes in the last 30 days; SP-4a: every note this school year and in 30 days */
    behaviour: { positive: number; concern: number; year: number; last30: number };
    /** approved titles and achievements (the family: shared ones) */
    achievements: number;
  };
  guardians: StudentProfileGuardian[];
  classes: StudentProfileClass[];
  /** OGC's own fields: the school side only */
  ogc: {
    notes: string | null;
    support: string | null;
    updatedBy: string | null;
    updatedAt: string | null;
  } | null;
  /** may change OGC's own fields (staff, the academic roles, the homeroom teacher) */
  canEdit: boolean;
}

/** SP-2b: a learner's attendance in the profile (this school year, to today) */
export interface StudentAttendance {
  from: string | null;
  to: string;
  /** homeroom days */
  days: {
    recorded: number;
    present: number;
    late: number;
    unexcused: number;
    excused: number;
    rate: number | null;
  };
  /** class periods (ManageBac's class attendance) */
  periods: { recorded: number; late: number; absent: number; excused: number };
  months: {
    month: string;
    recorded: number;
    present: number;
    late: number;
    unexcused: number;
    excused: number;
  }[];
  byClass: {
    classId: string;
    subject: string;
    recorded: number;
    absent: number;
    excused: number;
    late: number;
  }[];
  /** the days that were not a plain "present": the homeroom mark and the periods affected */
  history: {
    date: string;
    homeroom: { mark: "present" | "late" | "absent" | "excused"; note: string | null } | null;
    periods: { label: string; subject: string; mark: "late" | "absent" | "excused" }[];
  }[];
  /** the school's follow-up rules applied to this learner (the school side only) */
  followUp: {
    level: "intervention" | "monitor" | "normal";
    warnings: { code: string; value: number; threshold: number }[];
    lateWindow: number;
  } | null;
}

/**
 * SP-3: a learner's assignments this school year (the tasks of their current classes), after
 * EduOS's Student Profile › Assignments (code only):
 *   graded = a result is recorded · handed_in = handed in online, not graded yet
 *   past_due = due date passed, online hand-in, nothing handed in
 *   no_handin = due date passed, no online hand-in (paper / in class), not graded yet
 *   to_do = due today or later, or no due date · exempt = N/A or not required
 * MYP marks are criterion levels (never a %); DP / PYP the grade (1–7, letters) and points.
 */
export type AssignmentState =
  "graded" | "handed_in" | "past_due" | "no_handin" | "to_do" | "exempt";
export interface StudentAssignments {
  today: string;
  tiles: {
    toDo: number;
    dueThisWeek: number;
    handedIn: number;
    graded: number;
    /** the mean criterion level of the graded MYP tasks (1–8), else the mean grade (1–7) */
    average: { value: number; scale: "level" | "grade" } | null;
    pastDue: number;
    noHandin: number;
  };
  classes: {
    classId: string;
    subject: string;
    name: string;
    tasks: number;
    graded: number;
    handedIn: number;
    pastDue: number;
    noHandin: number;
    toDo: number;
    /** MYP: the mean level per criterion; DP / PYP: empty */
    criteria: { code: string; mean: number }[];
    average: { value: number; scale: "level" | "grade" } | null;
  }[];
  tasks: {
    id: string;
    classId: string;
    subject: string;
    title: string;
    kind: "formative" | "summative" | "other";
    dueAt: string | null;
    state: AssignmentState;
    levels: { code: string; score: number }[];
    mark: string | null;
    points: number | null;
    maxPoints: number | null;
  }[];
}

/** SP-4a: a step of reading ManageBac's behaviour notes */
export interface BehaviourRead {
  page: number;
  pages: number;
  /** the next page to read, null when done */
  next: number | null;
  notes: number;
  /** notes for a student OGC does not know */
  skipped: number;
}

/**
 * SP-4a: a learner's behaviour notes — ManageBac's (read only) and OGC's own (K12-4b) — grouped
 * as in EduOS: attendance, learning, conduct, recognition, records (ManageBac's types carry
 * neutral records — parent e-mails, test results — beside real concerns).
 */
export type BehaviourGroup = "attendance" | "learning" | "conduct" | "recognition" | "records";
export interface StudentBehaviour {
  range: "year" | "all";
  since: string | null;
  groups: Record<BehaviourGroup, number>;
  total: number;
  last30: number;
  followUps: number;
  months: { month: string; groups: Record<BehaviourGroup, number> }[];
  types: { label: string; group: BehaviourGroup; n: number }[];
  notes: {
    id: string;
    source: "managebac" | "ogc";
    type: string;
    group: BehaviourGroup;
    at: string;
    details: string | null;
    nextStep: string | null;
    nextStepOn: string | null;
    followUp: boolean;
    toParents: boolean;
    toStudent: boolean;
    /** OGC notes: the author; a concern's state */
    author: string | null;
    state: "open" | "resolved" | null;
  }[];
  /** the school side may add a note (OGC's Conduct page) */
  canAdd: boolean;
}

const FOLLOW_UP = /meeting|action plan|detention|suspension|counsel|risk assessment/i;
/** EduOS's grouping of ManageBac behaviour types (code only) */
export function behaviourGroup(label: string, positive = false): BehaviourGroup {
  const l = label.toLowerCase();
  if (positive || /acknowledg|recogni|commend|award|praise|merit|outstanding|achiev/.test(l))
    return "recognition";
  if (/absent|absence|late|tard|attendance|truan/.test(l)) return "attendance";
  if (/unsubmitted|academic|homework|participation|assignment|work|study/.test(l))
    return "learning";
  if (
    /behav|discipline|disrespect|uniform|kit|bully|phone|device|conduct|safety|fight|language/.test(
      l,
    )
  )
    return "conduct";
  return "records";
}
export const isFollowUp = (nextStep: string | null): boolean =>
  !!nextStep && FOLLOW_UP.test(nextStep);
