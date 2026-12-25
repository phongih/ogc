/*
 * AT-1 (owner 23/12, OGC-ADR-074): the Attendance section.
 *  - Staff see the centers whose schedule they manage; a teacher sees their own classes and the
 *    sessions they cover (held by them or as a substitute).
 *  - Overview: today's sessions, sessions started in the last 30 days and not yet marked, and the
 *    rates of a period by class and by learner (regular sessions only, as the class summary).
 *  - A learner's month: staff of one of their centers, the teacher of one of their classes, the
 *    learner, or a parent linked to them.
 *  - The family sees their own record and their absences of the last 14 days ("in the app").
 * Read-only; marking stays PUT /v1/sessions/:id/attendance. Days are Viet Nam days.
 */
import { sql } from "kysely";
import type {
  AttendanceCounts,
  AttendanceHistory,
  AttendanceMark,
  AttendanceOverview,
  BoardSession,
  MyAttendance,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { canMarkAs, markerOf, type Marker } from "./attendance.js";
import { guestsOf, loadLedger } from "./makeup.js";
import { excusesQuery, pendingFor, viewOf, type ExcuseRow } from "./excuses.js";
import { scopeClasses } from "./academicScope.js";

const VN = 7 * 3_600_000;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const vnStart = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) - VN);
const addDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const YM = /^\d{4}-\d{2}$/;

type Sess = {
  id: string;
  class_id: string;
  title: string;
  at: Date;
  state: "scheduled" | "cancelled";
  kind: "regular" | "makeup";
  substitute_id: string | null;
  held_by: string | null;
};
type Cls = {
  id: string;
  name: string;
  teacher_id: string | null;
  center_id: string;
  center: string;
};

/** EX-1: an absence with an accepted excuse counts as "excused" — apart, not in the rate. */
type Counted = AttendanceMark | "excused";
export function countsOf(marks: Counted[]): AttendanceCounts {
  const n = (k: Counted) => marks.filter((m) => m === k).length;
  const present = n("present");
  const late = n("late");
  const excused = n("excused");
  const base = marks.length - excused;
  return {
    present,
    late,
    absent: n("absent"),
    excused,
    marked: marks.length,
    pct: base ? Math.round(((present + late) / base) * 100) : null,
  };
}

/** The classes in the caller's view and whether a session is theirs to see; null: not for them. */
async function scopeOf(
  tx: TenantTx,
  caller: Caller,
  center: string | null,
): Promise<{
  m: Marker;
  classes: Cls[];
  centers: { id: string; name: string }[];
  sees: (s: Sess) => boolean;
} | null> {
  const m = await markerOf(tx, caller);
  const all = (await tx
    .selectFrom("class")
    .innerJoin("center", "center.id", "class.center_id")
    .select([
      "class.id as id",
      "class.name as name",
      "class.teacher_id as teacher_id",
      "class.center_id as center_id",
      "center.name as center",
    ])
    .orderBy("class.name")
    .execute()) as Cls[];
  if (m.staffCenters) {
    if (!m.staffCenters.size) return null;
    const centers = (
      await tx.selectFrom("center").select(["id", "name"]).orderBy("name").execute()
    ).filter((c) => m.staffCenters!.has(c.id));
    const classes = all.filter(
      (k) => m.staffCenters!.has(k.center_id) && (!center || k.center_id === center),
    );
    const ids = new Set(classes.map((k) => k.id));
    return { m, classes, centers, sees: (s) => ids.has(s.class_id) };
  }
  if (!m.teacherId) return null;
  const me = m.teacherId;
  // K12-R-2: a coordinator also sees the classes of their programme(s)
  const theirs = await scopeClasses(tx, caller);
  const classes = all.filter((k) => k.teacher_id === me || theirs.has(k.id));
  const ids = new Set(classes.map((k) => k.id));
  return {
    m,
    classes,
    centers: [],
    sees: (s) => ids.has(s.class_id) || s.held_by === me || s.substitute_id === me,
  };
}

export function registerAttendanceBoard(app: Api): void {
  app.secured("GET", "/v1/attendance/overview", async (caller, req, reply) => {
    const q = (req.query ?? {}) as { from?: string; to?: string; center?: string };
    const out = await caller.tenant(async (tx): Promise<AttendanceOverview | number> => {
      const now = caller.now();
      const today = vnDay(now);
      const to = q.to && YMD.test(q.to) ? q.to : today;
      const from = q.from && YMD.test(q.from) ? q.from : addDays(to, -29);
      if (from > to) return 400;
      const center = typeof q.center === "string" && q.center ? q.center : null;
      const sc = await scopeOf(tx, caller, center);
      if (!sc) return 403;
      if (center && sc.m.staffCenters && !sc.m.staffCenters.has(center)) return 403;
      const clsById = new Map(
        (
          (await tx
            .selectFrom("class")
            .innerJoin("center", "center.id", "class.center_id")
            .select([
              "class.id as id",
              "class.name as name",
              "class.teacher_id as teacher_id",
              "class.center_id as center_id",
              "center.name as center",
            ])
            .execute()) as Cls[]
        ).map((k) => [k.id, k]),
      );
      const lo =
        vnStart(addDays(today, -30)) < vnStart(from) ? vnStart(addDays(today, -30)) : vnStart(from);
      const hi =
        vnStart(addDays(today, 1)) > vnStart(addDays(to, 1))
          ? vnStart(addDays(today, 1))
          : vnStart(addDays(to, 1));
      const sessions = (
        (await tx
          .selectFrom("session")
          .select(["id", "class_id", "title", "at", "state", "kind", "substitute_id", "held_by"])
          .where("at", ">=", lo)
          .where("at", "<", hi)
          .orderBy("at")
          .execute()) as Sess[]
      ).filter((s) => sc.sees(s) && (!center || clsById.get(s.class_id)?.center_id === center));
      const ids = sessions.map((s) => s.id);
      const marks = ids.length
        ? await tx
            .selectFrom("attendance")
            .select(["session_id", "learner_id", "mark"])
            .where("session_id", "in", ids)
            .execute()
        : [];
      const accepted = new Set(
        (
          await tx
            .selectFrom("absence_excuse")
            .select(["session_id", "learner_id"])
            .where("state", "=", "accepted")
            .execute()
        ).map((x) => `${x.session_id}|${x.learner_id}`),
      );
      const counted = (x: { session_id: string; learner_id: string; mark: string }): Counted =>
        x.mark === "absent" && accepted.has(`${x.session_id}|${x.learner_id}`)
          ? "excused"
          : (x.mark as AttendanceMark);
      const pendingRows = ids.length
        ? await tx
            .selectFrom("absence_excuse")
            .select("session_id")
            .where("state", "=", "pending")
            .where("session_id", "in", ids)
            .execute()
        : [];
      const bySession = new Map<string, Counted[]>();
      for (const x of marks) {
        const a = bySession.get(x.session_id) ?? [];
        a.push(counted(x));
        bySession.set(x.session_id, a);
      }
      const roster = await tx.selectFrom("roster").select(["class_id", "learner_id"]).execute();
      const ledger = sessions.some((s) => s.kind === "makeup") ? await loadLedger(tx) : null;
      const board = (s: Sess): BoardSession => {
        const k = clsById.get(s.class_id)!;
        const ms = bySession.get(s.id) ?? [];
        const c = countsOf(ms);
        const started = new Date(s.at).getTime() <= now;
        return {
          id: s.id,
          classId: s.class_id,
          className: k.name,
          centerName: k.center,
          title: s.title,
          at: new Date(s.at).toISOString(),
          status:
            s.state === "cancelled"
              ? "cancelled"
              : !started
                ? "upcoming"
                : ms.length
                  ? "marked"
                  : "to_mark",
          kind: s.kind,
          learners:
            s.kind === "makeup"
              ? ledger
                ? guestsOf(ledger, s.id).length
                : 0
              : roster.filter((r) => r.class_id === s.class_id).length,
          counts: { present: c.present, late: c.late, absent: c.absent, excused: c.excused },
          excusesPending: pendingRows.filter((x) => x.session_id === s.id).length,
          canMark: canMarkAs(caller, sc.m, s, k),
        };
      };
      const dayStart = vnStart(today).getTime();
      const dayEnd = vnStart(addDays(today, 1)).getTime();
      const t = (s: Sess) => new Date(s.at).getTime();
      const todayList = sessions.filter((s) => t(s) >= dayStart && t(s) < dayEnd).map(board);
      const unmarked = sessions
        .filter(
          (s) =>
            t(s) < dayStart &&
            t(s) >= vnStart(addDays(today, -30)).getTime() &&
            s.state !== "cancelled" &&
            !bySession.has(s.id),
        )
        .map(board)
        .reverse();
      // rates: regular sessions of the period, in the classes of the view
      const inPeriod = sessions.filter(
        (s) =>
          s.kind === "regular" &&
          s.state !== "cancelled" &&
          t(s) >= vnStart(from).getTime() &&
          t(s) < vnStart(addDays(to, 1)).getTime() &&
          sc.classes.some((k) => k.id === s.class_id),
      );
      const periodIds = new Set(inPeriod.map((s) => s.id));
      const periodMarks = marks.filter((x) => periodIds.has(x.session_id));
      const sessionAt = new Map(inPeriod.map((s) => [s.id, t(s)]));
      const classes = sc.classes.map((k) => {
        const ss = inPeriod.filter((s) => s.class_id === k.id);
        const set = new Set(ss.map((s) => s.id));
        return {
          classId: k.id,
          className: k.name,
          centerName: k.center,
          sessions: ss.filter((s) => bySession.has(s.id)).length,
          ...countsOf(periodMarks.filter((x) => set.has(x.session_id)).map(counted)),
        };
      });
      const inView = new Set(sc.classes.map((k) => k.id));
      const learnerIds = [
        ...new Set(roster.filter((r) => inView.has(r.class_id)).map((r) => r.learner_id)),
      ];
      const names = learnerIds.length
        ? new Map(
            (
              await tx
                .selectFrom("learner")
                .select(["id", "display_name"])
                .where("id", "in", learnerIds)
                .execute()
            ).map((l) => [l.id, l.display_name]),
          )
        : new Map<string, string>();
      const learners = learnerIds
        .map((id) => {
          const mine = periodMarks
            .filter((x) => x.learner_id === id)
            .sort((a, b) => (sessionAt.get(a.session_id) ?? 0) - (sessionAt.get(b.session_id) ?? 0))
            .map(counted);
          let streak = 0;
          for (let i = mine.length - 1; i >= 0 && mine[i] !== "present" && mine[i] !== "late"; i--)
            if (mine[i] === "absent") streak++;
          return {
            learnerId: id,
            name: names.get(id) ?? "Learner",
            classes: roster
              .filter((r) => r.learner_id === id && inView.has(r.class_id))
              .map((r) => clsById.get(r.class_id)?.name ?? r.class_id),
            absentStreak: streak,
            ...countsOf(mine),
          };
        })
        .sort(
          (a, b) =>
            (a.pct ?? 101) - (b.pct ?? 101) || b.absent - a.absent || a.name.localeCompare(b.name),
        );
      return {
        scope: sc.m.staffCenters ? "center" : "teacher",
        centers: sc.centers,
        center,
        from,
        to,
        today: todayList,
        unmarked,
        classes,
        learners,
        totals: {
          ...countsOf(periodMarks.map(counted)),
          sessionsMarked: inPeriod.filter((s) => bySession.has(s.id)).length,
        },
        excuses: await pendingFor(tx, caller),
      };
    });
    if (typeof out === "number")
      return reply.code(out).send({ error: out === 400 ? "bad_range" : "not_allowed" });
    return out;
  });

  /** Who may read a learner's month (see the head of this file). */
  async function mayRead(tx: TenantTx, caller: Caller, learnerId: string): Promise<boolean> {
    const role = caller.ctx.role;
    if (role === "learner")
      return !!(await tx
        .selectFrom("learner")
        .select("id")
        .where("id", "=", learnerId)
        .where("principal_id", "=", caller.ctx.principalId)
        .executeTakeFirst());
    if (role === "guardian")
      return !!(await tx
        .selectFrom("guardian_link")
        .select("learner_id")
        .where("learner_id", "=", learnerId)
        .where("guardian_principal_id", "=", caller.ctx.principalId)
        .executeTakeFirst());
    const sc = await scopeOf(tx, caller, null);
    if (!sc) return false;
    const ids = new Set(sc.classes.map((k) => k.id));
    const rows = await tx
      .selectFrom("roster")
      .select("class_id")
      .where("learner_id", "=", learnerId)
      .execute();
    return rows.some((r) => ids.has(r.class_id));
  }

  app.secured("GET", "/v1/attendance/learners/:id", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const q = (req.query ?? {}) as { month?: string };
    const out = await caller.tenant(async (tx): Promise<AttendanceHistory | null> => {
      if (!/^[\w.:-]{1,64}$/.test(id) || !(await mayRead(tx, caller, id))) return null;
      const learner = await tx
        .selectFrom("learner")
        .select(["id", "display_name"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!learner) return null;
      const month = q.month && YM.test(q.month) ? q.month : vnDay(caller.now()).slice(0, 7);
      const [y, mo] = month.split("-").map(Number) as [number, number];
      const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
      const classIds = (
        await tx.selectFrom("roster").select("class_id").where("learner_id", "=", id).execute()
      ).map((r) => r.class_id);
      const marks = await tx
        .selectFrom("attendance")
        .select(["session_id", "mark"])
        .where("learner_id", "=", id)
        .execute();
      const marked = new Map(marks.map((m) => [m.session_id, m.mark as AttendanceMark]));
      const excuseOf = new Map(
        (
          await tx
            .selectFrom("absence_excuse")
            .select(["session_id", "state", "submitted_at"])
            .where("learner_id", "=", id)
            .orderBy("submitted_at")
            .execute()
        ).map((x) => [x.session_id, x.state as AttendanceHistory["days"][number]["excuse"]]),
      );
      const sessions = (await tx
        .selectFrom("session")
        .innerJoin("class", "class.id", "session.class_id")
        .select([
          "session.id as id",
          "session.title as title",
          "session.at as at",
          "session.state as state",
          "session.kind as kind",
          "session.class_id as class_id",
          "class.name as className",
        ])
        .where("session.at", ">=", vnStart(`${month}-01`))
        .where("session.at", "<", vnStart(`${next}-01`))
        .orderBy("session.at")
        .execute()) as (Sess & { className: string })[];
      const now = caller.now();
      const days = sessions
        .filter((s) => (s.kind === "regular" && classIds.includes(s.class_id)) || marked.has(s.id))
        .map((s) => {
          const mark = marked.get(s.id) ?? null;
          const started = new Date(s.at).getTime() <= now;
          return {
            sessionId: s.id,
            at: new Date(s.at).toISOString(),
            className: s.className,
            title: s.title,
            kind: s.kind,
            mark,
            excuse: excuseOf.get(s.id),
            status: (s.state === "cancelled"
              ? "cancelled"
              : !started
                ? "upcoming"
                : mark
                  ? "marked"
                  : "to_mark") as AttendanceHistory["days"][number]["status"],
          };
        });
      return {
        learner: { id: learner.id, name: learner.display_name },
        month,
        days,
        counts: countsOf(
          days
            .filter((d) => d.kind === "regular" && d.mark)
            .map((d) =>
              d.mark === "absent" && d.excuse === "accepted"
                ? "excused"
                : (d.mark as AttendanceMark),
            ),
        ),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.secured("GET", "/v1/me/attendance", async (caller, _req, reply) => {
    const role = caller.ctx.role;
    if (role !== "learner" && role !== "guardian")
      return reply.code(403).send({ error: "not_family" });
    return caller.tenant(async (tx): Promise<MyAttendance> => {
      const learners =
        role === "learner"
          ? await tx
              .selectFrom("learner")
              .select(["id", "display_name"])
              .where("principal_id", "=", caller.ctx.principalId)
              .execute()
          : await tx
              .selectFrom("guardian_link")
              .innerJoin("learner", "learner.id", "guardian_link.learner_id")
              .select(["learner.id as id", "learner.display_name as display_name"])
              .where("guardian_link.guardian_principal_id", "=", caller.ctx.principalId)
              .orderBy("learner.display_name")
              .execute();
      const since = new Date(caller.now() - 14 * 86_400_000);
      const out: MyAttendance["learners"] = [];
      for (const l of learners) {
        const absences = await tx
          .selectFrom("attendance")
          .innerJoin("session", "session.id", "attendance.session_id")
          .innerJoin("class", "class.id", "session.class_id")
          .select([
            "session.id as sessionId",
            "session.at as at",
            "session.title as title",
            "class.name as className",
          ])
          .where("attendance.learner_id", "=", l.id)
          .where("attendance.mark", "=", "absent")
          .where("session.at", ">=", since)
          .orderBy("session.at", "desc")
          .execute();
        const upcoming = await tx
          .selectFrom("session")
          .innerJoin("roster", "roster.class_id", "session.class_id")
          .innerJoin("class", "class.id", "session.class_id")
          .select([
            "session.id as sessionId",
            "session.at as at",
            "session.title as title",
            "class.name as className",
          ])
          .where("roster.learner_id", "=", l.id)
          .where("session.kind", "=", "regular")
          .where("session.state", "=", "scheduled")
          .where("session.at", ">", new Date(caller.now()))
          .where("session.at", "<", new Date(caller.now() + 14 * 86_400_000))
          .orderBy("session.at")
          .execute();
        const ok = new Set(
          (
            await tx
              .selectFrom("absence_excuse")
              .select("session_id")
              .where("learner_id", "=", l.id)
              .where("state", "=", "accepted")
              .execute()
          ).map((x) => x.session_id),
        );
        // K12-2b: the homeroom's daily marks (not the notes) of the last 30 days, if any
        const hr = await sql<{
          name: string;
          on_date: string | null;
          mark: "late" | "absent" | "excused" | null;
        }>`
          select h.name, a.on_date::text, a.mark
            from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
            join k12_year y on y.id = m.year_id and y.is_current
            left join k12_homeroom_attendance a on a.homeroom_id = h.id and a.learner_id = m.learner_id
                 and a.mark <> 'present' and a.on_date >= ${new Date(caller.now() - 30 * 86_400_000).toISOString().slice(0, 10)}::date
           where m.learner_id = ${l.id}
           order by a.on_date desc nulls last`.execute(tx);
        const homeroom = hr.rows[0]
          ? {
              name: hr.rows[0].name,
              days: hr.rows
                .filter((r) => r.on_date && r.mark && r.name === hr.rows[0]!.name)
                .map((r) => ({ date: r.on_date!, mark: r.mark! })),
            }
          : undefined;
        out.push({
          id: l.id,
          name: l.display_name,
          ...(homeroom ? { homeroom } : {}),
          recentAbsences: absences.map((a) => ({
            sessionId: a.sessionId,
            at: new Date(a.at).toISOString(),
            title: a.title,
            className: a.className,
            excused: ok.has(a.sessionId),
          })),
          upcoming: upcoming.map((u) => ({
            sessionId: u.sessionId,
            at: new Date(u.at).toISOString(),
            title: u.title,
            className: u.className,
          })),
        });
      }
      const ids = out.map((l) => l.id);
      const excuses = ids.length
        ? await viewOf(
            tx,
            (await excusesQuery(tx)
              .where("x.learner_id", "in", ids)
              .where("s.at", ">", new Date(caller.now() - 60 * 86_400_000))
              .orderBy("x.submitted_at", "desc")
              .execute()) as ExcuseRow[],
          )
        : [];
      return { learners: out, excuses };
    });
  });
}
