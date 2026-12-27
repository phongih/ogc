/*
 * K12-1 (owner 23/12, OGC-ADR-084): the school model of the K-12 package, learnt from EduOS.
 *  - only a school with the K-12 package has it (404 otherwise); staff and teachers read the
 *    structure, staff read the students of a year, staff with school:manage change it;
 *  - programmes (IB PYP/MYP/DP, GDPT 2018, Cambridge, own) with grades; GDPT programmes start
 *    with the official subject list, which the school can rename, hide and extend;
 *  - school years with terms, per programme, one current year per programme;
 *  - a student is enrolled in a programme year at one grade; two programmes = two enrolments;
 *  - homeroom classes (a form teacher, one per student and year) AND per-student advisors;
 *  - subject classes are OGC classes linked to a year, a subject and a grade, with co-teachers;
 *  - year-end promotion: a preview, then one run per year — next grade, or stays (chosen), or
 *    graduates from the last grade; the new year becomes current. Every change is audited.
 * No photo here: a staff-only school photo needs its own parent consent (a later step).
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  ADVISOR_ROLES,
  authorize,
  CLASS_TEACHER_ROLES,
  ENRICHMENT_PRESETS,
  frameworkOf,
  INTEGRATED_CORE,
  LINK_RELATIONS,
  PRESET_SUBJECTS,
  subjectOrder,
  type LinkRelation,
  type ProgrammePreset,
  type StandardsView,
  learnerCapFor,
  PRESET_INFO,
  PROGRAMME_PRESETS,
  type AdvisorRole,
  type ClassTeacherRole,
  type EduPackage,
  type PromotionLine,
  type PromotionPlan,
  type SchoolOverview,
  type SchoolProgramme,
  type SchoolSubject,
  type SchoolYear,
  type SchoolYearDetail,
  type StudentStatus,
} from "@ogc/contracts";
import type { K12StandardTable, TenantTx } from "../db.js";
type SchoolStandardRow = Pick<K12StandardTable, "framework">;
import { MOET2018_SUBJECT, MOET2018_THCS } from "../data/moet2018Thcs.js";
import type { Api, Caller } from "../server.js";
import { academicScope, programmeOf } from "./academicScope.js";

const UUID = z.string().uuid();
const Id = z.string().min(1).max(64);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Label = (max: number, min = 1) => z.string().trim().min(min).max(max);
const Term = z.object({ label: Label(40), startsOn: Day, endsOn: Day }).strict();

type R = { ok: true; [k: string]: unknown } | { ok: false; reason: string };
const STATUS: Record<string, number> = {
  not_staff: 403,
  access_policy: 403,
  not_your_programme: 403,
  no_k12_package: 404,
  not_found: 404,
  invalid: 422,
  name_taken: 409,
  label_taken: 409,
  dates: 422,
  grade_mismatch: 422,
  not_enrolled: 422,
  already_promoted: 409,
  same_year: 422,
  other_programme: 422,
  year_order: 422,
  not_core_subject: 422,
  code_taken: 409,
  not_moet: 422,
  already_linked: 409,
  own_proposal: 403,
  decided: 409,
  note_required: 422,
  not_allowed: 403,
};
class No extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}
const no = (reason: string): never => {
  throw new No(reason);
};

const yearRows = async (tx: TenantTx, where = sql`true`) =>
  (
    await sql<{
      id: string;
      programme_id: string;
      label: string;
      starts_on: string;
      ends_on: string;
      is_current: boolean;
      students: number;
      promoted_to: string | null;
    }>`
      select y.id, y.programme_id, y.label, y.starts_on::text, y.ends_on::text, y.is_current,
             (select count(*)::int from k12_enrolment e where e.year_id = y.id) as students,
             (select p.to_year_id from k12_promotion p where p.from_year_id = y.id) as promoted_to
        from k12_year y where ${where} order by y.starts_on desc, y.label`.execute(tx)
  ).rows;

async function years(tx: TenantTx, where = sql`true`): Promise<SchoolYear[]> {
  const ys = await yearRows(tx, where);
  const terms = (
    await sql<{ id: string; year_id: string; label: string; starts_on: string; ends_on: string }>`
      select id, year_id, label, starts_on::text, ends_on::text from k12_term order by starts_on`.execute(
      tx,
    )
  ).rows;
  return ys.map((y) => ({
    id: y.id,
    programmeId: y.programme_id,
    label: y.label,
    startsOn: y.starts_on,
    endsOn: y.ends_on,
    current: y.is_current,
    students: y.students,
    promotedTo: y.promoted_to,
    terms: terms
      .filter((t) => t.year_id === y.id)
      .map((t) => ({ id: t.id, label: t.label, startsOn: t.starts_on, endsOn: t.ends_on })),
  }));
}

async function programmes(tx: TenantTx): Promise<SchoolProgramme[]> {
  const ps = await tx
    .selectFrom("k12_programme")
    .select(["id", "preset", "name", "kind"])
    .orderBy("sort")
    .orderBy("created_at")
    .execute();
  const gs = await tx
    .selectFrom("k12_grade")
    .select(["id", "programme_id", "number", "label"])
    .orderBy("number")
    .execute();
  return ps.map((p) => ({
    id: p.id,
    preset: p.preset as SchoolProgramme["preset"],
    kind: p.kind,
    name: p.name,
    grades: gs
      .filter((g) => g.programme_id === p.id)
      .map((g) => ({ id: g.id, number: g.number, label: g.label })),
  }));
}

async function subjects(tx: TenantTx): Promise<SchoolSubject[]> {
  const rows = await tx
    .selectFrom("k12_subject")
    .select([
      "id",
      "programme_id",
      "name",
      "group_name",
      "grades",
      "source",
      "active",
      "core_subject_id",
    ])
    .execute();
  const presets = new Map(
    (await tx.selectFrom("k12_programme").select(["id", "preset"]).execute()).map((p) => [
      p.id,
      p.preset as ProgrammePreset,
    ]),
  );
  const ordered = [...new Set(rows.map((r) => r.programme_id))].flatMap((pid) =>
    subjectOrder(
      presets.get(pid) ?? "other",
      rows.filter((r) => r.programme_id === pid).map((r) => ({ ...r, group: r.group_name })),
    ),
  );
  const counts = new Map(
    (
      await sql<{ subject_id: string; n: number }>`
        select subject_id, count(*)::int n from k12_standard where active group by subject_id`.execute(
        tx,
      )
    ).rows.map((r) => [r.subject_id, r.n]),
  );
  return ordered.map((s) => ({
    id: s.id,
    programmeId: s.programme_id,
    coreSubjectId: s.core_subject_id,
    standards: counts.get(s.id) ?? 0,
    name: s.name,
    group: s.group_name,
    grades: s.grades,
    source: s.source,
    active: s.active,
  }));
}

/** The plan of a year-end promotion (the same for the preview and the run). */
async function promotionPlan(
  tx: TenantTx,
  fromId: string,
  toId: string,
  keep: Set<string>,
): Promise<
  PromotionPlan & {
    rows: { learnerId: string; gradeId: string | null; action: PromotionLine["action"] }[];
  }
> {
  const from = (await yearRows(tx, sql`y.id = ${fromId}`))[0] ?? no("not_found");
  const to = (await yearRows(tx, sql`y.id = ${toId}`))[0] ?? no("not_found");
  if (from.id === to.id) no("same_year");
  if (from.programme_id !== to.programme_id) no("other_programme");
  if (to.starts_on <= from.starts_on) no("year_order");
  if (from.promoted_to) no("already_promoted");
  const grades = await tx
    .selectFrom("k12_grade")
    .select(["id", "number", "label"])
    .where("programme_id", "=", from.programme_id)
    .orderBy("number")
    .execute();
  const enrolled = (
    await sql<{
      learner_id: string;
      name: string;
      grade_id: string;
      status: string;
      already: boolean;
    }>`
      select e.learner_id, l.display_name as name, e.grade_id, coalesce(s.status, 'active') as status,
             exists (select 1 from k12_enrolment n where n.year_id = ${toId} and n.learner_id = e.learner_id) as already
        from k12_enrolment e join learner l on l.id = e.learner_id
        left join k12_student s on s.learner_id = e.learner_id
       where e.year_id = ${fromId}
       order by l.display_name`.execute(tx)
  ).rows.filter((r) => r.status === "active");
  const labelOf = (id: string | null) => grades.find((g) => g.id === id)?.label ?? null;
  const rows = enrolled.map((e) => {
    const i = grades.findIndex((g) => g.id === e.grade_id);
    if (e.already)
      return {
        learnerId: e.learner_id,
        name: e.name,
        from: e.grade_id,
        gradeId: null,
        action: "already" as const,
      };
    if (keep.has(e.learner_id))
      return {
        learnerId: e.learner_id,
        name: e.name,
        from: e.grade_id,
        gradeId: e.grade_id,
        action: "stays" as const,
      };
    const next = grades[i + 1];
    return next
      ? {
          learnerId: e.learner_id,
          name: e.name,
          from: e.grade_id,
          gradeId: next.id,
          action: "moves" as const,
        }
      : {
          learnerId: e.learner_id,
          name: e.name,
          from: e.grade_id,
          gradeId: null,
          action: "graduates" as const,
        };
  });
  return {
    fromYear: from.label,
    toYear: to.label,
    lines: rows.map((r) => ({
      learnerId: r.learnerId,
      name: r.name,
      from: labelOf(r.from) ?? "",
      to: r.action === "already" ? null : labelOf(r.gradeId),
      action: r.action,
    })),
    moved: rows.filter((r) => r.action === "moves").length,
    kept: rows.filter((r) => r.action === "stays").length,
    graduated: rows.filter((r) => r.action === "graduates").length,
    rows: rows.map((r) => ({ learnerId: r.learnerId, gradeId: r.gradeId, action: r.action })),
  };
}

export function registerSchool(
  app: Api,
  packagesOf: (orgId: string, requestId: string) => Promise<EduPackage[]>,
): void {
  const isK12 = async (c: Caller) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12");
  const mayManage = (c: Caller) =>
    c.ctx.role === "staff" && authorize(c.ctx, "school:manage", { orgId: c.ctx.orgId }).allow;
  const lock = (tx: TenantTx, org: string) =>
    sql`select pg_advisory_xact_lock(hashtext('school:' || ${org}))`.execute(tx);

  // ── reads ─────────────────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/school", async (caller, _req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    const packages = await packagesOf(caller.ctx.orgId, caller.requestId);
    if (!packages.includes("k12")) return reply.code(404).send({ error: "no_k12_package" });
    return caller.tenant(async (tx): Promise<SchoolOverview> => ({
      programmes: await programmes(tx),
      years: await years(tx),
      subjects: await subjects(tx),
      teachers: (
        await sql<{ id: string; name: string }>`
        select t.id, t.name from teacher t
         where not exists (select 1 from member_removed r where r.principal_id in (t.id, coalesce(t.principal_id, t.id)))
         order by t.name`.execute(tx)
      ).rows,
      learnerCap: learnerCapFor(packages),
      learners: Number(
        (await sql<{ n: number }>`select count(*)::int n from learner`.execute(tx)).rows[0]?.n ?? 0,
      ),
      // K12-R-1: what this person may change (the web hides the rest; the API refuses it anyway)
      ...(await (async () => {
        const sc = await academicScope(tx, caller);
        return {
          canManage: sc.all || sc.programmes.size > 0,
          scope: {
            all: sc.all,
            manager: sc.manager,
            programmes: [...sc.programmes],
            qa: sc.all || !!sc.qa || sc.programmes.size > 0,
            ...(sc.leads ? { leads: sc.leads } : {}),
          },
        };
      })()),
    }));
  });

  app.secured("GET", "/v1/school/years/:id", async (caller, req, reply) => {
    // staff, and (K12-R-1) a coordinator of the year's programme or the academic manager
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    if (caller.ctx.role === "teacher") {
      const yid = String((req.params as { id?: string }).id ?? "");
      const ok = await caller.tenant(async (tx) => {
        const sc = await academicScope(tx, caller);
        const p = UUID.safeParse(yid).success ? await programmeOf.year(tx, yid) : undefined;
        return !!p && sc.programmes.has(p);
      });
      if (!ok) return reply.code(403).send({ error: "not_staff" });
    }
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const id = String((req.params as { id?: string }).id ?? "");
    if (!UUID.safeParse(id).success) return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<SchoolYearDetail | null> => {
      const year = (await years(tx, sql`y.id = ${id}`))[0];
      if (!year) return null;
      const programme = (await programmes(tx)).find((p) => p.id === year.programmeId)!;
      const students = (
        await sql<{
          learner_id: string;
          name: string;
          grade_id: string;
          status: StudentStatus;
          homeroom_id: string | null;
        }>`
          select e.learner_id, l.display_name as name, e.grade_id, coalesce(s.status, 'active') as status, m.homeroom_id
            from k12_enrolment e join learner l on l.id = e.learner_id
            left join k12_student s on s.learner_id = e.learner_id
            left join k12_homeroom_member m on m.year_id = e.year_id and m.learner_id = e.learner_id
           where e.year_id = ${id}
           order by l.display_name`.execute(tx)
      ).rows;
      const advisors = await tx
        .selectFrom("k12_advisor")
        .select(["learner_id", "role", "teacher_id"])
        .where("year_id", "=", id)
        .execute();
      const also = (
        await sql<{ learner_id: string; name: string }>`
          select e.learner_id, p.name from k12_enrolment e
            join k12_year y on y.id = e.year_id and y.is_current
            join k12_programme p on p.id = y.programme_id
           where e.year_id <> ${id} and y.programme_id <> ${year.programmeId}`.execute(tx)
      ).rows;
      const homerooms = (
        await sql<{
          id: string;
          grade_id: string;
          name: string;
          teacher_id: string | null;
          members: number;
        }>`
          select h.id, h.grade_id, h.name, h.teacher_id,
                 (select count(*)::int from k12_homeroom_member m where m.homeroom_id = h.id) as members
            from k12_homeroom h where h.year_id = ${id} order by h.name`.execute(tx)
      ).rows;
      const classes = (
        await sql<{
          class_id: string;
          name: string;
          subject_id: string;
          grade_id: string | null;
          teacher_id: string | null;
          learners: number;
        }>`
          select k.class_id, c.name, k.subject_id, k.grade_id, c.teacher_id,
                 (select count(*)::int from roster r where r.class_id = k.class_id) as learners
            from k12_class k join class c on c.id = k.class_id
           where k.year_id = ${id} order by c.name`.execute(tx)
      ).rows;
      const co = await tx
        .selectFrom("k12_class_teacher")
        .select(["class_id", "teacher_id", "role"])
        .execute();
      const available = (
        await sql<{ learner_id: string; name: string }>`
          select l.id as learner_id, l.display_name as name from learner l
            left join k12_student s on s.learner_id = l.id
           where coalesce(s.status, 'active') = 'active'
             and not exists (select 1 from k12_enrolment e where e.year_id = ${id} and e.learner_id = l.id)
           order by l.display_name`.execute(tx)
      ).rows;
      const unlinked = (
        await sql<{ class_id: string; name: string }>`
          select c.id as class_id, c.name from class c
           where not exists (select 1 from k12_class k where k.class_id = c.id) order by c.name`.execute(
          tx,
        )
      ).rows;
      return {
        year,
        programme,
        students: students.map((s) => ({
          learnerId: s.learner_id,
          name: s.name,
          gradeId: s.grade_id,
          status: s.status,
          homeroomId: s.homeroom_id,
          advisors: advisors
            .filter((a) => a.learner_id === s.learner_id)
            .map((a) => ({ role: a.role, teacherId: a.teacher_id })),
          alsoIn: also.filter((a) => a.learner_id === s.learner_id).map((a) => a.name),
        })),
        homerooms: homerooms.map((h) => ({
          id: h.id,
          gradeId: h.grade_id,
          name: h.name,
          teacherId: h.teacher_id,
          members: h.members,
        })),
        classes: classes.map((k) => ({
          classId: k.class_id,
          name: k.name,
          subjectId: k.subject_id,
          gradeId: k.grade_id,
          teacherId: k.teacher_id,
          learners: k.learners,
          teachers: co
            .filter((x) => x.class_id === k.class_id)
            .map((x) => ({ teacherId: x.teacher_id, role: x.role })),
        })),
        available: available.map((a) => ({ learnerId: a.learner_id, name: a.name })),
        unlinkedClasses: unlinked.map((u) => ({ classId: u.class_id, name: u.name })),
        canManage: await (async () => {
          const sc = await academicScope(tx, caller);
          return sc.all || sc.programmes.has(year.programmeId);
        })(),
      };
    });
    if (!out) return reply.code(404).send({ error: "not_found" });
    return out;
  });

  // ── writes: staff with school:manage, under the school lock, audited ─────────────────────
  /**
   * K12-R-1: who may make a change. "school": the school-wide steps (the school's administrators
   * and the academic manager). Otherwise the programme(s) the change touches: a coordinator of
   * each of them may make it too (a resource not found is left to the work to report).
   */
  type Who =
    | "school"
    | ((
        tx: TenantTx,
        body: Record<string, unknown>,
        id: string,
      ) => Promise<(string | undefined)[]>);
  const write = (
    route: string,
    step: string,
    who: Who,
    work: (
      tx: TenantTx,
      caller: Caller,
      body: Record<string, unknown>,
      id: string,
    ) => Promise<Record<string, unknown>>,
  ) =>
    app.secured("POST", route, async (caller, req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const id = String((req.params as { id?: string }).id ?? "");
      await caller.write<R>(`POST ${route}`, { id, body }, async (tx) => {
        let r: R;
        const scope =
          caller.ctx.role === "staff" || caller.ctx.role === "teacher"
            ? await academicScope(tx, caller)
            : null;
        const inScope = async () => {
          if (!scope) return false;
          if (scope.all) return true;
          if (who === "school" || !scope.programmes.size) return false;
          const ps = (await who(tx, body, id)).filter((x): x is string => !!x);
          return ps.every((x) => scope.programmes.has(x));
        };
        if (!scope) r = { ok: false, reason: "not_staff" };
        else if (!scope.all && !scope.programmes.size)
          r = { ok: false, reason: caller.ctx.role === "staff" ? "access_policy" : "not_staff" };
        else if (!(await isK12(caller))) r = { ok: false, reason: "no_k12_package" };
        else if (!(await inScope())) r = { ok: false, reason: "not_your_programme" };
        else {
          await lock(tx, caller.ctx.orgId);
          try {
            r = { ok: true, ...(await work(tx, caller, body, id)) };
          } catch (e) {
            if (!(e instanceof No)) throw e;
            r = { ok: false, reason: e.reason };
          }
        }
        return {
          status: r.ok ? 200 : (STATUS[r.reason] ?? 422),
          body: r,
          audit: {
            action: "school:manage",
            resource: { step, ...(id ? { id } : {}) },
            outcome: r.ok ? ("allowed" as const) : ("denied" as const),
            ...(r.ok ? { after: body } : { reason: r.reason }),
          },
        };
      });
    });
  const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
    const p = schema.safeParse(body);
    return p.success ? p.data : no("invalid");
  };
  const need = async <T>(p: Promise<T | undefined>): Promise<T> => (await p) ?? no("not_found");
  const nowOf = (c: Caller) => new Date(c.now());
  // a unique violation would abort the transaction, so names are checked first (under the lock)
  const taken = async (q: Promise<unknown>, reason: string) => {
    if (await q) no(reason);
  };
  /** K12-1b: an enrichment subject extends a subject of a core programme. */
  const coreOk = async (tx: TenantTx, programmeId: string, coreSubjectId: string) => {
    const p = await need(
      tx
        .selectFrom("k12_programme")
        .select("kind")
        .where("id", "=", programmeId)
        .executeTakeFirst(),
    );
    const c = await need(
      sql<{ kind: string; programme_id: string }>`
        select p.kind, s.programme_id from k12_subject s join k12_programme p on p.id = s.programme_id
         where s.id = ${coreSubjectId}`
        .execute(tx)
        .then((r) => r.rows[0]),
    );
    if (p.kind !== "enrichment" || c.kind !== "core" || c.programme_id === programmeId)
      no("not_core_subject");
  };

  write("/v1/school/programmes", "programme", "school", async (tx, caller, body) => {
    const b = parse(
      z
        .object({
          preset: z.enum(PROGRAMME_PRESETS as [string, ...string[]]),
          name: Label(60, 2).optional(),
          kind: z.enum(["core", "enrichment"]).optional(),
        })
        .strict(),
      body,
    );
    const preset = b.preset as keyof typeof PRESET_INFO;
    const name = b.name ?? PRESET_INFO[preset].name;
    if (name.length < 2) no("invalid");
    await taken(
      tx.selectFrom("k12_programme").select("id").where("name", "=", name).executeTakeFirst(),
      "name_taken",
    );
    const id = randomUUID();
    const count = Number(
      (await sql<{ n: number }>`select count(*)::int n from k12_programme`.execute(tx)).rows[0]
        ?.n ?? 0,
    );
    await tx
      .insertInto("k12_programme")
      .values({
        org_id: caller.ctx.orgId,
        id,
        preset,
        name,
        kind: b.kind ?? (ENRICHMENT_PRESETS.includes(preset) ? "enrichment" : "core"),
        sort: count,
        created_by: caller.ctx.principalId,
        created_at: nowOf(caller),
      })
      .execute();
    for (const g of PRESET_INFO[preset].grades)
      await tx
        .insertInto("k12_grade")
        .values({
          org_id: caller.ctx.orgId,
          id: randomUUID(),
          programme_id: id,
          number: g.number,
          label: g.label,
        })
        .execute();
    const seeds = PRESET_SUBJECTS[preset as ProgrammePreset] ?? [];
    for (const s of seeds) {
      // an integrated subject extends the school's core GDPT subject of the same field, if there is one
      const core = INTEGRATED_CORE[s.name]?.length
        ? await sql<{ id: string }>`
            select s.id from k12_subject s join k12_programme p on p.id = s.programme_id
             where p.kind = 'core' and p.preset like 'gdpt%' and s.name = any(${INTEGRATED_CORE[s.name]!})
             order by p.sort limit 1`.execute(tx)
        : null;
      await tx
        .insertInto("k12_subject")
        .values({
          org_id: caller.ctx.orgId,
          id: randomUUID(),
          programme_id: id,
          name: s.name,
          group_name: s.group,
          grades: s.grades,
          source: preset.startsWith("gdpt") ? "gdpt2018" : "school",
          core_subject_id: core?.rows[0]?.id ?? null,
        })
        .execute();
    }
    return { id, subjects: seeds.length };
  });

  write("/v1/school/programmes/:id", "programme", "school", async (tx, _c, body, id) => {
    const b = parse(z.object({ name: Label(60, 2) }).strict(), body);
    if (!UUID.safeParse(id).success) no("not_found");
    await need(tx.selectFrom("k12_programme").select("id").where("id", "=", id).executeTakeFirst());
    await taken(
      tx
        .selectFrom("k12_programme")
        .select("id")
        .where("name", "=", b.name)
        .where("id", "<>", id)
        .executeTakeFirst(),
      "name_taken",
    );
    await tx.updateTable("k12_programme").set({ name: b.name }).where("id", "=", id).execute();
    return {};
  });

  // the preset's usual subjects that the programme does not have yet (by name)
  write(
    "/v1/school/programmes/:id/subjects/preset",
    "subject",
    async (_t, _b, id) => [id],
    async (tx, caller, body, id) => {
      parse(z.object({}).strict(), body);
      if (!UUID.safeParse(id).success) no("not_found");
      const p = await need(
        tx
          .selectFrom("k12_programme")
          .select(["id", "preset"])
          .where("id", "=", id)
          .executeTakeFirst(),
      );
      const have = new Set(
        (
          await tx.selectFrom("k12_subject").select("name").where("programme_id", "=", id).execute()
        ).map((x) => x.name),
      );
      const preset = p.preset as ProgrammePreset;
      const missing = (PRESET_SUBJECTS[preset] ?? []).filter((x) => !have.has(x.name));
      for (const x of missing)
        await tx
          .insertInto("k12_subject")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            programme_id: id,
            name: x.name,
            group_name: x.group,
            grades: x.grades,
            source: preset.startsWith("gdpt") ? "gdpt2018" : "school",
          })
          .execute();
      return { added: missing.length };
    },
  );

  write(
    "/v1/school/programmes/:id/grades",
    "grade",
    async (_t, _b, id) => [id],
    async (tx, caller, body, id) => {
      const b = parse(
        z.object({ number: z.number().int().min(0).max(13), label: Label(40) }).strict(),
        body,
      );
      if (!UUID.safeParse(id).success) no("not_found");
      await need(
        tx.selectFrom("k12_programme").select("id").where("id", "=", id).executeTakeFirst(),
      );
      const had = await tx
        .selectFrom("k12_grade")
        .select("id")
        .where("programme_id", "=", id)
        .where("number", "=", b.number)
        .executeTakeFirst();
      if (had) {
        await tx
          .updateTable("k12_grade")
          .set({ label: b.label })
          .where("id", "=", had.id)
          .execute();
        return { id: had.id };
      }
      const gid = randomUUID();
      await tx
        .insertInto("k12_grade")
        .values({
          org_id: caller.ctx.orgId,
          id: gid,
          programme_id: id,
          number: b.number,
          label: b.label,
        })
        .execute();
      return { id: gid };
    },
  );

  write(
    "/v1/school/subjects",
    "subject",
    async (_t, b) => [String(b.programmeId ?? "")],
    async (tx, caller, body) => {
      const b = parse(
        z
          .object({
            programmeId: UUID,
            name: Label(80, 2),
            group: Label(40, 0).optional(),
            grades: z.array(z.number().int().min(0).max(13)).max(14).optional(),
            coreSubjectId: UUID.nullable().optional(),
          })
          .strict(),
        body,
      );
      if (b.coreSubjectId) await coreOk(tx, b.programmeId, b.coreSubjectId);
      await need(
        tx
          .selectFrom("k12_programme")
          .select("id")
          .where("id", "=", b.programmeId)
          .executeTakeFirst(),
      );
      await taken(
        tx
          .selectFrom("k12_subject")
          .select("id")
          .where("programme_id", "=", b.programmeId)
          .where("name", "=", b.name)
          .executeTakeFirst(),
        "name_taken",
      );
      const id = randomUUID();
      await tx
        .insertInto("k12_subject")
        .values({
          org_id: caller.ctx.orgId,
          id,
          programme_id: b.programmeId,
          name: b.name,
          group_name: b.group ?? "",
          grades: [...new Set(b.grades ?? [])].sort((x, y) => x - y),
          source: "school",
          core_subject_id: b.coreSubjectId ?? null,
        })
        .execute();
      return { id };
    },
  );

  write(
    "/v1/school/subjects/:id",
    "subject",
    async (t, _b, id) => [await programmeOf.subject(t, id)],
    async (tx, _c, body, id) => {
      const b = parse(
        z
          .object({
            name: Label(80, 2).optional(),
            group: Label(40, 0).optional(),
            grades: z.array(z.number().int().min(0).max(13)).max(14).optional(),
            active: z.boolean().optional(),
            coreSubjectId: UUID.nullable().optional(),
          })
          .strict(),
        body,
      );
      if (!UUID.safeParse(id).success) no("not_found");
      const s = await need(
        tx
          .selectFrom("k12_subject")
          .select(["id", "programme_id"])
          .where("id", "=", id)
          .executeTakeFirst(),
      );
      if (b.coreSubjectId) await coreOk(tx, s.programme_id, b.coreSubjectId);
      if (b.name)
        await taken(
          tx
            .selectFrom("k12_subject")
            .select("id")
            .where("programme_id", "=", s.programme_id)
            .where("name", "=", b.name)
            .where("id", "<>", id)
            .executeTakeFirst(),
          "name_taken",
        );
      const set = {
        ...(b.name !== undefined ? { name: b.name } : {}),
        ...(b.group !== undefined ? { group_name: b.group } : {}),
        ...(b.grades !== undefined ? { grades: [...new Set(b.grades)].sort((x, y) => x - y) } : {}),
        ...(b.active !== undefined ? { active: b.active } : {}),
        ...(b.coreSubjectId !== undefined ? { core_subject_id: b.coreSubjectId } : {}),
      };
      if (Object.keys(set).length)
        await tx.updateTable("k12_subject").set(set).where("id", "=", id).execute();
      return {};
    },
  );

  const termsOk = (
    startsOn: string,
    endsOn: string,
    terms: { label: string; startsOn: string; endsOn: string }[],
  ) => {
    if (endsOn <= startsOn) no("dates");
    const seen = new Set<string>();
    for (const t of terms) {
      if (t.endsOn <= t.startsOn || t.startsOn < startsOn || t.endsOn > endsOn) no("dates");
      if (seen.has(t.label)) no("label_taken");
      seen.add(t.label);
    }
  };
  const makeCurrent = async (tx: TenantTx, programmeId: string, id: string) => {
    await tx
      .updateTable("k12_year")
      .set({ is_current: false })
      .where("programme_id", "=", programmeId)
      .where("is_current", "=", true)
      .execute();
    await tx.updateTable("k12_year").set({ is_current: true }).where("id", "=", id).execute();
  };

  write("/v1/school/years", "year", "school", async (tx, caller, body) => {
    const b = parse(
      z
        .object({
          programmeId: UUID,
          label: Label(40, 4),
          startsOn: Day,
          endsOn: Day,
          current: z.boolean().optional(),
          terms: z.array(Term).max(6).optional(),
        })
        .strict(),
      body,
    );
    termsOk(b.startsOn, b.endsOn, b.terms ?? []);
    await need(
      tx
        .selectFrom("k12_programme")
        .select("id")
        .where("id", "=", b.programmeId)
        .executeTakeFirst(),
    );
    await taken(
      tx
        .selectFrom("k12_year")
        .select("id")
        .where("programme_id", "=", b.programmeId)
        .where("label", "=", b.label)
        .executeTakeFirst(),
      "label_taken",
    );
    const id = randomUUID();
    await tx
      .insertInto("k12_year")
      .values({
        org_id: caller.ctx.orgId,
        id,
        programme_id: b.programmeId,
        label: b.label,
        starts_on: b.startsOn,
        ends_on: b.endsOn,
        created_by: caller.ctx.principalId,
        created_at: nowOf(caller),
      })
      .execute();
    for (const t of b.terms ?? [])
      await tx
        .insertInto("k12_term")
        .values({
          org_id: caller.ctx.orgId,
          id: randomUUID(),
          year_id: id,
          label: t.label,
          starts_on: t.startsOn,
          ends_on: t.endsOn,
        })
        .execute();
    const anyCurrent = await tx
      .selectFrom("k12_year")
      .select("id")
      .where("programme_id", "=", b.programmeId)
      .where("is_current", "=", true)
      .executeTakeFirst();
    if (b.current || !anyCurrent) await makeCurrent(tx, b.programmeId, id);
    return { id };
  });

  write("/v1/school/years/:id", "year", "school", async (tx, caller, body, id) => {
    const b = parse(
      z
        .object({
          label: Label(40, 4).optional(),
          startsOn: Day.optional(),
          endsOn: Day.optional(),
          current: z.literal(true).optional(),
          terms: z.array(Term).max(6).optional(),
        })
        .strict(),
      body,
    );
    if (!UUID.safeParse(id).success) no("not_found");
    const y = (await yearRows(tx, sql`y.id = ${id}`))[0] ?? no("not_found");
    const startsOn = b.startsOn ?? y.starts_on;
    const endsOn = b.endsOn ?? y.ends_on;
    const terms =
      b.terms ??
      (
        await sql<{ label: string; startsOn: string; endsOn: string }>`
          select label, starts_on::text as "startsOn", ends_on::text as "endsOn" from k12_term where year_id = ${id}`.execute(
          tx,
        )
      ).rows;
    termsOk(startsOn, endsOn, terms);
    if (b.label && b.label !== y.label)
      await taken(
        tx
          .selectFrom("k12_year")
          .select("id")
          .where("programme_id", "=", y.programme_id)
          .where("label", "=", b.label)
          .executeTakeFirst(),
        "label_taken",
      );
    await tx
      .updateTable("k12_year")
      .set({ label: b.label ?? y.label, starts_on: startsOn, ends_on: endsOn })
      .where("id", "=", id)
      .execute();
    if (b.terms) {
      await tx.deleteFrom("k12_term").where("year_id", "=", id).execute();
      for (const t of b.terms)
        await tx
          .insertInto("k12_term")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            year_id: id,
            label: t.label,
            starts_on: t.startsOn,
            ends_on: t.endsOn,
          })
          .execute();
    }
    if (b.current) await makeCurrent(tx, y.programme_id, id);
    return {};
  });

  const yearOf = async (tx: TenantTx, id: string) => {
    if (!UUID.safeParse(id).success) no("not_found");
    return need(
      tx
        .selectFrom("k12_year")
        .select(["id", "programme_id"])
        .where("id", "=", id)
        .executeTakeFirst(),
    );
  };
  const gradeIn = async (tx: TenantTx, programmeId: string, gradeId: string) => {
    if (!UUID.safeParse(gradeId).success) no("invalid");
    const g = await tx
      .selectFrom("k12_grade")
      .select("id")
      .where("id", "=", gradeId)
      .where("programme_id", "=", programmeId)
      .executeTakeFirst();
    if (!g) no("grade_mismatch");
  };
  const teacherExists = async (tx: TenantTx, teacherId: string) => {
    if (
      !(await tx.selectFrom("teacher").select("id").where("id", "=", teacherId).executeTakeFirst())
    )
      no("not_found");
  };
  const ensureStudent = (tx: TenantTx, caller: Caller, learnerId: string) =>
    tx
      .insertInto("k12_student")
      .values({
        org_id: caller.ctx.orgId,
        learner_id: learnerId,
        updated_by: caller.ctx.principalId,
        updated_at: nowOf(caller),
      })
      .onConflict((oc) => oc.columns(["org_id", "learner_id"]).doNothing())
      .execute();

  write("/v1/school/years/:id/enrol", "enrol", "school", async (tx, caller, body, id) => {
    const b = parse(
      z.object({ learnerIds: z.array(Id).min(1).max(400), gradeId: UUID }).strict(),
      body,
    );
    const y = await yearOf(tx, id);
    await gradeIn(tx, y.programme_id, b.gradeId);
    let added = 0;
    for (const l of new Set(b.learnerIds)) {
      await need(tx.selectFrom("learner").select("id").where("id", "=", l).executeTakeFirst());
      const had = await tx
        .selectFrom("k12_enrolment")
        .select("learner_id")
        .where("year_id", "=", id)
        .where("learner_id", "=", l)
        .executeTakeFirst();
      if (had) continue;
      await ensureStudent(tx, caller, l);
      await tx
        .insertInto("k12_enrolment")
        .values({
          org_id: caller.ctx.orgId,
          learner_id: l,
          year_id: id,
          grade_id: b.gradeId,
          created_by: caller.ctx.principalId,
          created_at: nowOf(caller),
        })
        .execute();
      added++;
    }
    return { added };
  });

  // one student in one year: grade, homeroom, advisors, or leave the year
  app.secured("POST", "/v1/school/years/:id/students/:learner", async (caller, req) => {
    const p = req.params as { id?: string; learner?: string };
    const id = String(p.id ?? "");
    const learner = String(p.learner ?? "");
    const body = (req.body ?? {}) as Record<string, unknown>;
    await caller.write<R>(
      "POST /v1/school/years/:id/students/:learner",
      { id, learner, body },
      async (tx) => {
        let r: R;
        if (caller.ctx.role !== "staff") r = { ok: false, reason: "not_staff" };
        else if (!mayManage(caller)) r = { ok: false, reason: "access_policy" };
        else if (!(await isK12(caller))) r = { ok: false, reason: "no_k12_package" };
        else {
          await lock(tx, caller.ctx.orgId);
          try {
            const b = parse(
              z
                .object({
                  gradeId: UUID.optional(),
                  homeroomId: UUID.nullable().optional(),
                  advisors: z
                    .record(z.enum(ADVISOR_ROLES as [AdvisorRole, ...AdvisorRole[]]), Id.nullable())
                    .optional(),
                  remove: z.literal(true).optional(),
                })
                .strict(),
              body,
            );
            const y = await yearOf(tx, id);
            const e = await need(
              tx
                .selectFrom("k12_enrolment")
                .select("grade_id")
                .where("year_id", "=", id)
                .where("learner_id", "=", learner)
                .executeTakeFirst(),
            );
            if (b.remove) {
              await tx
                .deleteFrom("k12_homeroom_member")
                .where("year_id", "=", id)
                .where("learner_id", "=", learner)
                .execute();
              await tx
                .deleteFrom("k12_advisor")
                .where("year_id", "=", id)
                .where("learner_id", "=", learner)
                .execute();
              await tx
                .deleteFrom("k12_enrolment")
                .where("year_id", "=", id)
                .where("learner_id", "=", learner)
                .execute();
            } else {
              let grade = e.grade_id;
              if (b.gradeId && b.gradeId !== grade) {
                await gradeIn(tx, y.programme_id, b.gradeId);
                await tx
                  .updateTable("k12_enrolment")
                  .set({ grade_id: b.gradeId })
                  .where("year_id", "=", id)
                  .where("learner_id", "=", learner)
                  .execute();
                grade = b.gradeId;
                // a homeroom of the old grade no longer fits
                await sql`delete from k12_homeroom_member m using k12_homeroom h
                         where h.id = m.homeroom_id and m.year_id = ${id} and m.learner_id = ${learner} and h.grade_id <> ${grade}`.execute(
                  tx,
                );
              }
              if (b.homeroomId === null)
                await tx
                  .deleteFrom("k12_homeroom_member")
                  .where("year_id", "=", id)
                  .where("learner_id", "=", learner)
                  .execute();
              else if (b.homeroomId) {
                const h = await need(
                  tx
                    .selectFrom("k12_homeroom")
                    .select(["id", "grade_id"])
                    .where("id", "=", b.homeroomId)
                    .where("year_id", "=", id)
                    .executeTakeFirst(),
                );
                if (h.grade_id !== grade) no("grade_mismatch");
                await tx
                  .insertInto("k12_homeroom_member")
                  .values({
                    org_id: caller.ctx.orgId,
                    year_id: id,
                    learner_id: learner,
                    homeroom_id: h.id,
                  })
                  .onConflict((oc) =>
                    oc
                      .columns(["org_id", "year_id", "learner_id"])
                      .doUpdateSet({ homeroom_id: h.id }),
                  )
                  .execute();
              }
              for (const [role, teacher] of Object.entries(b.advisors ?? {}) as [
                AdvisorRole,
                string | null,
              ][]) {
                if (teacher === null)
                  await tx
                    .deleteFrom("k12_advisor")
                    .where("year_id", "=", id)
                    .where("learner_id", "=", learner)
                    .where("role", "=", role)
                    .execute();
                else {
                  await teacherExists(tx, teacher);
                  await tx
                    .insertInto("k12_advisor")
                    .values({
                      org_id: caller.ctx.orgId,
                      year_id: id,
                      learner_id: learner,
                      role,
                      teacher_id: teacher,
                    })
                    .onConflict((oc) =>
                      oc
                        .columns(["org_id", "year_id", "learner_id", "role"])
                        .doUpdateSet({ teacher_id: teacher }),
                    )
                    .execute();
                }
              }
            }
            r = { ok: true };
          } catch (err) {
            if (!(err instanceof No)) throw err;
            r = { ok: false, reason: err.reason };
          }
        }
        return {
          status: r.ok ? 200 : (STATUS[r.reason] ?? 422),
          body: r,
          audit: {
            action: "school:manage",
            resource: { step: "student", year: id, learner },
            outcome: r.ok ? ("allowed" as const) : ("denied" as const),
            ...(r.ok ? { after: body } : { reason: r.reason }),
          },
        };
      },
    );
  });

  write("/v1/school/students/:id", "student", "school", async (tx, caller, body, id) => {
    const b = parse(
      z
        .object({
          status: z.enum(["active", "graduated", "left"]).optional(),
          joinedOn: Day.nullable().optional(),
        })
        .strict(),
      body,
    );
    await need(tx.selectFrom("learner").select("id").where("id", "=", id).executeTakeFirst());
    await ensureStudent(tx, caller, id);
    await tx
      .updateTable("k12_student")
      .set({
        ...(b.status ? { status: b.status } : {}),
        ...(b.joinedOn !== undefined ? { joined_on: b.joinedOn } : {}),
        updated_by: caller.ctx.principalId,
        updated_at: nowOf(caller),
      })
      .where("learner_id", "=", id)
      .execute();
    return {};
  });

  write(
    "/v1/school/years/:id/homerooms",
    "homeroom",
    async (t, _b, id) => [await programmeOf.year(t, id)],
    async (tx, caller, body, id) => {
      const b = parse(
        z.object({ gradeId: UUID, name: Label(40), teacherId: Id.nullable().optional() }).strict(),
        body,
      );
      const y = await yearOf(tx, id);
      await gradeIn(tx, y.programme_id, b.gradeId);
      if (b.teacherId) await teacherExists(tx, b.teacherId);
      await taken(
        tx
          .selectFrom("k12_homeroom")
          .select("id")
          .where("year_id", "=", id)
          .where("name", "=", b.name)
          .executeTakeFirst(),
        "name_taken",
      );
      const hid = randomUUID();
      await tx
        .insertInto("k12_homeroom")
        .values({
          org_id: caller.ctx.orgId,
          id: hid,
          year_id: id,
          grade_id: b.gradeId,
          name: b.name,
          teacher_id: b.teacherId ?? null,
        })
        .execute();
      return { id: hid };
    },
  );

  write(
    "/v1/school/homerooms/:id",
    "homeroom",
    async (t, _b, id) => [await programmeOf.homeroom(t, id)],
    async (tx, caller, body, id) => {
      const b = parse(
        z
          .object({
            name: Label(40).optional(),
            teacherId: Id.nullable().optional(),
            add: z.array(Id).max(400).optional(),
          })
          .strict(),
        body,
      );
      if (!UUID.safeParse(id).success) no("not_found");
      const h = await need(
        tx
          .selectFrom("k12_homeroom")
          .select(["id", "year_id", "grade_id", "name"])
          .where("id", "=", id)
          .executeTakeFirst(),
      );
      if (b.name && b.name !== h.name)
        await taken(
          tx
            .selectFrom("k12_homeroom")
            .select("id")
            .where("year_id", "=", h.year_id)
            .where("name", "=", b.name)
            .executeTakeFirst(),
          "name_taken",
        );
      if (b.teacherId) await teacherExists(tx, b.teacherId);
      if (b.name !== undefined || b.teacherId !== undefined)
        await tx
          .updateTable("k12_homeroom")
          .set({
            ...(b.name ? { name: b.name } : {}),
            ...(b.teacherId !== undefined ? { teacher_id: b.teacherId } : {}),
          })
          .where("id", "=", id)
          .execute();
      for (const l of new Set(b.add ?? [])) {
        const e = await tx
          .selectFrom("k12_enrolment")
          .select("grade_id")
          .where("year_id", "=", h.year_id)
          .where("learner_id", "=", l)
          .executeTakeFirst();
        if (!e) no("not_enrolled");
        if (e!.grade_id !== h.grade_id) no("grade_mismatch");
        await tx
          .insertInto("k12_homeroom_member")
          .values({ org_id: caller.ctx.orgId, year_id: h.year_id, learner_id: l, homeroom_id: id })
          .onConflict((oc) =>
            oc.columns(["org_id", "year_id", "learner_id"]).doUpdateSet({ homeroom_id: id }),
          )
          .execute();
      }
      return {};
    },
  );

  write(
    "/v1/school/classes/:id",
    "class",
    async (t, b, id) => [
      await programmeOf.klass(t, id),
      ...(typeof b.yearId === "string" ? [await programmeOf.year(t, b.yearId)] : []),
    ],
    async (tx, caller, body, id) => {
      const b = parse(
        z.union([
          z.object({ unlink: z.literal(true) }).strict(),
          z
            .object({
              yearId: UUID,
              subjectId: UUID,
              gradeId: UUID.nullable().optional(),
              teachers: z
                .array(
                  z
                    .object({
                      teacherId: Id,
                      role: z.enum(
                        CLASS_TEACHER_ROLES as [ClassTeacherRole, ...ClassTeacherRole[]],
                      ),
                    })
                    .strict(),
                )
                .max(8)
                .optional(),
            })
            .strict(),
        ]),
        body,
      );
      const k = await need(
        tx.selectFrom("class").select(["id", "teacher_id"]).where("id", "=", id).executeTakeFirst(),
      );
      if ("unlink" in b) {
        await tx.deleteFrom("k12_class_teacher").where("class_id", "=", id).execute();
        await tx.deleteFrom("k12_class").where("class_id", "=", id).execute();
        return {};
      }
      const y = await yearOf(tx, b.yearId);
      const s = await need(
        tx
          .selectFrom("k12_subject")
          .select("programme_id")
          .where("id", "=", b.subjectId)
          .executeTakeFirst(),
      );
      if (s.programme_id !== y.programme_id) no("other_programme");
      if (b.gradeId) await gradeIn(tx, y.programme_id, b.gradeId);
      const teachers = (b.teachers ?? []).filter((t) => t.teacherId !== k.teacher_id);
      if (new Set(teachers.map((t) => t.teacherId)).size !== teachers.length) no("invalid");
      for (const t of teachers) await teacherExists(tx, t.teacherId);
      await tx
        .insertInto("k12_class")
        .values({
          org_id: caller.ctx.orgId,
          class_id: id,
          year_id: b.yearId,
          subject_id: b.subjectId,
          grade_id: b.gradeId ?? null,
        })
        .onConflict((oc) =>
          oc
            .columns(["org_id", "class_id"])
            .doUpdateSet({
              year_id: b.yearId,
              subject_id: b.subjectId,
              grade_id: b.gradeId ?? null,
            }),
        )
        .execute();
      if (b.teachers) {
        await tx.deleteFrom("k12_class_teacher").where("class_id", "=", id).execute();
        for (const t of teachers)
          await tx
            .insertInto("k12_class_teacher")
            .values({
              org_id: caller.ctx.orgId,
              class_id: id,
              teacher_id: t.teacherId,
              role: t.role,
            })
            .execute();
      }
      return {};
    },
  );

  // year-end promotion: preview (apply false) or run once (apply true)
  write("/v1/school/years/:id/promote", "promote", "school", async (tx, caller, body, id) => {
    const b = parse(
      z
        .object({ toYearId: UUID, keep: z.array(Id).max(400).optional(), apply: z.boolean() })
        .strict(),
      body,
    );
    if (!UUID.safeParse(id).success) no("not_found");
    const plan = await promotionPlan(tx, id, b.toYearId, new Set(b.keep ?? []));
    const { rows, ...shown } = plan;
    if (!b.apply) return { plan: shown };
    const to = await yearOf(tx, b.toYearId);
    for (const r of rows) {
      if (r.action === "moves" || r.action === "stays")
        await tx
          .insertInto("k12_enrolment")
          .values({
            org_id: caller.ctx.orgId,
            learner_id: r.learnerId,
            year_id: b.toYearId,
            grade_id: r.gradeId!,
            created_by: caller.ctx.principalId,
            created_at: nowOf(caller),
          })
          .execute();
      else if (r.action === "graduates") {
        await ensureStudent(tx, caller, r.learnerId);
        await tx
          .updateTable("k12_student")
          .set({
            status: "graduated",
            updated_by: caller.ctx.principalId,
            updated_at: nowOf(caller),
          })
          .where("learner_id", "=", r.learnerId)
          .execute();
      }
    }
    await makeCurrent(tx, to.programme_id, b.toYearId);
    await tx
      .insertInto("k12_promotion")
      .values({
        org_id: caller.ctx.orgId,
        id: randomUUID(),
        from_year_id: id,
        to_year_id: b.toYearId,
        moved: plan.moved,
        kept: plan.kept,
        graduated: plan.graduated,
        done_by: caller.ctx.principalId,
        done_at: nowOf(caller),
      })
      .execute();
    return { plan: shown };
  });

  // ── K12-1b: standards (staff and teachers read; staff with school:manage edit) ───────────
  const standardRow = (r: {
    id: string;
    subject_id: string;
    grade: number | null;
    code: string;
    description: string;
    topic: string;
    framework: SchoolStandardRow["framework"];
    source: "school" | "moet2018";
    active: boolean;
  }) => ({
    id: r.id,
    subjectId: r.subject_id,
    grade: r.grade,
    code: r.code,
    description: r.description,
    topic: r.topic,
    framework: r.framework,
    source: r.source,
    active: r.active,
  });
  const moetKey = (name: string) =>
    Object.entries(MOET2018_SUBJECT).find(([, v]) => v === name)?.[0] ?? null;
  const subjectOf = (tx: TenantTx, id: string) =>
    sql<{ id: string; name: string; programme_id: string; preset: ProgrammePreset; kind: string }>`
      select s.id, s.name, s.programme_id, p.preset, p.kind from k12_subject s
        join k12_programme p on p.id = s.programme_id where s.id = ${id}`
      .execute(tx)
      .then((r) => r.rows[0]);
  const mayPropose = (c: Caller) => mayManage(c) || c.ctx.role === "teacher";

  app.secured("GET", "/v1/school/standards", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const subjectId = String((req.query as { subjectId?: string }).subjectId ?? "");
    if (!UUID.safeParse(subjectId).success) return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<StandardsView | null> => {
      const subject = await subjectOf(tx, subjectId);
      if (!subject) return null;
      const standards = await tx
        .selectFrom("k12_standard")
        .selectAll()
        .where("subject_id", "=", subjectId)
        .orderBy("grade")
        .orderBy("sort")
        .orderBy("code")
        .execute();
      const ids = standards.map((x) => x.id);
      const links = ids.length
        ? await tx
            .selectFrom("k12_standard_link")
            .selectAll()
            .where((eb) => eb.or([eb("from_id", "in", ids), eb("to_id", "in", ids)]))
            .orderBy("proposed_at")
            .orderBy("id")
            .execute()
        : [];
      const mine = new Set(ids);
      const other = [
        ...new Set(links.flatMap((l) => [l.from_id, l.to_id]).filter((x) => !mine.has(x))),
      ];
      const linked = other.length
        ? (
            await sql<{
              id: string;
              subject_id: string;
              grade: number | null;
              code: string;
              description: string;
              topic: string;
              framework: SchoolStandardRow["framework"];
              source: "school" | "moet2018";
              active: boolean;
              subject_name: string;
              programme_name: string;
            }>`
              select k.*, s.name as subject_name, p.name as programme_name from k12_standard k
                join k12_subject s on s.id = k.subject_id join k12_programme p on p.id = s.programme_id
               where k.id = any(${other})`.execute(tx)
          ).rows
        : [];
      const people = new Map(
        (
          await sql<{ principal_id: string; name: string }>`
            select principal_id, display_name as name from staff_member where principal_id is not null
            union all select principal_id, name from teacher where principal_id is not null`.execute(
            tx,
          )
        ).rows.map((r) => [r.principal_id, r.name]),
      );
      return {
        subjectId,
        standards: standards.map(standardRow),
        links: links.map((l) => ({
          id: l.id,
          fromId: l.from_id,
          toId: l.to_id,
          relation: l.relation,
          note: l.note,
          state: l.state,
          proposedBy: people.get(l.proposed_by) ?? "—",
          proposedByMe: l.proposed_by === caller.ctx.principalId,
          decidedBy: l.decided_by ? (people.get(l.decided_by) ?? "—") : null,
          decisionNote: l.decision_note,
        })),
        linked: linked.map((r) => ({
          ...standardRow(r),
          subjectName: r.subject_name,
          programmeName: r.programme_name,
        })),
        canManage: await (async () => {
          const sc = await academicScope(tx, caller);
          return sc.all || sc.programmes.has(subject.programme_id);
        })(),
        canPropose: mayPropose(caller),
        canLoadMoet: subject.preset === "gdpt_lower" && moetKey(subject.name) !== null,
      };
    });
    if (!out) return reply.code(404).send({ error: "not_found" });
    return out;
  });

  const StandardBody = z
    .object({
      code: z.string().trim().min(1).max(60),
      description: Label(600, 2),
      topic: Label(160, 0).optional(),
      grade: z.number().int().min(0).max(13).nullable().optional(),
    })
    .strict();
  write(
    "/v1/school/subjects/:id/standards",
    "standard",
    async (t, _b, id) => [await programmeOf.subject(t, id)],
    async (tx, caller, body, id) => {
      const b = parse(StandardBody, body);
      if (!UUID.safeParse(id).success) no("not_found");
      const subject = await need(subjectOf(tx, id));
      await taken(
        tx
          .selectFrom("k12_standard")
          .select("id")
          .where("subject_id", "=", id)
          .where("code", "=", b.code)
          .executeTakeFirst(),
        "code_taken",
      );
      const sid = randomUUID();
      const next = Number(
        (
          await sql<{
            n: number;
          }>`select coalesce(max(sort), 0) + 1 as n from k12_standard where subject_id = ${id}`.execute(
            tx,
          )
        ).rows[0]?.n ?? 1,
      );
      await tx
        .insertInto("k12_standard")
        .values({
          org_id: caller.ctx.orgId,
          id: sid,
          sort: next,
          subject_id: id,
          grade: b.grade ?? null,
          code: b.code,
          description: b.description,
          topic: b.topic ?? "",
          framework: frameworkOf(subject.preset),
          created_by: caller.ctx.principalId,
          created_at: nowOf(caller),
        })
        .execute();
      return { id: sid };
    },
  );

  // the MOET lower-secondary requirements of this subject, for the programme's grades (missing codes only)
  write(
    "/v1/school/subjects/:id/standards/moet",
    "standard",
    async (t, _b, id) => [await programmeOf.subject(t, id)],
    async (tx, caller, body, id) => {
      parse(z.object({}).strict(), body);
      if (!UUID.safeParse(id).success) no("not_found");
      const subject = await need(subjectOf(tx, id));
      const key = moetKey(subject.name);
      if (subject.preset !== "gdpt_lower" || !key) no("not_moet");
      const grades = new Set(
        (
          await tx
            .selectFrom("k12_grade")
            .select("number")
            .where("programme_id", "=", subject.programme_id)
            .execute()
        ).map((g) => g.number),
      );
      const have = new Set(
        (
          await tx.selectFrom("k12_standard").select("code").where("subject_id", "=", id).execute()
        ).map((x) => x.code),
      );
      const rows = MOET2018_THCS.map((r, i) => [r, i] as const)
        .filter(([[k, g, code]]) => k === key && grades.has(g) && !have.has(code))
        .map(([[, grade, code, description, topic], i]) => ({
          org_id: caller.ctx.orgId,
          sort: i,
          id: randomUUID(),
          subject_id: id,
          grade,
          code,
          description: description.slice(0, 600),
          topic,
          framework: "moet2018" as const,
          source: "moet2018" as const,
          created_by: caller.ctx.principalId,
          created_at: nowOf(caller),
        }));
      for (let i = 0; i < rows.length; i += 400)
        await tx
          .insertInto("k12_standard")
          .values(rows.slice(i, i + 400))
          .execute();
      return { added: rows.length };
    },
  );

  write(
    "/v1/school/standards/:id",
    "standard",
    async (t, _b, id) => [await programmeOf.standard(t, id)],
    async (tx, _c, body, id) => {
      const b = parse(
        z
          .object({
            description: Label(600, 2).optional(),
            topic: Label(160, 0).optional(),
            grade: z.number().int().min(0).max(13).nullable().optional(),
            active: z.boolean().optional(),
          })
          .strict(),
        body,
      );
      if (!UUID.safeParse(id).success) no("not_found");
      await need(
        tx.selectFrom("k12_standard").select("id").where("id", "=", id).executeTakeFirst(),
      );
      const set = {
        ...(b.description !== undefined ? { description: b.description } : {}),
        ...(b.topic !== undefined ? { topic: b.topic } : {}),
        ...(b.grade !== undefined ? { grade: b.grade } : {}),
        ...(b.active !== undefined ? { active: b.active } : {}),
      };
      if (Object.keys(set).length)
        await tx.updateTable("k12_standard").set(set).where("id", "=", id).execute();
      return {};
    },
  );

  // ── links between standards: staff (school:manage) or teachers propose; ANOTHER staff member decides
  const linkWrite = (
    route: string,
    allowed: (c: Caller) => boolean,
    work: (
      tx: TenantTx,
      caller: Caller,
      body: Record<string, unknown>,
      id: string,
    ) => Promise<Record<string, unknown>>,
  ) =>
    app.secured("POST", route, async (caller, req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const id = String((req.params as { id?: string }).id ?? "");
      await caller.write<R>(`POST ${route}`, { id, body }, async (tx) => {
        let r: R;
        if (!allowed(caller)) r = { ok: false, reason: "not_allowed" };
        else if (!(await isK12(caller))) r = { ok: false, reason: "no_k12_package" };
        else {
          await lock(tx, caller.ctx.orgId);
          try {
            r = { ok: true, ...(await work(tx, caller, body, id)) };
          } catch (e) {
            if (!(e instanceof No)) throw e;
            r = { ok: false, reason: e.reason };
          }
        }
        return {
          status: r.ok ? 200 : (STATUS[r.reason] ?? 422),
          body: r,
          audit: {
            action: "school:manage",
            resource: { step: "standard-link", ...(id ? { id } : {}) },
            outcome: r.ok ? ("allowed" as const) : ("denied" as const),
            ...(r.ok ? { after: body } : { reason: r.reason }),
          },
        };
      });
    });

  linkWrite("/v1/school/standard-links", mayPropose, async (tx, caller, body) => {
    const b = parse(
      z
        .object({
          fromId: UUID,
          toId: UUID,
          relation: z.enum(LINK_RELATIONS as [LinkRelation, ...LinkRelation[]]),
          note: Label(300, 0).optional(),
        })
        .strict(),
      body,
    );
    if (b.fromId === b.toId) no("invalid");
    for (const x of [b.fromId, b.toId])
      await need(tx.selectFrom("k12_standard").select("id").where("id", "=", x).executeTakeFirst());
    await taken(
      tx
        .selectFrom("k12_standard_link")
        .select("id")
        .where((eb) =>
          eb.or([
            eb.and([eb("from_id", "=", b.fromId), eb("to_id", "=", b.toId)]),
            eb.and([eb("from_id", "=", b.toId), eb("to_id", "=", b.fromId)]),
          ]),
        )
        .executeTakeFirst(),
      "already_linked",
    );
    const lid = randomUUID();
    await tx
      .insertInto("k12_standard_link")
      .values({
        org_id: caller.ctx.orgId,
        id: lid,
        from_id: b.fromId,
        to_id: b.toId,
        relation: b.relation,
        note: b.note ?? "",
        proposed_by: caller.ctx.principalId,
        proposed_at: nowOf(caller),
      })
      .execute();
    return { id: lid };
  });

  // K12-R-2: staff with school:manage, or a coordinator of either side's programme (checked below)
  const mayDecideLinks = (c: Caller) =>
    mayManage(c) || c.ctx.role === "teacher" || c.ctx.role === "staff";
  linkWrite("/v1/school/standard-links/:id/decide", mayDecideLinks, async (tx, caller, body, id) => {
    const b = parse(
      z.object({ approve: z.boolean(), note: Label(300, 0).optional() }).strict(),
      body,
    );
    if (!UUID.safeParse(id).success) no("not_found");
    const l = await need(
      tx
        .selectFrom("k12_standard_link")
        .select(["state", "proposed_by", "from_id", "to_id"])
        .where("id", "=", id)
        .executeTakeFirst(),
    );
    if (!mayManage(caller)) {
      const sc = await academicScope(tx, caller);
      const sides = [await programmeOf.standard(tx, l.from_id), await programmeOf.standard(tx, l.to_id)];
      if (!sides.some((p) => !!p && sc.programmes.has(p))) no("not_allowed");
    }
    if (l.state !== "proposed") no("decided");
    if (l.proposed_by === caller.ctx.principalId) no("own_proposal");
    if (!b.approve && !b.note) no("note_required");
    await tx
      .updateTable("k12_standard_link")
      .set({
        state: b.approve ? "approved" : "rejected",
        decided_by: caller.ctx.principalId,
        decided_at: nowOf(caller),
        decision_note: b.note ?? "",
      })
      .where("id", "=", id)
      .execute();
    return {};
  });
}
