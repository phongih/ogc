/*
 * Attendance (teachers) on the Platform API — the rules of the demo's mock adapter
 * (apps/web/src/lib/adapters/mockAttendance.ts, owner decisions 21–22/11), on PostgreSQL:
 *  - the class's own teacher marks each learner present / late / absent, or — for one session —
 *    its substitute; a session that started before the class changed teacher stays with
 *    `held_by`. An access policy can narrow this (e.g. own classes only, not as a substitute);
 *  - only a started, not cancelled session can be marked; every learner every time; the latest
 *    save replaces the earlier one; the summary counts marked sessions only.
 * Which teacher a principal is comes from OGC's own records (teacher.principal_id) — data, not
 * authority: the grant's role and narrowing decide what they may do.
 * Make-up guests (owner decisions 21/11): a learner booked into a session to make up a missed unit
 * is on that session's sheet with "make-up for <class>"; a make-up session lists only its guests.
 * Marking a guest present / late closes their make-up item (see domains/makeup.ts).
 */
import { authorize } from "@ogc/contracts";
import type {
  AttendanceMark,
  AttendanceSummaryRow,
  ClassInfo,
  ClassSession,
  RecordAttendanceResult,
  SessionAttendance,
} from "@ogc/contracts";
import { AttendanceMark as Mark } from "@ogc/contracts";
import { z } from "zod";

// The contract's RecordAttendanceInput types ids as uuids, but OGC's synthetic ids are not
// ("…00000000L001"), and the demo never validated them. Ids here: 1–64 characters, as stored.
const MarksBody = z
  .object({
    marks: z
      .array(z.object({ learnerId: z.string().min(1).max(64), mark: Mark }).strict())
      .min(1)
      .max(500),
  })
  .strict();
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { guestsOf, loadLedger } from "./makeup.js";
import { coversClass } from "./academicScope.js";

type SessRow = {
  id: string;
  class_id: string;
  title: string;
  at: Date;
  state: "scheduled" | "cancelled";
  kind: "regular" | "makeup";
  substitute_id: string | null;
  held_by: string | null;
};

async function teacherIdOf(tx: TenantTx, caller: Caller): Promise<string | null> {
  if (caller.ctx.role !== "teacher") return null;
  const t = await tx
    .selectFrom("teacher")
    .select("id")
    .where("principal_id", "=", caller.ctx.principalId)
    .executeTakeFirst();
  return t?.id ?? null;
}

function status(s: SessRow, marked: boolean, now: number): ClassSession["status"] {
  if (s.state === "cancelled") return "cancelled";
  if (new Date(s.at).getTime() > now) return "upcoming";
  return marked ? "marked" : "to_mark";
}
const toSession = (s: SessRow, marked: boolean, now: number): ClassSession => ({
  id: s.id,
  classId: s.class_id,
  title: s.title,
  at: new Date(s.at).toISOString(),
  status: status(s, marked, now),
  kind: s.kind,
});

/** Who may mark: a teacher (by teacher id) or staff (the centers whose schedule they manage). */
export type Marker = { teacherId: string | null; staffCenters: Set<string> | null };
export async function markerOf(tx: TenantTx, caller: Caller): Promise<Marker> {
  if (caller.ctx.role === "staff") {
    const centers = await tx.selectFrom("center").select("id").execute();
    return {
      teacherId: null,
      staffCenters: new Set(
        centers
          .filter(
            (c) =>
              authorize(caller.ctx, "schedule:manage", { orgId: caller.ctx.orgId, centerId: c.id })
                .allow,
          )
          .map((c) => c.id),
      ),
    };
  }
  return { teacherId: await teacherIdOf(tx, caller), staffCenters: null };
}
/**
 * The class teacher (or the teacher it was held by), its substitute — policy applies — or, since
 * AT-1 (owner 23/12), staff of the class's center (reception marks when a teacher cannot).
 */
export function canMarkAs(
  caller: Caller,
  m: Marker,
  s: Pick<SessRow, "held_by" | "substitute_id">,
  cls: { teacher_id: string | null; center_id: string },
): boolean {
  if (m.staffCenters) return m.staffCenters.has(cls.center_id);
  if (!m.teacherId) return false;
  const owner = s.held_by ?? cls.teacher_id ?? null;
  const role =
    owner === m.teacherId ? "owner" : s.substitute_id === m.teacherId ? "substitute" : null;
  if (!role) return false;
  return authorize(caller.ctx, "attendance:mark", { orgId: caller.ctx.orgId, sessionRole: role })
    .allow;
}
async function mayMark(tx: TenantTx, caller: Caller, s: SessRow): Promise<boolean> {
  const cls = await tx
    .selectFrom("class")
    .select(["teacher_id", "center_id"])
    .where("id", "=", s.class_id)
    .executeTakeFirst();
  if (!cls) return false;
  // K12-R-2: or a coordinator of the class's programme (and the academic manager)
  return (
    canMarkAs(caller, await markerOf(tx, caller), s, cls) ||
    (await coversClass(tx, caller, s.class_id))
  );
}

/**
 * Who reads a class's sessions and attendance summary: its teacher; since owner 26/12 also its
 * K-12 co-teachers, staff of its center (students:view or schedule:manage), and a coordinator of
 * its programme (and the academic manager) — the people who reach it from Current students.
 */
export async function ownsClass(tx: TenantTx, caller: Caller, classId: string): Promise<boolean> {
  const c = await tx
    .selectFrom("class")
    .select(["teacher_id", "center_id"])
    .where("id", "=", classId)
    .executeTakeFirst();
  if (!c) return false;
  if (caller.ctx.role === "staff") {
    const at = { orgId: caller.ctx.orgId, centerId: c.center_id };
    if (
      authorize(caller.ctx, "students:view", at).allow ||
      authorize(caller.ctx, "schedule:manage", at).allow
    )
      return true;
  } else if (caller.ctx.role === "teacher") {
    const me = await teacherIdOf(tx, caller);
    if (me && c.teacher_id === me) return true;
    if (
      me &&
      (await tx
        .selectFrom("k12_class_teacher")
        .select("class_id")
        .where("class_id", "=", classId)
        .where("teacher_id", "=", me)
        .executeTakeFirst())
    )
      return true;
  } else return false;
  return coversClass(tx, caller, classId);
}

async function view(tx: TenantTx, s: SessRow, now: number): Promise<SessionAttendance> {
  const [cls, roster, marks, ledger] = await Promise.all([
    tx.selectFrom("class").select("name").where("id", "=", s.class_id).executeTakeFirstOrThrow(),
    s.kind === "makeup"
      ? Promise.resolve([])
      : tx
          .selectFrom("roster")
          .innerJoin("learner", "learner.id", "roster.learner_id")
          .select(["learner.id as id", "learner.display_name as name"])
          .where("roster.class_id", "=", s.class_id)
          .orderBy("learner.display_name")
          .execute(),
    tx
      .selectFrom("attendance")
      .select(["learner_id", "mark"])
      .where("session_id", "=", s.id)
      .execute(),
    loadLedger(tx),
  ]);
  const m = new Map(marks.map((x) => [x.learner_id, x.mark]));
  // EX-1: learners excused from this session (their parent asked, staff or the teacher accepted)
  const excused = new Set(
    (
      await tx
        .selectFrom("absence_excuse")
        .select("learner_id")
        .where("session_id", "=", s.id)
        .where("state", "=", "accepted")
        .execute()
    ).map((x) => x.learner_id),
  );
  const onRoster = new Set(roster.map((r) => r.id));
  const guests = guestsOf(ledger, s.id)
    .filter((g) => !onRoster.has(g.learnerId))
    .map((g) => ({
      id: g.learnerId,
      name: ledger.learners.get(g.learnerId)?.name ?? "Learner",
      makeupFor: ledger.classes.get(g.fromClassId)?.name ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    session: toSession(s, marks.length > 0, now),
    className: cls.name,
    rows: [
      ...roster.map((r) => ({ learnerId: r.id, displayName: r.name, makeupFor: null })),
      ...guests.map((g) => ({ learnerId: g.id, displayName: g.name, makeupFor: g.makeupFor })),
    ].map((r) => ({
      ...r,
      mark: m.get(r.learnerId) ?? null,
      ...(excused.has(r.learnerId) ? { excused: true } : {}),
    })),
  };
}

const sessionById = (tx: TenantTx, id: string) =>
  tx.selectFrom("session").selectAll().where("id", "=", id).executeTakeFirst() as Promise<
    SessRow | undefined
  >;

export function registerAttendance(app: Api): void {
  // The teacher's own classes (Teaching home).
  app.secured("GET", "/v1/me/classes", async (caller, _req, reply) => {
    const out = await caller.tenant(async (tx) => {
      const me = await teacherIdOf(tx, caller);
      if (!me) return null;
      const rows = await tx
        .selectFrom("class")
        .innerJoin("center", "center.id", "class.center_id")
        .select(["class.id as classId", "class.name as className", "center.name as centerName"])
        .where("class.teacher_id", "=", me)
        .orderBy("class.name")
        .execute();
      const counts = await tx.selectFrom("roster").select(["class_id"]).execute();
      return rows.map((r) => ({
        ...r,
        learnerCount: counts.filter((c) => c.class_id === r.classId).length,
      }));
    });
    return out ?? reply.code(403).send({ error: "not_a_teacher" });
  });

  app.secured("GET", "/v1/classes/:id/sessions", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const out = await caller.tenant(async (tx) => {
      if (!(await ownsClass(tx, caller, id))) return null;
      const now = caller.now();
      const sessions = (await tx
        .selectFrom("session")
        .selectAll()
        .where("class_id", "=", id)
        .orderBy("at", "desc")
        .execute()) as SessRow[];
      const marked = new Set(
        (await tx.selectFrom("attendance").select("session_id").distinct().execute()).map(
          (x) => x.session_id,
        ),
      );
      return sessions.map((s) => toSession(s, marked.has(s.id), now));
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.secured("GET", "/v1/sessions/:id/attendance", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const out = await caller.tenant(async (tx) => {
      const s = await sessionById(tx, id);
      if (!s || !(await mayMark(tx, caller, s))) return null;
      return view(tx, s, caller.now());
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.secured("PUT", "/v1/sessions/:id/attendance", async (caller, req) => {
    const id = (req.params as { id: string }).id;
    const parsed = MarksBody.safeParse(req.body);
    await caller.write<RecordAttendanceResult>(
      "PUT /v1/sessions/:id/attendance",
      { id, body: req.body ?? null },
      async (tx) => {
        const fail = (
          reason: Extract<RecordAttendanceResult, { ok: false }>["reason"],
          code: number,
        ) => ({
          status: code,
          body: { ok: false as const, reason },
          audit: {
            action: "attendance:mark",
            resource: { sessionId: id },
            outcome: "denied" as const,
            reason,
          },
        });
        const s = await sessionById(tx, id);
        if (!s || !(await mayMark(tx, caller, s))) return fail("not_found", 404);
        if (s.state === "cancelled") return fail("cancelled", 409);
        if (new Date(s.at).getTime() > caller.now()) return fail("not_started", 409);
        if (!parsed.success) return fail("incomplete", 422);
        const before = await view(tx, s, caller.now());
        const roster = new Set(before.rows.map((r) => r.learnerId));
        const next = new Map<string, AttendanceMark>();
        for (const m of parsed.data.marks) {
          if (!roster.has(m.learnerId)) return fail("not_on_roster", 422);
          next.set(m.learnerId, m.mark);
        }
        if (next.size !== roster.size) return fail("incomplete", 422);
        for (const [learnerId, mark] of next)
          await tx
            .insertInto("attendance")
            .values({
              org_id: caller.ctx.orgId,
              session_id: s.id,
              learner_id: learnerId,
              mark,
              marked_by: caller.ctx.principalId,
            })
            .onConflict((oc) =>
              oc.columns(["session_id", "learner_id"]).doUpdateSet({
                mark,
                marked_by: caller.ctx.principalId,
                marked_at: new Date(caller.now()),
              }),
            )
            .execute();
        const after = await view(tx, s, caller.now());
        return {
          status: 200,
          body: { ok: true as const, attendance: after } satisfies RecordAttendanceResult,
          audit: {
            action: "attendance:mark",
            resource: { sessionId: s.id, classId: s.class_id },
            outcome: "allowed" as const,
            before: before.rows,
            after: after.rows,
          },
        };
      },
    );
  });

  // Owner 26/12: the head of the class page, for whoever reads the class.
  app.secured("GET", "/v1/classes/:id/info", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const out = await caller.tenant(async (tx): Promise<ClassInfo | null> => {
      if (!(await ownsClass(tx, caller, id))) return null;
      const c = await tx
        .selectFrom("class")
        .innerJoin("center", "center.id", "class.center_id")
        .leftJoin("teacher", "teacher.id", "class.teacher_id")
        .select([
          "class.id as id",
          "class.name as name",
          "class.room as room",
          "center.name as centerName",
          "teacher.name as teacherName",
        ])
        .where("class.id", "=", id)
        .executeTakeFirstOrThrow();
      const [co, n, k] = await Promise.all([
        tx
          .selectFrom("k12_class_teacher")
          .innerJoin("teacher", "teacher.id", "k12_class_teacher.teacher_id")
          .select(["teacher.name as name", "k12_class_teacher.role as role"])
          .where("k12_class_teacher.class_id", "=", id)
          .orderBy("teacher.name")
          .execute(),
        tx
          .selectFrom("roster")
          .select((eb) => eb.fn.countAll<string>().as("n"))
          .where("class_id", "=", id)
          .executeTakeFirst(),
        tx
          .selectFrom("k12_class")
          .innerJoin("k12_year", "k12_year.id", "k12_class.year_id")
          .innerJoin("k12_programme", "k12_programme.id", "k12_year.programme_id")
          .innerJoin("k12_subject", "k12_subject.id", "k12_class.subject_id")
          .leftJoin("k12_grade", "k12_grade.id", "k12_class.grade_id")
          .select([
            "k12_programme.name as programme",
            "k12_subject.name as subject",
            "k12_grade.label as grade",
            "k12_year.label as year",
          ])
          .where("k12_class.class_id", "=", id)
          .executeTakeFirst(),
      ]);
      return {
        ...c,
        coTeachers: co,
        learners: Number(n?.n ?? 0),
        school: k ? { ...k, grade: k.grade ?? null } : null,
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.secured("GET", "/v1/classes/:id/attendance-summary", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const out = await caller.tenant(async (tx): Promise<AttendanceSummaryRow[] | null> => {
      if (!(await ownsClass(tx, caller, id))) return null;
      const roster = await tx
        .selectFrom("roster")
        .innerJoin("learner", "learner.id", "roster.learner_id")
        .select(["learner.id as id", "learner.display_name as name"])
        .where("roster.class_id", "=", id)
        .orderBy("learner.display_name")
        .execute();
      const marks = await tx
        .selectFrom("attendance")
        .innerJoin("session", "session.id", "attendance.session_id")
        .select(["attendance.learner_id as learnerId", "attendance.mark as mark"])
        .where("session.class_id", "=", id)
        .where("session.kind", "=", "regular")
        .orderBy("session.at")
        .execute();
      return roster.map((r) => {
        const h = marks.filter((m) => m.learnerId === r.id).map((m) => m.mark);
        const n = (k: AttendanceMark) => h.filter((x) => x === k).length;
        let streak = 0;
        for (let i = h.length - 1; i >= 0 && h[i] === "absent"; i--) streak++;
        return {
          learnerId: r.id,
          displayName: r.name,
          present: n("present"),
          late: n("late"),
          absent: n("absent"),
          marked: h.length,
          attendedPct: h.length ? Math.round(((n("present") + n("late")) / h.length) * 100) : null,
          absentStreak: streak,
        };
      });
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.secured("GET", "/v1/me/to-mark", async (caller) =>
    caller.tenant(async (tx) => {
      const now = caller.now();
      const sessions = (await tx
        .selectFrom("session")
        .selectAll()
        .where("state", "=", "scheduled")
        .where("at", "<=", new Date(now))
        .orderBy("at")
        .execute()) as SessRow[];
      const marked = new Set(
        (await tx.selectFrom("attendance").select("session_id").distinct().execute()).map(
          (x) => x.session_id,
        ),
      );
      const out: ClassSession[] = [];
      for (const s of sessions)
        if (!marked.has(s.id) && (await mayMark(tx, caller, s))) out.push(toSession(s, false, now));
      return out;
    }),
  );
}
