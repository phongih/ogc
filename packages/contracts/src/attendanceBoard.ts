// AT-1 (owner 23/12): the Attendance section — today's sessions to mark, rates by class and learner,
// a learner's month, an export; learners and parents see their own. Days are Viet Nam days.
import type { AttendanceMark } from "./attendance.js";

export interface AttendanceCounts {
  present: number;
  late: number;
  /** absent without an accepted excuse */
  absent: number;
  /** EX-1: absent with an accepted excuse — kept apart, it does not lower the rate */
  excused: number;
  /** marks counted */
  marked: number;
  /** (present + late) / (marked − excused), rounded; null when nothing counts */
  pct: number | null;
}

export interface BoardSession {
  id: string;
  classId: string;
  className: string;
  centerName: string;
  title: string;
  at: string;
  status: "upcoming" | "to_mark" | "marked" | "cancelled";
  kind: "regular" | "makeup";
  learners: number;
  counts: { present: number; late: number; absent: number; excused: number };
  /** EX-1: requests to be excused still waiting for a decision */
  excusesPending: number;
  /** may the caller mark it (class teacher, substitute, or staff of its center) */
  canMark: boolean;
}

export interface AttendanceOverview {
  /** staff see their centers; a teacher sees their own classes and the sessions they cover */
  scope: "center" | "teacher";
  centers: { id: string; name: string }[];
  center: string | null;
  from: string;
  to: string;
  today: BoardSession[];
  /** started in the last 30 days, not cancelled, not marked */
  unmarked: BoardSession[];
  classes: (AttendanceCounts & {
    classId: string;
    className: string;
    centerName: string;
    sessions: number;
  })[];
  /** lowest rate first */
  learners: (AttendanceCounts & {
    learnerId: string;
    name: string;
    classes: string[];
    absentStreak: number;
  })[];
  totals: AttendanceCounts & { sessionsMarked: number };
  /** EX-1: requests to be excused waiting for the caller's decision */
  excuses: AbsenceExcuse[];
}

export interface AttendanceDay {
  sessionId: string;
  at: string;
  className: string;
  title: string;
  kind: "regular" | "makeup";
  mark: AttendanceMark | null;
  status: BoardSession["status"];
  /** EX-1: the state of a request to be excused from it */
  excuse?: AbsenceExcuse["state"];
}

export interface AttendanceHistory {
  learner: { id: string; name: string };
  /** YYYY-MM */
  month: string;
  days: AttendanceDay[];
  counts: AttendanceCounts;
}

/** GET /v1/me/attendance — a learner's own record, or a parent's children, with recent absences. */
export interface MyAttendance {
  learners: {
    id: string;
    name: string;
    /** absences in the last 14 days, newest first — shown to the family in the app */
    recentAbsences: {
      sessionId: string;
      at: string;
      className: string;
      title: string;
      excused?: boolean;
    }[];
    /** EX-1: the learner's sessions of the next 14 days, to ask to be excused from */
    upcoming: { sessionId: string; at: string; className: string; title: string }[];
    /** K12-2b: the homeroom's daily marks of the last 30 days that were not "present" */
    homeroom?: { name: string; days: { date: string; mark: "late" | "absent" | "excused" }[] };
  }[];
  /** EX-1: the family's requests (last 60 days and ahead), newest first */
  excuses: AbsenceExcuse[];
}

/** EX-1 (owner 23/12, OGC-ADR-075): a request to be excused from one session. */
export interface AbsenceExcuse {
  id: string;
  sessionId: string;
  sessionAt: string;
  sessionTitle: string;
  className: string;
  learnerId: string;
  learnerName: string;
  reason: string;
  submittedBy: string;
  submittedRole: "guardian" | "learner";
  submittedAt: string;
  state: "pending" | "accepted" | "declined" | "withdrawn";
  decidedBy: string | null;
  decidedAt: string | null;
  decidedNote: string | null;
}
export type ExcuseResult =
  | { ok: true; excuse: AbsenceExcuse }
  | {
      ok: false;
      reason:
        | "not_found"
        | "not_allowed"
        | "started"
        | "not_regular"
        | "not_on_roster"
        | "already_requested"
        | "decided"
        | "invalid";
    };

/** MS-1 (owner 23/12): a learner's (or a parent's children's) week of sessions. */
export interface MyScheduleSession {
  sessionId: string;
  learnerId: string;
  at: string;
  endAt: string;
  className: string;
  title: string;
  teacherName: string | null;
  /** a substitute teaches it */
  substitute: boolean;
  room: string | null;
  centerName: string;
  centerAddress: string;
  /** "makeup": a make-up the learner is booked into (another class's session or a make-up session) */
  kind: "regular" | "makeup";
  makeupFor: string | null;
  status: "upcoming" | "past" | "cancelled";
  mark: "present" | "late" | "absent" | null;
  excuse: AbsenceExcuse["state"] | null;
}
export interface MySchedule {
  learners: { id: string; name: string }[];
  /** Monday of the week, YYYY-MM-DD (Viet Nam) */
  weekStart: string;
  sessions: MyScheduleSession[];
  /** the next session to come (any week), per learner */
  next: MyScheduleSession[];
}

/** GU-2 (owner 23/12): the children a parent switches between (a learner: themselves). */
export interface MyChild {
  id: string;
  name: string;
  classes: string[];
  centers: string[];
}
