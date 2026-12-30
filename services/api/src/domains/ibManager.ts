/*
 * IB-1 (owner 30/12): IB Manager — students' advisors by programme, after ManageBac's "Assigning
 * students to advisors" (help centre): a year group's Members, one column per advisor role, a
 * dropdown per student and "the same for everyone"; CSV import on the page.
 *
 *  - DP: homeroom, CAS, EE, TOK; MYP: homeroom, Community Engagement, Community Project (MYP 3–4),
 *    Personal Project (the last MYP year); PYP: homeroom, Exhibition mentor (the last PYP year).
 *  - Read from ManageBac what its API gives per student (homeroom, CAS and PP advisor ids) from
 *    the staged students; what the school sets in OGC is never overwritten by ManageBac, and a
 *    ManageBac row goes when ManageBac no longer has it.
 *  - Who: staff with school:manage and the academic manager for every programme; a coordinator
 *    for theirs; QA reads.
 */
import { sql } from "kysely";
import { z } from "zod";
import {
  ADVISOR_ROLES,
  authorize,
  ibRolesFor,
  type AdvisorRole,
  type IbAssignResult,
  type IbManagerView,
} from "@ogc/contracts";
import type { MbStudent } from "../managebac.js";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";

const IB = ["ib_dp", "ib_myp", "ib_pyp"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PRESET_OF_CODE = (code: string) =>
  /diploma|dp/i.test(code)
    ? "ib_dp"
    : /myp/i.test(code)
      ? "ib_myp"
      : /pyp/i.test(code)
        ? "ib_pyp"
        : null;

async function placeOfGrades(tx: TenantTx, programmeId: string) {
  const grades = await tx
    .selectFrom("k12_grade")
    .select(["id", "label", "number"])
    .where("programme_id", "=", programmeId)
    .orderBy("number")
    .execute();
  return grades.map((g, i) => ({ ...g, place: i + 1, count: grades.length }));
}

export function registerIbManager(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  app.secured("GET", "/v1/ib-manager", async (caller, req, reply) => {
    if (!["staff", "teacher"].includes(caller.ctx.role) || !(await isK12(caller)))
      return reply.code(404).send({ error: "not_found" });
    const q = req.query as { programme?: string };
    const out = await caller.tenant(async (tx): Promise<IbManagerView | null> => {
      const sc = await academicScope(tx, caller);
      const reads =
        caller.ctx.role === "staff" || sc.all || sc.manager || sc.qa || sc.programmes.size > 0;
      if (!reads) return null;
      const programmes = (
        await sql<{ id: string; name: string; preset: string; year_id: string; year: string }>`
          select g.id, g.name, g.preset, y.id as year_id, y.label as year
            from k12_programme g join k12_year y on y.programme_id = g.id and y.is_current
           where g.preset = any(${IB}::text[])
           order by g.sort, g.name`.execute(tx)
      ).rows;
      const p = programmes.find((x) => x.id === q.programme) ?? programmes[0] ?? null;
      const teachers = (
        await sql<{ id: string; name: string }>`
          select t.id, t.name from teacher t
           where not exists (select 1 from member_removed r where r.principal_id in (t.id, coalesce(t.principal_id, t.id)))
           order by t.name`.execute(tx)
      ).rows;
      const base = {
        programmes: programmes.map((x) => ({
          id: x.id,
          name: x.name,
          preset: x.preset,
          yearId: x.year_id,
          year: x.year,
        })),
        teachers,
      };
      if (!p)
        return {
          ...base,
          programmeId: null,
          yearId: null,
          grades: [],
          roles: [],
          students: [],
          coverage: [],
          load: [],
          canEdit: false,
        };
      const grades = await placeOfGrades(tx, p.id);
      const rows = (
        await sql<{
          learner_id: string;
          name: string;
          student_no: string | null;
          grade_id: string;
          homeroom: string | null;
        }>`
          select e.learner_id, l.display_name as name, s.student_no, e.grade_id,
                 (select h.name from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
                   where m.year_id = e.year_id and m.learner_id = e.learner_id limit 1) as homeroom
            from k12_enrolment e join learner l on l.id = e.learner_id
            left join k12_student s on s.learner_id = e.learner_id
           where e.year_id = ${p.year_id} and coalesce(s.status, 'active') = 'active'
             and not exists (select 1 from member_removed r where r.principal_id = coalesce(l.principal_id, l.id))
           order by l.display_name`.execute(tx)
      ).rows;
      const adv = await tx
        .selectFrom("k12_advisor as a")
        .innerJoin("teacher as t", "t.id", "a.teacher_id")
        .select(["a.learner_id", "a.role", "a.teacher_id", "a.source", "t.name"])
        .where("a.year_id", "=", p.year_id)
        .execute();
      const gradeOf = new Map(grades.map((g) => [g.id, g]));
      const students = rows.map((r) => {
        const g = gradeOf.get(r.grade_id);
        const mine = adv.filter((a) => a.learner_id === r.learner_id);
        return {
          learnerId: r.learner_id,
          name: r.name,
          studentNo: r.student_no,
          gradeId: r.grade_id,
          grade: g?.label ?? null,
          homeroom: r.homeroom,
          roles: ibRolesFor(p.preset, g?.place, g?.count),
          advisors: Object.fromEntries(
            mine.map((a) => [a.role, { teacherId: a.teacher_id, name: a.name, source: a.source }]),
          ),
        };
      });
      const roles = ibRolesFor(p.preset);
      const load = new Map<
        string,
        { teacherId: string; name: string; role: AdvisorRole; students: number }
      >();
      for (const s of students)
        for (const [role, a] of Object.entries(s.advisors) as [
          AdvisorRole,
          { teacherId: string; name: string },
        ][]) {
          const k = `${a.teacherId}|${role}`;
          const x = load.get(k) ?? { teacherId: a.teacherId, name: a.name, role, students: 0 };
          x.students++;
          load.set(k, x);
        }
      return {
        ...base,
        programmeId: p.id,
        yearId: p.year_id,
        grades: grades.map((g) => ({ id: g.id, label: g.label })),
        roles,
        students,
        coverage: roles.map((role) => {
          const need = students.filter((s) => s.roles.includes(role));
          return {
            role,
            students: need.length,
            assigned: need.filter((s) => s.advisors[role]).length,
          };
        }),
        load: [...load.values()].sort(
          (a, b) => a.role.localeCompare(b.role) || b.students - a.students,
        ),
        canEdit: sc.all || sc.manager || sc.programmes.has(p.id),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.secured("POST", "/v1/ib-manager/assign", async (caller, req, reply) => {
    if (!["staff", "teacher"].includes(caller.ctx.role) || !(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = z
      .object({
        yearId: z.string().regex(UUID),
        role: z.enum(ADVISOR_ROLES as [AdvisorRole, ...AdvisorRole[]]),
        teacherId: z.string().min(1).max(64).nullable(),
        learnerIds: z.array(z.string().min(1).max(64)).min(1).max(500),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return caller.write<unknown>("POST /v1/ib-manager/assign", b, async (tx) => {
      const deny = (reason: string, status = 403) => ({
        status,
        body: { ok: false, reason },
        audit: {
          action: "school:manage",
          resource: { step: "ib-advisors", yearId: b.yearId },
          outcome: "denied" as const,
          reason,
        },
      });
      const y = (
        await sql<{ programme_id: string; preset: string }>`
          select y.programme_id, g.preset from k12_year y join k12_programme g on g.id = y.programme_id
           where y.id = ${b.yearId}`.execute(tx)
      ).rows[0];
      if (!y || !IB.includes(y.preset)) return deny("not_ib_year", 404);
      const sc = await academicScope(tx, caller);
      if (!(sc.all || sc.manager || sc.programmes.has(y.programme_id)))
        return deny("not_your_programme");
      if (
        b.teacherId &&
        !(await tx
          .selectFrom("teacher")
          .select("id")
          .where("id", "=", b.teacherId)
          .executeTakeFirst())
      )
        return deny("unknown_teacher", 422);
      const grades = new Map((await placeOfGrades(tx, y.programme_id)).map((g) => [g.id, g]));
      const enrolled = new Map(
        (
          await tx
            .selectFrom("k12_enrolment")
            .select(["learner_id", "grade_id"])
            .where("year_id", "=", b.yearId)
            .where("learner_id", "in", b.learnerIds)
            .execute()
        ).map((e) => [e.learner_id, e.grade_id]),
      );
      const out: IbAssignResult = { changed: 0, skipped: [] };
      const now = new Date(caller.now());
      for (const l of b.learnerIds) {
        const gid = enrolled.get(l);
        if (!gid) {
          out.skipped.push({ learnerId: l, reason: "not_in_year" });
          continue;
        }
        const g = grades.get(gid);
        if (!ibRolesFor(y.preset, g?.place, g?.count).includes(b.role)) {
          out.skipped.push({ learnerId: l, reason: "role_not_for_grade" });
          continue;
        }
        if (b.teacherId === null) {
          const d = await tx
            .deleteFrom("k12_advisor")
            .where("year_id", "=", b.yearId)
            .where("learner_id", "=", l)
            .where("role", "=", b.role)
            .executeTakeFirst();
          out.changed += Number(d.numDeletedRows);
          continue;
        }
        const v = {
          teacher_id: b.teacherId,
          source: "ogc" as const,
          updated_by: caller.ctx.principalId,
          updated_at: now,
        };
        await tx
          .insertInto("k12_advisor")
          .values({
            org_id: caller.ctx.orgId,
            year_id: b.yearId,
            learner_id: l,
            role: b.role,
            ...v,
          })
          .onConflict((oc) =>
            oc.columns(["org_id", "year_id", "learner_id", "role"]).doUpdateSet(v),
          )
          .execute();
        out.changed++;
      }
      return {
        status: 200,
        body: { ok: true, ...out },
        audit: {
          action: "school:manage",
          resource: { step: "ib-advisors", yearId: b.yearId, role: b.role },
          outcome: "allowed" as const,
          after: { teacherId: b.teacherId, learners: b.learnerIds.length, changed: out.changed },
        },
      };
    });
  });

  // ── the ManageBac read: homeroom, CAS and PP advisors of the staged students ────────────────
  app.secured("POST", "/v1/school/managebac/advisors", async (caller, _req, reply) => {
    if (caller.ctx.role !== "staff" || !(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!authorize(caller.ctx, "school:manage", { orgId: caller.ctx.orgId }).allow)
      return reply.code(403).send({ ok: false, reason: "access_policy" });
    return caller.write<unknown>("POST /v1/school/managebac/advisors", {}, async (tx) => {
      const counts = { set: 0, kept: 0, removed: 0, unmapped: 0, noYear: 0 };
      const ext = await tx
        .selectFrom("k12_ext")
        .select(["kind", "ext_id", "ogc_id"])
        .where("source", "=", "managebac")
        .where("kind", "in", ["student", "teacher"])
        .execute();
      const learnerOf = new Map(
        ext.filter((e) => e.kind === "student").map((e) => [e.ext_id, e.ogc_id]),
      );
      const teacherOf = new Map(
        ext.filter((e) => e.kind === "teacher").map((e) => [e.ext_id, e.ogc_id]),
      );
      const years = (
        await sql<{ learner_id: string; year_id: string; preset: string }>`
          select e.learner_id, e.year_id, g.preset
            from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
            join k12_programme g on g.id = y.programme_id
           where g.preset = any(${IB}::text[])`.execute(tx)
      ).rows;
      const have = await tx
        .selectFrom("k12_advisor as a")
        .innerJoin("k12_year as y", "y.id", "a.year_id")
        .select(["a.year_id", "a.learner_id", "a.role", "a.teacher_id", "a.source"])
        .where("y.is_current", "=", true)
        .where("a.role", "in", ["homeroom", "cas", "pp"])
        .execute();
      const now = new Date(caller.now());
      const staged = await tx
        .selectFrom("k12_mb_stage")
        .select(["data"])
        .where("kind", "=", "student")
        .execute();
      for (const row of staged) {
        const s = row.data as MbStudent;
        const learner = learnerOf.get(s.id);
        if (!learner) continue;
        const mine = years.filter((y) => y.learner_id === learner);
        const main = PRESET_OF_CODE(s.code);
        for (const role of ["homeroom", "cas", "pp"] as const) {
          const want = role === "cas" ? "ib_dp" : role === "pp" ? "ib_myp" : main;
          const y =
            mine.find((x) => x.preset === want) ?? (role === "homeroom" ? mine[0] : undefined);
          if (!y) {
            if (s.advisors?.[role]) counts.noYear++;
            continue;
          }
          const h = have.find(
            (a) => a.year_id === y.year_id && a.learner_id === learner && a.role === role,
          );
          const mb = s.advisors?.[role];
          const teacher = mb ? teacherOf.get(mb) : undefined;
          // what the school set in OGC stays
          if (h?.source === "ogc") {
            counts.kept++;
            continue;
          }
          if (mb && !teacher) {
            counts.unmapped++;
            continue;
          }
          if (!teacher) {
            if (h) {
              await tx
                .deleteFrom("k12_advisor")
                .where("year_id", "=", y.year_id)
                .where("learner_id", "=", learner)
                .where("role", "=", role)
                .execute();
              counts.removed++;
            }
            continue;
          }
          if (h?.teacher_id === teacher) continue;
          const v = {
            teacher_id: teacher,
            source: "managebac" as const,
            updated_by: caller.ctx.principalId,
            updated_at: now,
          };
          await tx
            .insertInto("k12_advisor")
            .values({
              org_id: caller.ctx.orgId,
              year_id: y.year_id,
              learner_id: learner,
              role,
              ...v,
            })
            .onConflict((oc) =>
              oc.columns(["org_id", "year_id", "learner_id", "role"]).doUpdateSet(v),
            )
            .execute();
          counts.set++;
        }
      }
      return {
        status: 200,
        body: { ok: true, advisors: counts },
        audit: {
          action: "school:manage",
          resource: { step: "managebac-advisors" },
          outcome: "allowed" as const,
          after: counts,
        },
      };
    });
  });
}
