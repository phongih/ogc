/*
 * CP-2 (owner 27/12, design OGC_K12_Ke_hoach_chuong_trinh_va_QA §2.2–2.3).
 *
 *  - Frame: the programme's coordinator (the academic manager, the administrators) sets, for a
 *    subject and grade in a school year, how many units and weeks, how often each criterion is
 *    assessed summatively, the share of the grade's standards to cover, and the due dates.
 *  - Year plan: a Course Studio course of the subject and grade (its units are the plan). The
 *    Subject Lead (or the coordinator) picks it and submits it; the coordinator approves it, or
 *    sends it back with a note; the one who submitted does not approve. On approval, the classes of
 *    the subject and grade that have no course of their own follow the plan's course.
 *  - Check: the plan's units against its frame, for the Subject Lead, the coordinator and QA.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import type { CurriculumFrame, PlanCheck, PlansView, PlanState, YearPlan } from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope, leadsSubject, type AcademicScope } from "./academicScope.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ZERO = "00000000-0000-0000-0000-000000000000";

interface Place {
  year_id: string;
  subject_id: string;
  grade_id: string | null;
}

export function registerSchoolPlans(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const yearOf = (tx: TenantTx, id: string) =>
    tx
      .selectFrom("k12_year")
      .select([
        "id",
        "programme_id",
        "label",
        "is_current",
        sql<string>`to_char(starts_on, 'YYYY-MM-DD')`.as("starts"),
        sql<string>`to_char(ends_on, 'YYYY-MM-DD')`.as("ends"),
      ])
      .where("id", "=", id)
      .executeTakeFirst();
  const subjectOf = (tx: TenantTx, id: string) =>
    tx
      .selectFrom("k12_subject")
      .select(["id", "programme_id", "group_name", "name", "grades"])
      .where("id", "=", id)
      .executeTakeFirst();
  /** the grade belongs to the subject's programme (null: no grade) */
  const gradeOk = async (tx: TenantTx, programme: string, grade: string | null) =>
    !grade ||
    !!(await tx
      .selectFrom("k12_grade")
      .select("id")
      .where("id", "=", grade)
      .where("programme_id", "=", programme)
      .executeTakeFirst());
  const samePlace = (gradeId: string | null) =>
    sql<boolean>`coalesce(grade_id, ${ZERO}::uuid) = coalesce(${gradeId}::uuid, ${ZERO}::uuid)`;

  // ── read ──────────────────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/school/plans", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const yearId = String((req.query as { year?: string }).year ?? "");
    if (!z.string().uuid().safeParse(yearId).success)
      return reply.code(400).send({ error: "invalid" });
    const v = await caller.tenant(async (tx): Promise<PlansView | null> => {
      const y = await yearOf(tx, yearId);
      if (!y) return null;
      const sc = await academicScope(tx, caller);
      const grades = await tx
        .selectFrom("k12_grade")
        .select(["id", "number", "label"])
        .where("programme_id", "=", y.programme_id)
        .orderBy("number")
        .execute();
      const subjects = await tx
        .selectFrom("k12_subject")
        .select(["id", "programme_id", "name", "group_name", "grades"])
        .where("programme_id", "=", y.programme_id)
        .where("active", "=", true)
        .orderBy("group_name")
        .orderBy("name")
        .execute();
      const rows: PlansView["rows"] = [];
      for (const s of subjects) {
        const gs = grades.filter((g) => s.grades.includes(g.number));
        if (!gs.length)
          rows.push({
            subjectId: s.id,
            subject: s.name,
            group: s.group_name,
            gradeId: null,
            grade: null,
          });
        for (const g of gs)
          rows.push({
            subjectId: s.id,
            subject: s.name,
            group: s.group_name,
            gradeId: g.id,
            grade: g.label,
          });
      }
      const frames = await framesOf(tx, yearId);
      const plans = await tx
        .selectFrom("k12_plan as p")
        .innerJoin("authored_course as c", "c.ref", "p.course_ref")
        .select([
          "p.id",
          "p.subject_id",
          "p.grade_id",
          "p.course_ref",
          "p.state",
          "p.submitted_by",
          "p.submitted_at",
          "p.decided_by",
          "p.decided_at",
          "p.return_note",
          sql<string>`coalesce(c.draft->>'title', p.course_ref)`.as("title"),
        ])
        .where("p.year_id", "=", yearId)
        .where("p.state", "<>", "archived")
        .execute();
      const names = await peopleNames(tx);
      const today = new Date(caller.now() + 7 * 3600_000).toISOString().slice(0, 10);
      const out: YearPlan[] = [];
      for (const p of plans) {
        const s = subjects.find((x) => x.id === p.subject_id);
        if (!s) continue;
        const frame = frames.find(
          (f) => f.subjectId === p.subject_id && f.gradeId === (p.grade_id ?? null),
        );
        const cls = await classesOf(tx, { year_id: yearId, ...p });
        out.push({
          id: p.id,
          subjectId: p.subject_id,
          gradeId: p.grade_id,
          courseRef: p.course_ref,
          courseTitle: p.title,
          state: p.state,
          teaching: p.state === "approved" && y.is_current && today >= y.starts && today <= y.ends,
          submittedBy: p.submitted_by ? (names.get(p.submitted_by) ?? p.submitted_by) : null,
          submittedAt: p.submitted_at ? new Date(p.submitted_at).toISOString() : null,
          decidedBy: p.decided_by ? (names.get(p.decided_by) ?? p.decided_by) : null,
          decidedAt: p.decided_at ? new Date(p.decided_at).toISOString() : null,
          returnNote: p.return_note,
          check: await checkPlan(tx, p.course_ref, s.id, gradeNumber(grades, p.grade_id), frame, {
            state: p.state,
            today,
          }),
          classes: cls.length,
          following: cls.filter((c) => c.course_ref === p.course_ref).length,
        });
      }
      const courses = subjects.length
        ? await tx
            .selectFrom("k12_course as k")
            .innerJoin("authored_course as c", "c.ref", "k.course_ref")
            .select([
              "k.course_ref as ref",
              "k.subject_id",
              "k.grade_id",
              "c.owner_name",
              sql<string>`coalesce(c.draft->>'title', k.course_ref)`.as("title"),
            ])
            .where(
              "k.subject_id",
              "in",
              subjects.map((s) => s.id),
            )
            .orderBy("title")
            .execute()
        : [];
      const canFrame = sc.programmes.has(y.programme_id);
      return {
        yearId,
        programmeId: y.programme_id,
        yearLabel: y.label,
        current: y.is_current,
        rows,
        frames,
        plans: out,
        courses: courses.map((c) => ({
          ref: c.ref,
          title: c.title,
          subjectId: c.subject_id,
          gradeId: c.grade_id,
          ownerName: c.owner_name,
        })),
        canFrame,
        canPlan: subjects.filter((s) => leadsSubject(sc, s)).map((s) => s.id),
      };
    });
    return v ?? reply.code(404).send({ error: "not_found" });
  });

  const audit = (step: string, outcome: "allowed" | "denied", extra: object = {}) => ({
    action: "school:manage",
    resource: { step },
    outcome,
    ...extra,
  });
  const no = (step: string, reason: string, status = 422) => ({
    status,
    body: { ok: false, reason },
    audit: audit(step, "denied", { reason }),
  });

  // ── frames ────────────────────────────────────────────────────────────────────────────────
  const n = (lo: number, hi: number) => z.number().int().min(lo).max(hi).nullable().optional();
  const day = z.string().regex(DATE).nullable().optional();
  const FrameBody = z
    .object({
      yearId: z.string().uuid(),
      subjectId: z.string().uuid(),
      gradeId: z.string().uuid().nullable(),
      unitsMin: n(0, 60),
      unitsMax: n(0, 60),
      weeks: n(1, 60),
      summativeMin: n(0, 20),
      standardsPct: n(0, 100),
      submitBy: day,
      approveBy: day,
      note: z.string().trim().max(2000).nullable().optional(),
    })
    .strict();
  app.secured("POST", "/v1/school/frames", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = FrameBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    if (b.unitsMin != null && b.unitsMax != null && b.unitsMin > b.unitsMax)
      return reply.code(422).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>("POST /v1/school/frames", b, async (tx) => {
      const y = await yearOf(tx, b.yearId);
      const s = await subjectOf(tx, b.subjectId);
      if (!y || !s || s.programme_id !== y.programme_id) return no("frame", "not_found", 404);
      if (!(await gradeOk(tx, y.programme_id, b.gradeId))) return no("frame", "not_found", 404);
      const sc = await academicScope(tx, caller);
      if (!sc.programmes.has(y.programme_id)) return no("frame", "not_allowed", 403);
      const values = {
        units_min: b.unitsMin ?? null,
        units_max: b.unitsMax ?? null,
        weeks: b.weeks ?? null,
        summative_min: b.summativeMin ?? null,
        standards_pct: b.standardsPct ?? null,
        submit_by: b.submitBy ?? null,
        approve_by: b.approveBy ?? null,
        note: b.note || null,
        updated_by: caller.ctx.principalId,
        updated_at: new Date(caller.now()),
      };
      const had = await tx
        .selectFrom("k12_frame")
        .select("id")
        .where("year_id", "=", b.yearId)
        .where("subject_id", "=", b.subjectId)
        .where(samePlace(b.gradeId))
        .executeTakeFirst();
      const id = had?.id ?? randomUUID();
      if (had) await tx.updateTable("k12_frame").set(values).where("id", "=", id).execute();
      else
        await tx
          .insertInto("k12_frame")
          .values({
            org_id: caller.ctx.orgId,
            id,
            year_id: b.yearId,
            subject_id: b.subjectId,
            grade_id: b.gradeId,
            ...values,
          })
          .execute();
      return {
        status: 200,
        body: { ok: true, id },
        audit: audit("frame", "allowed", { after: b }),
      };
    });
  });

  // ── plans ─────────────────────────────────────────────────────────────────────────────────
  const NewPlan = z
    .object({
      yearId: z.string().uuid(),
      subjectId: z.string().uuid(),
      gradeId: z.string().uuid().nullable(),
      courseRef: z.string().min(1).max(64),
    })
    .strict();
  /** the course is a Course Studio course of the subject, of the grade or of no grade */
  const courseFits = async (tx: TenantTx, ref: string, subject: string, grade: string | null) => {
    const k = await tx
      .selectFrom("k12_course")
      .select(["subject_id", "grade_id"])
      .where("course_ref", "=", ref)
      .executeTakeFirst();
    return !!k && k.subject_id === subject && (!k.grade_id || k.grade_id === grade);
  };
  app.secured("POST", "/v1/school/plans", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = NewPlan.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/school/plans", b, async (tx) => {
      const y = await yearOf(tx, b.yearId);
      const s = await subjectOf(tx, b.subjectId);
      if (!y || !s || s.programme_id !== y.programme_id) return no("plan", "not_found", 404);
      if (!(await gradeOk(tx, y.programme_id, b.gradeId))) return no("plan", "not_found", 404);
      if (!leadsSubject(await academicScope(tx, caller), s)) return no("plan", "not_allowed", 403);
      if (!(await courseFits(tx, b.courseRef, s.id, b.gradeId)))
        return no("plan", "course_not_of_subject");
      const live = await tx
        .selectFrom("k12_plan")
        .select("id")
        .where("year_id", "=", b.yearId)
        .where("subject_id", "=", b.subjectId)
        .where(samePlace(b.gradeId))
        .where("state", "<>", "archived")
        .executeTakeFirst();
      if (live) return no("plan", "plan_exists", 409);
      const id = randomUUID();
      await tx
        .insertInto("k12_plan")
        .values({
          org_id: caller.ctx.orgId,
          id,
          year_id: b.yearId,
          subject_id: b.subjectId,
          grade_id: b.gradeId,
          course_ref: b.courseRef,
          created_by: caller.ctx.principalId,
          created_at: new Date(caller.now()),
        })
        .execute();
      return { status: 200, body: { ok: true, id }, audit: audit("plan", "allowed", { after: b }) };
    });
  });

  const Step = z
    .object({
      action: z.enum(["submit", "approve", "return", "archive", "course", "follow"]),
      note: z.string().trim().max(2000).optional(),
      courseRef: z.string().min(1).max(64).optional(),
    })
    .strict();
  app.secured("POST", "/v1/school/plans/:id", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const id = String((req.params as { id?: string }).id ?? "");
    const B = Step.safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    const step = `plan-${b.action}`;
    await caller.write<unknown>(`POST /v1/school/plans/${id}`, b, async (tx) => {
      const p = await tx.selectFrom("k12_plan").selectAll().where("id", "=", id).executeTakeFirst();
      if (!p || p.state === "archived") return no(step, "not_found", 404);
      const s = await subjectOf(tx, p.subject_id);
      if (!s) return no(step, "not_found", 404);
      const sc: AcademicScope = await academicScope(tx, caller);
      const coord = sc.programmes.has(s.programme_id);
      const lead = leadsSubject(sc, s);
      const me = caller.ctx.principalId;
      const now = new Date(caller.now());
      const set = (v: Partial<Record<string, unknown>>) =>
        tx.updateTable("k12_plan").set(v).where("id", "=", id).execute();
      let extra: Record<string, unknown> = {};
      const want = (states: PlanState[]) => states.includes(p.state);
      switch (b.action) {
        case "course":
          if (!lead) return no(step, "not_allowed", 403);
          if (!want(["draft"])) return no(step, "not_draft", 409);
          if (!b.courseRef || !(await courseFits(tx, b.courseRef, s.id, p.grade_id)))
            return no(step, "course_not_of_subject");
          await set({ course_ref: b.courseRef });
          break;
        case "submit":
          if (!lead) return no(step, "not_allowed", 403);
          if (!want(["draft"])) return no(step, "not_draft", 409);
          await set({ state: "submitted", submitted_by: me, submitted_at: now });
          break;
        case "return":
          if (!coord) return no(step, "not_allowed", 403);
          if (!want(["submitted", "approved"])) return no(step, "not_submitted", 409);
          if (!b.note) return no(step, "note_required");
          await set({ state: "draft", decided_by: me, decided_at: now, return_note: b.note });
          break;
        case "approve": {
          if (!coord) return no(step, "not_allowed", 403);
          if (!want(["submitted"])) return no(step, "not_submitted", 409);
          if (p.submitted_by === me) return no(step, "own_step", 409);
          await set({ state: "approved", decided_by: me, decided_at: now, return_note: null });
          extra = { following: await follow(tx, p, false, me, now) };
          break;
        }
        case "follow":
          // every class of the subject and grade follows the plan's course (the coordinator)
          if (!coord) return no(step, "not_allowed", 403);
          if (!want(["approved"])) return no(step, "not_approved", 409);
          extra = { following: await follow(tx, p, true, me, now) };
          break;
        case "archive":
          if (!coord) return no(step, "not_allowed", 403);
          await set({ state: "archived", decided_by: me, decided_at: now });
          break;
      }
      return {
        status: 200,
        body: { ok: true, ...extra },
        audit: audit(step, "allowed", { after: { plan: id, ...b, ...extra } }),
      };
    });
  });
}

/** the frames of a year */
async function framesOf(tx: TenantTx, yearId: string): Promise<CurriculumFrame[]> {
  const rows = await tx
    .selectFrom("k12_frame")
    .select([
      "id",
      "subject_id",
      "grade_id",
      "units_min",
      "units_max",
      "weeks",
      "summative_min",
      "standards_pct",
      "note",
      sql<string | null>`to_char(submit_by, 'YYYY-MM-DD')`.as("submit"),
      sql<string | null>`to_char(approve_by, 'YYYY-MM-DD')`.as("approve"),
    ])
    .where("year_id", "=", yearId)
    .execute();
  return rows.map((r) => ({
    id: r.id,
    subjectId: r.subject_id,
    gradeId: r.grade_id,
    unitsMin: r.units_min,
    unitsMax: r.units_max,
    weeks: r.weeks,
    summativeMin: r.summative_min,
    standardsPct: r.standards_pct,
    submitBy: r.submit,
    approveBy: r.approve,
    note: r.note,
  }));
}

const gradeNumber = (grades: { id: string; number: number }[], id: string | null) =>
  id ? (grades.find((g) => g.id === id)?.number ?? null) : null;

async function peopleNames(tx: TenantTx) {
  const rows = (
    await sql<{ id: string; name: string }>`
      select principal_id as id, display_name as name from staff_member
      union all select coalesce(principal_id, id), name from teacher`.execute(tx)
  ).rows;
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** the classes of a plan's subject and grade in its year, with the course each follows */
async function classesOf(tx: TenantTx, p: Place) {
  return (
    await sql<{ class_id: string; course_ref: string | null }>`
      select k.class_id, f.course_ref
        from k12_class k left join k12_class_course f on f.class_id = k.class_id
       where k.year_id = ${p.year_id} and k.subject_id = ${p.subject_id}
         and coalesce(k.grade_id, ${ZERO}::uuid) = coalesce(${p.grade_id}::uuid, ${ZERO}::uuid)`.execute(
      tx,
    )
  ).rows;
}

/**
 * The classes follow the plan's course: those with no course, or following the subject's
 * ManageBac course; with `all`, every class of the subject and grade.
 */
async function follow(
  tx: TenantTx,
  p: Place & { course_ref: string; org_id: string },
  all: boolean,
  by: string,
  at: Date,
): Promise<number> {
  const mb = new Set(
    (await tx.selectFrom("k12_mb_course").select("course_ref").execute()).map((r) => r.course_ref),
  );
  let n = 0;
  for (const c of await classesOf(tx, p)) {
    if (c.course_ref === p.course_ref) continue;
    if (!all && c.course_ref && !mb.has(c.course_ref)) continue;
    await tx
      .insertInto("k12_class_course")
      .values({
        org_id: p.org_id,
        class_id: c.class_id,
        course_ref: p.course_ref,
        set_by: by,
        set_at: at,
      })
      .onConflict((oc) =>
        oc.columns(["org_id", "class_id"]).doUpdateSet({
          course_ref: p.course_ref,
          set_by: by,
          set_at: at,
        }),
      )
      .execute();
    n++;
  }
  return n;
}

/** how the plan's units stand against its frame */
export async function checkPlan(
  tx: TenantTx,
  courseRef: string,
  subjectId: string,
  grade: number | null,
  f: CurriculumFrame | undefined,
  ctx: { state: PlanState; today: string },
): Promise<PlanCheck> {
  const units = await tx
    .selectFrom("k12_unit")
    .select(["weeks", "answers", "summative_criteria"])
    .where("course_ref", "=", courseRef)
    .where("archived_at", "is", null)
    .execute();
  const criteria = await tx
    .selectFrom("k12_criterion")
    .select(["id", "code", "name"])
    .where("subject_id", "=", subjectId)
    .where("active", "=", true)
    .orderBy("sort")
    .orderBy("code")
    .execute();
  const standards = (
    await tx
      .selectFrom("k12_standard")
      .select(["id", "grade"])
      .where("subject_id", "=", subjectId)
      .where("active", "=", true)
      .execute()
  ).filter((s) => grade === null || s.grade === null || s.grade === grade);
  const ids = new Set(standards.map((s) => s.id));
  const covered = new Set<string>();
  for (const u of units)
    for (const v of Object.values((u.answers ?? {}) as Record<string, unknown>))
      if (Array.isArray(v))
        for (const x of v) if (typeof x === "string" && ids.has(x)) covered.add(x);
  const nUnits = units.length;
  const weeks = units.reduce((a, u) => a + (u.weeks ?? 0), 0);
  const pct = standards.length ? Math.round((covered.size / standards.length) * 100) : null;
  const okIf = (cond: boolean, asked: boolean) => (asked ? cond : null);
  return {
    units: {
      n: nUnits,
      min: f?.unitsMin ?? null,
      max: f?.unitsMax ?? null,
      ok: okIf(
        (f?.unitsMin == null || nUnits >= f.unitsMin) &&
          (f?.unitsMax == null || nUnits <= f.unitsMax),
        f?.unitsMin != null || f?.unitsMax != null,
      ),
    },
    weeks: {
      n: weeks,
      target: f?.weeks ?? null,
      ok: okIf(weeks >= (f?.weeks ?? 0), f?.weeks != null),
    },
    criteria: criteria.map((c) => {
      const count = units.filter((u) => (u.summative_criteria ?? []).includes(c.id)).length;
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        n: count,
        min: f?.summativeMin ?? null,
        ok: okIf(count >= (f?.summativeMin ?? 0), f?.summativeMin != null),
      };
    }),
    standards: {
      covered: covered.size,
      total: standards.length,
      pct,
      target: f?.standardsPct ?? null,
      ok: okIf((pct ?? 0) >= (f?.standardsPct ?? 0), f?.standardsPct != null && !!standards.length),
    },
    late: {
      submit: !!f?.submitBy && ctx.state === "draft" && ctx.today > f.submitBy,
      approve:
        !!f?.approveBy &&
        (ctx.state === "draft" || ctx.state === "submitted") &&
        ctx.today > f.approveBy,
    },
  };
}
