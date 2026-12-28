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
import type {
  CourseContent,
  CurriculumFrame,
  MbPlanUnit,
  PlanCheck,
  PlansView,
  PlanState,
  YearPlan,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope, leadsSubject, type AcademicScope } from "./academicScope.js";
import { whoAmI, type Me } from "./courses.js";
import { dayOf } from "./unitPlanner.js";
import { acceptSuggestions, taskPlanOf } from "./classTaskLinks.js";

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
          tasks: await taskCounts(
            tx,
            cls.filter((c) => c.course_ref === p.course_ref).map((c) => c.class_id),
          ),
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
      action: z.enum(["submit", "approve", "return", "archive", "course", "follow", "link-tasks"]),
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
        case "link-tasks": {
          // CP-3: OGC's suggestions accepted for the unlinked tasks of every class following the plan
          if (!lead) return no(step, "not_allowed", 403);
          let linked = 0;
          for (const c of await classesOf(tx, p))
            if (c.course_ref === p.course_ref)
              linked += await acceptSuggestions(
                tx,
                c.class_id,
                await taskPlanOf(tx, c.class_id),
                me,
                now,
              );
          extra = { linked };
          break;
        }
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

  // ── CP-2b: a plan from this year's ManageBac units; next year's plan from this one ───────────
  /** this year's ManageBac units of the subject (and grade), to start a plan from */
  app.secured("GET", "/v1/school/plans/managebac-units", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const q = (req.query ?? {}) as { year?: string; subject?: string; grade?: string };
    const uuid = z.string().uuid();
    if (
      !uuid.safeParse(q.year).success ||
      !uuid.safeParse(q.subject).success ||
      (q.grade && !uuid.safeParse(q.grade).success)
    )
      return reply.code(400).send({ error: "invalid" });
    const v = await caller.tenant(async (tx) => {
      const y = await yearOf(tx, q.year!);
      if (!y) return null;
      return { units: await mbUnitsFor(tx, y, q.subject!, q.grade || null) };
    });
    return v ?? reply.code(404).send({ error: "not_found" });
  });

  const FromMb = z
    .object({
      yearId: z.string().uuid(),
      subjectId: z.string().uuid(),
      gradeId: z.string().uuid().nullable(),
      unitIds: z.array(z.string().uuid()).min(1).max(60),
      title: z.string().trim().min(1).max(120).optional(),
    })
    .strict();
  app.secured("POST", "/v1/school/plans/from-managebac", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = FromMb.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/school/plans/from-managebac", b, async (tx) => {
      const step = "plan-from-managebac";
      const y = await yearOf(tx, b.yearId);
      const s = await subjectOf(tx, b.subjectId);
      if (!y || !s || s.programme_id !== y.programme_id) return no(step, "not_found", 404);
      if (!(await gradeOk(tx, y.programme_id, b.gradeId))) return no(step, "not_found", 404);
      if (!leadsSubject(await academicScope(tx, caller), s)) return no(step, "not_allowed", 403);
      const me = await whoAmI(tx, caller);
      if (!me.staff && !me.teacherId) return no(step, "not_allowed", 403);
      if (await livePlan(tx, b.yearId, b.subjectId, b.gradeId)) return no(step, "plan_exists", 409);
      // the units must be ManageBac units of this subject (this grade, or no grade)
      const offered = new Map(
        (await mbUnitsFor(tx, y, b.subjectId, b.gradeId)).map((u) => [u.id, u]),
      );
      if (b.unitIds.some((id) => !offered.has(id))) return no(step, "not_of_subject");
      const units = await tx
        .selectFrom("k12_unit")
        .selectAll()
        .where("id", "in", b.unitIds)
        .execute();
      units.sort(
        (a, c) =>
          (dayOf(a.starts_on) ?? "9999").localeCompare(dayOf(c.starts_on) ?? "9999") ||
          a.position - c.position,
      );
      const grade = b.gradeId
        ? await tx
            .selectFrom("k12_grade")
            .select("label")
            .where("id", "=", b.gradeId)
            .executeTakeFirst()
        : null;
      const title = (b.title ?? `${s.name}${grade ? ` · ${grade.label}` : ""} · ${y.label}`).slice(
        0,
        120,
      );
      const ref = await newCourse(tx, me, {
        title,
        level: grade?.label ?? s.name.slice(0, 40),
        summary: "Year plan, from this year's ManageBac units.",
        subjectId: s.id,
        gradeId: b.gradeId,
        now: new Date(caller.now()),
      });
      await copyUnits(tx, me, units, ref, 0);
      const id = randomUUID();
      await tx
        .insertInto("k12_plan")
        .values({
          org_id: caller.ctx.orgId,
          id,
          year_id: b.yearId,
          subject_id: b.subjectId,
          grade_id: b.gradeId,
          course_ref: ref,
          created_by: caller.ctx.principalId,
          created_at: new Date(caller.now()),
        })
        .execute();
      return {
        status: 200,
        body: { ok: true, id, courseRef: ref, units: units.length },
        audit: audit(step, "allowed", { after: { plan: id, course: ref, units: units.length } }),
      };
    });
  });

  app.secured("POST", "/v1/school/plans/:id/next", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const id = String((req.params as { id?: string }).id ?? "");
    const B = z.object({ yearId: z.string().uuid() }).strict().safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/school/plans/${id}/next`, b, async (tx) => {
      const step = "plan-next-year";
      const p = await tx.selectFrom("k12_plan").selectAll().where("id", "=", id).executeTakeFirst();
      if (!p) return no(step, "not_found", 404);
      const from = await yearOf(tx, p.year_id);
      const to = await yearOf(tx, b.yearId);
      const s = await subjectOf(tx, p.subject_id);
      if (!from || !to || !s) return no(step, "not_found", 404);
      if (to.programme_id !== from.programme_id || to.starts <= from.starts)
        return no(step, "not_a_later_year");
      if (!leadsSubject(await academicScope(tx, caller), s)) return no(step, "not_allowed", 403);
      const me = await whoAmI(tx, caller);
      if (!me.staff && !me.teacherId) return no(step, "not_allowed", 403);
      if (await livePlan(tx, b.yearId, p.subject_id, p.grade_id))
        return no(step, "plan_exists", 409);
      const src = await tx
        .selectFrom("authored_course")
        .select(["draft"])
        .where("ref", "=", p.course_ref)
        .executeTakeFirst();
      if (!src) return no(step, "not_found", 404);
      const draft = src.draft as CourseContent;
      const title = (
        draft.title.includes(from.label)
          ? draft.title.replace(from.label, to.label)
          : `${draft.title} · ${to.label}`
      ).slice(0, 120);
      const ref = await newCourse(tx, me, {
        ...draft,
        title,
        subjectId: p.subject_id,
        gradeId: p.grade_id,
        now: new Date(caller.now()),
      });
      const units = await tx
        .selectFrom("k12_unit")
        .selectAll()
        .where("course_ref", "=", p.course_ref)
        .where("archived_at", "is", null)
        .orderBy("position")
        .execute();
      const shift = Math.round((Date.parse(to.starts) - Date.parse(from.starts)) / 86_400_000);
      await copyUnits(tx, me, units, ref, shift);
      const nid = randomUUID();
      await tx
        .insertInto("k12_plan")
        .values({
          org_id: caller.ctx.orgId,
          id: nid,
          year_id: b.yearId,
          subject_id: p.subject_id,
          grade_id: p.grade_id,
          course_ref: ref,
          created_by: caller.ctx.principalId,
          created_at: new Date(caller.now()),
        })
        .execute();
      return {
        status: 200,
        body: { ok: true, id: nid, courseRef: ref, units: units.length },
        audit: audit(step, "allowed", { after: { from: id, plan: nid, course: ref } }),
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

async function livePlan(tx: TenantTx, year: string, subject: string, grade: string | null) {
  return !!(await tx
    .selectFrom("k12_plan")
    .select("id")
    .where("year_id", "=", year)
    .where("subject_id", "=", subject)
    .where(
      sql<boolean>`coalesce(grade_id, ${ZERO}::uuid) = coalesce(${grade}::uuid, ${ZERO}::uuid)`,
    )
    .where("state", "<>", "archived")
    .executeTakeFirst());
}

/**
 * The ManageBac units of a subject (the grade's ManageBac course, or the subject's without a
 * grade), marked "this year" when they start within the year or run in one of its classes.
 */
async function mbUnitsFor(
  tx: TenantTx,
  y: { id: string; starts: string; ends: string },
  subject: string,
  grade: string | null,
): Promise<MbPlanUnit[]> {
  const rows = (
    await sql<{
      id: string;
      title: string;
      weeks: number | null;
      starts_on: string | null;
      classes: number;
      planned: boolean;
    }>`
      select u.id, u.title, u.weeks, to_char(u.starts_on, 'YYYY-MM-DD') as starts_on,
             (select count(*)::int from k12_unit_class uc join k12_class k on k.class_id = uc.class_id
               where uc.unit_id = u.id and k.year_id = ${y.id}) as classes,
             u.detail_at is not null as planned
        from k12_unit u join k12_mb_course m on m.course_ref = u.course_ref
       where u.source = 'managebac' and u.archived_at is null and m.subject_id = ${subject}
         and (m.grade_id is null or m.grade_id = ${grade}::uuid)
       order by u.starts_on nulls last, u.position`.execute(tx)
  ).rows;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    weeks: r.weeks,
    startsOn: r.starts_on,
    classes: r.classes,
    planned: r.planned,
    thisYear: r.classes > 0 || (!!r.starts_on && r.starts_on >= y.starts && r.starts_on <= y.ends),
  }));
}

/** A new Course Studio course of the subject (and grade), owned by the caller. */
async function newCourse(
  tx: TenantTx,
  me: Me,
  c: Partial<CourseContent> & {
    title: string;
    subjectId: string;
    gradeId: string | null;
    now: Date;
  },
): Promise<string> {
  const taken = new Set(
    (await tx.selectFrom("authored_course").select("ref").execute()).map((r) => r.ref),
  );
  let n = taken.size + 1;
  while (taken.has(`CS-${String(n).padStart(3, "0")}`)) n++;
  const ref = `CS-${String(n).padStart(3, "0")}`;
  const { subjectId, gradeId, now, ...rest } = c;
  const content: CourseContent = {
    level: "",
    summary: "",
    lessons: [{ id: "l1", title: "Lesson 1", blocks: [] }],
    ...rest,
  } as CourseContent;
  await tx
    .insertInto("authored_course")
    .values({
      org_id: sql`ogc_current_org()`,
      ref,
      owner_teacher_id: me.teacherId,
      owner_principal_id: me.person.id,
      owner_name: me.person.name,
      draft: JSON.stringify(content),
      revision: 1,
      editors: JSON.stringify([me.person]),
      updated_at: now,
    } as never)
    .execute();
  await tx
    .insertInto("k12_course")
    .values({
      org_id: sql`ogc_current_org()` as never,
      course_ref: ref,
      subject_id: subjectId,
      grade_id: gradeId,
      set_by: me.person.id,
      set_at: now,
    })
    .execute();
  return ref;
}

/** Copies units into a course as OGC units (their planner, start shifted by `shiftDays`). */
async function copyUnits(
  tx: TenantTx,
  me: Me,
  units: {
    title: string;
    weeks: number | null;
    answers: unknown;
    starts_on: unknown;
    extra: unknown;
    summative_criteria: string[];
  }[],
  ref: string,
  shiftDays: number,
) {
  const now = new Date();
  for (const [i, u] of units.entries()) {
    const start = dayOf(u.starts_on);
    const moved = start
      ? new Date(Date.parse(`${start}T00:00:00Z`) + shiftDays * 86_400_000)
          .toISOString()
          .slice(0, 10)
      : null;
    await tx
      .insertInto("k12_unit")
      .values({
        org_id: sql`ogc_current_org()` as never,
        id: randomUUID(),
        course_ref: ref,
        title: u.title.slice(0, 120),
        position: i + 1,
        weeks: u.weeks,
        answers: JSON.stringify(u.answers ?? {}),
        starts_on: moved,
        extra: u.extra == null ? null : JSON.stringify(u.extra),
        summative_criteria: u.summative_criteria ?? [],
        created_by: me.person.id,
        updated_by: me.person.id,
        updated_by_name: me.person.name,
        updated_at: now,
      } as never)
      .execute();
  }
}

/** CP-3: the tasks of the classes following a plan, and how many are linked to a unit or criteria */
async function taskCounts(tx: TenantTx, classIds: string[]) {
  if (!classIds.length) return { total: 0, linked: 0 };
  const r = (
    await sql<{ total: number; linked: number }>`
      select count(*)::int as total,
             count(*) filter (where unit_id is not null or cardinality(criteria) > 0)::int as linked
        from k12_task where class_id = any(${classIds}::text[])`.execute(tx)
  ).rows[0];
  return { total: r?.total ?? 0, linked: r?.linked ?? 0 };
}
