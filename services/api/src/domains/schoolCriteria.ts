/*
 * CP-1 (owner 27/12, design OGC_K12_Ke_hoach_chuong_trinh_va_QA §2.1): the assessment criteria of
 * each subject. Units, tasks and (K12-3) the gradebook refer to a criterion; they never copy its
 * text. MYP: the official A–D criteria by subject group (names only, levels 0–8), added in one step;
 * PYP: Scope & Sequence strands on the 5-level scale; DP: assessment components, grades 1–7.
 *
 * Read: anyone who reads the school's structure (staff, teachers). Change: the programme's
 * coordinator (the academic manager, the administrators), or the subject's Subject Lead.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  mypCriteriaFor,
  type CriteriaView,
  type CriterionScale,
  type MypPresetResult,
  type SchoolCriterion,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope, leadsSubject } from "./academicScope.js";

const SCALES = ["myp_0_8", "pyp_5", "dp_1_7", "letter_a_e"] as const;
const CODE = /^[A-Za-z0-9][A-Za-z0-9 .-]{0,11}$/;

/** the scale a programme's criteria start with */
export const defaultScale = (preset: string): CriterionScale =>
  preset === "ib_pyp" ? "pyp_5" : preset === "ib_dp" ? "dp_1_7" : "myp_0_8";

export function registerSchoolCriteria(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const subjectOf = (tx: TenantTx, id: string) =>
    tx
      .selectFrom("k12_subject")
      .select(["id", "programme_id", "group_name"])
      .where("id", "=", id)
      .executeTakeFirst();

  app.secured("GET", "/v1/school/criteria", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const programme = String((req.query as { programme?: string }).programme ?? "");
    if (!z.string().uuid().safeParse(programme).success)
      return reply.code(400).send({ error: "invalid" });
    const v = await caller.tenant(async (tx): Promise<CriteriaView | null> => {
      const p = await tx
        .selectFrom("k12_programme")
        .select(["id", "preset"])
        .where("id", "=", programme)
        .executeTakeFirst();
      if (!p) return null;
      const sc = await academicScope(tx, caller);
      const subjects = await tx
        .selectFrom("k12_subject")
        .select(["id", "programme_id", "name", "group_name", "grades"])
        .where("programme_id", "=", programme)
        .where("active", "=", true)
        .orderBy("group_name")
        .orderBy("name")
        .execute();
      const crit = subjects.length
        ? await tx
            .selectFrom("k12_criterion")
            .selectAll()
            .where(
              "subject_id",
              "in",
              subjects.map((s) => s.id),
            )
            .where("active", "=", true)
            .orderBy("sort")
            .orderBy("code")
            .execute()
        : [];
      const of = new Map<string, SchoolCriterion[]>();
      for (const c of crit)
        of.set(c.subject_id, [
          ...(of.get(c.subject_id) ?? []),
          {
            id: c.id,
            subjectId: c.subject_id,
            code: c.code,
            name: c.name,
            scale: c.scale,
            sort: c.sort,
            source: c.source,
          },
        ]);
      return {
        programmeId: p.id,
        preset: p.preset,
        mypPreset: p.preset === "ib_myp",
        subjects: subjects.map((s) => ({
          id: s.id,
          name: s.name,
          group: s.group_name,
          grades: s.grades,
          canEdit: leadsSubject(sc, s),
          criteria: of.get(s.id) ?? [],
        })),
      };
    });
    return v ?? reply.code(404).send({ error: "not_found" });
  });

  const audit = (step: string, outcome: "allowed" | "denied", extra: object) => ({
    action: "school:manage",
    resource: { step },
    outcome,
    ...extra,
  });
  const refused = (step: string, reason: string, status = 422) => ({
    status,
    body: { ok: false, reason },
    audit: audit(step, "denied" as const, { reason }),
  });

  // add a criterion to a subject
  const Add = z
    .object({
      subjectId: z.string().uuid(),
      code: z.string().trim().regex(CODE),
      name: z.string().trim().min(1).max(120),
      scale: z.enum(SCALES),
    })
    .strict();
  app.secured("POST", "/v1/school/criteria", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = Add.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/school/criteria", b, async (tx) => {
      const s = await subjectOf(tx, b.subjectId);
      if (!s) return refused("criterion", "not_found", 404);
      if (!leadsSubject(await academicScope(tx, caller), s))
        return refused("criterion", "not_allowed", 403);
      const dup = await tx
        .selectFrom("k12_criterion")
        .select("id")
        .where("subject_id", "=", s.id)
        .where("active", "=", true)
        .where(sql<boolean>`upper(code) = ${b.code.toUpperCase()}`)
        .executeTakeFirst();
      if (dup) return refused("criterion", "duplicate", 409);
      const last = await tx
        .selectFrom("k12_criterion")
        .select(sql<number>`coalesce(max(sort), -1)::int`.as("m"))
        .where("subject_id", "=", s.id)
        .executeTakeFirst();
      const id = randomUUID();
      await tx
        .insertInto("k12_criterion")
        .values({
          org_id: caller.ctx.orgId,
          id,
          subject_id: s.id,
          code: b.code,
          name: b.name,
          scale: b.scale,
          sort: (last?.m ?? -1) + 1,
          updated_by: caller.ctx.principalId,
          updated_at: new Date(caller.now()),
        })
        .execute();
      return {
        status: 200,
        body: { ok: true, id },
        audit: audit("criterion", "allowed" as const, { after: b }),
      };
    });
  });

  // change or remove (deactivate: units and grades that refer to it keep it) a criterion
  const Change = z
    .object({
      code: z.string().trim().regex(CODE).optional(),
      name: z.string().trim().min(1).max(120).optional(),
      scale: z.enum(SCALES).optional(),
      sort: z.number().int().min(0).max(999).optional(),
      remove: z.literal(true).optional(),
    })
    .strict();
  app.secured("POST", "/v1/school/criteria/:id", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const id = String((req.params as { id?: string }).id ?? "");
    const B = Change.safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/school/criteria/${id}`, b, async (tx) => {
      const c = await tx
        .selectFrom("k12_criterion")
        .selectAll()
        .where("id", "=", id)
        .where("active", "=", true)
        .executeTakeFirst();
      if (!c) return refused("criterion-change", "not_found", 404);
      const s = await subjectOf(tx, c.subject_id);
      if (!s || !leadsSubject(await academicScope(tx, caller), s))
        return refused("criterion-change", "not_allowed", 403);
      if (b.code && b.code.toUpperCase() !== c.code.toUpperCase()) {
        const dup = await tx
          .selectFrom("k12_criterion")
          .select("id")
          .where("subject_id", "=", c.subject_id)
          .where("active", "=", true)
          .where(sql<boolean>`upper(code) = ${b.code.toUpperCase()}`)
          .executeTakeFirst();
        if (dup) return refused("criterion-change", "duplicate", 409);
      }
      await tx
        .updateTable("k12_criterion")
        .set({
          ...(b.code !== undefined ? { code: b.code } : {}),
          ...(b.name !== undefined ? { name: b.name } : {}),
          ...(b.scale !== undefined ? { scale: b.scale } : {}),
          ...(b.sort !== undefined ? { sort: b.sort } : {}),
          ...(b.remove ? { active: false } : {}),
          updated_by: caller.ctx.principalId,
          updated_at: new Date(caller.now()),
        })
        .where("id", "=", id)
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: audit("criterion-change", "allowed" as const, {
          before: { code: c.code, name: c.name, scale: c.scale },
          after: b,
        }),
      };
    });
  });

  /*
   * MYP: add the official A–D criteria (levels 0–8) to every subject of the programme the caller
   * may change, by its subject group. Subjects that already have criteria are left alone.
   */
  app.secured("POST", "/v1/school/criteria/myp-preset", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = z.object({ programmeId: z.string().uuid() }).strict().safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/school/criteria/myp-preset", b, async (tx) => {
      const p = await tx
        .selectFrom("k12_programme")
        .select("preset")
        .where("id", "=", b.programmeId)
        .executeTakeFirst();
      if (!p) return refused("criteria-myp", "not_found", 404);
      if (p.preset !== "ib_myp") return refused("criteria-myp", "not_myp");
      const sc = await academicScope(tx, caller);
      const subjects = (
        await tx
          .selectFrom("k12_subject")
          .select(["id", "programme_id", "group_name", "name"])
          .where("programme_id", "=", b.programmeId)
          .where("active", "=", true)
          .execute()
      ).filter((s) => leadsSubject(sc, s));
      if (!subjects.length) return refused("criteria-myp", "not_allowed", 403);
      const has = new Set(
        subjects.length
          ? (
              await tx
                .selectFrom("k12_criterion")
                .select("subject_id")
                .where(
                  "subject_id",
                  "in",
                  subjects.map((s) => s.id),
                )
                .where("active", "=", true)
                .execute()
            ).map((r) => r.subject_id)
          : [],
      );
      const unmatched = new Set<string>();
      const now = new Date(caller.now());
      let added = 0;
      let touched = 0;
      for (const s of subjects) {
        if (has.has(s.id)) continue;
        const names = mypCriteriaFor(s.group_name, s.name);
        if (!names) {
          unmatched.add(s.group_name.trim() || "—");
          continue;
        }
        touched++;
        await tx
          .insertInto("k12_criterion")
          .values(
            names.map((name, i) => ({
              org_id: caller.ctx.orgId,
              id: randomUUID(),
              subject_id: s.id,
              code: "ABCD"[i]!,
              name,
              scale: "myp_0_8" as const,
              sort: i,
              source: "ib_myp" as const,
              updated_by: caller.ctx.principalId,
              updated_at: now,
            })),
          )
          .execute();
        added += names.length;
      }
      const body: MypPresetResult = {
        added,
        subjects: touched,
        unmatched: [...unmatched].sort(),
      };
      return {
        status: 200,
        body: { ok: true, ...body },
        audit: audit("criteria-myp", "allowed" as const, { after: { added, subjects: touched } }),
      };
    });
  });
}
