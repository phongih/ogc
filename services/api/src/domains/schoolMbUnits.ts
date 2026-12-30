/*
 * K12-MB-4 (owner 26/12): ManageBac units (with their planner) and coursework, read only.
 *
 * Owner's choices: one Course Studio course per subject (and grade) holds that subject's units, and
 * the classes using a unit follow it (unless their teachers chose another course); ManageBac stays
 * the source — the units are read-only in OGC and every sync writes them again; the planner
 * (statement of inquiry, questions, concepts, ATL, learner profile, criteria…) fills the components
 * of the programme's OGC template; coursework is each class's published tasks, without grades.
 *
 * Both steps run a part at a time (the proxy waits ~15 s): `units` reads the list a few pages per
 * call, then the planners one unit at a time; `tasks` reads classes from an offset. Units ManageBac
 * no longer lists are archived (hidden, comments kept) — unless that would be more than 20 % of
 * them, which looks like a ManageBac glitch rather than a school's choice.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import type {
  CourseContent,
  GradesRead,
  MbUnitsState,
  TasksRead,
  UnitsRead,
  UnitsReadNext,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import {
  classTasks,
  classTermGrades,
  MbError,
  unitPlanner,
  unitsPage,
  type MbClient,
  type MbUnit,
} from "../managebac.js";
import type { Api, Caller } from "../server.js";
import { mapPlanner } from "./mbUnitsMap.js";
import { unitTemplateOf } from "./unitPlanner.js";

const BUDGET_MS = 6_000;
const DEADLINE_MS = 9_000;
const ARCHIVE_GUARD = 0.2;
const LIST_PAGES = 2;
const ACTOR = "svc-managebac";

export interface MbUnitsDeps {
  isK12: (c: Caller) => Promise<boolean>;
  canImport: (c: Caller) => boolean;
  client: (c: Caller, deadline: number) => Promise<MbClient | null>;
}

type Reply = { code: (n: number) => { send: (b: unknown) => unknown } };

export function registerMbUnits(app: Api, deps: MbUnitsDeps): void {
  const gate = async (caller: Caller, reply: Reply): Promise<boolean> => {
    const no = async (status: number, reason: string) => {
      await reply.code(status).send({ ok: false, reason });
      return true;
    };
    if (caller.ctx.role !== "staff") return no(403, "not_staff");
    if (!(await deps.isK12(caller))) return no(404, "no_k12_package");
    if (!deps.canImport(caller)) return no(403, "access_policy");
    return false;
  };

  app.secured("GET", "/v1/school/managebac/units", async (caller, _req, reply) => {
    if (await gate(caller, reply)) return;
    return caller.tenant(async (tx): Promise<MbUnitsState> => {
      const r = await sql<MbUnitsState>`
        select (select count(*)::int from k12_mb_course) as courses,
               (select count(*)::int from k12_unit where source = 'managebac' and archived_at is null) as units,
               (select count(*)::int from k12_unit where source = 'managebac' and archived_at is null and detail_at is null) as "left",
               (select count(distinct class_id)::int from k12_unit_class) as classes,
               (select count(*)::int from k12_task) as tasks,
               (select count(distinct class_id)::int from k12_task) as "classesWithTasks",
               (select count(*)::int from k12_result where source = 'managebac') as results`.execute(
        tx,
      );
      return r.rows[0]!;
    });
  });

  // ── units: the list (pages), then the planners ────────────────────────────────────────────
  app.secured("POST", "/v1/school/managebac/units", async (caller, req, reply) => {
    if (await gate(caller, reply)) return;
    const B = z
      .object({
        next: z
          .union([
            z.object({
              phase: z.literal("list"),
              page: z.number().int().min(1).max(500),
              run: z.string().uuid(),
            }),
            z.object({ phase: z.literal("detail"), run: z.string().uuid() }),
          ])
          .nullable(),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const started = Date.now();
    const c = await deps.client(caller, started + DEADLINE_MS);
    if (!c) return reply.code(409).send({ ok: false, reason: "not_connected" });
    const at: NonNullable<UnitsReadNext> = B.data.next ?? {
      phase: "list",
      page: 1,
      run: randomUUID(),
    };
    const out: UnitsRead = {
      next: at,
      phase: at.phase,
      page: at.phase === "list" ? at.page : 0,
      pages: 0,
      seen: 0,
      skipped: 0,
      details: 0,
      left: 0,
      archived: null,
    };

    if (at.phase === "list") {
      // read pages while the budget lasts; write each page as it comes
      const got: MbUnit[] = [];
      let page = at.page;
      let pages = 1;
      try {
        // at most LIST_PAGES pages a call: the writing must fit in the same answer as the reading
        while (
          page <= pages &&
          page < at.page + LIST_PAGES &&
          (got.length === 0 || Date.now() - started < BUDGET_MS)
        ) {
          const r = await unitsPage(c, page);
          got.push(...r.units);
          pages = r.totalPages;
          page++;
        }
      } catch (e) {
        const st = e instanceof MbError ? e.status : 0;
        if (st === 401 || st === 403)
          return reply.code(502).send({ ok: false, reason: "token_refused" });
        if (!got.length)
          return reply.code(502).send({ ok: false, reason: "managebac_unreachable" });
      }
      const listDone = page > pages;
      out.page = page - 1;
      out.pages = pages;
      return caller.write<unknown>(
        "POST /v1/school/managebac/units",
        { next: B.data.next, n: got.length },
        async (tx) => {
          const w = await writeUnits(tx, caller, got, at.run);
          out.seen = w.seen;
          out.skipped = w.skipped;
          if (listDone) {
            out.archived = await archiveGone(tx, at.run);
            await orderCourses(tx);
            out.next = { phase: "detail", run: at.run };
            out.phase = "detail";
          } else out.next = { phase: "list", page, run: at.run };
          out.left = await planLeft(tx);
          return {
            status: 200,
            body: { ok: true, units: out },
            audit: {
              action: "school:manage",
              resource: { step: "managebac-units" },
              outcome: "allowed" as const,
              after: { page: out.page, pages, units: got.length, archived: out.archived },
            },
          };
        },
      );
    }

    // planners, one unit at a time, for the units changed since they were read
    const todo = await caller.tenant((tx) =>
      tx
        .selectFrom("k12_unit")
        .select(["id", "ext_id"])
        .where("source", "=", "managebac")
        .where("archived_at", "is", null)
        .where("detail_at", "is", null)
        .orderBy("ext_id")
        .limit(40)
        .execute(),
    );
    const read: { id: string; planner: Awaited<ReturnType<typeof unitPlanner>> }[] = [];
    try {
      for (const u of todo) {
        if (read.length && Date.now() - started > BUDGET_MS) break;
        read.push({ id: u.id, planner: await unitPlanner(c, u.ext_id!) });
      }
    } catch (e) {
      const st = e instanceof MbError ? e.status : 0;
      if (st === 401 || st === 403)
        return reply.code(502).send({ ok: false, reason: "token_refused" });
      if (!read.length) return reply.code(502).send({ ok: false, reason: "managebac_unreachable" });
    }
    return caller.write<unknown>(
      "POST /v1/school/managebac/units",
      { next: B.data.next, n: read.length },
      async (tx) => {
        const now = new Date(caller.now());
        for (const r of read) {
          const u = await sql<{ programme_id: string; extra: unknown }>`
            select s.programme_id, u.extra from k12_unit u
              join k12_course k on k.course_ref = u.course_ref
              join k12_subject s on s.id = k.subject_id
             where u.id = ${r.id}`.execute(tx);
          const row = u.rows[0];
          const t = row ? await unitTemplateOf(tx, row.programme_id) : null;
          const description = (row?.extra as { description?: string } | null)?.description ?? "";
          const m = t && r.planner ? mapPlanner(r.planner, description, t.template) : null;
          await tx
            .updateTable("k12_unit")
            .set({
              answers: JSON.stringify(m?.answers ?? {}),
              extra: JSON.stringify({ description, more: m?.extra ?? [] }),
              detail_at: now,
              updated_at: now,
              revision: sql`revision + 1`,
            })
            .where("id", "=", r.id)
            .execute();
        }
        out.details = read.length;
        out.left = await planLeft(tx);
        out.next = out.left ? { phase: "detail", run: at.run } : null;
        out.phase = out.left ? "detail" : "done";
        return {
          status: 200,
          body: { ok: true, units: out },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-units-planner" },
            outcome: "allowed" as const,
            after: { read: read.length, left: out.left },
          },
        };
      },
    );
  });

  // ── coursework: each class's published tasks ───────────────────────────────────────────────
  app.secured("POST", "/v1/school/managebac/tasks", async (caller, req, reply) => {
    if (await gate(caller, reply)) return;
    const B = z
      .object({ offset: z.number().int().min(0).max(100_000) })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const started = Date.now();
    const c = await deps.client(caller, started + DEADLINE_MS);
    if (!c) return reply.code(409).send({ ok: false, reason: "not_connected" });
    // this year's classes that came from ManageBac
    const classes = await caller.tenant(
      async (tx) =>
        (
          await sql<{ ext_id: string; class_id: string }>`
            select e.ext_id, k.class_id from k12_ext e
              join k12_class k on k.class_id = e.ogc_id
              join k12_year y on y.id = k.year_id and y.is_current
             where e.source = 'managebac' and e.kind = 'class'
             order by e.ext_id`.execute(tx)
        ).rows,
    );
    const got: { classId: string; tasks: Awaited<ReturnType<typeof classTasks>> }[] = [];
    let i = B.data.offset;
    let unread = 0;
    for (; i < classes.length; i++) {
      if (got.length + unread && Date.now() - started > BUDGET_MS) break;
      try {
        got.push({ classId: classes[i]!.class_id, tasks: await classTasks(c, classes[i]!.ext_id) });
      } catch (e) {
        const st = e instanceof MbError ? e.status : 0;
        if (st === 401 || st === 403)
          return reply.code(502).send({ ok: false, reason: "token_refused" });
        unread++;
        if (st === 0) {
          i++;
          break; // out of time: the next call goes on
        }
      }
    }
    return caller.write<unknown>(
      "POST /v1/school/managebac/tasks",
      { offset: B.data.offset, n: got.length },
      async (tx) => {
        const now = new Date(caller.now());
        let n = 0;
        for (const g of got) {
          const keep = g.tasks.map((t) => t.id);
          // CP-3: the class's own OGC tasks are not ManageBac's to remove
          let del = tx
            .deleteFrom("k12_task")
            .where("class_id", "=", g.classId)
            .where("source", "=", "managebac");
          if (keep.length) del = del.where("ext_id", "not in", keep);
          await del.execute();
          for (const t of g.tasks) {
            const v = {
              class_id: g.classId,
              title: t.title,
              kind: t.kind,
              category: t.category,
              due_at: t.dueAt ? new Date(t.dueAt) : null,
              notes: t.notes,
              dropbox: t.dropbox,
              fetched_at: now,
            };
            await tx
              .insertInto("k12_task")
              .values({
                org_id: sql`ogc_current_org()` as never,
                id: randomUUID(),
                ext_id: t.id,
                ...v,
              })
              .onConflict((oc) => oc.columns(["org_id", "ext_id"]).doUpdateSet(v))
              .execute();
            n++;
          }
        }
        const r: TasksRead = {
          done: got.length,
          total: classes.length,
          next: i < classes.length ? i : null,
          tasks: n,
          unread,
        };
        return {
          status: 200,
          body: { ok: true, tasks: r },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-tasks" },
            outcome: "allowed" as const,
            after: { offset: B.data.offset, classes: got.length, tasks: n, unread },
          },
        };
      },
    );
  });

  /*
   * K12-3a (owner 28/12): the gradebooks, read only — each class of this year × each term of its
   * year that has begun (a learner's result shows in every term holding the task: kept once).
   * Results entered in OGC are never overwritten.
   */
  app.secured("POST", "/v1/school/managebac/grades", async (caller, req, reply) => {
    if (await gate(caller, reply)) return;
    const B = z
      .object({ offset: z.number().int().min(0).max(100_000) })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const started = Date.now();
    const c = await deps.client(caller, started + DEADLINE_MS);
    if (!c) return reply.code(409).send({ ok: false, reason: "not_connected" });
    const today = new Date(caller.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const pairs = await caller.tenant(
      async (tx) =>
        (
          await sql<{ class_ext: string; class_id: string; term_ext: string }>`
            select e.ext_id as class_ext, k.class_id, te.ext_id as term_ext
              from k12_ext e
              join k12_class k on k.class_id = e.ogc_id
              join k12_year y on y.id = k.year_id and y.is_current
              join k12_term t on t.year_id = k.year_id and t.starts_on <= ${today}::date
              join k12_ext te on te.source = 'managebac' and te.kind = 'term' and te.ogc_id = t.id::text
             where e.source = 'managebac' and e.kind = 'class'
             order by e.ext_id, te.ext_id`.execute(tx)
        ).rows,
    );
    const got: { classId: string; rows: Awaited<ReturnType<typeof classTermGrades>> }[] = [];
    let i = B.data.offset;
    let unread = 0;
    for (; i < pairs.length; i++) {
      if (got.length + unread && Date.now() - started > BUDGET_MS) break;
      const p = pairs[i]!;
      try {
        got.push({ classId: p.class_id, rows: await classTermGrades(c, p.class_ext, p.term_ext) });
      } catch (e) {
        const st = e instanceof MbError ? e.status : 0;
        if (st === 401 || st === 403)
          return reply.code(502).send({ ok: false, reason: "token_refused" });
        unread++;
        if (st === 0) {
          i++;
          break;
        }
      }
    }
    return caller.write<unknown>(
      "POST /v1/school/managebac/grades",
      { offset: B.data.offset, n: got.length },
      async (tx) => {
        const now = new Date(caller.now());
        const learners = new Map(
          (
            await tx
              .selectFrom("k12_ext")
              .select(["ext_id", "ogc_id"])
              .where("source", "=", "managebac")
              .where("kind", "=", "student")
              .execute()
          ).map((r) => [r.ext_id, r.ogc_id]),
        );
        let n = 0;
        for (const g of got) {
          const tasks = new Map(
            (
              await tx
                .selectFrom("k12_task")
                .select(["id", "ext_id"])
                .where("class_id", "=", g.classId)
                .where("source", "=", "managebac")
                .execute()
            ).map((t) => [t.ext_id!, t.id]),
          );
          for (const r of g.rows) {
            const learner = learners.get(r.student);
            if (!learner) continue;
            for (const cell of r.cells) {
              const task = tasks.get(cell.task);
              if (!task) continue;
              const v = {
                points: cell.points,
                max_points: cell.maxPoints,
                mark: cell.mark,
                levels: JSON.stringify(cell.levels),
                status: cell.status,
                comment: cell.comment,
                graded_at: cell.at ? new Date(cell.at) : null,
                fetched_at: now,
                updated_by: ACTOR,
                updated_at: now,
              };
              await tx
                .insertInto("k12_result")
                .values({
                  org_id: sql`ogc_current_org()` as never,
                  id: randomUUID(),
                  task_id: task,
                  learner_id: learner,
                  source: "managebac",
                  ...v,
                })
                .onConflict((oc) =>
                  oc
                    .columns(["org_id", "task_id", "learner_id"])
                    .doUpdateSet(v)
                    .where("k12_result.source", "=", "managebac"),
                )
                .execute();
              n++;
            }
          }
        }
        const r: GradesRead = {
          done: got.length,
          total: pairs.length,
          next: i < pairs.length ? i : null,
          results: n,
          unread,
        };
        return {
          status: 200,
          body: { ok: true, grades: r },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-grades" },
            outcome: "allowed" as const,
            after: { offset: B.data.offset, classTerms: got.length, results: n, unread },
          },
        };
      },
    );
  });
}

const planLeft = async (tx: TenantTx) =>
  Number(
    (
      await tx
        .selectFrom("k12_unit")
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .where("source", "=", "managebac")
        .where("archived_at", "is", null)
        .where("detail_at", "is", null)
        .executeTakeFirst()
    )?.n ?? 0,
  );

/**
 * The units of one list part: their course (made when new), their classes, the classes' course.
 * Written in a few statements for the whole part (a part is up to 200 units).
 */
async function writeUnits(tx: TenantTx, caller: Caller, units: MbUnit[], run: string) {
  const now = new Date(caller.now());
  const [ext, subjects, grades, classes] = await Promise.all([
    tx
      .selectFrom("k12_ext")
      .select(["kind", "ext_id", "ogc_id"])
      .where("source", "=", "managebac")
      .where("kind", "in", ["subject", "class"])
      .execute(),
    tx.selectFrom("k12_subject").select(["id", "name", "programme_id"]).execute(),
    tx.selectFrom("k12_grade").select(["id", "programme_id", "number", "label"]).execute(),
    sql<{ class_id: string }>`
      select k.class_id from k12_class k join k12_year y on y.id = k.year_id and y.is_current`
      .execute(tx)
      .then((r) => new Set(r.rows.map((x) => x.class_id))),
  ]);
  const subjectOf = new Map(
    ext.filter((x) => x.kind === "subject").map((x) => [x.ext_id, x.ogc_id]),
  );
  const classOf = new Map(ext.filter((x) => x.kind === "class").map((x) => [x.ext_id, x.ogc_id]));
  const subjectById = new Map(subjects.map((x) => [x.id, x]));

  // where each unit goes (units whose subject was not imported are skipped)
  const placed: { u: MbUnit; ref: string; classes: string[] }[] = [];
  const courseCache = new Map<string, string>();
  let skipped = 0;
  for (const u of units) {
    const subjectId = u.subjectId ? subjectOf.get(u.subjectId) : undefined;
    const subject = subjectId ? subjectById.get(subjectId) : undefined;
    if (!subject) {
      skipped++;
      continue;
    }
    // ManageBac's grade_number is the grade + 1 (Grade 1 = 2, DP 1 = 12)
    const grade =
      u.gradeNumber !== null
        ? grades.find(
            (g) => g.programme_id === subject.programme_id && g.number === u.gradeNumber! - 1,
          )
        : undefined;
    const key = `${subject.id}|${grade?.id ?? ""}`;
    let ref = courseCache.get(key);
    if (!ref) {
      ref = await courseFor(tx, subject, grade ?? null, now);
      courseCache.set(key, ref);
    }
    // this year's classes using the unit (ManageBac's list also keeps old classes)
    const cls = [
      ...new Set(
        u.classIds.map((x) => classOf.get(x)).filter((x): x is string => !!x && classes.has(x)),
      ),
    ];
    placed.push({ u, ref, classes: cls });
  }
  if (!placed.length) return { seen: 0, skipped };

  const had = new Map(
    (
      await tx
        .selectFrom("k12_unit")
        .select(["id", "ext_id", "ext_updated", "course_ref"])
        .where(
          "ext_id",
          "in",
          placed.map((p) => p.u.id),
        )
        .execute()
    ).map((x) => [x.ext_id!, x]),
  );
  const last = new Map(
    (
      await tx
        .selectFrom("k12_unit")
        .select(["course_ref", (eb) => eb.fn.max("position").as("p")])
        .where("course_ref", "in", [...new Set(placed.map((p) => p.ref))])
        .groupBy("course_ref")
        .execute()
    ).map((x) => [x.course_ref, Number(x.p ?? -1)]),
  );
  const fresh: Record<string, unknown>[] = [];
  const ids = new Map<string, string>();
  for (const p of placed) {
    const h = had.get(p.u.id);
    const extra = JSON.stringify({ description: p.u.description, more: [] });
    if (h) {
      ids.set(p.u.id, h.id);
      const changed = h.ext_updated !== p.u.updatedAt || h.course_ref !== p.ref;
      await tx
        .updateTable("k12_unit")
        .set({
          course_ref: p.ref,
          title: p.u.title,
          weeks: p.u.weeks,
          starts_on: p.u.startsOn,
          ext_updated: p.u.updatedAt,
          seen_run: run,
          archived_at: null,
          ...(changed ? { detail_at: null, extra, updated_at: now } : {}),
        })
        .where("id", "=", h.id)
        .execute();
    } else {
      const id = randomUUID();
      ids.set(p.u.id, id);
      const pos = (last.get(p.ref) ?? -1) + 1;
      last.set(p.ref, pos);
      fresh.push({
        org_id: sql`ogc_current_org()`,
        id,
        course_ref: p.ref,
        title: p.u.title,
        position: pos,
        weeks: p.u.weeks,
        answers: JSON.stringify({}),
        created_by: ACTOR,
        updated_by: ACTOR,
        updated_by_name: "ManageBac",
        updated_at: now,
        source: "managebac",
        ext_id: p.u.id,
        ext_updated: p.u.updatedAt,
        starts_on: p.u.startsOn,
        extra,
        seen_run: run,
      });
    }
  }
  for (let i = 0; i < fresh.length; i += 200)
    await tx
      .insertInto("k12_unit")
      .values(fresh.slice(i, i + 200) as never)
      .execute();

  // the classes using each unit, then the classes follow the course unless they follow another
  const unitIds = [...ids.values()];
  await tx.deleteFrom("k12_unit_class").where("unit_id", "in", unitIds).execute();
  const links = placed.flatMap((p) =>
    p.classes.map((class_id) => ({
      org_id: sql`ogc_current_org()` as never,
      unit_id: ids.get(p.u.id)!,
      class_id,
    })),
  );
  for (let i = 0; i < links.length; i += 500)
    await tx
      .insertInto("k12_unit_class")
      .values(links.slice(i, i + 500))
      .onConflict((oc) => oc.doNothing())
      .execute();
  const follow = new Map<string, string>();
  for (const p of placed) for (const c of p.classes) if (!follow.has(c)) follow.set(c, p.ref);
  if (follow.size)
    await tx
      .insertInto("k12_class_course")
      .values(
        [...follow].map(([class_id, course_ref]) => ({
          org_id: sql`ogc_current_org()` as never,
          class_id,
          course_ref,
          set_by: ACTOR,
          set_at: now,
        })),
      )
      .onConflict((oc) => oc.columns(["org_id", "class_id"]).doNothing())
      .execute();
  return { seen: placed.length, skipped };
}

/** The ManageBac course of a subject and grade (made on first use, owned by "ManageBac"). */
async function courseFor(
  tx: TenantTx,
  subject: { id: string; name: string; programme_id: string },
  grade: { id: string; label: string } | null,
  now: Date,
): Promise<string> {
  let q = tx.selectFrom("k12_mb_course").select("course_ref").where("subject_id", "=", subject.id);
  q = grade ? q.where("grade_id", "=", grade.id) : q.where("grade_id", "is", null);
  const had = await q.executeTakeFirst();
  if (had) return had.course_ref;
  const taken = new Set(
    (await tx.selectFrom("authored_course").select("ref").execute()).map((r) => r.ref),
  );
  let n = taken.size + 1;
  while (taken.has(`CS-${String(n).padStart(3, "0")}`)) n++;
  const ref = `CS-${String(n).padStart(3, "0")}`;
  const title = `${subject.name}${grade ? ` · ${grade.label}` : ""}`.slice(0, 120);
  const content: CourseContent = {
    title,
    level: grade?.label ?? subject.name.slice(0, 40),
    summary: "Units from ManageBac.",
    lessons: [{ id: "l1", title: "Lesson 1", blocks: [] }],
  };
  await tx
    .insertInto("authored_course")
    .values({
      org_id: sql`ogc_current_org()`,
      ref,
      owner_teacher_id: null,
      owner_principal_id: ACTOR,
      owner_name: "ManageBac",
      draft: JSON.stringify(content),
      revision: 1,
      editors: JSON.stringify([]),
      updated_at: now,
    } as never)
    .execute();
  await tx
    .insertInto("k12_course")
    .values({
      org_id: sql`ogc_current_org()` as never,
      course_ref: ref,
      subject_id: subject.id,
      grade_id: grade?.id ?? null,
      set_by: ACTOR,
      set_at: now,
    })
    .execute();
  await tx
    .insertInto("k12_mb_course")
    .values({
      org_id: sql`ogc_current_org()` as never,
      subject_id: subject.id,
      grade_id: grade?.id ?? null,
      course_ref: ref,
    })
    .execute();
  return ref;
}

/** Units ManageBac no longer lists: archived — unless that is more than 20 % of them. */
async function archiveGone(tx: TenantTx, run: string): Promise<number | null> {
  const r = await sql<{ live: number; gone: number }>`
    select count(*)::int as live,
           count(*) filter (where seen_run is distinct from ${run})::int as gone
      from k12_unit where source = 'managebac' and archived_at is null`.execute(tx);
  const { live, gone } = r.rows[0]!;
  if (!gone) return 0;
  if (gone > live * ARCHIVE_GUARD && live > 5) return null;
  await sql`
    update k12_unit set archived_at = now()
     where source = 'managebac' and archived_at is null and seen_run is distinct from ${run}`.execute(
    tx,
  );
  return gone;
}

/** The units of the ManageBac courses in the order they start (OGC units after, as they were). */
async function orderCourses(tx: TenantTx) {
  await sql`
    update k12_unit u set position = o.n - 1
      from (select id, row_number() over (
              partition by course_ref
              order by archived_at is not null, source <> 'managebac', starts_on nulls last, position, title) as n
              from k12_unit
             where course_ref in (select course_ref from k12_mb_course)) o
     where o.id = u.id and u.position <> o.n - 1`.execute(tx);
}
