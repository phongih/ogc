/*
 * CP-3 (owner 27/12, design OGC_K12_Ke_hoach_chuong_trinh_va_QA §2.4, §6): a class's tasks belong
 * to a unit of the plan the class follows and assess criteria of its subject.
 *
 *  - ManageBac tasks keep coming from the sync (ManageBac's fields read only); their unit and
 *    criteria are set in OGC and kept across syncs.
 *  - OGC suggests, for an unlinked task, the unit running at its due date and the criteria its
 *    text names ("Criterion A", "Criteria B & C"); a person accepts — never the machine alone.
 *  - Teachers may add OGC tasks to their class.
 *  - Who links: the class's teachers, the programme's coordinator (manager, administrators), and
 *    the subject's Subject Lead.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  gradeFor,
  levelLabel,
  SCALE_RANGE,
  type ClassGradebook,
  type ClassTask,
  type ClassTasksView,
  type CriterionScale,
  type GradeBoundary,
  type GradebookCell,
  type MyResults,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope, leadsSubject } from "./academicScope.js";
import { ownsClass } from "./attendance.js";
import { mayChoose } from "./classTabs.js";
import { dayOf } from "./unitPlanner.js";

const VN = 7 * 3600_000;
const DAY = 86_400_000;
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export interface TaskPlan {
  subject: { id: string; programme_id: string; group_name: string } | null;
  units: { id: string; title: string; from: string; to: string }[];
  criteria: { id: string; code: string; name: string }[];
}

/**
 * The units of the plan a class follows, placed in the year (a unit's own start, else after the
 * one before from the year's start), and its subject's criteria.
 */
export async function taskPlanOf(tx: TenantTx, classId: string): Promise<TaskPlan> {
  const p = (
    await sql<{ subject_id: string; programme_id: string; group_name: string; starts: string }>`
      select k.subject_id, s.programme_id, s.group_name, to_char(y.starts_on, 'YYYY-MM-DD') as starts
        from k12_class k join k12_year y on y.id = k.year_id
        join k12_subject s on s.id = k.subject_id
       where k.class_id = ${classId}`.execute(tx)
  ).rows[0];
  if (!p) return { subject: null, units: [], criteria: [] };
  const course = await tx
    .selectFrom("k12_class_course")
    .select("course_ref")
    .where("class_id", "=", classId)
    .executeTakeFirst();
  const rows = course
    ? (
        await sql<{ id: string; title: string; weeks: number | null; starts_on: unknown }>`
          select u.id, u.title, u.weeks, u.starts_on
            from k12_unit u
           where u.course_ref = ${course.course_ref} and u.archived_at is null
             and (u.source = 'ogc'
                  or not exists (select 1 from k12_unit_class x where x.unit_id = u.id)
                  or exists (select 1 from k12_unit_class x where x.unit_id = u.id and x.class_id = ${classId}))
           order by u.position`.execute(tx)
      ).rows
    : [];
  let cursor = p.starts;
  const units = rows.map((u) => {
    const own = dayOf(u.starts_on);
    const from = own ?? cursor;
    const to = addDays(from, Math.max(1, u.weeks ?? 1) * 7 - 1);
    if (!own || to > cursor) cursor = addDays(to, 1);
    return { id: u.id, title: u.title, from, to };
  });
  const criteria = await tx
    .selectFrom("k12_criterion")
    .select(["id", "code", "name"])
    .where("subject_id", "=", p.subject_id)
    .where("active", "=", true)
    .orderBy("sort")
    .orderBy("code")
    .execute();
  return {
    subject: { id: p.subject_id, programme_id: p.programme_id, group_name: p.group_name },
    units,
    criteria,
  };
}

const CRIT = /\bcrit(?:erion|eria|\.)?\s*[:-]?\s*([A-H](?:\s*(?:,|&|and|\/|\+)\s*[A-H])*)\b/gi;

/** OGC's suggestion for a task: the unit running at its due date, the criteria its text names. */
export function suggest(
  plan: TaskPlan,
  t: { title: string; category: string | null; notes: string | null; due_at: Date | null },
): { unitId: string | null; criteria: string[] } | null {
  let unitId: string | null = null;
  if (t.due_at) {
    const day = new Date(new Date(t.due_at).getTime() + VN).toISOString().slice(0, 10);
    const hit = plan.units
      .filter((u) => u.from <= day && u.to >= day)
      .sort((a, b) => b.from.localeCompare(a.from))[0];
    unitId = hit?.id ?? null;
  }
  const codes = new Set<string>();
  for (const m of `${t.title} ${t.category ?? ""} ${t.notes ?? ""}`.matchAll(CRIT))
    for (const c of m[1]!.toUpperCase().match(/[A-H]/g) ?? []) codes.add(c);
  const criteria = plan.criteria.filter((c) => codes.has(c.code.toUpperCase())).map((c) => c.id);
  return unitId || criteria.length ? { unitId, criteria } : null;
}

/** The class's teachers, the coordinator (manager, administrators), or the subject's Subject Lead. */
export async function mayLinkTasks(tx: TenantTx, caller: Caller, classId: string, plan: TaskPlan) {
  if (await mayChoose(tx, caller, classId)) return true;
  if (!plan.subject) return false;
  return leadsSubject(await academicScope(tx, caller), plan.subject);
}

/** Accepts OGC's suggestions for the class's unlinked tasks (all, or the ones named). */
export async function acceptSuggestions(
  tx: TenantTx,
  classId: string,
  plan: TaskPlan,
  by: string,
  at: Date,
  only?: string[],
): Promise<number> {
  let q = tx
    .selectFrom("k12_task")
    .select(["id", "title", "category", "notes", "due_at"])
    .where("class_id", "=", classId)
    .where("unit_id", "is", null)
    .where(sql<boolean>`cardinality(criteria) = 0`);
  if (only) q = q.where("id", "in", only.length ? only : [randomUUID()]);
  let n = 0;
  for (const t of await q.execute()) {
    const s = suggest(plan, t);
    if (!s) continue;
    await tx
      .updateTable("k12_task")
      .set({ unit_id: s.unitId, criteria: s.criteria, linked_by: by, linked_at: at })
      .where("id", "=", t.id)
      .execute();
    n++;
  }
  return n;
}

export function registerClassTaskLinks(app: Api): void {
  /*
   * K12-3a (owner 28/12): the class's gradebook — learners × tasks, read from ManageBac this year.
   * Grades are personal data: the class's teachers, the coordinator (manager, administrators) and
   * the subject's Subject Lead read them; not every staff member.
   */
  app.secured("GET", "/v1/classes/:id/gradebook", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const out = await caller.tenant(async (tx): Promise<ClassGradebook | "denied" | null> => {
      if (!(await ownsClass(tx, caller, id))) return null;
      const plan = await taskPlanOf(tx, id);
      if (!plan.subject) return null;
      if (!(await mayLinkTasks(tx, caller, id, plan))) return "denied";
      const meta = (
        await sql<{ preset: string; year_id: string }>`
          select g.preset, k.year_id from k12_class k join k12_year y on y.id = k.year_id
            join k12_programme g on g.id = y.programme_id where k.class_id = ${id}`.execute(tx)
      ).rows[0]!;
      const terms = (
        await sql<{ id: string; label: string; from: string; to: string }>`
          select id, label, to_char(starts_on, 'YYYY-MM-DD') as "from", to_char(ends_on, 'YYYY-MM-DD') as "to"
            from k12_term where year_id = ${meta.year_id} order by starts_on, ends_on desc`.execute(
          tx,
        )
      ).rows;
      const tasks = await tx
        .selectFrom("k12_task")
        .select([
          "id",
          "title",
          "kind",
          "due_at",
          "source",
          "unit_id",
          "criteria",
          "max_points",
          "boundaries",
          "published_at",
        ])
        .where("class_id", "=", id)
        .orderBy(sql`due_at nulls last`)
        .orderBy("title")
        .limit(500)
        .execute();
      const scales = await criteriaScales(tx, plan.subject.id);
      const results = tasks.length
        ? await tx
            .selectFrom("k12_result")
            .selectAll()
            .where(
              "task_id",
              "in",
              tasks.map((t) => t.id),
            )
            .execute()
        : [];
      const learners = (
        await sql<{ id: string; name: string }>`
          select l.id, l.display_name as name from learner l
           where l.id in (select learner_id from roster where class_id = ${id})
              or l.id in (select r.learner_id from k12_result r join k12_task t on t.id = r.task_id
                           where t.class_id = ${id})
           order by l.display_name`.execute(tx)
      ).rows;
      const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
      const cells: GradebookCell[] = results.map((r) => ({
        taskId: r.task_id,
        learnerId: r.learner_id,
        points: num(r.points),
        maxPoints: num(r.max_points),
        mark: r.mark,
        levels: Array.isArray(r.levels) ? (r.levels as GradebookCell["levels"]) : [],
        status: r.status,
        comment: r.comment,
        gradedAt: r.graded_at ? new Date(r.graded_at).toISOString() : null,
        source: r.source,
      }));
      const last = cells
        .filter((c) => c.status === "graded" && c.gradedAt)
        .map((c) => c.gradedAt!)
        .sort()
        .at(-1);
      return {
        classId: id,
        preset: meta.preset,
        terms,
        tasks: tasks.map((t) => ({
          id: t.id,
          title: t.title,
          kind: t.kind,
          dueAt: t.due_at ? new Date(t.due_at).toISOString() : null,
          source: t.source,
          unitId: t.unit_id,
          criteria: (t.criteria ?? [])
            .map((c) => scales.get(c))
            .filter((c): c is NonNullable<typeof c> => !!c)
            .map((c) => ({ code: c.code, name: c.name, scale: c.scale })),
          maxPoints: t.max_points === null ? null : Number(t.max_points),
          boundaries: (t.boundaries as GradeBoundary[] | null) ?? null,
          publishedAt: t.published_at ? new Date(t.published_at).toISOString() : null,
        })),
        learners,
        canGrade: true,
        cells,
        criteria: plan.criteria.map((c) => ({ code: c.code, name: c.name })),
        lastGradedAt: last ?? null,
      };
    });
    if (out === "denied") return reply.code(403).send({ error: "not_allowed" });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // the class's tasks (ManageBac's and OGC's), soonest due first, with their unit and criteria
  app.secured("GET", "/v1/classes/:id/tasks", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const out = await caller.tenant(async (tx): Promise<ClassTasksView | null> => {
      if (!(await ownsClass(tx, caller, id))) return null;
      const plan = await taskPlanOf(tx, id);
      const rows = await tx
        .selectFrom("k12_task")
        .select([
          "id",
          "title",
          "kind",
          "category",
          "due_at",
          "notes",
          "source",
          "unit_id",
          "criteria",
        ])
        .where("class_id", "=", id)
        .orderBy(sql`due_at nulls last`)
        .orderBy("title")
        .limit(500)
        .execute();
      const units = new Set(plan.units.map((u) => u.id));
      const tasks: ClassTask[] = rows.map((r) => {
        const linked = (!!r.unit_id && units.has(r.unit_id)) || (r.criteria ?? []).length > 0;
        return {
          id: r.id,
          title: r.title,
          kind: r.kind,
          category: r.category,
          dueAt: r.due_at ? new Date(r.due_at).toISOString() : null,
          notes: r.notes,
          source: r.source,
          unitId: r.unit_id && units.has(r.unit_id) ? r.unit_id : null,
          criteria: r.criteria ?? [],
          suggestion: linked ? null : suggest(plan, r),
        };
      });
      return {
        tasks,
        units: plan.units,
        criteria: plan.criteria,
        canEdit: await mayLinkTasks(tx, caller, id, plan),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  const audit = (classId: string, step: string, outcome: "allowed" | "denied", extra = {}) => ({
    action: "class:tasks",
    resource: { classId, step },
    outcome,
    ...extra,
  });
  type R = { status: number; body: unknown; audit: ReturnType<typeof audit> };
  const guarded = (
    url: string,
    step: string,
    run: (
      tx: TenantTx,
      classId: string,
      plan: TaskPlan,
      taskId: string,
      body: unknown,
      caller: Caller,
    ) => Promise<R>,
  ) =>
    app.secured("POST", url, async (caller, req) => {
      const p = req.params as { id: string; taskId?: string };
      await caller.write<unknown>(`POST ${url}`, { ...p, body: req.body ?? {} }, async (tx) => {
        const plan = await taskPlanOf(tx, p.id);
        if (!plan.subject)
          return {
            status: 404,
            body: { ok: false, reason: "not_found" },
            audit: audit(p.id, step, "denied", { reason: "not_found" }),
          };
        if (!(await mayLinkTasks(tx, caller, p.id, plan)))
          return {
            status: 403,
            body: { ok: false, reason: "not_allowed" },
            audit: audit(p.id, step, "denied", { reason: "not_allowed" }),
          };
        return run(tx, p.id, plan, p.taskId ?? "", req.body ?? {}, caller);
      });
    });
  const bad = (classId: string, step: string, reason: string, status = 422): R => ({
    status,
    body: { ok: false, reason },
    audit: audit(classId, step, "denied", { reason }),
  });

  const Fields = {
    unitId: z.string().uuid().nullable().optional(),
    criteria: z.array(z.string().uuid()).max(12).optional(),
  };
  const Own = {
    title: z.string().trim().min(1).max(300),
    kind: z.enum(["formative", "summative", "other"]),
    dueAt: z.string().datetime({ offset: true }).nullable().optional(),
    notes: z.string().trim().max(8000).nullable().optional(),
    // K12-3b: points and the DP boundaries (the lowest points for each grade)
    maxPoints: z.number().positive().max(10_000).nullable().optional(),
    boundaries: z
      .array(
        z.object({ grade: z.string().trim().min(1).max(4), min: z.number().min(0).max(10_000) }),
      )
      .max(12)
      .nullable()
      .optional(),
  };
  const checkLinks = (plan: TaskPlan, b: { unitId?: string | null; criteria?: string[] }) =>
    (b.unitId == null || plan.units.some((u) => u.id === b.unitId)) &&
    (b.criteria ?? []).every((c) => plan.criteria.some((x) => x.id === c));

  // CP-3: an OGC task of the class
  app.secured("POST", "/v1/classes/:id/tasks", async (caller, req) => {
    const id = (req.params as { id: string }).id;
    await caller.write<unknown>(`POST /v1/classes/${id}/tasks`, req.body ?? {}, async (tx) => {
      const plan = await taskPlanOf(tx, id);
      if (!plan.subject) return bad(id, "task-new", "not_found", 404);
      if (!(await mayLinkTasks(tx, caller, id, plan)))
        return bad(id, "task-new", "not_allowed", 403);
      const B = z
        .object({ ...Own, ...Fields })
        .strict()
        .safeParse(req.body);
      if (!B.success || !checkLinks(plan, B.data)) return bad(id, "task-new", "invalid");
      const b = B.data;
      const tid = randomUUID();
      const now = new Date(caller.now());
      await tx
        .insertInto("k12_task")
        .values({
          org_id: caller.ctx.orgId,
          id: tid,
          class_id: id,
          source: "ogc",
          ext_id: null,
          title: b.title,
          kind: b.kind,
          category: null,
          due_at: b.dueAt ? new Date(b.dueAt) : null,
          notes: b.notes || null,
          max_points: b.maxPoints ?? null,
          boundaries: b.boundaries ? JSON.stringify(b.boundaries) : null,
          fetched_at: now,
          unit_id: b.unitId ?? null,
          criteria: b.criteria ?? [],
          linked_by: caller.ctx.principalId,
          linked_at: now,
          created_by: caller.ctx.principalId,
        })
        .execute();
      return {
        status: 200,
        body: { ok: true, id: tid },
        audit: audit(id, "task-new", "allowed", { after: { task: tid, title: b.title } }),
      };
    });
  });

  // OGC's suggestions accepted for the class's unlinked tasks (all, or those named)
  guarded(
    "/v1/classes/:id/tasks/accept",
    "task-accept",
    async (tx, classId, plan, _t, body, caller) => {
      const B = z
        .object({ taskIds: z.array(z.string().uuid()).max(500).optional() })
        .strict()
        .safeParse(body);
      if (!B.success) return bad(classId, "task-accept", "invalid");
      const n = await acceptSuggestions(
        tx,
        classId,
        plan,
        caller.ctx.principalId,
        new Date(caller.now()),
        B.data.taskIds,
      );
      return {
        status: 200,
        body: { ok: true, linked: n },
        audit: audit(classId, "task-accept", "allowed", { after: { linked: n } }),
      };
    },
  );

  // link a task to a unit and criteria; an OGC task's own fields change too; or remove an OGC task
  guarded(
    "/v1/classes/:id/tasks/:taskId",
    "task-link",
    async (tx, classId, plan, taskId, body, caller) => {
      if (!z.string().uuid().safeParse(taskId).success)
        return bad(classId, "task-link", "not_found", 404);
      const t = await tx
        .selectFrom("k12_task")
        .select(["source"])
        .where("id", "=", taskId)
        .where("class_id", "=", classId)
        .executeTakeFirst();
      if (!t) return bad(classId, "task-link", "not_found", 404);
      const B = z
        .object({
          ...Fields,
          title: Own.title.optional(),
          kind: Own.kind.optional(),
          dueAt: Own.dueAt,
          notes: Own.notes,
          maxPoints: Own.maxPoints,
          boundaries: Own.boundaries,
          remove: z.literal(true).optional(),
        })
        .strict()
        .safeParse(body);
      if (!B.success || !checkLinks(plan, B.data)) return bad(classId, "task-link", "invalid");
      const b = B.data;
      const own =
        b.title !== undefined ||
        b.kind !== undefined ||
        b.dueAt !== undefined ||
        b.notes !== undefined ||
        b.maxPoints !== undefined ||
        b.boundaries !== undefined ||
        b.remove;
      // ManageBac's own fields stay ManageBac's
      if (own && t.source !== "ogc") return bad(classId, "task-link", "from_managebac", 409);
      if (b.remove) {
        await tx.deleteFrom("k12_task").where("id", "=", taskId).execute();
        return {
          status: 200,
          body: { ok: true },
          audit: audit(classId, "task-remove", "allowed", { after: { task: taskId } }),
        };
      }
      const now = new Date(caller.now());
      await tx
        .updateTable("k12_task")
        .set({
          ...(b.unitId !== undefined ? { unit_id: b.unitId } : {}),
          ...(b.criteria !== undefined ? { criteria: [...new Set(b.criteria)] } : {}),
          ...(b.title !== undefined ? { title: b.title } : {}),
          ...(b.kind !== undefined ? { kind: b.kind } : {}),
          ...(b.dueAt !== undefined ? { due_at: b.dueAt ? new Date(b.dueAt) : null } : {}),
          ...(b.notes !== undefined ? { notes: b.notes || null } : {}),
          ...(b.maxPoints !== undefined ? { max_points: b.maxPoints } : {}),
          ...(b.boundaries !== undefined
            ? { boundaries: b.boundaries ? JSON.stringify(b.boundaries) : null }
            : {}),
          linked_by: caller.ctx.principalId,
          linked_at: now,
        })
        .where("id", "=", taskId)
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: audit(classId, "task-link", "allowed", {
          after: { task: taskId, unitId: b.unitId, criteria: b.criteria },
        }),
      };
    },
  );

  /*
   * K12-3b (owner 28/12): the class's teachers (coordinator, Subject Lead) grade an OGC task —
   * levels on the task's criteria within each criterion's scale, or points (a grade from the
   * task's boundaries), or a grade; a comment. ManageBac's tasks keep ManageBac's grades.
   */
  const Result = z
    .object({
      learnerId: z.string().min(1).max(64),
      status: z.enum(["graded", "na", "exempt", "complete", "incomplete"]),
      levels: z
        .array(z.object({ code: z.string().min(1).max(12), score: z.number().int() }))
        .max(12)
        .optional(),
      points: z.number().min(0).max(10_000).nullable().optional(),
      mark: z.string().trim().max(20).nullable().optional(),
      comment: z.string().trim().max(8000).nullable().optional(),
    })
    .strict();
  guarded(
    "/v1/classes/:id/tasks/:taskId/results",
    "task-grade",
    async (tx, classId, plan, taskId, body, caller) => {
      const B = z
        .object({ results: z.array(Result).min(1).max(200) })
        .strict()
        .safeParse(body);
      if (!B.success || !z.string().uuid().safeParse(taskId).success)
        return bad(classId, "task-grade", "invalid");
      const t = await tx
        .selectFrom("k12_task")
        .select(["source", "criteria", "max_points", "boundaries"])
        .where("id", "=", taskId)
        .where("class_id", "=", classId)
        .executeTakeFirst();
      if (!t) return bad(classId, "task-grade", "not_found", 404);
      if (t.source !== "ogc") return bad(classId, "task-grade", "from_managebac", 409);
      const scales = await criteriaScales(tx, plan.subject!.id);
      const allowed = new Map(
        (t.criteria ?? [])
          .map((c) => scales.get(c))
          .filter((c): c is NonNullable<typeof c> => !!c)
          .map((c) => [c.code.toUpperCase(), c.scale]),
      );
      const roster = new Set(
        (
          await tx
            .selectFrom("roster")
            .select("learner_id")
            .where("class_id", "=", classId)
            .execute()
        ).map((r) => r.learner_id),
      );
      const max = t.max_points === null ? null : Number(t.max_points);
      for (const r of B.data.results) {
        if (!roster.has(r.learnerId)) return bad(classId, "task-grade", "not_in_class");
        for (const l of r.levels ?? []) {
          const scale = allowed.get(l.code.toUpperCase());
          if (!scale) return bad(classId, "task-grade", "criterion_not_of_task");
          const rg = SCALE_RANGE[scale];
          if (l.score < rg.min || l.score > rg.max)
            return bad(classId, "task-grade", "level_out_of_scale");
        }
        if (r.points != null && max !== null && r.points > max)
          return bad(classId, "task-grade", "points_over_max");
      }
      const now = new Date(caller.now());
      for (const r of B.data.results) {
        const graded = r.status === "graded";
        const points = graded ? (r.points ?? null) : null;
        const mark = graded
          ? (gradeFor(points, t.boundaries as GradeBoundary[] | null) ?? r.mark ?? null)
          : null;
        const v = {
          points,
          max_points: points !== null ? max : null,
          mark,
          levels: JSON.stringify(
            graded
              ? (r.levels ?? []).map((l) => ({ code: l.code.toUpperCase(), score: l.score }))
              : [],
          ),
          status: r.status,
          comment: r.comment || null,
          graded_at: now,
          updated_by: caller.ctx.principalId,
          updated_at: now,
        };
        await tx
          .insertInto("k12_result")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            task_id: taskId,
            learner_id: r.learnerId,
            source: "ogc",
            ...v,
          })
          .onConflict((oc) => oc.columns(["org_id", "task_id", "learner_id"]).doUpdateSet(v))
          .execute();
      }
      return {
        status: 200,
        body: { ok: true, saved: B.data.results.length },
        audit: audit(classId, "task-grade", "allowed", {
          after: { task: taskId, results: B.data.results.length },
        }),
      };
    },
  );

  // families see an OGC task's results once it is published (unpublishing hides them again)
  guarded(
    "/v1/classes/:id/tasks/:taskId/publish",
    "task-publish",
    async (tx, classId, _plan, taskId, body, caller) => {
      const B = z.object({ publish: z.boolean() }).strict().safeParse(body);
      if (!B.success || !z.string().uuid().safeParse(taskId).success)
        return bad(classId, "task-publish", "invalid");
      const t = await tx
        .selectFrom("k12_task")
        .select("source")
        .where("id", "=", taskId)
        .where("class_id", "=", classId)
        .executeTakeFirst();
      if (!t) return bad(classId, "task-publish", "not_found", 404);
      if (t.source !== "ogc") return bad(classId, "task-publish", "from_managebac", 409);
      await tx
        .updateTable("k12_task")
        .set(
          B.data.publish
            ? { published_at: new Date(caller.now()), published_by: caller.ctx.principalId }
            : { published_at: null, published_by: null },
        )
        .where("id", "=", taskId)
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: audit(classId, B.data.publish ? "task-publish" : "task-unpublish", "allowed", {
          after: { task: taskId },
        }),
      };
    },
  );

  /*
   * K12-3b: a learner's (a guardian's children's) published results: OGC tasks whose teacher
   * published them, never a draft, never another learner's.
   */
  app.secured("GET", "/v1/me/results", async (caller, _req, reply) => {
    const role = caller.ctx.role;
    if (role !== "learner" && role !== "guardian")
      return reply.code(403).send({ error: "not_family" });
    return caller.tenant(async (tx): Promise<MyResults> => {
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
      const out: MyResults["learners"] = [];
      for (const l of learners) {
        const rows = (
          await sql<{
            task_id: string;
            title: string;
            kind: "formative" | "summative" | "other";
            due_at: Date | null;
            published_at: Date;
            class_name: string;
            subject: string;
            subject_id: string;
            status: GradebookCell["status"];
            levels: unknown;
            points: string | null;
            max_points: string | null;
            mark: string | null;
            comment: string | null;
          }>`
            select t.id as task_id, t.title, t.kind, t.due_at, t.published_at, c.name as class_name,
                   s.name as subject, s.id as subject_id, r.status, r.levels, r.points, r.max_points,
                   r.mark, r.comment
              from k12_result r
              join k12_task t on t.id = r.task_id
              join class c on c.id = t.class_id
              join k12_class k on k.class_id = t.class_id
              join k12_subject s on s.id = k.subject_id
             where r.learner_id = ${l.id} and t.source = 'ogc' and t.published_at is not null
             order by t.published_at desc
             limit 200`.execute(tx)
        ).rows;
        const crit = new Map<string, Map<string, { name: string; scale: CriterionScale }>>();
        for (const sid of new Set(rows.map((r) => r.subject_id))) {
          const m = new Map<string, { name: string; scale: CriterionScale }>();
          for (const c of (await criteriaScales(tx, sid)).values())
            m.set(c.code.toUpperCase(), { name: c.name, scale: c.scale });
          crit.set(sid, m);
        }
        out.push({
          id: l.id,
          name: l.display_name,
          results: rows.map((r) => ({
            taskId: r.task_id,
            title: r.title,
            kind: r.kind,
            className: r.class_name,
            subject: r.subject,
            dueAt: r.due_at ? new Date(r.due_at).toISOString() : null,
            publishedAt: new Date(r.published_at).toISOString(),
            status: r.status,
            levels: (Array.isArray(r.levels)
              ? (r.levels as { code: string; score: number }[])
              : []
            ).map((x) => {
              const c = crit.get(r.subject_id)?.get(x.code.toUpperCase());
              return {
                code: x.code,
                name: c?.name ?? x.code,
                label: levelLabel(c?.scale, x.score),
              };
            }),
            points: r.points === null ? null : Number(r.points),
            maxPoints: r.max_points === null ? null : Number(r.max_points),
            mark: r.mark,
            comment: r.comment,
          })),
        });
      }
      return { learners: out };
    });
  });
}

/** a subject's criteria by id: code, name, scale (removed ones too, so old results still read) */
async function criteriaScales(tx: TenantTx, subjectId: string) {
  const rows = await tx
    .selectFrom("k12_criterion")
    .select(["id", "code", "name", "scale"])
    .where("subject_id", "=", subjectId)
    .execute();
  return new Map(rows.map((r) => [r.id, r]));
}
