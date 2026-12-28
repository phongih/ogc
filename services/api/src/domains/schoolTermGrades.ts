/*
 * K12-3c (owner 28/12): term grades — the teacher sets them, OGC suggests.
 *
 *  - Per class, term of the year and learner: MYP a level per criterion (0–8) and, with all four,
 *    the 1–7 grade from the programme's boundaries (the total /32); PYP a level per strand; DP a
 *    1–7 grade.
 *  - OGC's suggestion comes from the term's results (the summative ones when the term has any):
 *    the level met most often, among equals the most recent. Never an average: it is the
 *    teacher's judgement (design doc §9.3).
 *  - draft → final; a final grade is reopened on purpose (audited).
 *  - The coordinator (manager, administrators, QA) follows which classes have set their grades,
 *    and sets the MYP boundaries of the year (default: SNA's report cards, IB's bands).
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  gradeFor,
  MYP_BOUNDARIES,
  SCALE_RANGE,
  suggestLevel,
  type ClassTermGrades,
  type CriterionScale,
  type GradeBoundary,
  type TermGradeEvidence,
  type TermGradeRow,
  type TermGradesStatus,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";
import { ownsClass } from "./attendance.js";
import { mayLinkTasks, taskPlanOf } from "./classTaskLinks.js";

const VN = 7 * 3600_000;
type Term = { id: string; label: string; from: string; to: string };

async function classMeta(tx: TenantTx, classId: string) {
  return (
    await sql<{ preset: string; year_id: string; programme_id: string; subject_id: string }>`
      select g.preset, k.year_id, y.programme_id, k.subject_id
        from k12_class k join k12_year y on y.id = k.year_id
        join k12_programme g on g.id = y.programme_id
       where k.class_id = ${classId}`.execute(tx)
  ).rows[0];
}
async function termsOf(tx: TenantTx, yearId: string): Promise<Term[]> {
  return (
    await sql<Term>`
      select id, label, to_char(starts_on, 'YYYY-MM-DD') as "from", to_char(ends_on, 'YYYY-MM-DD') as "to"
        from k12_term where year_id = ${yearId} order by starts_on, ends_on desc`.execute(tx)
  ).rows;
}
/** the term running today (the shortest, a quarter before its semester), else the last begun */
function termNow(terms: Term[], today: string): Term | null {
  const running = terms
    .filter((t) => t.from <= today && t.to >= today)
    .sort(
      (a, b) => Date.parse(a.to) - Date.parse(a.from) - (Date.parse(b.to) - Date.parse(b.from)),
    );
  return running[0] ?? terms.filter((t) => t.from <= today).at(-1) ?? terms[0] ?? null;
}
async function boundariesOf(
  tx: TenantTx,
  preset: string,
  programme: string,
  year: string,
): Promise<GradeBoundary[] | null> {
  const b = await tx
    .selectFrom("k12_boundaries")
    .select("bands")
    .where("programme_id", "=", programme)
    .where("year_id", "=", year)
    .executeTakeFirst();
  if (b) return b.bands as GradeBoundary[];
  return preset === "ib_myp" ? MYP_BOUNDARIES : null;
}
const scaleOf = (preset: string): ClassTermGrades["gradeScale"] =>
  preset === "ib_myp" ? "myp" : preset === "ib_dp" ? "dp" : "levels";

export function registerSchoolTermGrades(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  // ── a class's term grades, with OGC's suggestions and the term's evidence ───────────────────
  app.secured("GET", "/v1/classes/:id/term-grades", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const want = String((req.query as { term?: string }).term ?? "");
    const out = await caller.tenant(async (tx): Promise<ClassTermGrades | "denied" | null> => {
      if (!(await ownsClass(tx, caller, id))) return null;
      const meta = await classMeta(tx, id);
      if (!meta) return null;
      const plan = await taskPlanOf(tx, id);
      if (!(await mayLinkTasks(tx, caller, id, plan))) return "denied";
      const today = new Date(caller.now() + VN).toISOString().slice(0, 10);
      const terms = await termsOf(tx, meta.year_id);
      const term = terms.find((t) => t.id === want) ?? termNow(terms, today);
      const criteria = (
        await tx
          .selectFrom("k12_criterion")
          .select(["code", "name", "scale"])
          .where("subject_id", "=", meta.subject_id)
          .where("active", "=", true)
          .orderBy("sort")
          .orderBy("code")
          .execute()
      ).map((c) => ({ code: c.code.toUpperCase(), name: c.name, scale: c.scale }));
      const learners = (
        await sql<{ id: string; name: string }>`
          select l.id, l.display_name as name from roster r join learner l on l.id = r.learner_id
           where r.class_id = ${id} order by l.display_name`.execute(tx)
      ).rows;
      const boundaries = await boundariesOf(tx, meta.preset, meta.programme_id, meta.year_id);
      const gradeScale = scaleOf(meta.preset);
      const rows: TermGradeRow[] = [];
      if (term) {
        // the term's results: tasks due within it (summative ones when there are any)
        const res = (
          await sql<{
            learner_id: string;
            title: string;
            kind: string;
            due: string | null;
            levels: unknown;
            mark: string | null;
          }>`
            select r.learner_id, t.title, t.kind,
                   to_char(t.due_at at time zone 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') as due,
                   r.levels, r.mark
              from k12_result r join k12_task t on t.id = r.task_id
             where t.class_id = ${id} and r.status = 'graded' and t.due_at is not null
               and (t.due_at at time zone 'Asia/Ho_Chi_Minh')::date between ${term.from}::date and ${term.to}::date
             order by t.due_at`.execute(tx)
        ).rows;
        const summative = res.some((r) => r.kind === "summative");
        const used = summative ? res.filter((r) => r.kind === "summative") : res;
        const set = new Map(
          (
            await tx
              .selectFrom("k12_term_grade")
              .selectAll()
              .where("class_id", "=", id)
              .where("term_id", "=", term.id)
              .execute()
          ).map((g) => [g.learner_id, g]),
        );
        const names = new Map(
          (
            await sql<{ id: string; name: string }>`
              select principal_id as id, display_name as name from staff_member
              union all select coalesce(principal_id, id), name from teacher`.execute(tx)
          ).rows.map((r) => [r.id, r.name]),
        );
        for (const l of learners) {
          const mine = used.filter((r) => r.learner_id === l.id);
          const g = set.get(l.id);
          const setLevels = new Map(
            ((g?.levels as { code: string; score: number }[]) ?? []).map((x) => [x.code, x.score]),
          );
          const levels: TermGradeRow["levels"] = {};
          for (const c of criteria) {
            const evidence: TermGradeEvidence[] = [];
            for (const r of mine)
              for (const x of (r.levels as { code: string; score: number }[]) ?? [])
                if (x.code.toUpperCase() === c.code)
                  evidence.push({ task: r.title, due: r.due, score: x.score });
            levels[c.code] = {
              set: setLevels.get(c.code) ?? null,
              suggested: suggestLevel(evidence.map((e) => e.score)),
              evidence,
            };
          }
          let suggested: string | null = null;
          if (gradeScale === "myp" && criteria.length) {
            const s = criteria.map((c) => levels[c.code]!.suggested);
            if (s.every((x) => x !== null))
              suggested = gradeFor(
                s.reduce((a, b) => a! + b!, 0),
                boundaries,
              );
          } else if (gradeScale === "dp") {
            const marks = mine
              .map((r) => Number(r.mark))
              .filter((x) => Number.isInteger(x) && x >= 1 && x <= 7);
            const m = suggestLevel(marks);
            suggested = m === null ? null : String(m);
          }
          const setVals = criteria.map((c) => setLevels.get(c.code));
          const total =
            gradeScale === "myp" && criteria.length && setVals.every((x) => x !== undefined)
              ? setVals.reduce((a, b) => a! + b!, 0)!
              : null;
          rows.push({
            learnerId: l.id,
            name: l.name,
            state: g?.state ?? null,
            levels,
            grade: { set: g?.grade ?? null, suggested },
            total,
            comment: g?.comment ?? null,
            setBy: g ? (names.get(g.set_by) ?? g.set_by) : null,
            setAt: g ? new Date(g.set_at).toISOString() : null,
          });
        }
      }
      return {
        classId: id,
        preset: meta.preset,
        terms,
        term: term ?? null,
        criteria,
        boundaries,
        gradeScale,
        rows,
        canSet: true,
      };
    });
    if (out === "denied") return reply.code(403).send({ error: "not_allowed" });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // ── set (draft), finalise or reopen ──────────────────────────────────────────────────────────
  const Body = z
    .object({
      term: z.string().uuid(),
      rows: z
        .array(
          z
            .object({
              learnerId: z.string().min(1).max(64),
              levels: z
                .array(z.object({ code: z.string().min(1).max(12), score: z.number().int() }))
                .max(12)
                .default([]),
              grade: z.string().trim().max(12).nullable().optional(),
              comment: z.string().trim().max(8000).nullable().optional(),
            })
            .strict(),
        )
        .max(200)
        .default([]),
      finalise: z.boolean().optional(),
      reopen: z.array(z.string().min(1).max(64)).max(200).optional(),
    })
    .strict();
  app.secured("POST", "/v1/classes/:id/term-grades", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const B = Body.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/classes/${id}/term-grades`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "class:term-grades",
        resource: { classId: id, term: b.term },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      const meta = await classMeta(tx, id);
      if (!meta) return no("not_found", 404);
      const plan = await taskPlanOf(tx, id);
      if (!(await mayLinkTasks(tx, caller, id, plan))) return no("not_allowed", 403);
      const term = (await termsOf(tx, meta.year_id)).find((t) => t.id === b.term);
      if (!term) return no("not_found", 404);
      const scales = new Map<string, CriterionScale>(
        (
          await tx
            .selectFrom("k12_criterion")
            .select(["code", "scale"])
            .where("subject_id", "=", meta.subject_id)
            .where("active", "=", true)
            .execute()
        ).map((c) => [c.code.toUpperCase(), c.scale]),
      );
      const roster = new Set(
        (
          await tx.selectFrom("roster").select("learner_id").where("class_id", "=", id).execute()
        ).map((r) => r.learner_id),
      );
      const had = new Map(
        (
          await tx
            .selectFrom("k12_term_grade")
            .select(["learner_id", "state"])
            .where("class_id", "=", id)
            .where("term_id", "=", b.term)
            .execute()
        ).map((g) => [g.learner_id, g.state]),
      );
      const gradeScale = scaleOf(meta.preset);
      const boundaries = await boundariesOf(tx, meta.preset, meta.programme_id, meta.year_id);
      for (const r of b.rows) {
        if (!roster.has(r.learnerId)) return no("not_in_class");
        if (had.get(r.learnerId) === "final" && !b.reopen?.includes(r.learnerId))
          return no("final", 409);
        for (const l of r.levels) {
          const sc = scales.get(l.code.toUpperCase());
          if (!sc) return no("criterion_not_of_subject");
          if (l.score < SCALE_RANGE[sc].min || l.score > SCALE_RANGE[sc].max)
            return no("level_out_of_scale");
        }
        if (gradeScale === "dp" && r.grade && !/^[1-7]$/.test(r.grade)) return no("grade_1_7");
      }
      const now = new Date(caller.now());
      const me = caller.ctx.principalId;
      for (const l of b.reopen ?? [])
        await tx
          .updateTable("k12_term_grade")
          .set({ state: "draft", set_by: me, set_at: now })
          .where("class_id", "=", id)
          .where("term_id", "=", b.term)
          .where("learner_id", "=", l)
          .execute();
      for (const r of b.rows) {
        const levels = r.levels.map((l) => ({ code: l.code.toUpperCase(), score: l.score }));
        // MYP: the grade is the total's, once all criteria are set
        const codes = [...scales.keys()];
        const total =
          gradeScale === "myp" &&
          codes.length &&
          codes.every((c) => levels.some((l) => l.code === c))
            ? levels.filter((l) => codes.includes(l.code)).reduce((a, l) => a + l.score, 0)
            : null;
        const grade = gradeScale === "myp" ? gradeFor(total, boundaries) : (r.grade ?? null);
        const v = {
          levels: JSON.stringify(levels),
          grade,
          comment: r.comment || null,
          state: b.finalise ? ("final" as const) : ("draft" as const),
          set_by: me,
          set_at: now,
        };
        await tx
          .insertInto("k12_term_grade")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            class_id: id,
            term_id: b.term,
            learner_id: r.learnerId,
            ...v,
          })
          .onConflict((oc) =>
            oc.columns(["org_id", "class_id", "term_id", "learner_id"]).doUpdateSet(v),
          )
          .execute();
      }
      return {
        status: 200,
        body: { ok: true, saved: b.rows.length, reopened: b.reopen?.length ?? 0 },
        audit: audit("allowed", {
          after: { saved: b.rows.length, final: !!b.finalise, reopened: b.reopen ?? [] },
        }),
      };
    });
  });

  // ── the coordinator's view: which classes have set their term grades ────────────────────────
  app.secured("GET", "/v1/school/term-grades", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const q = (req.query ?? {}) as { year?: string; term?: string };
    if (!z.string().uuid().safeParse(q.year).success)
      return reply.code(400).send({ error: "invalid" });
    const out = await caller.tenant(async (tx): Promise<TermGradesStatus | "denied" | null> => {
      const y = await tx
        .selectFrom("k12_year as y")
        .innerJoin("k12_programme as g", "g.id", "y.programme_id")
        .select(["y.id", "y.programme_id", "g.preset"])
        .where("y.id", "=", q.year!)
        .executeTakeFirst();
      if (!y) return null;
      const sc = await academicScope(tx, caller);
      if (!sc.programmes.has(y.programme_id) && !sc.qa) return "denied";
      const today = new Date(caller.now() + VN).toISOString().slice(0, 10);
      const terms = await termsOf(tx, y.id);
      const term = terms.find((t) => t.id === q.term) ?? termNow(terms, today);
      const classes = (
        await sql<{
          class_id: string;
          name: string;
          subject: string;
          teacher: string | null;
          learners: number;
          final: number;
          draft: number;
        }>`
          select k.class_id, c.name, s.name as subject, t.name as teacher,
                 (select count(*)::int from roster r where r.class_id = k.class_id) as learners,
                 (select count(*)::int from k12_term_grade g where g.class_id = k.class_id
                    and g.term_id = ${term?.id ?? null}::uuid and g.state = 'final') as final,
                 (select count(*)::int from k12_term_grade g where g.class_id = k.class_id
                    and g.term_id = ${term?.id ?? null}::uuid and g.state = 'draft') as draft
            from k12_class k join class c on c.id = k.class_id
            join k12_subject s on s.id = k.subject_id
            left join teacher t on t.id = c.teacher_id
           where k.year_id = ${y.id}
           order by s.name, c.name`.execute(tx)
      ).rows;
      return {
        yearId: y.id,
        terms,
        term: term?.id ?? null,
        classes: classes.map((c) => ({
          classId: c.class_id,
          name: c.name,
          subject: c.subject,
          teachers: c.teacher ? [c.teacher] : [],
          learners: c.learners,
          final: c.final,
          draft: c.draft,
        })),
        boundaries: await boundariesOf(tx, y.preset, y.programme_id, y.id),
        canSetBoundaries: sc.programmes.has(y.programme_id),
      };
    });
    if (out === "denied") return reply.code(403).send({ error: "not_allowed" });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // the year's grade boundaries of a programme (MYP total → 1–7): its coordinator
  app.secured("POST", "/v1/school/boundaries", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = z
      .object({
        yearId: z.string().uuid(),
        bands: z
          .array(
            z.object({
              grade: z.string().trim().min(1).max(4),
              min: z.number().int().min(0).max(1000),
            }),
          )
          .min(1)
          .max(12),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    if (new Set(b.bands.map((x) => x.min)).size !== b.bands.length)
      return reply.code(422).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>("POST /v1/school/boundaries", b, async (tx) => {
      const y = await tx
        .selectFrom("k12_year")
        .select(["id", "programme_id"])
        .where("id", "=", b.yearId)
        .executeTakeFirst();
      if (!y)
        return {
          status: 404,
          body: { ok: false, reason: "not_found" },
          audit: {
            action: "school:manage",
            resource: { step: "boundaries" },
            outcome: "denied" as const,
          },
        };
      if (!(await academicScope(tx, caller)).programmes.has(y.programme_id))
        return {
          status: 403,
          body: { ok: false, reason: "not_allowed" },
          audit: {
            action: "school:manage",
            resource: { step: "boundaries" },
            outcome: "denied" as const,
          },
        };
      const bands = [...b.bands].sort((x, z2) => z2.min - x.min);
      const v = {
        bands: JSON.stringify(bands),
        set_by: caller.ctx.principalId,
        set_at: new Date(caller.now()),
      };
      await tx
        .insertInto("k12_boundaries")
        .values({ org_id: caller.ctx.orgId, programme_id: y.programme_id, year_id: y.id, ...v })
        .onConflict((oc) => oc.columns(["org_id", "programme_id", "year_id"]).doUpdateSet(v))
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: "school:manage",
          resource: { step: "boundaries" },
          outcome: "allowed" as const,
          after: { year: y.id, bands },
        },
      };
    });
  });
}
