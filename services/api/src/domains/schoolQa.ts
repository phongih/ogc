/*
 * QA-0 (owner 27/12): the compliance board of a K-12 school — the three measures the school's QA
 * follows today (as in EduOS), per class, with the evidence, to follow up; no teacher is scored.
 *
 *  - Attendance taken: on a day, every ended period of this year's subject classes (marked by the
 *    teacher in OGC) and every homeroom on a school day; and the classes missing attendance on
 *    several of the last school days.
 *  - Units planned: in a week, does each class have a unit running (from the course it follows:
 *    ManageBac's dated units, OGC units placed week after week from the year's start), and has
 *    that unit any content; is the next unit ready ahead of time.
 *  - Gradebooks (K12-3a): days since each class's last grade; stale from 14 days, "not started"
 *    with none yet; CAS, TOK, EE, Personal Project and classes without a teacher not measured.
 *
 * Who: the school's administrators and the academic manager (every programme), the QA role (every
 * programme, read only), a coordinator (their programmes). Thresholds: QA_THRESHOLDS (weekly set).
 */
import { sql } from "kysely";
import {
  levelOf,
  QA_EXCLUDED_SUBJECTS,
  QA_THRESHOLDS,
  type QaAttendance,
  type QaAttendanceItem,
  type QaCompliance,
  type QaLevel,
  type QaUnitItem,
  type QaUnitStatus,
  type QaGradebook,
  type QaGradebookItem,
  type QaGradebookStatus,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";
import { dayOf } from "./unitPlanner.js";

const VN = 7 * 3600_000;
const DAY = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const mondayOf = (d: string) => {
  const w = new Date(`${d}T00:00:00Z`).getUTCDay();
  return addDays(d, w === 0 ? -6 : 1 - w);
};
const weekday = (d: string) => {
  const w = new Date(`${d}T00:00:00Z`).getUTCDay();
  return w >= 1 && w <= 5;
};
/** homerooms are expected by mid-morning (the end of the first period, roughly) */
const HOMEROOM_DUE_HOUR = 10;

export interface ClassRow {
  class_id: string;
  name: string;
  teacher_id: string | null;
  duration_min: number;
  programme_id: string;
  programme: string;
  subject: string;
  starts_on: string;
}

export function registerSchoolQa(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  app.secured("GET", "/v1/school/qa/compliance", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_allowed" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const q = (req.query ?? {}) as { programme?: string; date?: string; week?: string };
    const now = caller.now();
    const today = vnDay(now);
    const askedDate = q.date && DATE.test(q.date) && q.date <= today ? q.date : null;
    const askedWeek = q.week && DATE.test(q.week) ? mondayOf(q.week) : null;
    const out = await caller.tenant(async (tx): Promise<QaCompliance | null> => {
      const sc = await academicScope(tx, caller);
      if (!sc.all && !sc.qa && !sc.programmes.size) return null;
      const programmes = (
        await sql<{ id: string; name: string; preset: string }>`
          select g.id, g.name, g.preset from k12_programme g
           where exists (select 1 from k12_year y where y.programme_id = g.id and y.is_current)
           order by g.sort, g.name`.execute(tx)
      ).rows.filter((p) => sc.all || sc.qa || sc.programmes.has(p.id));
      const pick = q.programme && programmes.some((p) => p.id === q.programme) ? q.programme : null;
      const inView = pick ? [pick] : programmes.map((p) => p.id);
      const classes = inView.length
        ? (
            await sql<ClassRow>`
              select k.class_id, c.name, c.teacher_id, c.duration_min, y.programme_id,
                     g.name as programme, s.name as subject,
                     to_char(y.starts_on, 'YYYY-MM-DD') as starts_on
                from k12_class k
                join class c on c.id = k.class_id
                join k12_year y on y.id = k.year_id and y.is_current
                join k12_programme g on g.id = y.programme_id
                join k12_subject s on s.id = k.subject_id
               where y.programme_id = any(${inView}::uuid[])
               order by g.sort, g.name, c.name`.execute(tx)
          ).rows
        : [];
      const teachersOf = await teacherNames(tx, classes);
      /*
       * QA-0b (owner screenshot 27/12, a Sunday in the winter break): with no day or week asked,
       * a day without lessons shows the last school day, and a week without lessons (a break) the
       * next school week — lessons are made from the timetable without holidays, so they tell.
       */
      const ids = classes.map((c) => c.class_id);
      const lessonDay = async (cmp: "<=" | ">=", from: string) =>
        ids.length
          ? ((
              await sql<{ d: string | null }>`
                select to_char(${sql.raw(cmp === "<=" ? "max" : "min")}((s.at at time zone 'Asia/Ho_Chi_Minh')::date), 'YYYY-MM-DD') as d
                  from session s
                 where s.class_id = any(${ids}::text[]) and s.kind = 'regular' and s.state = 'scheduled'
                   and (s.at at time zone 'Asia/Ho_Chi_Minh')::date ${sql.raw(cmp)} ${from}::date
                   and (s.at at time zone 'Asia/Ho_Chi_Minh')::date ${sql.raw(cmp === "<=" ? ">" : "<")} ${addDays(from, cmp === "<=" ? -60 : 60)}::date`.execute(
                tx,
              )
            ).rows[0]?.d ?? null)
          : null;
      let date = askedDate ?? today;
      let dateFrom: string | undefined;
      if (!askedDate) {
        const last = await lessonDay("<=", today);
        if (last && last < today) {
          dateFrom = today;
          date = last;
        }
      }
      let week = askedWeek ?? mondayOf(today);
      let weekFrom: string | undefined;
      if (!askedWeek) {
        const next = await lessonDay(">=", week);
        if (next && next > addDays(week, 6)) {
          weekFrom = week;
          week = mondayOf(next);
        }
      }
      const attendance = await attendanceOn(tx, date, today, now, classes, teachersOf, inView);
      const units = await unitsIn(tx, week, classes, teachersOf);
      return {
        thresholds: QA_THRESHOLDS,
        programmes,
        programme: pick,
        attendance: dateFrom ? { ...attendance, shiftedFrom: dateFrom } : attendance,
        units: weekFrom ? { ...units, shiftedFrom: weekFrom } : units,
        gradebook: await gradebookOf(tx, today, classes, teachersOf),
        generatedAt: new Date(now).toISOString(),
      };
    });
    return out ?? reply.code(403).send({ error: "not_allowed" });
  });
}

/** The teachers of each class: the main teacher first, then co-teachers. */
export async function teacherNames(tx: TenantTx, classes: ClassRow[]) {
  const ids = classes.map((c) => c.class_id);
  const m = new Map<string, string[]>();
  if (!ids.length) return m;
  const names = new Map(
    (await tx.selectFrom("teacher").select(["id", "name"]).execute()).map((t) => [t.id, t.name]),
  );
  for (const c of classes)
    m.set(c.class_id, c.teacher_id && names.has(c.teacher_id) ? [names.get(c.teacher_id)!] : []);
  const co = await tx
    .selectFrom("k12_class_teacher")
    .select(["class_id", "teacher_id"])
    .where("class_id", "in", ids)
    .where("role", "=", "co_teacher")
    .execute();
  for (const r of co) {
    const n = names.get(r.teacher_id);
    const l = m.get(r.class_id);
    if (n && l && !l.includes(n)) l.push(n);
  }
  return m;
}

// ── attendance taken ────────────────────────────────────────────────────────────────────────────
async function attendanceOn(
  tx: TenantTx,
  date: string,
  today: string,
  now: number,
  classes: ClassRow[],
  teachersOf: Map<string, string[]>,
  inView: string[],
): Promise<QaAttendance> {
  const byId = new Map(classes.map((c) => [c.class_id, c]));
  const ids = classes.map((c) => c.class_id);
  const items: QaAttendanceItem[] = [];
  const P = { total: 0, marked: 0, partial: 0, missing: 0, upcoming: 0 };
  const H = { total: 0, marked: 0, partial: 0, missing: 0 };
  if (ids.length) {
    const rows = (
      await sql<{
        id: string;
        class_id: string;
        at: Date;
        dur: number;
        marked: number;
        total: number;
      }>`
        select s.id, s.class_id, s.at, coalesce(s.duration_min, c.duration_min) as dur,
               (select count(*)::int from attendance a where a.session_id = s.id) as marked,
               (select count(*)::int from roster r where r.class_id = s.class_id) as total
          from session s join class c on c.id = s.class_id
         where s.class_id = any(${ids}::text[]) and s.kind = 'regular' and s.state = 'scheduled'
           and (s.at at time zone 'Asia/Ho_Chi_Minh')::date = ${date}::date
         order by s.at`.execute(tx)
    ).rows;
    for (const r of rows) {
      if (!r.total) continue; // nobody to mark
      const c = byId.get(r.class_id)!;
      const ended = new Date(r.at).getTime() + r.dur * 60_000 <= now;
      const status = !ended
        ? "upcoming"
        : r.marked >= r.total
          ? "marked"
          : r.marked > 0
            ? "partial"
            : "missing";
      P.total++;
      P[status]++;
      items.push({
        kind: "period",
        id: r.class_id,
        name: c.name,
        programme: c.programme,
        at: new Date(r.at).toISOString(),
        teachers: teachersOf.get(r.class_id) ?? [],
        status,
        marked: r.marked,
        total: r.total,
      });
    }
  }
  // homerooms, on a school day of their year
  let schoolDay = false;
  if (inView.length && weekday(date)) {
    const hs = (
      await sql<{
        id: string;
        name: string;
        programme: string;
        teacher: string | null;
        members: number;
        marked: number;
        off: boolean;
      }>`
        select h.id, h.name, g.name as programme, t.name as teacher,
               (select count(*)::int from k12_homeroom_member m where m.homeroom_id = h.id) as members,
               (select count(*)::int from k12_homeroom_attendance a
                 where a.homeroom_id = h.id and a.on_date = ${date}::date) as marked,
               (${date}::date < y.starts_on or ${date}::date > y.ends_on or exists (
                  select 1 from k12_holiday d where d.year_id = y.id
                   and ${date}::date between d.starts_on and d.ends_on)) as off
          from k12_homeroom h
          join k12_year y on y.id = h.year_id and y.is_current
          join k12_programme g on g.id = y.programme_id
          left join teacher t on t.id = h.teacher_id
         where y.programme_id = any(${inView}::uuid[])
         order by g.sort, h.name`.execute(tx)
    ).rows;
    const due = date < today || new Date(now + VN).getUTCHours() >= HOMEROOM_DUE_HOUR;
    for (const h of hs) {
      if (h.off || !h.members) continue;
      schoolDay = true;
      const status: QaAttendanceItem["status"] =
        h.marked >= h.members ? "marked" : h.marked > 0 ? "partial" : due ? "missing" : "upcoming";
      H.total++;
      if (status !== "upcoming") H[status]++;
      items.push({
        kind: "homeroom",
        id: h.id,
        name: h.name,
        programme: h.programme,
        at: null,
        teachers: h.teacher ? [h.teacher] : [],
        status,
        marked: h.marked,
        total: h.members,
      });
    }
  }
  const pDone = P.marked + P.partial + P.missing;
  const hDone = H.marked + H.partial + H.missing;
  // classes missing attendance on several of the last school days (up to the day in view)
  const window: string[] = [];
  const recurring: QaAttendance["recurring"] = [];
  if (ids.length) {
    const days = (
      await sql<{ d: string }>`
        select distinct to_char((s.at at time zone 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') as d
          from session s
         where s.class_id = any(${ids}::text[]) and s.kind = 'regular' and s.state = 'scheduled'
           and (s.at at time zone 'Asia/Ho_Chi_Minh')::date <= ${date}::date
           and s.at < ${new Date(now)}
         order by d desc limit ${QA_THRESHOLDS.recurringWindow}`.execute(tx)
    ).rows.map((r) => r.d);
    window.push(...days.reverse());
    if (days.length) {
      const miss = (
        await sql<{ class_id: string; n: number }>`
          select s.class_id,
                 count(distinct (s.at at time zone 'Asia/Ho_Chi_Minh')::date)::int as n
            from session s join class c on c.id = s.class_id
           where s.class_id = any(${ids}::text[]) and s.kind = 'regular' and s.state = 'scheduled'
             and to_char((s.at at time zone 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') = any(${days}::text[])
             and s.at + make_interval(mins => coalesce(s.duration_min, c.duration_min)) <= ${new Date(now)}
             and exists (select 1 from roster r where r.class_id = s.class_id)
             and not exists (select 1 from attendance a where a.session_id = s.id)
           group by s.class_id
          having count(distinct (s.at at time zone 'Asia/Ho_Chi_Minh')::date) >= ${QA_THRESHOLDS.recurringDays}
           order by 2 desc`.execute(tx)
      ).rows;
      for (const r of miss) {
        const c = byId.get(r.class_id)!;
        recurring.push({
          id: r.class_id,
          name: c.name,
          programme: c.programme,
          days: r.n,
          teachers: teachersOf.get(r.class_id) ?? [],
        });
      }
    }
  }
  return {
    date,
    noSchool: P.total === 0 && !schoolDay,
    periods: P,
    homerooms: H,
    periodsLevel: levelOf(pDone ? P.marked / pDone : null, QA_THRESHOLDS.periods),
    homeroomsLevel: levelOf(hDone ? H.marked / hDone : null, QA_THRESHOLDS.homerooms),
    items,
    recurring,
    window,
  };
}

// ── units planned ───────────────────────────────────────────────────────────────────────────────
interface UnitRow {
  id: string;
  course_ref: string;
  title: string;
  position: number;
  weeks: number | null;
  answers: unknown;
  extra: unknown;
  source: "ogc" | "managebac";
  starts_on: unknown;
}

/** has the unit any content: an answer of its planner, or (ManageBac) a description */
export const hasContent = (u: { answers: unknown; extra: unknown }) => {
  const a = (u.answers ?? {}) as Record<string, unknown>;
  const answered = Object.values(a).some((v) =>
    Array.isArray(v) ? v.length > 0 : typeof v === "string" ? v.trim().length > 0 : false,
  );
  const d = (u.extra as { description?: string } | null)?.description;
  return answered || (typeof d === "string" && d.trim().length > 0);
};

async function unitsIn(
  tx: TenantTx,
  week: string,
  classes: ClassRow[],
  teachersOf: Map<string, string[]>,
) {
  const weekEnd = addDays(week, 6);
  const ids = classes.map((c) => c.class_id);
  const follow = new Map(
    ids.length
      ? (
          await tx
            .selectFrom("k12_class_course")
            .select(["class_id", "course_ref"])
            .where("class_id", "in", ids)
            .execute()
        ).map((r) => [r.class_id, r.course_ref])
      : [],
  );
  const refs = [...new Set(follow.values())];
  const units = refs.length
    ? await tx
        .selectFrom("k12_unit")
        .select([
          "id",
          "course_ref",
          "title",
          "position",
          "weeks",
          "answers",
          "extra",
          "source",
          "starts_on",
        ])
        .where("course_ref", "in", refs)
        .where("archived_at", "is", null)
        .orderBy("position")
        .execute()
    : [];
  const links = units.length
    ? await tx
        .selectFrom("k12_unit_class")
        .select(["unit_id", "class_id"])
        .where(
          "unit_id",
          "in",
          units.map((u) => u.id),
        )
        .execute()
    : [];
  const linked = new Map<string, Set<string>>();
  for (const l of links)
    linked.set(l.unit_id, (linked.get(l.unit_id) ?? new Set()).add(l.class_id));
  const excluded = new Set(QA_EXCLUDED_SUBJECTS.map((x) => x.toLowerCase()));
  const counts: Record<QaUnitStatus, number> = {
    prepared: 0,
    partial: 0,
    not_started: 0,
    no_unit: 0,
    not_ready: 0,
    excluded: 0,
  };
  const items: QaUnitItem[] = [];
  for (const c of classes) {
    const teachers = teachersOf.get(c.class_id) ?? [];
    const ref = follow.get(c.class_id);
    // the units this class follows (a ManageBac unit: in the classes that use it)
    const mine = (units as UnitRow[]).filter(
      (u) =>
        u.course_ref === ref &&
        (u.source === "ogc" || !linked.has(u.id) || linked.get(u.id)!.has(c.class_id)),
    );
    // where each unit sits: its own start (ManageBac), else after the one before from the year's start
    let cursor = c.starts_on;
    const placed = mine.map((u) => {
      const own = dayOf(u.starts_on);
      const from = own ?? cursor;
      const len = Math.max(1, u.weeks ?? 1);
      const to = addDays(from, len * 7 - 1);
      if (!own || to > cursor) cursor = addDays(to, 1);
      return { u, from, to };
    });
    let status: QaUnitStatus;
    let unit: QaUnitItem["unit"] = null;
    let next: QaUnitItem["next"] = null;
    if (excluded.has(c.subject.toLowerCase())) status = "excluded";
    else if (!teachers.length) status = "not_ready";
    else if (!placed.length) status = "no_unit";
    else {
      const running = placed.filter((p) => p.from <= weekEnd && p.to >= week);
      const ready = running.find((p) => hasContent(p.u));
      const shown = ready ?? running[0];
      status = !running.length ? "not_started" : ready ? "prepared" : "partial";
      if (shown)
        unit = { title: shown.u.title, from: shown.from, to: shown.to, source: shown.u.source };
      const after = placed
        .filter((p) => p.from > weekEnd)
        .sort((a, b) => a.from.localeCompare(b.from))[0];
      if (after) {
        const ok = hasContent(after.u);
        const lead = (Date.parse(after.from) - Date.parse(week)) / DAY;
        const lvl: QaLevel =
          ok || lead > QA_THRESHOLDS.nextUnitLeadDays ? "green" : lead > 7 ? "amber" : "red";
        next = { title: after.u.title, from: after.from, ready: ok, level: lvl };
      }
    }
    counts[status]++;
    items.push({
      classId: c.class_id,
      name: c.name,
      programme: c.programme,
      subject: c.subject,
      teachers,
      status,
      unit,
      next,
    });
  }
  const measured = counts.prepared + counts.partial + counts.not_started + counts.no_unit;
  const ratio = measured ? counts.prepared / measured : null;
  return { week, counts, ratio, level: levelOf(ratio, QA_THRESHOLDS.units), items };
}

/** K12-3a: each class's days since its last grade (results read from ManageBac, or OGC's) */
async function gradebookOf(
  tx: TenantTx,
  today: string,
  classes: ClassRow[],
  teachersOf: Map<string, string[]>,
): Promise<QaGradebook | { available: false }> {
  const ids = classes.map((c) => c.class_id);
  const any = await tx.selectFrom("k12_result").select("id").limit(1).executeTakeFirst();
  if (!any) return { available: false };
  const rows = ids.length
    ? (
        await sql<{ class_id: string; last: string | null; n: number }>`
          select t.class_id,
                 to_char(max(r.graded_at) filter (where r.status = 'graded') at time zone 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') as last,
                 count(r.id)::int as n
            from k12_task t left join k12_result r on r.task_id = t.id
           where t.class_id = any(${ids}::text[])
           group by t.class_id`.execute(tx)
      ).rows
    : [];
  const of = new Map(rows.map((r) => [r.class_id, r]));
  const excluded = new Set(QA_EXCLUDED_SUBJECTS.map((x) => x.toLowerCase()));
  const counts: Record<QaGradebookStatus, number> = {
    current: 0,
    stale: 0,
    not_started: 0,
    not_ready: 0,
    excluded: 0,
  };
  const items: QaGradebookItem[] = [];
  for (const c of classes) {
    const teachers = teachersOf.get(c.class_id) ?? [];
    const r = of.get(c.class_id);
    const last = r?.last ?? null;
    const days = last ? Math.round((Date.parse(today) - Date.parse(last)) / DAY) : null;
    const status: QaGradebookStatus = excluded.has(c.subject.toLowerCase())
      ? "excluded"
      : !teachers.length
        ? "not_ready"
        : days === null
          ? "not_started"
          : days >= QA_THRESHOLDS.gradebookStaleDays
            ? "stale"
            : "current";
    counts[status]++;
    items.push({
      classId: c.class_id,
      name: c.name,
      programme: c.programme,
      subject: c.subject,
      teachers,
      status,
      lastGradedAt: last,
      days,
      results: r?.n ?? 0,
    });
  }
  const measured = counts.current + counts.stale + counts.not_started;
  const ratio = measured ? counts.current / measured : null;
  const rank: Record<QaGradebookStatus, number> = {
    not_started: 0,
    stale: 1,
    current: 2,
    not_ready: 3,
    excluded: 4,
  };
  items.sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      (b.days ?? 0) - (a.days ?? 0) ||
      a.name.localeCompare(b.name),
  );
  return {
    available: true,
    counts,
    ratio,
    level: levelOf(ratio, QA_THRESHOLDS.gradebook),
    items,
  };
}
