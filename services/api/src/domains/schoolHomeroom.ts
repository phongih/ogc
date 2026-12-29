/*
 * K12-2b (owner 24/12, OGC-ADR-089): daily attendance of homeroom classes.
 *  - The form teacher marks their homeroom once a day (present / late / absent / excused), up to
 *    7 days back; staff mark any homeroom, any day of the year up to today.
 *  - The same page shows each student's lessons that day by period (sessions generated from the
 *    timetable, K12-2a) with the subject teacher's mark, and an accepted excuse.
 *  - A month view: one mark per student and day, and the counts.
 *  - The family sees the marks (not the notes) on their attendance page (attendanceBoard.ts).
 * Only a school with the K-12 package; learners and parents never read these routes.
 */
import { sql } from "kysely";
import { z } from "zod";
import {
  HOMEROOM_MARKS,
  type EduPackage,
  type HomeroomDay,
  type HomeroomMark,
  type HomeroomMonth,
  type HomeroomRef,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";

const UUID = z.string().uuid();
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const VN = 7 * 3_600_000;
const DAY = 86_400_000;
const vnToday = (now: number) => new Date(now + VN).toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const TEACHER_DAYS_BACK = 7;

/** the homeroom's students who still have access (removed members left out) */
export const homeroomStudents = (tx: TenantTx, homeroomId: string) =>
  sql<{ learner_id: string; name: string }>`
    select m.learner_id, l.display_name as name
      from k12_homeroom_member m join learner l on l.id = m.learner_id
     where m.homeroom_id = ${homeroomId}
       and not exists (select 1 from member_removed r where r.principal_id = coalesce(l.principal_id, l.id))
     order by l.display_name`
    .execute(tx)
    .then((r) => r.rows);

export function registerSchoolHomeroom(
  app: Api,
  packagesOf: (orgId: string, requestId: string) => Promise<EduPackage[]>,
): void {
  const isK12 = async (c: Caller) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12");
  const myTeacher = async (tx: TenantTx, c: Caller) =>
    c.ctx.role === "teacher"
      ? ((
          await tx
            .selectFrom("teacher")
            .select("id")
            .where("principal_id", "=", c.ctx.principalId)
            .executeTakeFirst()
        )?.id ?? null)
      : null;

  /** the homerooms the caller may see: staff all of the current years, a teacher their own */
  const homeroomsFor = async (
    tx: TenantTx,
    c: Caller,
    me: string | null,
  ): Promise<HomeroomRef[]> => {
    // K12-R-2: a teacher who coordinates a programme also has its homerooms
    const coord = c.ctx.role === "teacher" ? [...(await academicScope(tx, c)).programmes] : [];
    const rows = (
      await sql<{
        id: string;
        name: string;
        year_id: string;
        year: string;
        programme: string;
        teacher: string | null;
        teacher_id: string | null;
        members: number;
      }>`
        select h.id, h.name, h.year_id, y.label as year, p.name as programme, t.name as teacher, h.teacher_id,
               (select count(*)::int from k12_homeroom_member m where m.homeroom_id = h.id) as members
          from k12_homeroom h join k12_year y on y.id = h.year_id join k12_programme p on p.id = y.programme_id
          left join teacher t on t.id = h.teacher_id
         where y.is_current ${
           c.ctx.role === "teacher"
             ? sql`and (h.teacher_id = ${me ?? "-"} or y.programme_id = any(${coord}::uuid[]))`
             : sql``
         }
         order by p.sort, p.name, h.name`.execute(tx)
    ).rows;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      yearId: r.year_id,
      year: r.year,
      programme: r.programme,
      teacher: r.teacher,
      members: r.members,
      mine: !!me && r.teacher_id === me,
    }));
  };
  const yearOf = (tx: TenantTx, homeroomId: string) =>
    sql<{ programme_id: string; starts_on: string; ends_on: string; year_id: string }>`
      select y.programme_id, y.starts_on::text, y.ends_on::text, y.id as year_id
        from k12_homeroom h join k12_year y on y.id = h.year_id where h.id = ${homeroomId}`
      .execute(tx)
      .then((r) => r.rows[0]);

  const gate = async (
    c: Caller,
    reply: { code: (n: number) => { send: (b: unknown) => unknown } },
  ) => {
    if (c.ctx.role !== "staff" && c.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(c))) return reply.code(404).send({ error: "no_k12_package" });
    return null;
  };

  app.secured("GET", "/v1/school/homeroom-attendance", async (caller, req, reply) => {
    const no = await gate(caller, reply);
    if (no) return no;
    const q = req.query as { homeroom?: string; date?: string };
    const today = vnToday(caller.now());
    const date = q.date && DATE.test(q.date) && q.date <= today ? q.date : today;
    return caller.tenant(async (tx): Promise<HomeroomDay> => {
      const me = await myTeacher(tx, caller);
      const homerooms = await homeroomsFor(tx, caller, me);
      const h =
        homerooms.find((x) => x.id === q.homeroom) ??
        homerooms.find((x) => x.mine) ??
        homerooms[0] ??
        null;
      if (!h)
        return {
          homerooms,
          homeroom: null,
          date,
          dayOff: null,
          periods: [],
          students: [],
          canMark: false,
        };
      const y = (await yearOf(tx, h.id))!;
      const [students, periods, holiday, marks] = await Promise.all([
        homeroomStudents(tx, h.id),
        sql<{ id: string; label: string; starts_at: string }>`
          select id, label, to_char(starts_at, 'HH24:MI') as starts_at from k12_period
           where programme_id = ${y.programme_id} and kind = 'lesson' order by starts_at`
          .execute(tx)
          .then((r) => r.rows),
        sql<{ label: string }>`
          select label from k12_holiday where year_id = ${y.year_id} and ${date}::date between starts_on and ends_on limit 1`
          .execute(tx)
          .then((r) => r.rows[0]?.label ?? null),
        tx
          .selectFrom("k12_homeroom_attendance")
          .select(["learner_id", "mark", "note"])
          .where("homeroom_id", "=", h.id)
          .where("on_date", "=", date)
          .execute(),
      ]);
      const ids = students.map((s) => s.learner_id);
      const from = new Date(Date.parse(`${date}T00:00:00Z`) - VN);
      const to = new Date(from.getTime() + DAY);
      const lessons = ids.length
        ? (
            await sql<{
              learner_id: string;
              period_id: string;
              class_name: string;
              mark: "present" | "late" | "absent" | null;
            }>`
              select r.learner_id, k.period_id, c.name as class_name, a.mark
                from k12_session k join session s on s.id = k.session_id
                join class c on c.id = s.class_id
                join roster r on r.class_id = s.class_id
                left join attendance a on a.session_id = s.id and a.learner_id = r.learner_id
               where k.on_date = ${date}::date and s.state = 'scheduled'
                 and r.learner_id in (${sql.join(ids)})`.execute(tx)
          ).rows
        : [];
      const excused = ids.length
        ? new Set(
            (
              await tx
                .selectFrom("absence_excuse as e")
                .innerJoin("session as s", "s.id", "e.session_id")
                .select("e.learner_id")
                .where("e.state", "=", "accepted")
                .where("e.learner_id", "in", ids)
                .where("s.at", ">=", from)
                .where("s.at", "<", to)
                .execute()
            ).map((x) => x.learner_id),
          )
        : new Set<string>();
      const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
      const canMark =
        date >= y.starts_on &&
        date <= y.ends_on &&
        (caller.ctx.role === "staff" ||
          !h.mine || // K12-R-2: a coordinator's homeroom (not their own): like staff
          date >= addDays(today, -TEACHER_DAYS_BACK));
      return {
        homerooms,
        homeroom: h,
        date,
        dayOff: holiday ?? (wd === 0 || wd === 6 ? "weekend" : null),
        periods: periods.map((p) => ({ id: p.id, label: p.label, startsAt: p.starts_at })),
        students: students.map((s) => {
          const m = marks.find((x) => x.learner_id === s.learner_id);
          return {
            learnerId: s.learner_id,
            name: s.name,
            mark: m?.mark ?? null,
            note: m?.note ?? null,
            excuse: excused.has(s.learner_id),
            periods: lessons
              .filter(
                (l) => l.learner_id === s.learner_id && periods.some((p) => p.id === l.period_id),
              )
              .map((l) => ({ periodId: l.period_id, className: l.class_name, mark: l.mark })),
          };
        }),
        canMark,
      };
    });
  });

  app.secured("GET", "/v1/school/homeroom-attendance/month", async (caller, req, reply) => {
    const no = await gate(caller, reply);
    if (no) return no;
    const q = req.query as { homeroom?: string; month?: string };
    const month =
      q.month && /^\d{4}-\d{2}$/.test(q.month) ? q.month : vnToday(caller.now()).slice(0, 7);
    const out = await caller.tenant(async (tx): Promise<HomeroomMonth | null> => {
      const me = await myTeacher(tx, caller);
      const h = (await homeroomsFor(tx, caller, me)).find((x) => x.id === q.homeroom);
      if (!h) return null;
      const students = await homeroomStudents(tx, h.id);
      const first = `${month}-01`;
      const next = new Date(Date.parse(`${first}T00:00:00Z`));
      next.setUTCMonth(next.getUTCMonth() + 1);
      const rows = await sql<{ learner_id: string; on_date: string; mark: HomeroomMark }>`
        select learner_id, on_date::text, mark from k12_homeroom_attendance
         where homeroom_id = ${h.id} and on_date >= ${first}::date and on_date < ${next.toISOString().slice(0, 10)}::date`
        .execute(tx)
        .then((r) => r.rows);
      const zero = () =>
        Object.fromEntries(HOMEROOM_MARKS.map((m) => [m, 0])) as Record<HomeroomMark, number>;
      return {
        homeroomId: h.id,
        month,
        days: [...new Set(rows.map((r) => r.on_date))].sort(),
        students: students.map((s) => {
          const mine = rows.filter((r) => r.learner_id === s.learner_id);
          const counts = zero();
          for (const r of mine) counts[r.mark]++;
          return {
            learnerId: s.learner_id,
            name: s.name,
            marks: Object.fromEntries(mine.map((r) => [r.on_date, r.mark])),
            counts,
          };
        }),
      };
    });
    if (!out) return reply.code(404).send({ error: "not_found" });
    return out;
  });

  app.secured("POST", "/v1/school/homeroom-attendance", async (caller, req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    await caller.write<object>("POST /v1/school/homeroom-attendance", body, async (tx) => {
      const refuse = (reason: string, status: number) => ({
        status,
        body: { ok: false as const, reason },
        audit: {
          action: "attendance:mark",
          resource: { step: "homeroom" },
          outcome: "denied" as const,
          reason,
        },
      });
      if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
        return refuse("not_staff", 403);
      if (!(await isK12(caller))) return refuse("no_k12_package", 404);
      const B = z
        .object({
          homeroom: UUID,
          date: z.string().regex(DATE),
          marks: z
            .array(
              z
                .object({
                  learner: z.string().min(1).max(64),
                  mark: z.enum(["present", "late", "absent", "excused"]),
                  note: z.string().trim().max(200).nullable().optional(),
                })
                .strict(),
            )
            .min(1)
            .max(80),
        })
        .strict()
        .safeParse(body);
      if (!B.success) return refuse("invalid", 422);
      const b = B.data;
      const me = await myTeacher(tx, caller);
      const h = (await homeroomsFor(tx, caller, me)).find((x) => x.id === b.homeroom);
      if (!h)
        return refuse(
          caller.ctx.role === "teacher" ? "not_form_teacher" : "not_found",
          caller.ctx.role === "teacher" ? 403 : 404,
        );
      const y = (await yearOf(tx, h.id))!;
      const today = vnToday(caller.now());
      if (b.date > today) return refuse("future", 422);
      if (b.date < y.starts_on || b.date > y.ends_on) return refuse("dates", 422);
      // a form teacher looks back a week; a coordinator of the programme, like staff, the whole year
      if (caller.ctx.role === "teacher" && h.mine && b.date < addDays(today, -TEACHER_DAYS_BACK))
        return refuse("too_late", 422);
      const members = new Set((await homeroomStudents(tx, h.id)).map((s) => s.learner_id));
      if (b.marks.some((m) => !members.has(m.learner))) return refuse("not_member", 422);
      const at = new Date(caller.now());
      await tx
        .insertInto("k12_homeroom_attendance")
        .values(
          b.marks.map((m) => ({
            org_id: caller.ctx.orgId,
            homeroom_id: h.id,
            on_date: b.date,
            learner_id: m.learner,
            mark: m.mark,
            note: m.note || null,
            marked_by: caller.ctx.principalId,
            marked_at: at,
          })),
        )
        .onConflict((oc) =>
          oc.columns(["org_id", "homeroom_id", "on_date", "learner_id"]).doUpdateSet((eb) => ({
            mark: eb.ref("excluded.mark"),
            note: eb.ref("excluded.note"),
            marked_by: eb.ref("excluded.marked_by"),
            marked_at: eb.ref("excluded.marked_at"),
            // SP-2a: a mark changed in OGC is OGC's from now on (ManageBac never overwrites it)
            source: "ogc" as const,
          })),
        )
        .execute();
      return {
        status: 200,
        body: { ok: true, marked: b.marks.length },
        audit: {
          action: "attendance:mark",
          resource: { step: "homeroom", homeroom: h.id, date: b.date },
          outcome: "allowed" as const,
          after: { marks: b.marks.length },
        },
      };
    });
  });
}
