/*
 * SP-1 (owner 29/12): a learner's profile in a K-12 school.
 *  - Who: the school side — staff (narrowed staff need students:view), the academic roles of the
 *    learner's programme, the learner's teachers, homeroom teacher and advisers; the family side —
 *    the learner themself and their parents.
 *  - The family side sees no OGC notes or support needs, no photo, shared records only, published
 *    results only; phones are masked for everyone and revealed (audited) by the existing route.
 *  - OGC's own fields (another name, notes, support): staff, the academic roles, the homeroom
 *    teacher change them; every change audited. ManageBac's fields are never written here.
 */
import { sql } from "kysely";
import { z } from "zod";
import { behaviourGroup, isFollowUp } from "@ogc/contracts";
import type {
  AssignmentState,
  BehaviourGroup,
  StudentBehaviour,
  StudentAssignments,
  StudentAttendance,
  StudentProfile,
} from "@ogc/contracts";
import { rulesOf, warningsOf } from "./attendanceIntel.js";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";
import { schoolLearners, whoAmI } from "./contactBook.js";
import { maskPhone } from "./schoolMbPhotos.js";

const dateOnly = (d: Date | string | null) =>
  d === null
    ? null
    : typeof d === "string"
      ? d.slice(0, 10)
      : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** the caller's side for a learner, and whether they may edit OGC's fields */
export async function profileSide(
  tx: TenantTx,
  c: Caller,
  learnerId: string,
): Promise<{ side: "school" | "family"; canEdit: boolean } | null> {
  const role = c.ctx.role;
  if (role === "learner") {
    const own = await tx
      .selectFrom("learner")
      .select("id")
      .where("id", "=", learnerId)
      .where("principal_id", "=", c.ctx.principalId)
      .executeTakeFirst();
    return own ? { side: "family", canEdit: false } : null;
  }
  if (role === "guardian") {
    const g = await tx
      .selectFrom("guardian_link")
      .select("learner_id")
      .where("guardian_principal_id", "=", c.ctx.principalId)
      .where("learner_id", "=", learnerId)
      .executeTakeFirst();
    return g ? { side: "family", canEdit: false } : null;
  }
  const exists = await tx
    .selectFrom("learner")
    .select("id")
    .where("id", "=", learnerId)
    .executeTakeFirst();
  if (!exists) return null;
  if (role === "staff") return { side: "school", canEdit: true };
  if (role !== "teacher") return null;
  const me = await whoAmI(tx, c);
  if (!me) return null;
  const reach = await schoolLearners(tx, c, me);
  if (reach !== null && !reach.has(learnerId)) return null;
  const sc = await academicScope(tx, c);
  const programmes = (
    await sql<{ programme_id: string }>`
      select y.programme_id from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
       where e.learner_id = ${learnerId}`.execute(tx)
  ).rows.map((r) => r.programme_id);
  const homeroom = me.teacherId
    ? !!(
        await sql<{ id: string }>`
          select h.id from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
            join k12_year y on y.id = m.year_id and y.is_current
           where m.learner_id = ${learnerId} and h.teacher_id = ${me.teacherId}`.execute(tx)
      ).rows.length
    : false;
  return {
    side: "school",
    canEdit: sc.all || sc.manager || programmes.some((p) => sc.programmes.has(p)) || homeroom,
  };
}

// ── SP-4a: the learner's behaviour notes, ManageBac's and OGC's ─────────────────────────────────
type Note = StudentBehaviour["notes"][number];
const GROUPS: BehaviourGroup[] = ["attendance", "learning", "conduct", "recognition", "records"];
const KIND_LABEL: Record<string, string> = {
  positive: "Positive note",
  concern: "Concern",
  profile: "Learner profile",
};
/** a DATE column as YYYY-MM-DD, whether the driver gives a string or a local-midnight Date */
const ymd = (d: unknown): string => {
  if (typeof d === "string") return d.slice(0, 10);
  const x = d as Date;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};
/** The start of the learner's school year: the earliest current year they are enrolled in. */
async function yearStart(tx: TenantTx, id: string, now: number): Promise<string> {
  const r = (
    await sql<{ d: string | null }>`
      select to_char(min(y.starts_on), 'YYYY-MM-DD') as d
        from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
       where e.learner_id = ${id}`.execute(tx)
  ).rows[0]?.d;
  if (r) return r;
  const d = new Date(now + 7 * 3600_000);
  const y = d.getUTCMonth() >= 7 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${y}-08-01`;
}
async function behaviourNotes(
  tx: TenantTx,
  id: string,
  viewer: "school" | "guardian" | "learner",
  since: string | null,
): Promise<Note[]> {
  const mb = await tx
    .selectFrom("k12_mb_behaviour")
    .select([
      "ext_id",
      "type_label",
      "incident_at",
      "details",
      "next_step",
      "next_step_on",
      "to_parents",
      "to_student",
    ])
    .where("learner_id", "=", id)
    .$if(viewer === "guardian", (q) => q.where("to_parents", "=", true))
    .$if(viewer === "learner", (q) => q.where("to_student", "=", true))
    .$if(since !== null, (q) => q.where("incident_at", ">=", new Date(`${since}T00:00:00+07:00`)))
    .execute();
  // OGC's own notes (K12-4b): the school sees them all, a parent the shared ones; a learner none
  const own =
    viewer === "learner"
      ? []
      : await tx
          .selectFrom("k12_behaviour")
          .select([
            "id",
            "kind",
            "category",
            "on_date",
            "body",
            "follow_up",
            "state",
            "shared",
            "author_name",
            "created_at",
          ])
          .where("learner_id", "=", id)
          .where("hidden_at", "is", null)
          .$if(viewer === "guardian", (q) => q.where("shared", "=", true))
          .$if(since !== null, (q) => q.where("on_date", ">=", since!))
          .execute();
  const notes: Note[] = [
    ...mb.map((r): Note => ({
      id: `mb:${r.ext_id}`,
      source: "managebac",
      type: r.type_label,
      group: behaviourGroup(r.type_label),
      at: new Date(r.incident_at).toISOString(),
      details: r.details,
      nextStep: r.next_step,
      nextStepOn: r.next_step_on ? ymd(r.next_step_on) : null,
      followUp: isFollowUp(r.next_step),
      toParents: r.to_parents,
      toStudent: r.to_student,
      author: null,
      state: null,
    })),
    ...own.map((r): Note => {
      const day = ymd(r.on_date);
      // a concern goes by its category (Punctuality → attendance, Homework → learning…), else
      // conduct; positive notes and learner-profile notes are recognition
      const g = behaviourGroup(r.category);
      const group: BehaviourGroup =
        r.kind !== "concern"
          ? "recognition"
          : g === "recognition" || g === "records"
            ? "conduct"
            : g;
      return {
        id: `ogc:${r.id}`,
        source: "ogc",
        type: r.category || KIND_LABEL[r.kind] || "Note",
        group,
        at: `${day}T${new Date(r.created_at).toISOString().slice(11)}`,
        details: r.body,
        nextStep: viewer === "school" ? r.follow_up : null,
        nextStepOn: null,
        followUp: r.kind === "concern" && r.state === "open",
        toParents: r.shared,
        toStudent: false,
        author: r.author_name,
        state: r.kind === "concern" ? (r.state as "open" | "resolved") : null,
      };
    }),
  ];
  return notes.sort((a, b) => b.at.localeCompare(a.at));
}
const zero = (): Record<BehaviourGroup, number> =>
  Object.fromEntries(GROUPS.map((g) => [g, 0])) as Record<BehaviourGroup, number>;

export function registerStudentProfile(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  app.secured("GET", "/v1/student-profile/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller)) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id))
      return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<StudentProfile | null> => {
      const who = await profileSide(tx, caller, id);
      if (!who) return null;
      const school = who.side === "school";
      const l = await tx
        .selectFrom("learner as l")
        .leftJoin("k12_student as s", "s.learner_id", "l.id")
        .leftJoin("k12_student_profile as p", "p.learner_id", "l.id")
        .select([
          "l.id",
          "l.display_name",
          "s.student_no",
          "s.birthday",
          "s.gender",
          "s.status",
          "s.joined_on",
          "s.mb_photo",
          "s.photo_off",
          "p.nickname",
          "p.notes",
          "p.support",
          "p.updated_by_name",
          "p.updated_at",
        ])
        .where("l.id", "=", id)
        .executeTakeFirstOrThrow();
      const enrolments = (
        await sql<{ programme: string; grade: string | null; year: string; current: boolean }>`
          select g.name as programme, gr.label as grade, y.label as year, y.is_current as current
            from k12_enrolment e join k12_year y on y.id = e.year_id
            join k12_programme g on g.id = y.programme_id
            left join k12_grade gr on gr.id = e.grade_id
           where e.learner_id = ${id}
           order by y.is_current desc, y.starts_on desc, g.sort, g.name`.execute(tx)
      ).rows;
      const homeroom = (
        await sql<{ name: string; teacher: string | null }>`
          select h.name, t.name as teacher
            from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
            join k12_year y on y.id = m.year_id and y.is_current
            left join teacher t on t.id = h.teacher_id
           where m.learner_id = ${id}
           order by y.starts_on desc limit 1`.execute(tx)
      ).rows[0];
      const advisers = (
        await sql<{ role: "homeroom" | "cas" | "pp" | "advisor"; teacher: string }>`
          select a.role, t.name as teacher
            from k12_advisor a join k12_year y on y.id = a.year_id and y.is_current
            join teacher t on t.id = a.teacher_id
           where a.learner_id = ${id}
           order by a.role`.execute(tx)
      ).rows;
      // KPIs: the current years' dates
      const span = (
        await sql<{ from: string | null; to: string | null }>`
          select to_char(min(y.starts_on), 'YYYY-MM-DD') as "from", to_char(max(y.ends_on), 'YYYY-MM-DD') as "to"
            from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
           where e.learner_id = ${id}`.execute(tx)
      ).rows[0];
      const from = span?.from ?? "1900-01-01";
      const to = span?.to ?? "2999-12-31";
      const att = (
        await sql<{ mark: string; n: number }>`
          select mark, count(distinct on_date)::int as n from k12_homeroom_attendance
           where learner_id = ${id} and on_date between ${from}::date and ${to}::date
           group by mark`.execute(tx)
      ).rows;
      const n = (m: string) => att.find((a) => a.mark === m)?.n ?? 0;
      const recorded = att.reduce((s, a) => s + a.n, 0);
      const tasks = (
        await sql<{ due: number; graded: number }>`
          select count(distinct t.id)::int as due,
                 count(distinct t.id) filter (where r.status = 'graded'
                   and (${school} or t.published_at is not null))::int as graded
            from roster ro join k12_class k on k.class_id = ro.class_id
            join k12_year y on y.id = k.year_id and y.is_current
            join k12_task t on t.class_id = ro.class_id
            left join k12_result r on r.task_id = t.id and r.learner_id = ro.learner_id
           where ro.learner_id = ${id} and t.due_at is not null and t.due_at <= now()
             and (${school} or t.source = 'managebac' or t.published_at is not null)`.execute(tx)
      ).rows[0] ?? { due: 0, graded: 0 };
      const since = new Date(caller.now() - 30 * 86_400_000).toISOString().slice(0, 10);
      const beh = (
        await sql<{ kind: string; n: number }>`
          select kind, count(*)::int as n from k12_behaviour
           where learner_id = ${id} and hidden_at is null and on_date >= ${since}::date
             and (${school} or shared)
           group by kind`.execute(tx)
      ).rows;
      // SP-4a: the year's notes, ManageBac's and OGC's, as the Behaviour tab counts them
      const yearNotes = await behaviourNotes(
        tx,
        id,
        school ? "school" : caller.ctx.role === "learner" ? "learner" : "guardian",
        await yearStart(tx, id, caller.now()),
      );
      const ach =
        (
          await sql<{ n: number }>`
          select (select count(*) from k12_award where learner_id = ${id} and state = 'approved')::int
               + (select count(*) from k12_achievement where learner_id = ${id} and hidden_at is null
                    and (${school} or shared))::int as n`.execute(tx)
        ).rows[0]?.n ?? 0;
      // parents: names; phones masked; reveal for staff and the homeroom teacher
      const me = await whoAmI(tx, caller);
      const hrTeacher = me?.teacherId
        ? !!(
            await sql<{ id: string }>`
              select h.id from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
                join k12_year y on y.id = m.year_id and y.is_current
               where m.learner_id = ${id} and h.teacher_id = ${me.teacherId}`.execute(tx)
          ).rows.length
        : false;
      const guardians = (
        await sql<{ id: string; name: string | null; phone: string | null }>`
          select g.guardian_principal_id as id, g.guardian_name as name, p.phone
            from guardian_link g left join k12_guardian_phone p on p.guardian = g.guardian_principal_id
           where g.learner_id = ${id}
           order by g.guardian_name`.execute(tx)
      ).rows.map((g) => {
        const own = caller.ctx.principalId === g.id;
        return {
          id: g.id,
          name: g.name,
          phoneMasked: g.phone ? maskPhone(g.phone) : null,
          canReveal: !!g.phone && (caller.ctx.role === "staff" || hrTeacher || own),
        };
      });
      const classes = (
        await sql<{
          class_id: string;
          name: string;
          subject: string | null;
          programme: string | null;
          grade: string | null;
          teachers: string[] | null;
        }>`
          select c.id as class_id, c.name, s.name as subject, g.name as programme, gr.label as grade,
                 array_remove(array[t.name] || array(
                   select tt.name from k12_class_teacher x join teacher tt on tt.id = x.teacher_id
                    where x.class_id = c.id and x.role = 'co_teacher' order by tt.name), null) as teachers
            from roster r join class c on c.id = r.class_id
            left join k12_class k on k.class_id = c.id
            left join k12_year y on y.id = k.year_id
            left join k12_programme g on g.id = y.programme_id
            left join k12_subject s on s.id = k.subject_id
            left join k12_grade gr on gr.id = k.grade_id
            left join teacher t on t.id = c.teacher_id
           where r.learner_id = ${id} and (k.class_id is null or y.is_current)
           order by g.sort nulls last, s.name nulls last, c.name`.execute(tx)
      ).rows;
      return {
        side: who.side,
        learner: {
          id: l.id,
          name: l.display_name,
          nickname: l.nickname ?? null,
          studentNo: l.student_no ?? null,
          birthday: dateOnly(l.birthday ?? null),
          gender: l.gender ?? null,
          status: l.status ?? null,
          joinedOn: dateOnly(l.joined_on ?? null),
          photo: caller.ctx.role === "staff" && !!l.mb_photo && !l.photo_off,
        },
        enrolments,
        homeroom: homeroom ?? null,
        advisers,
        kpis: {
          attendance: {
            rate: recorded ? Math.round(((n("present") + n("late")) / recorded) * 1000) / 10 : null,
            recorded,
            absent: n("absent"),
            excused: n("excused"),
            late: n("late"),
          },
          tasks,
          behaviour: {
            positive: beh.filter((b) => b.kind !== "concern").reduce((s, b) => s + b.n, 0),
            concern: beh.find((b) => b.kind === "concern")?.n ?? 0,
            year: yearNotes.length,
            last30: yearNotes.filter(
              (n) => n.at >= new Date(caller.now() - 30 * 86_400_000).toISOString(),
            ).length,
          },
          achievements: ach,
        },
        guardians,
        classes: classes.map((c) => ({
          classId: c.class_id,
          name: c.name,
          subject: c.subject,
          programme: c.programme,
          grade: c.grade,
          teachers: c.teachers ?? [],
        })),
        ogc: school
          ? {
              notes: l.notes ?? null,
              support: l.support ?? null,
              updatedBy: l.updated_by_name ?? null,
              updatedAt: l.updated_at ? new Date(l.updated_at).toISOString() : null,
            }
          : null,
        canEdit: who.canEdit,
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // ── SP-4a: the learner's behaviour ───────────────────────────────────────────────────────────
  app.secured("GET", "/v1/student-profile/:id/behaviour", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    const range = (req.query as { range?: string }).range === "all" ? "all" : "year";
    if (!(await isK12(caller)) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id))
      return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<StudentBehaviour | null> => {
      const who = await profileSide(tx, caller, id);
      if (!who) return null;
      const viewer =
        who.side === "school" ? "school" : caller.ctx.role === "learner" ? "learner" : "guardian";
      const since = range === "year" ? await yearStart(tx, id, caller.now()) : null;
      const notes = await behaviourNotes(tx, id, viewer, since);
      const groups = zero();
      const months = new Map<string, Record<BehaviourGroup, number>>();
      const types = new Map<string, { label: string; group: BehaviourGroup; n: number }>();
      const cut30 = new Date(caller.now() - 30 * 86_400_000).toISOString();
      for (const n of notes) {
        groups[n.group]++;
        const m = new Date(Date.parse(n.at) + 7 * 3600_000).toISOString().slice(0, 7);
        const mm = months.get(m) ?? zero();
        mm[n.group]++;
        months.set(m, mm);
        const t = types.get(n.type) ?? { label: n.type, group: n.group, n: 0 };
        t.n++;
        types.set(n.type, t);
      }
      return {
        range,
        since,
        groups,
        total: notes.length,
        last30: notes.filter((n) => n.at >= cut30).length,
        followUps: notes.filter((n) => n.followUp).length,
        months: [...months.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, g]) => ({ month, groups: g })),
        types: [...types.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)),
        notes,
        canAdd: who.side === "school",
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // ── SP-3: the learner's assignments this school year ──────────────────────────────────────
  app.secured("GET", "/v1/student-profile/:id/assignments", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller)) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id))
      return reply.code(404).send({ error: "not_found" });
    const now = caller.now();
    const today = new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
    const week = new Date(now + 7 * 3600_000 + 7 * 86_400_000).toISOString().slice(0, 10);
    const out = await caller.tenant(async (tx): Promise<StudentAssignments | null> => {
      const who = await profileSide(tx, caller, id);
      if (!who) return null;
      const school = who.side === "school";
      const rows = (
        await sql<{
          id: string;
          class_id: string;
          subject: string;
          class_name: string;
          preset: string;
          title: string;
          kind: "formative" | "summative" | "other";
          due: string | null;
          dropbox: boolean;
          source: "managebac" | "ogc";
          published: boolean;
          status: string | null;
          levels: { code: string; score: number }[] | null;
          mark: string | null;
          points: string | null;
          max_points: string | null;
        }>`
          select t.id, t.class_id, coalesce(s.name, c.name) as subject, c.name as class_name, g.preset,
                 t.title, t.kind,
                 to_char(t.due_at at time zone 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') as due,
                 t.dropbox, t.source, t.published_at is not null as published,
                 r.status, r.levels, r.mark, r.points::text, coalesce(r.max_points, t.max_points)::text as max_points
            from roster ro join k12_class k on k.class_id = ro.class_id
            join k12_year y on y.id = k.year_id and y.is_current
            join k12_programme g on g.id = y.programme_id
            join class c on c.id = k.class_id
            left join k12_subject s on s.id = k.subject_id
            join k12_task t on t.class_id = k.class_id
            left join k12_result r on r.task_id = t.id and r.learner_id = ro.learner_id
           where ro.learner_id = ${id}
             and (${school} or t.source = 'managebac' or t.published_at is not null)
           order by t.due_at desc nulls last, t.title`.execute(tx)
      ).rows;
      const myp = (p: string) => p === "ib_myp";
      const tasks = rows.map((r) => {
        // the family sees an OGC mark once it is published (K12-3b); ManageBac's own marks stay in
        // ManageBac for the family, as on the overview: only the task's state shows here
        const show = school || (r.source === "ogc" && r.published);
        const status = r.status;
        const graded = status === "graded" || status === "complete";
        const state: AssignmentState =
          status === "na" || status === "exempt"
            ? "exempt"
            : graded
              ? "graded"
              : status === "submitted"
                ? "handed_in"
                : r.due && r.due < today
                  ? r.dropbox
                    ? "past_due"
                    : "no_handin"
                  : "to_do";
        const levels =
          show && Array.isArray(r.levels)
            ? r.levels.filter((l) => typeof l?.score === "number")
            : [];
        return {
          id: r.id,
          classId: r.class_id,
          subject: r.subject,
          className: r.class_name,
          preset: r.preset,
          title: r.title,
          kind: r.kind,
          dueAt: r.due,
          state,
          levels,
          mark: show ? r.mark : null,
          points: show && r.points !== null ? Number(r.points) : null,
          maxPoints: r.max_points !== null ? Number(r.max_points) : null,
        };
      });
      const mean = (a: number[]) =>
        a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null;
      const gradeOf = (m: string | null) => (m && /^[1-7]$/.test(m.trim()) ? Number(m) : null);
      const averageOf = (list: typeof tasks) => {
        const g = list.filter((t) => t.state === "graded");
        const lv = g.filter((t) => myp(t.preset)).flatMap((t) => t.levels.map((l) => l.score));
        if (lv.length) return { value: mean(lv)!, scale: "level" as const };
        const gr = g.flatMap((t) => (gradeOf(t.mark) === null ? [] : [gradeOf(t.mark)!]));
        return gr.length ? { value: mean(gr)!, scale: "grade" as const } : null;
      };
      const n = (list: typeof tasks, s: AssignmentState) =>
        list.filter((t) => t.state === s).length;
      const ids = [...new Set(tasks.map((t) => t.classId))];
      const classes = ids
        .map((cid) => {
          const list = tasks.filter((t) => t.classId === cid);
          const codes = [
            ...new Set(
              list.flatMap((t) =>
                t.state === "graded" && myp(t.preset) ? t.levels.map((l) => l.code) : [],
              ),
            ),
          ].sort();
          return {
            classId: cid,
            subject: list[0]!.subject,
            name: list[0]!.className,
            tasks: list.length,
            graded: n(list, "graded"),
            handedIn: n(list, "handed_in"),
            pastDue: n(list, "past_due"),
            noHandin: n(list, "no_handin"),
            toDo: n(list, "to_do"),
            criteria: codes.map((code) => ({
              code,
              mean: mean(
                list
                  .filter((t) => t.state === "graded")
                  .flatMap((t) => t.levels.filter((l) => l.code === code).map((l) => l.score)),
              )!,
            })),
            average: averageOf(list),
          };
        })
        .sort((a, b) => a.subject.localeCompare(b.subject));
      return {
        today,
        tiles: {
          toDo: n(tasks, "to_do"),
          dueThisWeek: tasks.filter((t) => t.state === "to_do" && t.dueAt && t.dueAt <= week)
            .length,
          handedIn: n(tasks, "handed_in"),
          graded: n(tasks, "graded"),
          average: averageOf(tasks),
          pastDue: n(tasks, "past_due"),
          noHandin: n(tasks, "no_handin"),
        },
        classes,
        tasks: tasks.map(({ preset: _p, className: _c, ...t }) => t),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // ── SP-2b: the learner's attendance this school year ──────────────────────────────────────
  app.secured("GET", "/v1/student-profile/:id/attendance", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller)) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id))
      return reply.code(404).send({ error: "not_found" });
    const today = new Date(caller.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const out = await caller.tenant(async (tx): Promise<StudentAttendance | null> => {
      const who = await profileSide(tx, caller, id);
      if (!who) return null;
      const school = who.side === "school";
      const yr = (
        await sql<{ id: string; from: string }>`
          select y.id, to_char(y.starts_on, 'YYYY-MM-DD') as "from"
            from k12_homeroom_member m join k12_year y on y.id = m.year_id and y.is_current
           where m.learner_id = ${id}
           order by y.starts_on limit 1`.execute(tx)
      ).rows[0];
      const span = (
        await sql<{ from: string | null }>`
          select to_char(min(y.starts_on), 'YYYY-MM-DD') as "from"
            from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
           where e.learner_id = ${id}`.execute(tx)
      ).rows[0];
      const from = yr?.from ?? span?.from ?? null;
      const lo = from ?? "1900-01-01";
      const hr = (
        await sql<{
          d: string;
          mark: "present" | "late" | "absent" | "excused";
          note: string | null;
        }>`
          select to_char(on_date, 'YYYY-MM-DD') as d, mark, note from k12_homeroom_attendance
           where learner_id = ${id} and on_date between ${lo}::date and ${today}::date
           order by on_date`.execute(tx)
      ).rows;
      const per = (
        await sql<{
          d: string;
          class_id: string;
          label: string;
          period: number;
          subject: string;
          mark: "present" | "late" | "absent" | "excused";
        }>`
          select to_char(a.on_date, 'YYYY-MM-DD') as d, a.class_id, a.label, a.period,
                 coalesce(s.name, c.name) as subject, a.mark
            from k12_mb_class_attendance a join class c on c.id = a.class_id
            join k12_class k on k.class_id = a.class_id
            join k12_year y on y.id = k.year_id and y.is_current
            left join k12_subject s on s.id = k.subject_id
           where a.learner_id = ${id} and a.on_date <= ${today}::date
           order by a.on_date, a.period`.execute(tx)
      ).rows;
      const n = (m: string) => hr.filter((r) => r.mark === m).length;
      const days = {
        recorded: hr.length,
        present: n("present"),
        late: n("late"),
        unexcused: n("absent"),
        excused: n("excused"),
        rate: hr.length ? Math.round(((n("present") + n("late")) / hr.length) * 1000) / 10 : null,
      };
      const months = new Map<string, StudentAttendance["months"][number]>();
      for (const r of hr) {
        const k = r.d.slice(0, 7);
        const t =
          months.get(k) ??
          months
            .set(k, { month: k, recorded: 0, present: 0, late: 0, unexcused: 0, excused: 0 })
            .get(k)!;
        t.recorded++;
        if (r.mark === "present") t.present++;
        else if (r.mark === "late") t.late++;
        else if (r.mark === "absent") t.unexcused++;
        else t.excused++;
      }
      const byClass = new Map<string, StudentAttendance["byClass"][number]>();
      for (const p of per) {
        const b =
          byClass.get(p.class_id) ??
          byClass
            .set(p.class_id, {
              classId: p.class_id,
              subject: p.subject,
              recorded: 0,
              absent: 0,
              excused: 0,
              late: 0,
            })
            .get(p.class_id)!;
        b.recorded++;
        if (p.mark === "absent") b.absent++;
        else if (p.mark === "excused") b.excused++;
        else if (p.mark === "late") b.late++;
      }
      const dates = new Set([
        ...hr.filter((r) => r.mark !== "present").map((r) => r.d),
        ...per.filter((p) => p.mark !== "present").map((p) => p.d),
      ]);
      const history = [...dates]
        .sort()
        .reverse()
        .map((d) => {
          const h = hr.find((r) => r.d === d);
          return {
            date: d,
            homeroom: h ? { mark: h.mark, note: school ? h.note : null } : null,
            periods: per
              .filter((p) => p.d === d && p.mark !== "present")
              .map((p) => ({
                label: p.label,
                subject: p.subject,
                mark: p.mark as "late" | "absent" | "excused",
              })),
          };
        });
      let followUp: StudentAttendance["followUp"] = null;
      if (school) {
        const { rules } = await rulesOf(tx);
        const term = yr
          ? (
              await sql<{ from: string }>`
                select to_char(starts_on, 'YYYY-MM-DD') as "from" from k12_term
                 where year_id = ${yr.id} and ${today}::date between starts_on and ends_on
                 order by ends_on - starts_on desc limit 1`.execute(tx)
            ).rows[0]?.from
          : undefined;
        const wFrom =
          rules.tardyWindow === "ytd"
            ? lo
            : rules.tardyWindow === "30d"
              ? new Date(Date.parse(today) - 29 * 86_400_000).toISOString().slice(0, 10)
              : (term ?? lo);
        const lateWindow = hr.filter((r) => r.mark === "late" && r.d >= wFrom).length;
        const w = warningsOf(
          {
            recorded: days.recorded,
            rate: days.rate,
            unexcused: days.unexcused,
            excused: days.excused,
            lateWindow,
          },
          rules,
        );
        followUp = { ...w, lateWindow };
      }
      return {
        from,
        to: today,
        days,
        periods: {
          recorded: per.length,
          late: per.filter((p) => p.mark === "late").length,
          absent: per.filter((p) => p.mark === "absent").length,
          excused: per.filter((p) => p.mark === "excused").length,
        },
        months: [...months.values()],
        byClass: [...byClass.values()].sort(
          (a, b) =>
            b.absent + b.excused - (a.absent + a.excused) || a.subject.localeCompare(b.subject),
        ),
        history,
        followUp,
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  const Body = z
    .object({
      nickname: z.string().trim().max(60),
      notes: z.string().trim().max(4000),
      support: z.string().trim().max(4000),
    })
    .strict();
  app.secured("POST", "/v1/student-profile/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = Body.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>(`POST /v1/student-profile/${id}`, B.data, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "student-profile", learner: id },
        outcome,
        ...extra,
      });
      const who = await profileSide(tx, caller, id);
      if (!who || !who.canEdit)
        return {
          status: 403,
          body: { ok: false, reason: "not_allowed" },
          audit: audit("denied", { reason: "not_allowed" }),
        };
      const me = await whoAmI(tx, caller);
      const before = await tx
        .selectFrom("k12_student_profile")
        .select(["nickname", "notes", "support"])
        .where("learner_id", "=", id)
        .executeTakeFirst();
      const v = {
        nickname: B.data.nickname || null,
        notes: B.data.notes || null,
        support: B.data.support || null,
        updated_by: caller.ctx.principalId,
        updated_by_name: me?.name ?? caller.ctx.principalId,
        updated_at: new Date(caller.now()),
      };
      await tx
        .insertInto("k12_student_profile")
        .values({ org_id: caller.ctx.orgId, learner_id: id, ...v })
        .onConflict((oc) => oc.columns(["org_id", "learner_id"]).doUpdateSet(v))
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: audit("allowed", {
          // what changed, never the text (support needs may be health data)
          after: {
            nickname: (before?.nickname ?? null) !== v.nickname,
            notes: (before?.notes ?? null) !== v.notes,
            support: (before?.support ?? null) !== v.support,
          },
        }),
      };
    });
  });
}
