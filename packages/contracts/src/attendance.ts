import { z } from "zod";
import type { IiosGrantedContext } from "./iiosContext.js";
import { Id } from "./common.js";

/*
 * P2 · Session attendance — ADDITIVE, SYNTHETIC, mock adapter only.
 *
 * Owner decisions (21/11):
 *  - the owning teacher marks each learner Present / Late / Absent per session;
 *  - only a session that has STARTED can be marked; a marked session can be corrected, and the
 *    latest save replaces the earlier one;
 *  - the class attendance summary is computed from marked sessions only (no estimates);
 *  - repeated absence feeds the "needs support" queue as its own, labelled source
 *    (`attendance`); it never changes a skill level.
 */

export const AttendanceMark = z.enum(["present", "late", "absent"]);
export type AttendanceMark = z.infer<typeof AttendanceMark>;

export const ClassSessionStatus = z.enum(["upcoming", "to_mark", "marked", "cancelled"]);
export type ClassSessionStatus = z.infer<typeof ClassSessionStatus>;

export const ClassSession = z.object({
  id: z.string().min(1),
  classId: Id,
  title: z.string().min(1),
  at: z.string(), // ISO instant
  status: ClassSessionStatus,
  kind: z.enum(["regular", "makeup"]).optional(), // P2: a make-up session (guests only)
});
export type ClassSession = z.infer<typeof ClassSession>;

export const SessionAttendanceRow = z.object({
  learnerId: Id,
  displayName: z.string().min(1),
  mark: AttendanceMark.nullable(), // null = not marked yet
  makeupFor: z.string().nullable().optional(), // P2: a guest making up a missed unit ("A2 Morning — Mon/Wed")
  excused: z.boolean().optional(), // EX-1: an accepted request to be excused from this session
});
export type SessionAttendanceRow = z.infer<typeof SessionAttendanceRow>;

export const SessionAttendance = z.object({
  session: ClassSession,
  className: z.string().min(1),
  rows: z.array(SessionAttendanceRow),
});
export type SessionAttendance = z.infer<typeof SessionAttendance>;

/** Owner 26/12: the head of a class's page — who teaches it, where it sits in a K-12 school. */
export const ClassInfo = z.object({
  id: Id,
  name: z.string().min(1),
  centerName: z.string(),
  room: z.string().nullable(),
  teacherName: z.string().nullable(),
  coTeachers: z.array(z.object({ name: z.string(), role: z.string() })),
  learners: z.number().int().nonnegative(),
  school: z
    .object({
      programme: z.string(),
      subject: z.string(),
      grade: z.string().nullable(),
      year: z.string(),
    })
    .nullable(),
});
export type ClassInfo = z.infer<typeof ClassInfo>;

/** K12-MB-4: a class's coursework (ManageBac tasks, read only). */
export interface ClassTask {
  id: string;
  title: string;
  kind: "formative" | "summative" | "other";
  category: string | null;
  dueAt: string | null;
  notes: string | null;
  /** CP-3: from ManageBac (its fields read only) or added in OGC */
  source?: "managebac" | "ogc";
  /** CP-3: the unit it belongs to, the criteria it assesses */
  unitId?: string | null;
  criteria?: string[];
  /** CP-3: OGC's suggestion for an unlinked task (the unit running at its due date; criteria named in its text) */
  suggestion?: { unitId: string | null; criteria: string[] } | null;
}
/** CP-3: a class's tasks, with the units of the plan it follows and its subject's criteria. */
export interface ClassTasksView {
  tasks: ClassTask[];
  units: { id: string; title: string; from: string; to: string }[];
  criteria: { id: string; code: string; name: string }[];
  /** the class's teachers, the coordinator, the subject's Subject Lead */
  canEdit: boolean;
}

/** K12 class page (owner 26/12): learners × the latest held sessions. */
export interface ClassAttendanceGrid {
  sessions: { id: string; at: string; status: "to_mark" | "marked" }[];
  rows: {
    learnerId: string;
    displayName: string;
    /** one per session: the mark, "excused" (accepted request, no mark), or null */
    marks: (AttendanceMark | "excused" | null)[];
  }[];
}

export const AttendanceSummaryRow = z.object({
  learnerId: Id,
  displayName: z.string().min(1),
  present: z.number().int().nonnegative(),
  late: z.number().int().nonnegative(),
  absent: z.number().int().nonnegative(),
  marked: z.number().int().nonnegative(), // sessions with a mark for this learner
  attendedPct: z.number().min(0).max(100).nullable(), // (present + late) / marked; null if none
  absentStreak: z.number().int().nonnegative(), // consecutive absences up to the latest marked session
});
export type AttendanceSummaryRow = z.infer<typeof AttendanceSummaryRow>;

export const RecordAttendanceInput = z.object({
  marks: z.array(z.object({ learnerId: Id, mark: AttendanceMark })).min(1),
});
export type RecordAttendanceInput = z.infer<typeof RecordAttendanceInput>;

export const RecordAttendanceResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), attendance: SessionAttendance }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(["not_found", "not_started", "incomplete", "not_on_roster", "cancelled"]),
  }),
]);
export type RecordAttendanceResult = z.infer<typeof RecordAttendanceResult>;

// Owning teacher + same tenant (or, for one session, its assigned substitute); everyone else gets
// null / not_found (fail-closed).
export interface AttendancePort {
  listClassSessions(viewer: IiosGrantedContext, classId: string): Promise<ClassSession[] | null>;
  getSessionAttendance(
    viewer: IiosGrantedContext,
    sessionId: string,
  ): Promise<SessionAttendance | null>;
  recordAttendance(
    viewer: IiosGrantedContext,
    sessionId: string,
    input: RecordAttendanceInput,
  ): Promise<RecordAttendanceResult>;
  getClassSummary(
    viewer: IiosGrantedContext,
    classId: string,
  ): Promise<AttendanceSummaryRow[] | null>;
  // Sessions that have started but are not marked yet: the viewer's own classes, plus sessions the
  // viewer substitutes for.
  listToMark(viewer: IiosGrantedContext): Promise<ClassSession[]>;
}
