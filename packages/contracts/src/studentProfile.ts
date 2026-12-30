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
    behaviour: { positive: number; concern: number };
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
