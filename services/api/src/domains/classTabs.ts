/*
 * K12 class page (owner 26/12, after ManageBac's class page): the tabs beyond Overview.
 *
 *  - Units: a K-12 subject class follows one Course Studio course of its subject (same grade, or a
 *    course with no grade); its teachers (main or co-teacher), the programme's coordinator, the
 *    academic manager or the school's administrators choose it. The tab shows that course's units
 *    (R-3) with the template's "at a glance" answers, for Grid / Weeks / Year views.
 *  - Attendance: learners × the latest held sessions (marks, accepted excuses).
 * Who reads a class is ownsClass (attendance.ts): its teachers, staff of its center, the coordinator.
 */
import { authorize } from "@ogc/contracts";
import type {
  ClassAttendanceGrid,
  ClassTask,
  ClassCourseOption,
  ClassUnitsView,
  UnitAnswers,
} from "@ogc/contracts";
import { sql } from "kysely";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { coversClass } from "./academicScope.js";
import { ownsClass } from "./attendance.js";
import { canRead, load, whoAmI } from "./courses.js";
import { unitTemplateOf } from "./unitPlanner.js";

const GRID_SESSIONS = 15;

interface Place {
  subjectId: string;
  gradeId: string | null;
  programmeId: string;
  programme: string;
  startsOn: string;
  endsOn: string;
}

const placeOf = async (tx: TenantTx, classId: string): Promise<Place | null> => {
  const r = await tx
    .selectFrom("k12_class")
    .innerJoin("k12_year", "k12_year.id", "k12_class.year_id")
    .innerJoin("k12_programme", "k12_programme.id", "k12_year.programme_id")
    .select([
      "k12_class.subject_id as subjectId",
      "k12_class.grade_id as gradeId",
      "k12_programme.id as programmeId",
      "k12_programme.name as programme",
      sql<string>`to_char(k12_year.starts_on, 'YYYY-MM-DD')`.as("startsOn"),
      sql<string>`to_char(k12_year.ends_on, 'YYYY-MM-DD')`.as("endsOn"),
    ])
    .where("k12_class.class_id", "=", classId)
    .executeTakeFirst();
  return r ?? null;
};

/** The subject's courses a class may follow: same subject, the class's grade or no grade. */
const optionsFor = async (tx: TenantTx, p: Place): Promise<ClassCourseOption[]> => {
  const rows = await sql<{ ref: string; title: string; owner: string; grade: string | null }>`
    select a.ref, coalesce(a.draft->>'title', a.ref) as title, a.owner_name as owner, g.label as grade
      from k12_course k join authored_course a on a.ref = k.course_ref
      left join k12_grade g on g.id = k.grade_id
     where k.subject_id = ${p.subjectId}
       and (${p.gradeId}::uuid is null or k.grade_id is null or k.grade_id = ${p.gradeId}::uuid)
     order by title`.execute(tx);
  return rows.rows.map((r) => ({ ref: r.ref, title: r.title, ownerName: r.owner, grade: r.grade }));
};

/** The class's teachers, the programme's coordinator, the academic manager, the school's admins. */
const mayChoose = async (tx: TenantTx, caller: Caller, classId: string): Promise<boolean> => {
  if (
    caller.ctx.role === "staff" &&
    authorize(caller.ctx, "school:manage", { orgId: caller.ctx.orgId }).allow
  )
    return true;
  if (caller.ctx.role === "teacher") {
    const me = (
      await tx
        .selectFrom("teacher")
        .select("id")
        .where("principal_id", "=", caller.ctx.principalId)
        .executeTakeFirst()
    )?.id;
    if (me) {
      const main = await tx
        .selectFrom("class")
        .select("id")
        .where("id", "=", classId)
        .where("teacher_id", "=", me)
        .executeTakeFirst();
      const co = await tx
        .selectFrom("k12_class_teacher")
        .select("class_id")
        .where("class_id", "=", classId)
        .where("teacher_id", "=", me)
        .where("role", "=", "co_teacher")
        .executeTakeFirst();
      if (main || co) return true;
    }
  }
  return coversClass(tx, caller, classId);
};

const text = (v: unknown, max = 160) => {
  const s = String(v ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

export function registerClassTabs(app: Api): void {
  app.secured("GET", "/v1/classes/:id/units", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const out = await caller.tenant(async (tx): Promise<ClassUnitsView | null> => {
      if (!(await ownsClass(tx, caller, id))) return null;
      const p = await placeOf(tx, id);
      if (!p)
        return {
          k12: false,
          course: null,
          options: [],
          canChoose: false,
          canOpen: false,
          programme: null,
          yearStartsOn: null,
          yearEndsOn: null,
          units: [],
        };
      const options = await optionsFor(tx, p);
      const link = await tx
        .selectFrom("k12_class_course")
        .select("course_ref")
        .where("class_id", "=", id)
        .executeTakeFirst();
      const course = link ? (options.find((o) => o.ref === link.course_ref) ?? null) : null;
      let units: ClassUnitsView["units"] = [];
      let canOpen = false;
      if (course) {
        const me = await whoAmI(tx, caller);
        const [c] = await load(tx, course.ref);
        canOpen = !!c && canRead(me, c);
        const t = await unitTemplateOf(tx, p.programmeId);
        // K12-MB-4: a ManageBac unit shows in the classes that use it (all of them when none is said)
        const rows = (
          await sql<{
            id: string;
            title: string;
            position: number;
            weeks: number | null;
            answers: unknown;
            source: "ogc" | "managebac";
            starts_on: string | null;
          }>`
            select u.id, u.title, u.position, u.weeks, u.answers, u.source,
                   to_char(u.starts_on, 'YYYY-MM-DD') as starts_on
              from k12_unit u
             where u.course_ref = ${course.ref} and u.archived_at is null
               and (u.source = 'ogc'
                    or not exists (select 1 from k12_unit_class x where x.unit_id = u.id)
                    or exists (select 1 from k12_unit_class x where x.unit_id = u.id and x.class_id = ${id}))
             order by u.position`.execute(tx)
        ).rows;
        const counts = rows.length
          ? await tx
              .selectFrom("k12_unit_comment")
              .select(["unit_id", (eb) => eb.fn.countAll<string>().as("n")])
              .where(
                "unit_id",
                "in",
                rows.map((r) => r.id),
              )
              .groupBy("unit_id")
              .execute()
          : [];
        const glanceOf = (answers: UnitAnswers) => {
          const out: { title: string; value: string }[] = [];
          for (const s of t?.template.sections ?? []) {
            if (!s.on) continue;
            for (const comp of s.components) {
              if (!comp.on || !comp.glance || comp.kind === "lessons") continue;
              const a = answers[comp.key];
              if (a === undefined) continue;
              const value =
                comp.kind === "text"
                  ? text(a)
                  : comp.kind === "standards"
                    ? `${Array.isArray(a) ? a.length : 0}`
                    : text(Array.isArray(a) ? a.join(", ") : a);
              if (value && value !== "0") out.push({ title: comp.title, value });
            }
          }
          return out;
        };
        units = rows.map((r) => ({
          id: r.id,
          title: r.title,
          position: r.position,
          weeks: r.weeks,
          ...(r.source === "managebac"
            ? { source: "managebac" as const, startsOn: r.starts_on }
            : {}),
          comments: Number(counts.find((c) => c.unit_id === r.id)?.n ?? 0),
          glance: glanceOf((r.answers ?? {}) as UnitAnswers),
        }));
      }
      return {
        k12: true,
        course,
        options,
        canChoose: await mayChoose(tx, caller, id),
        canOpen,
        programme: p.programme,
        yearStartsOn: p.startsOn,
        yearEndsOn: p.endsOn,
        units,
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.secured("POST", "/v1/classes/:id/course", async (caller, req) => {
    const id = (req.params as { id: string }).id;
    const ref = (req.body as { ref?: unknown } | undefined)?.ref;
    await caller.write<unknown>(
      `POST /v1/classes/${id}/course`,
      { ref: ref ?? null },
      async (tx) => {
        const audit = (outcome: "allowed" | "denied", extra: object) => ({
          action: "class:course",
          resource: { classId: id },
          outcome,
          ...extra,
        });
        const no = (reason: string, status: number) => ({
          status,
          body: { ok: false, reason },
          audit: audit("denied", { reason }),
        });
        if (!(await ownsClass(tx, caller, id))) return no("not_found", 404);
        const p = await placeOf(tx, id);
        if (!p) return no("not_a_school_class", 409);
        if (!(await mayChoose(tx, caller, id))) return no("not_allowed", 403);
        const before = await tx
          .selectFrom("k12_class_course")
          .select("course_ref")
          .where("class_id", "=", id)
          .executeTakeFirst();
        if (ref === null) {
          await tx.deleteFrom("k12_class_course").where("class_id", "=", id).execute();
          return {
            status: 200,
            body: { ok: true },
            audit: audit("allowed", { before: before ?? null, after: null }),
          };
        }
        if (typeof ref !== "string") return no("invalid", 422);
        if (!(await optionsFor(tx, p)).some((o) => o.ref === ref))
          return no("not_this_subject", 422);
        await tx
          .insertInto("k12_class_course")
          .values({
            org_id: sql`ogc_current_org()` as never,
            class_id: id,
            course_ref: ref,
            set_by: caller.ctx.principalId,
            set_at: new Date(caller.now()),
          })
          .onConflict((oc) =>
            oc.columns(["org_id", "class_id"]).doUpdateSet({
              course_ref: ref,
              set_by: caller.ctx.principalId,
              set_at: new Date(caller.now()),
            }),
          )
          .execute();
        return {
          status: 200,
          body: { ok: true },
          audit: audit("allowed", { before: before ?? null, after: { course_ref: ref } }),
        };
      },
    );
  });

  // K12-MB-4: the class's coursework (ManageBac tasks, read only), soonest due first
  app.secured("GET", "/v1/classes/:id/tasks", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const out = await caller.tenant(async (tx): Promise<ClassTask[] | null> => {
      if (!(await ownsClass(tx, caller, id))) return null;
      const rows = await tx
        .selectFrom("k12_task")
        .select(["id", "title", "kind", "category", "due_at", "notes"])
        .where("class_id", "=", id)
        .orderBy(sql`due_at nulls last`)
        .orderBy("title")
        .limit(500)
        .execute();
      return rows.map((r) => ({
        id: r.id,
        title: r.title,
        kind: r.kind,
        category: r.category,
        dueAt: r.due_at ? new Date(r.due_at).toISOString() : null,
        notes: r.notes,
      }));
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.secured("GET", "/v1/classes/:id/attendance-grid", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const out = await caller.tenant(async (tx): Promise<ClassAttendanceGrid | null> => {
      if (!(await ownsClass(tx, caller, id))) return null;
      const now = new Date(caller.now());
      const held = (
        await tx
          .selectFrom("session")
          .select(["id", "at"])
          .where("class_id", "=", id)
          .where("kind", "=", "regular")
          .where("state", "!=", "cancelled")
          .where("at", "<=", now)
          .orderBy("at", "desc")
          .limit(GRID_SESSIONS)
          .execute()
      ).reverse();
      const ids = held.map((s) => s.id);
      const [roster, marks, excuses] = await Promise.all([
        tx
          .selectFrom("roster")
          .innerJoin("learner", "learner.id", "roster.learner_id")
          .select(["learner.id as id", "learner.display_name as name"])
          .where("roster.class_id", "=", id)
          .orderBy("learner.display_name")
          .execute(),
        ids.length
          ? tx
              .selectFrom("attendance")
              .select(["session_id", "learner_id", "mark"])
              .where("session_id", "in", ids)
              .execute()
          : Promise.resolve([]),
        ids.length
          ? tx
              .selectFrom("absence_excuse")
              .select(["session_id", "learner_id"])
              .where("session_id", "in", ids)
              .where("state", "=", "accepted")
              .execute()
          : Promise.resolve([]),
      ]);
      const m = new Map(marks.map((x) => [`${x.session_id}|${x.learner_id}`, x.mark]));
      const ex = new Set(excuses.map((x) => `${x.session_id}|${x.learner_id}`));
      const markedSessions = new Set(marks.map((x) => x.session_id));
      return {
        sessions: held.map((s) => ({
          id: s.id,
          at: new Date(s.at).toISOString(),
          status: markedSessions.has(s.id) ? ("marked" as const) : ("to_mark" as const),
        })),
        rows: roster.map((r) => ({
          learnerId: r.id,
          displayName: r.name,
          marks: held.map((s) => {
            const k = `${s.id}|${r.id}`;
            return m.get(k) ?? (ex.has(k) ? ("excused" as const) : null);
          }),
        })),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });
}
