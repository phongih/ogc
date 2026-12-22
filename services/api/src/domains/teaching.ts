/*
 * T-1 (owner 22/12, OGC-ADR-069): the teacher's home, in the style of the center dashboard
 * (ADR-068) — only what is the teacher's own: their classes (as class teacher), the sessions they
 * teach or cover today and in the next 7 days, attendance of their classes, the learners to watch
 * and what waits for their review. Read-only; no tuition or admissions.
 */
import { sql } from "kysely";
import type { TeachingOverview } from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import { learnerCourses } from "./classCourses.js";
import type { Api } from "../server.js";

const VN = 7 * 3_600_000;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const vnStart = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) - VN);
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const num = (v: unknown) => Number(v ?? 0);

export async function teachingOverview(tx: TenantTx, nowMs: number, teacherId: string, principalId: string): Promise<TeachingOverview> {
  const today = vnDay(nowMs);
  const from30 = vnStart(addDays(today, -29));
  const me = await tx.selectFrom("teacher").select("name").where("id", "=", teacherId).executeTakeFirst();
  const mine = sql`k.teacher_id = ${teacherId}`;

  const classes = await sql<{ id: string; name: string; center: string; learners: string; came: string; marks: string; course: string | null }>`
    select k.id, k.name, c.name as center,
           (select count(*) from roster r where r.class_id = k.id) as learners,
           (select count(*) filter (where a.mark <> 'absent') from attendance a join session s on s.id = a.session_id
             where s.class_id = k.id and s.at >= ${from30}) as came,
           (select count(*) from attendance a join session s on s.id = a.session_id
             where s.class_id = k.id and s.at >= ${from30}) as marks,
           (select coalesce(ac.draft->>'title', l.course_ref) from class_course_link l
              left join authored_course ac on ac.ref = l.course_ref
             where l.class_id = k.id and l.status = 'linked' limit 1) as course
      from class k join center c on c.id = k.center_id
     where ${mine} order by k.name`.execute(tx);

  const sessions = await sql<{
    id: string; at: Date; class_name: string; class_id: string; teacher: string | null; sub: string | null; room: string | null;
    kind: "regular" | "makeup"; state: "scheduled" | "cancelled"; roster: string; marked: string;
  }>`
    select s.id, s.at, k.name as class_name, k.id as class_id, coalesce(st.name, t.name) as teacher, s.substitute_id as sub,
           k.room, s.kind, s.state,
           case when s.kind = 'makeup' then (select count(*) from makeup_booking b where b.session_id = s.id)
                else (select count(*) from roster r where r.class_id = k.id) end as roster,
           (select count(*) from attendance a where a.session_id = s.id) as marked
      from session s join class k on k.id = s.class_id
      left join teacher t on t.id = k.teacher_id
      left join teacher st on st.id = s.substitute_id
     where (coalesce(s.held_by, k.teacher_id) = ${teacherId} or s.substitute_id = ${teacherId})
       and s.replaced_by is null and s.at >= ${vnStart(today)} and s.at < ${vnStart(addDays(today, 8))}
     order by s.at, k.name limit 60`.execute(tx);

  const marks = await sql<{ day: string; mark: "present" | "late" | "absent"; n: string }>`
    select to_char(s.at + interval '7 hours', 'YYYY-MM-DD') as day, a.mark, count(*) as n
      from attendance a join session s on s.id = a.session_id join class k on k.id = s.class_id
     where ${mine} and s.at >= ${from30} and s.at < ${vnStart(addDays(today, 1))}
     group by 1, 2`.execute(tx);
  const days = new Map<string, { day: string; present: number; late: number; absent: number }>();
  for (let i = 29; i >= 0; i--) {
    const d = addDays(today, -i);
    days.set(d, { day: d, present: 0, late: 0, absent: 0 });
  }
  for (const m of marks.rows) {
    const d = days.get(m.day);
    if (d) d[m.mark] += num(m.n);
  }

  // learners to watch: 2+ absences in 30 days, or a course given to them overdue and not finished
  const roster = await sql<{ learner_id: string; name: string; class_id: string; class_name: string; absences: string }>`
    select r.learner_id, l.display_name as name, k.id as class_id, k.name as class_name,
           (select count(*) from attendance a join session s on s.id = a.session_id
             where a.learner_id = r.learner_id and s.class_id = k.id and a.mark = 'absent' and s.at >= ${from30}) as absences
      from roster r join class k on k.id = r.class_id join learner l on l.id = r.learner_id
     where ${mine} order by l.display_name`.execute(tx);
  const due = await sql<{ learner_id: string; course_ref: string }>`
    select a.learner_id, a.course_ref from course_assignment a
     where a.revoked_at is null and a.due_on < ${today}::date
       and a.learner_id in (select r.learner_id from roster r join class k on k.id = r.class_id where ${mine})`.execute(tx);
  const overdue = new Map<string, number>();
  const progress = new Map<string, Awaited<ReturnType<typeof learnerCourses>>>();
  for (const a of due.rows) {
    if (!progress.has(a.learner_id)) progress.set(a.learner_id, await learnerCourses(tx, a.learner_id));
    const c = progress.get(a.learner_id)!.find((x) => x.ref === a.course_ref);
    if (c && c.pct >= 100) continue;
    overdue.set(a.learner_id, (overdue.get(a.learner_id) ?? 0) + 1);
  }
  const watch = roster.rows
    .map((r) => ({ learnerId: r.learner_id, name: r.name, className: r.class_name, classId: r.class_id, absences: num(r.absences), overdueCourses: overdue.get(r.learner_id) ?? 0 }))
    .filter((w) => w.absences >= 2 || w.overdueCourses > 0)
    .sort((a, z) => z.absences + z.overdueCourses * 2 - (a.absences + a.overdueCourses * 2))
    .slice(0, 10);

  const inMine = sql`(select r.learner_id from roster r join class k on k.id = r.class_id where ${mine})`;
  const reviews = await sql<{ speaking: string; missions: string; self_study: string }>`
    select (select count(*) from course_speaking_attempt x where x.status = 'pending' and x.learner_id in ${inMine}) as speaking,
           (select count(*) from course_mission_attempt x where x.status = 'pending' and x.learner_id in ${inMine}) as missions,
           (select count(*) from makeup_selfstudy m join session s on s.id = m.missed_session_id join class k on k.id = s.class_id
             where ${mine} and m.submitted_at is not null and m.confirmed_at is null) as self_study`.execute(tx);
  const letters = await tx
    .selectFrom("learner_letter")
    .select(sql<string>`count(*)`.as("n"))
    .where("from_pid", "=", principalId)
    .where("at", ">=", vnStart(addDays(today, -6)))
    .executeTakeFirst();

  const r0 = reviews.rows[0]!;
  return {
    now: new Date(nowMs).toISOString(),
    teacherName: me?.name ?? "",
    sessions: sessions.rows.map((s) => ({
      id: s.id,
      at: s.at.toISOString(),
      className: s.class_name,
      classId: s.class_id,
      teacher: s.teacher,
      substitute: s.sub === teacherId,
      room: s.room,
      kind: s.kind,
      cancelled: s.state === "cancelled",
      roster: num(s.roster),
      marked: num(s.marked),
    })),
    attendance: [...days.values()],
    classes: classes.rows.map((k) => ({
      id: k.id,
      name: k.name,
      center: k.center,
      learners: num(k.learners),
      attendancePct: num(k.marks) ? Math.round((num(k.came) / num(k.marks)) * 1000) / 10 : null,
      course: k.course,
    })),
    watch,
    reviews: { speaking: num(r0.speaking), missions: num(r0.missions), selfStudy: num(r0.self_study) },
    letters: { sentWeek: num(letters?.n) },
  };
}

export function registerTeaching(app: Api): void {
  app.secured("GET", "/v1/teaching/overview", async (caller, _req, reply) =>
    caller.tenant(async (tx) => {
      if (caller.ctx.role !== "teacher") return reply.code(403).send({ error: "not_a_teacher" });
      const t = await tx.selectFrom("teacher").select("id").where("principal_id", "=", caller.ctx.principalId).executeTakeFirst();
      if (!t) return reply.code(403).send({ error: "not_a_teacher" });
      return teachingOverview(tx, caller.now(), t.id, caller.ctx.principalId);
    }),
  );
}
