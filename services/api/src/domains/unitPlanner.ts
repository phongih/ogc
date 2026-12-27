/*
 * K12-R-3 (owner 25/12): unit planners.
 *
 *  - A programme's template: OGC's starting one (unitTemplatePreset) until its coordinator, the
 *    academic manager or the school's administrators save their own. Everyone in the school reads it.
 *  - A course placed on a subject (K12-CS) holds units written along its programme's template:
 *    whoever may edit the course writes them (not reviewed: planning, not learners' content);
 *    whoever may read the course reads them; the programme's coordinator (and the academic
 *    manager) comments on them.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  UNIT_LIMITS,
  cleanUnitAnswers,
  cleanUnitTemplate,
  unitTemplatePreset,
  type CourseUnitsView,
  type EduPackage,
  type ProgrammePreset,
  type UnitTemplate,
  type UnitTemplateView,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { AuditEntry } from "../audit.js";
import type { Api, Caller } from "../server.js";
import { academicScope, leadsSubject } from "./academicScope.js";
import { canEdit, canRead, load, whoAmI, type Me, type Stored } from "./courses.js";

/** A programme's unit planner template: the school's own, else OGC's starting one. */
export const unitTemplateOf = async (tx: TenantTx, programmeId: string) => {
  const p = await tx
    .selectFrom("k12_programme")
    .select(["id", "name", "preset"])
    .where("id", "=", programmeId)
    .executeTakeFirst();
  if (!p) return null;
  const own = await tx
    .selectFrom("k12_unit_template")
    .select("template")
    .where("programme_id", "=", programmeId)
    .executeTakeFirst();
  const t = own ? cleanUnitTemplate(own.template) : null;
  return {
    programme: p,
    template: t ?? unitTemplatePreset(p.preset as ProgrammePreset),
    custom: !!t,
  };
};

/** A `date` column as YYYY-MM-DD (pg gives a Date at local midnight, or a string) */
export const dayOf = (d: unknown): string | null => {
  if (d instanceof Date)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null;
};

/** K12-MB-4: what a ManageBac unit has beyond the template (its description first) */
export const moreOf = (extra: unknown): { title: string; text: string }[] => {
  const x = (extra ?? {}) as { description?: string; more?: { title: string; text: string }[] };
  return [
    ...(x.description ? [{ title: "Description", text: x.description }] : []),
    ...(Array.isArray(x.more) ? x.more.filter((m) => m.title !== "Description") : []),
  ];
};

export function registerUnitPlanner(
  app: Api,
  packagesOf: (orgId: string, requestId: string) => Promise<EduPackage[]>,
): void {
  const isK12 = async (c: Caller) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12");
  const UUID = z.string().uuid();

  const templateOf = unitTemplateOf;

  // ── templates ───────────────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/school/unit-templates/:id", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const id = String((req.params as { id?: string }).id ?? "");
    if (!UUID.safeParse(id).success) return reply.code(404).send({ error: "not_found" });
    const v = await caller.tenant(async (tx): Promise<UnitTemplateView | null> => {
      const t = await templateOf(tx, id);
      if (!t) return null;
      const sc = await academicScope(tx, caller);
      return {
        programmeId: id,
        programme: t.programme.name,
        template: t.template,
        custom: t.custom,
        canEdit: sc.programmes.has(id),
      };
    });
    if (!v) return reply.code(404).send({ error: "not_found" });
    return v;
  });

  app.secured("POST", "/v1/school/unit-templates/:id", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const id = String((req.params as { id?: string }).id ?? "");
    const body = (req.body ?? {}) as { template?: unknown; reset?: unknown };
    const template = body.reset === true ? null : cleanUnitTemplate(body.template);
    if (!UUID.safeParse(id).success || (body.reset !== true && !template))
      return reply.code(400).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>(`POST /v1/school/unit-templates/${id}`, body, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object) => ({
        action: "school:manage",
        resource: { programme: id, step: "unit-template" },
        outcome,
        ...extra,
      });
      const sc = await academicScope(tx, caller);
      if (!sc.programmes.has(id))
        return {
          status: 403,
          body: { ok: false, reason: "not_your_programme" },
          audit: audit("denied", { reason: "not_your_programme" }),
        };
      if (template === null)
        await tx.deleteFrom("k12_unit_template").where("programme_id", "=", id).execute();
      else
        await tx
          .insertInto("k12_unit_template")
          .values({
            org_id: caller.ctx.orgId,
            programme_id: id,
            template: JSON.stringify(template),
            updated_by: caller.ctx.principalId,
            updated_at: new Date(caller.now()),
          })
          .onConflict((oc) =>
            oc.columns(["org_id", "programme_id"]).doUpdateSet({
              template: JSON.stringify(template),
              updated_by: caller.ctx.principalId,
              updated_at: new Date(caller.now()),
            }),
          )
          .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: audit("allowed", { after: { reset: template === null } }),
      };
    });
  });

  // ── a course's units ────────────────────────────────────────────────────────────────────────
  const courseOf = async (tx: TenantTx, caller: Caller, ref: string) => {
    const me = await whoAmI(tx, caller);
    const [c] = await load(tx, ref);
    if (!c || !canRead(me, c)) return null;
    return { me, c };
  };
  /** the programme's coordinator (and the academic manager, the school's administrators), and
   *  (CP-1) the Subject Lead of the course's subject */
  const mayComment = async (tx: TenantTx, caller: Caller, c: Stored) => {
    if (!c.school) return false;
    const sc = await academicScope(tx, caller);
    if (sc.programmes.has(c.school.programmeId)) return true;
    if (!sc.leads) return false;
    const s = await tx
      .selectFrom("k12_subject")
      .select(["id", "programme_id", "group_name"])
      .where("id", "=", c.school.subjectId)
      .executeTakeFirst();
    return !!s && leadsSubject(sc, s);
  };

  app.secured("GET", "/v1/courses/:ref/units", async (caller, req, reply) => {
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const ref = String((req.params as { ref?: string }).ref ?? "");
    const v = await caller.tenant(async (tx): Promise<CourseUnitsView | null> => {
      const got = await courseOf(tx, caller, ref);
      if (!got) return null;
      const { me, c } = got;
      const t = c.school ? await templateOf(tx, c.school.programmeId) : null;
      const units = await tx
        .selectFrom("k12_unit")
        .selectAll()
        .where("course_ref", "=", ref)
        .where("archived_at", "is", null)
        .orderBy("position")
        .execute();
      const comments = units.length
        ? await tx
            .selectFrom("k12_unit_comment")
            .selectAll()
            .where(
              "unit_id",
              "in",
              units.map((u) => u.id),
            )
            .orderBy("at")
            .execute()
        : [];
      const standards = c.school
        ? await tx
            .selectFrom("k12_standard")
            .select(["id", "code", "description"])
            .where("subject_id", "=", c.school.subjectId)
            .where("active", "=", true)
            .orderBy("code")
            .limit(500)
            .execute()
        : [];
      // CP-2: the subject's criteria, to name the ones a unit assesses summatively
      const criteria = c.school
        ? await tx
            .selectFrom("k12_criterion")
            .select(["id", "code", "name"])
            .where("subject_id", "=", c.school.subjectId)
            .where("active", "=", true)
            .orderBy("sort")
            .orderBy("code")
            .execute()
        : [];
      const content = canEdit(me, c) ? c.draft : (c.versions.at(-1)?.content ?? c.draft);
      return {
        template: t?.template ?? null,
        programme: t?.programme.name ?? null,
        units: units.map((u) => ({
          id: u.id,
          title: u.title,
          position: u.position,
          weeks: u.weeks,
          answers: (u.answers ?? {}) as CourseUnitsView["units"][number]["answers"],
          revision: u.revision,
          updatedAt: new Date(u.updated_at).toISOString(),
          updatedByName: u.updated_by_name,
          summativeCriteria: u.summative_criteria ?? [],
          ...(u.source === "managebac"
            ? {
                source: "managebac" as const,
                startsOn: dayOf(u.starts_on),
                more: moreOf(u.extra),
                planned: !!u.detail_at,
              }
            : // CP-2b: a unit copied from ManageBac keeps its start and what its planner had beyond the template
              {
                ...(u.starts_on ? { startsOn: dayOf(u.starts_on) } : {}),
                ...(u.extra ? { more: moreOf(u.extra) } : {}),
              }),
          comments: comments
            .filter((x) => x.unit_id === u.id)
            .map((x) => ({
              id: x.id,
              by: x.by_id,
              byName: x.by_name,
              body: x.body,
              at: new Date(x.at).toISOString(),
            })),
        })),
        standards: standards.map((s) => ({ id: s.id, code: s.code, text: s.description })),
        criteria: criteria.map((x) => ({ id: x.id, code: x.code, name: x.name })),
        lessons: content.lessons.map((l) => ({ id: l.id, title: l.title })),
        canEdit: canEdit(me, c) && !!t,
        canComment: await mayComment(tx, caller, c),
      };
    });
    if (!v) return reply.code(404).send({ error: "not_found" });
    return v;
  });

  type R = { status: number; body: unknown; audit: AuditEntry };
  const unitWrite = (
    url: string,
    run: (
      tx: TenantTx,
      me: Me,
      c: Stored,
      t: UnitTemplate,
      body: Record<string, unknown>,
      id: string,
    ) => Promise<R>,
    who: "edit" | "comment" = "edit",
  ) =>
    app.secured("POST", url, async (caller, req, reply) => {
      if (!(await isK12(caller)))
        return reply.code(404).send({ ok: false, reason: "no_k12_package" });
      const p = req.params as { ref?: string; id?: string };
      const ref = String(p.ref ?? "");
      const id = String(p.id ?? "");
      const body = (req.body ?? {}) as Record<string, unknown>;
      await caller.write<unknown>(`POST ${url}`, { ref, id, body }, async (tx) => {
        const no = (reason: string, status = 422): R => ({
          status,
          body: { ok: false, reason },
          audit: {
            action: "courses:author",
            resource: { course: ref, step: "unit" },
            outcome: "denied",
            reason,
          },
        });
        const got = await courseOf(tx, caller, ref);
        if (!got) return no("not_found", 404);
        const { me, c } = got;
        if (!c.school) return no("no_subject");
        if (who === "edit" ? !canEdit(me, c) : !(await mayComment(tx, caller, c)))
          return no("not_allowed", 403);
        const t = await templateOf(tx, c.school.programmeId);
        if (!t) return no("no_subject");
        if (id && !UUID.safeParse(id).success) return no("not_found", 404);
        // K12-MB-4: a ManageBac unit is read-only (ManageBac stays the source); comments are fine
        if (id && who === "edit") {
          const src = await tx
            .selectFrom("k12_unit")
            .select("source")
            .where("id", "=", id)
            .executeTakeFirst();
          if (src?.source === "managebac") return no("from_managebac", 409);
        }
        return run(tx, me, c, t.template, body, id);
      });
    });
  const ok = (ref: string, step: string, extra: object = {}): R => ({
    status: 200,
    body: { ok: true, ...extra },
    audit: { action: "courses:author", resource: { course: ref, step }, outcome: "allowed" },
  });
  const bad = (ref: string, reason: string, status = 422): R => ({
    status,
    body: { ok: false, reason },
    audit: {
      action: "courses:author",
      resource: { course: ref, step: "unit" },
      outcome: "denied",
      reason,
    },
  });
  const NEW = z
    .object({
      title: z.string().trim().min(1).max(UNIT_LIMITS.unitTitle),
      weeks: z.number().int().min(1).max(52).nullable().optional(),
    })
    .strict();

  unitWrite("/v1/courses/:ref/units", async (tx, me, c, _t, body) => {
    const B = NEW.safeParse(body);
    if (!B.success) return bad(c.ref, "invalid", 422);
    const n = await tx
      .selectFrom("k12_unit")
      .select((eb) => [eb.fn.countAll<number>().as("n"), eb.fn.max("position").as("last")])
      .where("course_ref", "=", c.ref)
      .executeTakeFirst();
    if (Number(n?.n ?? 0) >= UNIT_LIMITS.units) return bad(c.ref, "too_many_units", 422);
    const id = randomUUID();
    await tx
      .insertInto("k12_unit")
      .values({
        org_id: sql`ogc_current_org()` as never,
        id,
        course_ref: c.ref,
        title: B.data.title,
        position: Number(n?.last ?? 0) + 1,
        weeks: B.data.weeks ?? null,
        answers: JSON.stringify({}),
        created_by: me.person.id,
        updated_by: me.person.id,
        updated_by_name: me.person.name,
        updated_at: new Date(),
      })
      .execute();
    return ok(c.ref, "unit-new", { id });
  });

  unitWrite("/v1/courses/:ref/units/:id", async (tx, me, c, t, body, id) => {
    const B = z
      .object({
        revision: z.number().int().min(1),
        title: z.string().trim().min(1).max(UNIT_LIMITS.unitTitle).optional(),
        weeks: z.number().int().min(1).max(52).nullable().optional(),
        answers: z.record(z.unknown()).optional(),
        position: z.number().int().min(1).max(UNIT_LIMITS.units).optional(),
        // CP-2: the subject's criteria the unit assesses summatively
        summativeCriteria: z.array(z.string().uuid()).max(20).optional(),
      })
      .strict()
      .safeParse(body);
    if (!B.success) return bad(c.ref, "invalid", 422);
    const u = await tx
      .selectFrom("k12_unit")
      .select(["revision", "position"])
      .where("id", "=", id)
      .where("course_ref", "=", c.ref)
      .executeTakeFirst();
    if (!u) return bad(c.ref, "not_found", 404);
    if (u.revision !== B.data.revision)
      return {
        ...bad(c.ref, "stale_revision", 409),
        body: { ok: false, reason: "stale_revision", revision: u.revision },
      };
    const answers = B.data.answers === undefined ? undefined : cleanUnitAnswers(t, B.data.answers);
    if (answers === null) return bad(c.ref, "invalid", 422);
    let summative: string[] | undefined;
    if (B.data.summativeCriteria !== undefined) {
      const of = new Set(
        (
          await tx
            .selectFrom("k12_criterion")
            .select("id")
            .where("subject_id", "=", c.school!.subjectId)
            .where("active", "=", true)
            .execute()
        ).map((x) => x.id),
      );
      summative = [...new Set(B.data.summativeCriteria)];
      if (summative.some((x) => !of.has(x))) return bad(c.ref, "invalid", 422);
    }
    if (B.data.position !== undefined && B.data.position !== u.position) {
      // move: the other units shift by one
      const all = await tx
        .selectFrom("k12_unit")
        .select(["id"])
        .where("course_ref", "=", c.ref)
        .orderBy("position")
        .execute();
      const order = all.map((x) => x.id).filter((x) => x !== id);
      order.splice(Math.min(B.data.position, order.length + 1) - 1, 0, id);
      for (const [i, uid] of order.entries())
        await tx
          .updateTable("k12_unit")
          .set({ position: i + 1 })
          .where("id", "=", uid)
          .execute();
    }
    await tx
      .updateTable("k12_unit")
      .set({
        ...(B.data.title !== undefined ? { title: B.data.title } : {}),
        ...(B.data.weeks !== undefined ? { weeks: B.data.weeks } : {}),
        ...(answers !== undefined ? { answers: JSON.stringify(answers) } : {}),
        ...(summative !== undefined ? { summative_criteria: summative } : {}),
        revision: u.revision + 1,
        updated_by: me.person.id,
        updated_by_name: me.person.name,
        updated_at: new Date(),
      })
      .where("id", "=", id)
      .execute();
    return ok(c.ref, "unit-save", { revision: u.revision + 1 });
  });

  unitWrite("/v1/courses/:ref/units/:id/delete", async (tx, _me, c, _t, _b, id) => {
    const r = await tx
      .deleteFrom("k12_unit")
      .where("id", "=", id)
      .where("course_ref", "=", c.ref)
      .executeTakeFirst();
    if (!Number(r.numDeletedRows)) return bad(c.ref, "not_found", 404);
    return ok(c.ref, "unit-delete");
  });

  unitWrite(
    "/v1/courses/:ref/units/:id/comments",
    async (tx, me, c, _t, body, id) => {
      const B = z
        .object({ body: z.string().trim().min(1).max(UNIT_LIMITS.comment) })
        .strict()
        .safeParse(body);
      if (!B.success) return bad(c.ref, "invalid", 422);
      const u = await tx
        .selectFrom("k12_unit")
        .select("id")
        .where("id", "=", id)
        .where("course_ref", "=", c.ref)
        .executeTakeFirst();
      if (!u) return bad(c.ref, "not_found", 404);
      await tx
        .insertInto("k12_unit_comment")
        .values({
          org_id: sql`ogc_current_org()` as never,
          id: randomUUID(),
          unit_id: id,
          by_id: me.person.id,
          by_name: me.person.name,
          body: B.data.body,
          at: new Date(),
        })
        .execute();
      return ok(c.ref, "unit-comment");
    },
    "comment",
  );
}
