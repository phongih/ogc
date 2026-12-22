/*
 * D-1 (owner 22/12, OGC-ADR-068): the center dashboard — staff only, for the whole organization or
 * one center (`?center=`). Read-only counts over what OGC already holds: today's sessions, the
 * attendance of the last 30 days, class fill, admissions, tuition, and learning follow-ups.
 * Days are Viet Nam days.
 */
import { sql } from "kysely";
import { authorize } from "@ogc/contracts";
import type { DashboardView } from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import { learnerCourses } from "./classCourses.js";
import type { Api } from "../server.js";

const VN = 7 * 3_600_000;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
/** UTC instant of 00:00 Viet Nam on `ymd` */
const vnStart = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) - VN);
const addDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** the first day of the month after `ymd`'s */
const nextMonth = (ymd: string) => {
  const [y, m] = ymd.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};
const num = (v: unknown) => Number(v ?? 0);

export async function dashboard(
  tx: TenantTx,
  nowMs: number,
  center: string | null,
  centers: { id: string; name: string }[],
  wholeOrg = true,
): Promise<DashboardView> {
  const today = vnDay(nowMs);
  const monthStart = vnStart(`${today.slice(0, 8)}01`);
  const dayStart = vnStart(today);
  const dayEnd = vnStart(addDays(today, 1));
  const from30 = vnStart(addDays(today, -29));
  const now = new Date(nowMs);
  // the classes in scope; everything else hangs off them (or off center_id)
  const inCenter = center ? sql`k.center_id = ${center}` : sql`true`;

  const classes = await sql<{
    id: string;
    name: string;
    center: string;
    learners: string;
    capacity: number | null;
  }>`
    select k.id, k.name, c.name as center,
           (select count(*) from roster r where r.class_id = k.id) as learners,
           (select max(m.capacity) from room m where m.center_id = k.center_id and m.name = k.room) as capacity
      from class k join center c on c.id = k.center_id
     where ${inCenter}
     order by k.name`.execute(tx);

  const counts = await sql<{ learners: string; teachers: string; sessions: string }>`
    select (select count(distinct r.learner_id) from roster r join class k on k.id = r.class_id where ${inCenter}) as learners,
           (select count(distinct k.teacher_id) from class k where ${inCenter} and k.teacher_id is not null) as teachers,
           (select count(*) from session s join class k on k.id = s.class_id
             where ${inCenter} and s.state = 'scheduled' and s.at >= ${monthStart} and s.at < ${vnStart(nextMonth(today))}) as sessions`.execute(
    tx,
  );

  const sessions = await sql<{
    id: string;
    at: Date;
    class_name: string;
    class_id: string;
    teacher: string | null;
    sub: string | null;
    room: string | null;
    kind: "regular" | "makeup";
    state: "scheduled" | "cancelled";
    roster: string;
    marked: string;
  }>`
    select s.id, s.at, k.name as class_name, k.id as class_id, coalesce(st.name, t.name) as teacher, s.substitute_id as sub,
           k.room, s.kind, s.state,
           case when s.kind = 'makeup' then (select count(*) from makeup_booking b where b.session_id = s.id)
                else (select count(*) from roster r where r.class_id = k.id) end as roster,
           (select count(*) from attendance a where a.session_id = s.id) as marked
      from session s join class k on k.id = s.class_id
      left join teacher t on t.id = k.teacher_id
      left join teacher st on st.id = s.substitute_id
     where ${inCenter} and s.at >= ${dayStart} and s.at < ${dayEnd} and s.replaced_by is null
     order by s.at, k.name`.execute(tx);

  const pending = await sql<{ n: string }>`
    select count(*) as n from attendance a
      join session s on s.id = a.session_id join class k on k.id = s.class_id
     where ${inCenter} and a.mark = 'absent' and s.at >= ${from30}
       and not exists (select 1 from makeup_booking b where b.missed_session_id = a.session_id and b.learner_id = a.learner_id)
       and not exists (select 1 from makeup_selfstudy m where m.missed_session_id = a.session_id and m.learner_id = a.learner_id)`.execute(
    tx,
  );

  const marks = await sql<{ day: string; mark: "present" | "late" | "absent"; n: string }>`
    select to_char(s.at + interval '7 hours', 'YYYY-MM-DD') as day, a.mark, count(*) as n
      from attendance a join session s on s.id = a.session_id join class k on k.id = s.class_id
     where ${inCenter} and s.at >= ${from30} and s.at < ${dayEnd}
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
  let tot = 0;
  let came = 0;
  for (const d of days.values()) {
    tot += d.present + d.late + d.absent;
    came += d.present + d.late;
  }
  const low = await sql<{ class_id: string; name: string; came: string; marks: string }>`
    select k.id as class_id, k.name, count(*) filter (where a.mark <> 'absent') as came, count(*) as marks
      from attendance a join session s on s.id = a.session_id join class k on k.id = s.class_id
     where ${inCenter} and s.at >= ${from30}
     group by k.id, k.name having count(*) >= 5
     order by count(*) filter (where a.mark <> 'absent')::float / count(*), k.name limit 5`.execute(
    tx,
  );

  const stages = await sql<{ stage: string; n: string }>`
    select stage, count(*) as n from lead l where ${center ? sql`l.center_id = ${center}` : sql`true`} group by stage`.execute(
    tx,
  );
  const leadMonth = await sql<{ fresh: string; enrolled: string }>`
    select (select count(*) from lead l where ${center ? sql`l.center_id = ${center}` : sql`true`} and l.created_at >= ${monthStart}) as fresh,
           (select count(distinct h.lead_id) from lead_history h join lead l on l.id = h.lead_id
             where ${center ? sql`l.center_id = ${center}` : sql`true`} and h.stage = 'enrolled' and h.at >= ${monthStart}) as enrolled`.execute(
    tx,
  );

  const inv = center ? sql`i.center_id = ${center}` : sql`true`;
  const money = await sql<{
    collected: string;
    outstanding: string;
    overdue: string;
    overdue_n: string;
    due_soon: string;
  }>`
    with owed as (
      select i.due_date, i.subtotal_vnd - i.credit_applied_vnd - coalesce((select sum(p.amount_vnd) from payment p where p.invoice_id = i.id), 0) as owed
        from invoice i where ${inv} and i.voided_at is null)
    select (select coalesce(sum(p.amount_vnd), 0) from payment p join invoice i on i.id = p.invoice_id where ${inv} and p.at >= ${monthStart}) as collected,
           coalesce(sum(owed) filter (where owed > 0), 0) as outstanding,
           coalesce(sum(owed) filter (where owed > 0 and due_date < ${today}::date), 0) as overdue,
           count(*) filter (where owed > 0 and due_date < ${today}::date) as overdue_n,
           coalesce(sum(owed) filter (where owed > 0 and due_date between ${today}::date and ${addDays(today, 7)}::date), 0) as due_soon
      from owed`.execute(tx);

  // learning: courses given with a due date and not finished
  const scopeLearners = center
    ? sql`a.learner_id in (select r.learner_id from roster r join class k on k.id = r.class_id where k.center_id = ${center})`
    : sql`true`;
  const assigned = await sql<{ learner_id: string; course_ref: string; due: string }>`
    select a.learner_id, a.course_ref, to_char(a.due_on, 'YYYY-MM-DD') as due from course_assignment a
     where a.revoked_at is null and a.due_on is not null and a.due_on <= ${addDays(today, 7)}::date and ${scopeLearners}
     limit 500`.execute(tx);
  const progress = new Map<string, Awaited<ReturnType<typeof learnerCourses>>>();
  let overdue = 0;
  let soon = 0;
  for (const a of assigned.rows) {
    if (!progress.has(a.learner_id))
      progress.set(a.learner_id, await learnerCourses(tx, a.learner_id));
    const c = progress.get(a.learner_id)!.find((x) => x.ref === a.course_ref);
    if (c && c.pct >= 100) continue;
    if (a.due < today) overdue++;
    else soon++;
  }
  const reviews = await tx
    .selectFrom("authored_course")
    .select(sql<string>`count(*)`.as("n"))
    .where("pending_at", "is not", null)
    .executeTakeFirst();
  const letterScope = center
    ? sql`t.learner_id in (select r.learner_id from roster r join class k on k.id = r.class_id where k.center_id = ${center})`
    : sql`true`;
  const letters = await sql<{ week: string; unread: string }>`
    select count(*) filter (where t.at >= ${vnStart(addDays(today, -6))}) as week,
           count(*) filter (where t.read_at is null and t.hidden_at is null) as unread
      from learner_letter t where ${letterScope}`.execute(tx);

  const c0 = counts.rows[0]!;
  const m0 = money.rows[0]!;
  return {
    centers,
    center,
    wholeOrg,
    now: now.toISOString(),
    kpis: {
      classes: classes.rows.length,
      learners: num(c0.learners),
      teachers: num(c0.teachers),
      sessionsMonth: num(c0.sessions),
      attendancePct: tot ? Math.round((came / tot) * 1000) / 10 : null,
    },
    today: {
      sessions: sessions.rows.map((s) => ({
        id: s.id,
        at: s.at.toISOString(),
        className: s.class_name,
        classId: s.class_id,
        teacher: s.teacher,
        substitute: !!s.sub,
        room: s.room,
        kind: s.kind,
        cancelled: s.state === "cancelled",
        roster: num(s.roster),
        marked: num(s.marked),
      })),
      makeupsPending: num(pending.rows[0]?.n),
      substitutes: sessions.rows.filter((s) => s.sub && s.state === "scheduled").length,
    },
    attendance: {
      days: [...days.values()],
      lowClasses: low.rows.map((r) => ({
        classId: r.class_id,
        name: r.name,
        pct: Math.round((num(r.came) / num(r.marks)) * 1000) / 10,
        marks: num(r.marks),
      })),
    },
    classes: classes.rows.map((k) => ({
      id: k.id,
      name: k.name,
      center: k.center,
      learners: num(k.learners),
      capacity: k.capacity,
    })),
    admissions: {
      stages: stages.rows.map((s) => ({ stage: s.stage, n: num(s.n) })),
      newMonth: num(leadMonth.rows[0]?.fresh),
      enrolledMonth: num(leadMonth.rows[0]?.enrolled),
    },
    tuition: {
      collectedMonth: num(m0.collected),
      outstanding: num(m0.outstanding),
      overdue: num(m0.overdue),
      overdueCount: num(m0.overdue_n),
      dueSoon: num(m0.due_soon),
    },
    learning: {
      assignedOverdue: overdue,
      assignedDueSoon: soon,
      reviewsPending: num(reviews?.n),
      lettersWeek: num(letters.rows[0]?.week),
      lettersUnread: num(letters.rows[0]?.unread),
    },
  };
}

export function registerDashboard(app: Api): void {
  app.secured("GET", "/v1/dashboard", async (caller, req, reply) =>
    caller.tenant(async (tx) => {
      if (caller.ctx.role !== "staff") return reply.code(403).send({ error: "not_staff" });
      const q = (req.query ?? {}) as { center?: string };
      let center = typeof q.center === "string" && q.center ? q.center : null;
      const all = await tx.selectFrom("center").select(["id", "name"]).orderBy("name").execute();
      // an access policy (or an active center) narrows the dashboard to the centers whose
      // schedule the caller manages; then it shows one of those centers, never the whole org
      const mine = all.filter(
        (c) =>
          authorize(caller.ctx, "schedule:manage", { orgId: caller.ctx.orgId, centerId: c.id })
            .allow,
      );
      if (!mine.length) return reply.code(403).send({ error: "no_center" });
      if (center && !all.some((c) => c.id === center))
        return reply.code(404).send({ error: "no_such_center" });
      if (center && !mine.some((c) => c.id === center))
        return reply.code(403).send({ error: "not_your_center" });
      if (!center && mine.length < all.length) center = mine[0]!.id;
      return dashboard(tx, caller.now(), center, mine, mine.length === all.length);
    }),
  );
}
