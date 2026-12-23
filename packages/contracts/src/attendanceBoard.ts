// AT-1 (owner 23/12): the Attendance section — today's sessions to mark, rates by class and learner,
// a learner's month, an export; learners and parents see their own. Days are Viet Nam days.
import type { AttendanceMark } from "./attendance.js";

export interface AttendanceCounts {
  present: number;
  late: number;
  absent: number;
  /** marks counted */
  marked: number;
  /** (present + late) / marked, rounded; null when nothing is marked */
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
  counts: { present: number; late: number; absent: number };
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
}

export interface AttendanceDay {
  sessionId: string;
  at: string;
  className: string;
  title: string;
  kind: "regular" | "makeup";
  mark: AttendanceMark | null;
  status: BoardSession["status"];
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
    recentAbsences: { sessionId: string; at: string; className: string; title: string }[];
  }[];
}
