/*
 * K12-1c (owner 24/12, OGC-ADR-087): Course Studio lessons and questions linked to standards, and
 * the two matrices built on them.
 *  - Content: a course's lessons and question blocks (latest published version, or the draft before
 *    the first publication) with the standards linked to each. Staff with school:manage and the
 *    teacher who owns the course link and unlink; the course content itself is never changed.
 *  - Coverage: a subject's standards by grade — how many lessons and questions teach each, in
 *    which courses; uncovered and repeated (3+ lessons) at a glance.
 *  - Crosswalk: two subjects (MOET ↔ IB / Cambridge / integrated) — the approved links between
 *    their standards as a grade × grade matrix and per standard; proposed or rejected links do
 *    not count.
 * Only a school with the K-12 package; staff and teachers read; every change is audited.
 */
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  LINKABLE_BLOCKS,
  type ContentCourse,
  type ContentView,
  type CourseBlock,
  type CoverageView,
  type CrosswalkView,
  type EduPackage,
  type SchoolStandard,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";

const UUID = z.string().uuid();
const LINKABLE = new Set<string>(LINKABLE_BLOCKS);
type Lesson = { id?: unknown; title?: unknown; blocks?: unknown };
type Content = { title?: unknown; level?: unknown; lessons?: unknown };

const cut = (s: unknown, n = 90) =>
  typeof s === "string" ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : "";
function blockLabel(b: CourseBlock): string {
  switch (b.kind) {
    case "quiz":
      return cut(b.question);
    case "practice":
    case "mission_box":
    case "vocab":
      return cut(b.title);
    case "speaking":
      return cut(b.scenario);
    case "eagle_match":
    case "time_detective":
      return cut(b.prompt);
    case "reflection":
      return cut(b.prompt);
    default:
      return "";
  }
}
const lessonsOf = (c: Content) =>
  (Array.isArray(c.lessons) ? (c.lessons as Lesson[]) : [])
    .filter((l) => typeof l.id === "string")
    .map((l) => ({
      id: l.id as string,
      title: cut(l.title, 120),
      blocks: (Array.isArray(l.blocks) ? (l.blocks as CourseBlock[]) : [])
        .filter((b) => b && typeof b.id === "string" && LINKABLE.has(b.kind))
        .map((b) => ({ id: b.id, kind: b.kind, label: blockLabel(b) })),
    }));

/** Every course of the org with the content its learners see (or the draft before publication). */
const courses = (tx: TenantTx, ref?: string) =>
  sql<{ ref: string; content: Content; published: boolean; owner_teacher_id: string | null }>`
    select c.ref, coalesce(v.content, c.draft) as content, (v.content is not null) as published, c.owner_teacher_id
      from authored_course c
      left join lateral (select content from course_version cv where cv.course_ref = c.ref order by cv.version desc limit 1) v on true
     where ${ref ? sql`c.ref = ${ref}` : sql`true`}
     order by c.ref`
    .execute(tx)
    .then((r) => r.rows);

type StdRow = {
  id: string;
  subject_id: string;
  grade: number | null;
  code: string;
  description: string;
  topic: string;
  framework: SchoolStandard["framework"];
  source: SchoolStandard["source"];
  active: boolean;
};
const std = (r: StdRow): SchoolStandard => ({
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

export function registerSchoolMatrix(
  app: Api,
  packagesOf: (orgId: string, requestId: string) => Promise<EduPackage[]>,
): void {
  const isK12 = async (c: Caller) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12");
  const reads = (c: Caller) => c.ctx.role === "staff" || c.ctx.role === "teacher";
  const manages = (c: Caller) =>
    c.ctx.role === "staff" && authorize(c.ctx, "school:manage", { orgId: c.ctx.orgId }).allow;
  /** the teacher row of the caller, if a teacher */
  const myTeacher = async (tx: TenantTx, c: Caller) =>
    c.ctx.role === "teacher"
      ? ((
          await tx
            .selectFrom("teacher")
            .select("id")
            .where("principal_id", "=", c.ctx.principalId)
            .executeTakeFirst()
        )?.id ?? null)
      : null;
  const gate = async (
    c: Caller,
    reply: { code: (n: number) => { send: (b: unknown) => unknown } },
  ) => {
    if (!reads(c)) return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(c))) return reply.code(404).send({ error: "no_k12_package" });
    return null;
  };
  const gradesOf = (tx: TenantTx, subjectId: string) =>
    sql<{ number: number; label: string }>`
      select g.number, g.label from k12_grade g join k12_subject s on s.programme_id = g.programme_id
       where s.id = ${subjectId} order by g.number`
      .execute(tx)
      .then((r) => r.rows);

  // ── content: courses, then one course's lessons and questions with their standards ─────────
  app.secured("GET", "/v1/school/content", async (caller, req, reply) => {
    const no = await gate(caller, reply);
    if (no) return no;
    const ref = String((req.query as { course?: string }).course ?? "");
    if (ref && !/^CS-[A-Z0-9-]{2,30}$/.test(ref))
      return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx) => {
      const me = await myTeacher(tx, caller);
      const canEdit = (owner: string | null) => manages(caller) || (me !== null && owner === me);
      const counts = new Map(
        (
          await sql<{
            course_ref: string;
            n: number;
          }>`select course_ref, count(*)::int n from k12_content_standard group by course_ref`.execute(
            tx,
          )
        ).rows.map((r) => [r.course_ref, r.n]),
      );
      if (!ref) {
        const list: ContentCourse[] = (await courses(tx)).map((c) => ({
          ref: c.ref,
          title: cut(c.content.title, 120),
          level: cut(c.content.level, 20),
          lessons: lessonsOf(c.content).length,
          links: counts.get(c.ref) ?? 0,
          canEdit: canEdit(c.owner_teacher_id),
        }));
        return { courses: list };
      }
      const c = (await courses(tx, ref))[0];
      if (!c) return null;
      const links = (
        await sql<{
          lesson_id: string;
          block_id: string;
          standard_id: string;
          code: string;
          description: string;
          subject_id: string;
        }>`
          select l.lesson_id, l.block_id, l.standard_id, s.code, s.description, s.subject_id
            from k12_content_standard l join k12_standard s on s.id = l.standard_id
           where l.course_ref = ${ref} order by s.code`.execute(tx)
      ).rows;
      const view: ContentView = {
        course: { ref: c.ref, title: cut(c.content.title, 120), level: cut(c.content.level, 20) },
        from: c.published ? "published" : "draft",
        lessons: lessonsOf(c.content),
        links: links.map((l) => ({
          lessonId: l.lesson_id,
          blockId: l.block_id || null,
          standardId: l.standard_id,
          code: l.code,
          description: l.description,
          subjectId: l.subject_id,
        })),
        canEdit: canEdit(c.owner_teacher_id),
      };
      return view;
    });
    if (!out) return reply.code(404).send({ error: "not_found" });
    return out;
  });

  app.secured("POST", "/v1/school/content/link", async (caller, req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    await caller.write<{ ok: true } | { ok: false; reason: string }>(
      "POST /v1/school/content/link",
      body,
      async (tx) => {
        const B = z
          .object({
            course: z.string().regex(/^CS-[A-Z0-9-]{2,30}$/),
            lesson: z.string().min(1).max(64),
            block: z.string().min(1).max(64).nullable().optional(),
            standard: UUID,
            remove: z.literal(true).optional(),
          })
          .strict()
          .safeParse(body);
        const refuse = (reason: string, status: number) => ({
          status,
          body: { ok: false as const, reason },
          audit: {
            action: "school:manage",
            resource: { step: "content-standard" },
            outcome: "denied" as const,
            reason,
          },
        });
        if (!reads(caller)) return refuse("not_staff", 403);
        if (!(await isK12(caller))) return refuse("no_k12_package", 404);
        if (!B.success) return refuse("invalid", 422);
        const b = B.data;
        const c = (await courses(tx, b.course))[0];
        if (!c) return refuse("not_found", 404);
        const me = await myTeacher(tx, caller);
        if (!(manages(caller) || (me !== null && c.owner_teacher_id === me)))
          return refuse("not_allowed", 403);
        const lesson = lessonsOf(c.content).find((l) => l.id === b.lesson);
        if (!lesson || (b.block && !lesson.blocks.some((x) => x.id === b.block)))
          return refuse("not_found", 404);
        if (
          !(await tx
            .selectFrom("k12_standard")
            .select("id")
            .where("id", "=", b.standard)
            .executeTakeFirst())
        )
          return refuse("not_found", 404);
        const key = {
          course_ref: b.course,
          lesson_id: b.lesson,
          block_id: b.block ?? "",
          standard_id: b.standard,
        };
        if (b.remove)
          await tx
            .deleteFrom("k12_content_standard")
            .where("course_ref", "=", key.course_ref)
            .where("lesson_id", "=", key.lesson_id)
            .where("block_id", "=", key.block_id)
            .where("standard_id", "=", key.standard_id)
            .execute();
        else
          await tx
            .insertInto("k12_content_standard")
            .values({
              org_id: caller.ctx.orgId,
              ...key,
              added_by: caller.ctx.principalId,
              added_at: new Date(caller.now()),
            })
            .onConflict((oc) => oc.doNothing())
            .execute();
        return {
          status: 200,
          body: { ok: true as const },
          audit: {
            action: "school:manage",
            resource: { step: "content-standard", course: b.course },
            outcome: "allowed" as const,
            after: body,
          },
        };
      },
    );
  });

  // ── coverage matrix ─────────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/school/matrix/coverage", async (caller, req, reply) => {
    const no = await gate(caller, reply);
    if (no) return no;
    const subjectId = String((req.query as { subject?: string }).subject ?? "");
    if (!UUID.safeParse(subjectId).success) return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<CoverageView | null> => {
      if (
        !(await tx
          .selectFrom("k12_subject")
          .select("id")
          .where("id", "=", subjectId)
          .executeTakeFirst())
      )
        return null;
      const stds = (
        await sql<StdRow>`select * from k12_standard where subject_id = ${subjectId} and active order by grade nulls first, sort, code`.execute(
          tx,
        )
      ).rows;
      // links whose lesson / block still exists in the course's current content
      const all = await courses(tx);
      const live = new Map(
        all.map((c) => [
          c.ref,
          { title: cut(c.content.title, 120), lessons: lessonsOf(c.content) },
        ]),
      );
      const links = (
        await sql<{ course_ref: string; lesson_id: string; block_id: string; standard_id: string }>`
          select l.course_ref, l.lesson_id, l.block_id, l.standard_id from k12_content_standard l
            join k12_standard s on s.id = l.standard_id where s.subject_id = ${subjectId}`.execute(
          tx,
        )
      ).rows.filter((l) => {
        const lesson = live.get(l.course_ref)?.lessons.find((x) => x.id === l.lesson_id);
        return lesson && (!l.block_id || lesson.blocks.some((b) => b.id === l.block_id));
      });
      const rows = stds.map((s) => {
        const mine = links.filter((l) => l.standard_id === s.id);
        return {
          standard: std(s),
          lessons: new Set(mine.map((l) => `${l.course_ref}/${l.lesson_id}`)).size,
          questions: mine.filter((l) => l.block_id).length,
          courses: [...new Set(mine.map((l) => live.get(l.course_ref)!.title))].sort(),
        };
      });
      return {
        subjectId,
        grades: await gradesOf(tx, subjectId),
        rows,
        total: rows.length,
        covered: rows.filter((r) => r.lessons > 0).length,
        repeated: rows.filter((r) => r.lessons >= 3).length,
      };
    });
    if (!out) return reply.code(404).send({ error: "not_found" });
    return out;
  });

  // ── crosswalk matrix ────────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/school/matrix/crosswalk", async (caller, req, reply) => {
    const no = await gate(caller, reply);
    if (no) return no;
    const q = req.query as { a?: string; b?: string };
    const a = String(q.a ?? "");
    const b = String(q.b ?? "");
    if (!UUID.safeParse(a).success || !UUID.safeParse(b).success || a === b)
      return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<CrosswalkView | null> => {
      const side = async (id: string) =>
        (
          await sql<{ subject: string; programme: string }>`
            select s.name as subject, p.name as programme from k12_subject s join k12_programme p on p.id = s.programme_id where s.id = ${id}`.execute(
            tx,
          )
        ).rows[0];
      const [sa, sb] = [await side(a), await side(b)];
      if (!sa || !sb) return null;
      const stdsOf = async (id: string) =>
        (
          await sql<StdRow>`select * from k12_standard where subject_id = ${id} and active order by grade nulls first, sort, code`.execute(
            tx,
          )
        ).rows;
      const [A, Bs] = [await stdsOf(a), await stdsOf(b)];
      const inB = new Map(Bs.map((x) => [x.id, x]));
      const inA = new Set(A.map((x) => x.id));
      const links = (
        await sql<{
          from_id: string;
          to_id: string;
          relation: CrosswalkView["rows"][number]["links"][number]["relation"];
        }>`
          select from_id, to_id, relation from k12_standard_link where state = 'approved'`.execute(
          tx,
        )
      ).rows
        .map((l) =>
          inA.has(l.from_id) && inB.has(l.to_id)
            ? { a: l.from_id, b: l.to_id, relation: l.relation }
            : inA.has(l.to_id) && inB.has(l.from_id)
              ? // the same link read from the other side: broader ↔ narrower
                {
                  a: l.to_id,
                  b: l.from_id,
                  relation:
                    l.relation === "broader"
                      ? ("narrower" as const)
                      : l.relation === "narrower"
                        ? ("broader" as const)
                        : l.relation,
                }
              : null,
        )
        .filter((x): x is NonNullable<typeof x> => x !== null);
      const gradeOfA = new Map(A.map((x) => [x.id, x.grade]));
      const cells = new Map<string, { a: number | null; b: number | null; count: number }>();
      for (const l of links) {
        const ga = gradeOfA.get(l.a) ?? null;
        const gb = inB.get(l.b)!.grade;
        const k = `${ga}|${gb}`;
        const c = cells.get(k) ?? { a: ga, b: gb, count: 0 };
        c.count++;
        cells.set(k, c);
      }
      const sideView = async (
        id: string,
        s: { subject: string; programme: string },
        list: StdRow[],
        linked: Set<string>,
      ) => ({
        subjectId: id,
        subject: s.subject,
        programme: s.programme,
        grades: await gradesOf(tx, id),
        total: list.length,
        linked: list.filter((x) => linked.has(x.id)).length,
      });
      return {
        a: await sideView(a, sa, A, new Set(links.map((l) => l.a))),
        b: await sideView(b, sb, Bs, new Set(links.map((l) => l.b))),
        cells: [...cells.values()],
        rows: A.map((x) => ({
          standard: std(x),
          links: links
            .filter((l) => l.a === x.id)
            .map((l) => {
              const t = inB.get(l.b)!;
              return {
                standardId: t.id,
                code: t.code,
                description: t.description,
                grade: t.grade,
                relation: l.relation,
              };
            }),
        })),
      };
    });
    if (!out) return reply.code(404).send({ error: "not_found" });
    return out;
  });
}
