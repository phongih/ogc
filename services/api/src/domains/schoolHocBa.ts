/*
 * HB-2 (owner 29/12): the học bạ of a GDPT THCS / THPT learner for a school year (TT 22/2021 as
 * amended by TT 89/2026). Assembled, never typed twice:
 *  - subjects: the learner's subject classes of the year, from the GDPT gradebook (HB-1): each
 *    semester's ĐTBmhk (or Đ / CĐ) and the year's ĐTBmcn; the subject teacher's comment;
 *  - kết quả rèn luyện: the conduct ratings of each semester and the year (K12-4b);
 *  - kết quả học tập, danh hiệu and the proposed outcome by the rules in @ogc/contracts;
 *  - days absent: homeroom attendance (absent or excused) in the year;
 *  - the homeroom teacher's comment for the year (written here).
 * Who: the homeroom teacher (their homeroom), the programme's coordinator, the academic manager
 * and the school's administrators read and comment; the principal's step — the school's
 * administrator or the academic manager — releases complete học bạ to the family. A release is
 * a frozen version; a changed học bạ is released again with a reason. Families read the latest.
 * The official học bạ số is signed in the MOET software: OGC exports, it does not sign.
 */
import { createHash, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  gdptLearning,
  gdptOutcome,
  gdptTitle,
  type GdptLevel,
  type GdptSubjectResult,
  type HocBa,
  type HocBaIssue,
  type HocBaRow,
  type HocBaSubject,
  type HocBaView,
  type MyHocBa,
  type ReleasedHocBa,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope, type AcademicScope } from "./academicScope.js";
import { whoAmI } from "./contactBook.js";
import { assessOf, semestersOf, termResult, txCountOf, yearResult } from "./schoolGdpt.js";

const SECONDARY = ["gdpt_lower", "gdpt_upper"];
const dateOnly = (d: Date | string | null) =>
  d === null
    ? null
    : typeof d === "string"
      ? d.slice(0, 10)
      : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const NONE = "00000000-0000-0000-0000-000000000000";

export function hocBaHash(c: HocBa): string {
  return createHash("sha256").update(JSON.stringify(c)).digest("hex");
}

type Year = { id: string; label: string; programme: string; programme_id: string };
async function yearsOf(tx: TenantTx): Promise<Year[]> {
  return (
    await sql<Year>`
      select y.id, y.label, g.name as programme, g.id as programme_id
        from k12_year y join k12_programme g on g.id = y.programme_id
       where g.preset = any(${SECONDARY}::text[]) and (y.is_current or y.starts_on <= now())
       order by y.starts_on desc, g.sort, g.name limit 24`.execute(tx)
  ).rows;
}

/** the homerooms of a year the caller reads (all for the academic roles; else their own) */
async function homeroomsOf(tx: TenantTx, c: Caller, sc: AcademicScope, year: Year) {
  const me = await whoAmI(tx, c);
  const academic = sc.all || sc.qa || sc.programmes.has(year.programme_id);
  return (
    await sql<{ id: string; name: string }>`
      select h.id, h.name from k12_homeroom h
       where h.year_id = ${year.id} and (${academic} or h.teacher_id = ${me?.teacherId ?? "-"})
       order by h.name`.execute(tx)
  ).rows;
}

/** the học bạ of a homeroom's learners (or of the learners named) for a year */
export async function hocBaOf(
  tx: TenantTx,
  year: Year,
  learnerIds: string[],
): Promise<Map<string, HocBa>> {
  const out = new Map<string, HocBa>();
  if (!learnerIds.length) return out;
  const semesters = await semestersOf(tx, year.id);
  const [hk1, hk2] = semesters;
  const people = (
    await sql<{
      id: string;
      name: string;
      student_no: string | null;
      birthday: Date | string | null;
      grade: string | null;
      homeroom: string | null;
      teacher: string | null;
    }>`
      select l.id, l.display_name as name, s.student_no, s.birthday, gr.label as grade,
             h.name as homeroom, t.name as teacher
        from learner l
        left join k12_student s on s.learner_id = l.id
        left join k12_enrolment e on e.learner_id = l.id and e.year_id = ${year.id}
        left join k12_grade gr on gr.id = e.grade_id
        left join k12_homeroom_member m on m.learner_id = l.id and m.year_id = ${year.id}
        left join k12_homeroom h on h.id = m.homeroom_id
        left join teacher t on t.id = h.teacher_id
       where l.id = any(${learnerIds}::text[])`.execute(tx)
  ).rows;
  const classes = (
    await sql<{
      learner_id: string;
      class_id: string;
      subject_id: string;
      subject: string;
      gdpt_assess: "score" | "comment" | null;
      gdpt_tx: number | null;
      teacher: string | null;
    }>`
      select r.learner_id, k.class_id, s.id as subject_id, s.name as subject, s.gdpt_assess, s.gdpt_tx,
             t.name as teacher
        from roster r join k12_class k on k.class_id = r.class_id and k.year_id = ${year.id}
        join k12_subject s on s.id = k.subject_id
        join class c on c.id = k.class_id
        left join teacher t on t.id = c.teacher_id
       where r.learner_id = any(${learnerIds}::text[])
       order by s.name`.execute(tx)
  ).rows;
  const marks = semesters.length
    ? await tx
        .selectFrom("k12_gdpt_mark")
        .selectAll()
        .where("learner_id", "in", learnerIds)
        .where(
          "term_id",
          "in",
          semesters.map((s) => s.id),
        )
        .execute()
    : [];
  const conduct = await tx
    .selectFrom("k12_conduct")
    .select(["learner_id", "term_id", "rating"])
    .where("learner_id", "in", learnerIds)
    .where("year_id", "=", year.id)
    .execute();
  const absent = new Map(
    (
      await sql<{ learner_id: string; n: number }>`
        select a.learner_id, count(distinct a.on_date)::int as n
          from k12_homeroom_attendance a join k12_homeroom h on h.id = a.homeroom_id
         where h.year_id = ${year.id} and a.mark in ('absent', 'excused')
           and a.learner_id = any(${learnerIds}::text[])
         group by a.learner_id`.execute(tx)
    ).rows.map((r) => [r.learner_id, r.n]),
  );
  const comments = new Map(
    (
      await tx
        .selectFrom("k12_hoc_ba")
        .select(["learner_id", "comment"])
        .where("year_id", "=", year.id)
        .where("learner_id", "in", learnerIds)
        .execute()
    ).map((r) => [r.learner_id, r.comment]),
  );
  for (const p of people) {
    const issues: HocBaIssue[] = [];
    if (semesters.length < 2) issues.push({ code: "no_semesters" });
    const subjects: HocBaSubject[] = [];
    for (const k of classes.filter((c) => c.learner_id === p.id)) {
      if (subjects.some((s) => s.subjectId === k.subject_id)) continue;
      const assess = assessOf(k);
      const n = txCountOf(k);
      const m = (term?: { id: string }) => {
        const r = term
          ? marks.find(
              (x) => x.class_id === k.class_id && x.term_id === term.id && x.learner_id === p.id,
            )
          : undefined;
        return r ? { ...r, tx: (r.tx as string[]) ?? [] } : undefined;
      };
      const m1 = m(hk1);
      const m2 = m(hk2);
      const res = (x: ReturnType<typeof m>): GdptSubjectResult | null => {
        const r = termResult(assess, n, x);
        if (assess === "score") return r.avg === null ? null : { assess, avg: r.avg };
        return r.pass === null ? null : { assess, pass: r.pass };
      };
      const s1 = res(m1);
      const s2 = res(m2);
      if (!s1) issues.push({ code: "marks_missing", subject: k.subject, term: "hk1" });
      if (!s2) issues.push({ code: "marks_missing", subject: k.subject, term: "hk2" });
      if ((m1 && m1.state !== "final") || (m2 && m2.state !== "final"))
        issues.push({ code: "not_final", subject: k.subject });
      subjects.push({
        subjectId: k.subject_id,
        name: k.subject,
        assess,
        teacher: k.teacher,
        hk1: s1,
        hk2: s2,
        year: yearResult(assess, n, m1, m2),
        comment: m2?.comment ?? m1?.comment ?? null,
      });
    }
    const rate = (term: string | null) =>
      (conduct.find((c) => c.learner_id === p.id && c.term_id === term)?.rating as GdptLevel) ??
      null;
    const cond = {
      hk1: hk1 ? rate(hk1.id) : null,
      hk2: hk2 ? rate(hk2.id) : null,
      year: rate(null),
    };
    for (const term of ["hk1", "hk2", "year"] as const)
      if (!cond[term]) issues.push({ code: "conduct_missing", term });
    const results = (pick: (s: HocBaSubject) => GdptSubjectResult | null) =>
      subjects.map((s) => pick(s) ?? ({ assess: "score", avg: null } as GdptSubjectResult));
    const learning = {
      hk1: gdptLearning(results((s) => s.hk1)),
      hk2: gdptLearning(results((s) => s.hk2)),
      year: gdptLearning(results((s) => s.year)),
    };
    const comment = comments.get(p.id) ?? null;
    if (!comment) issues.push({ code: "comment_missing" });
    const daysAbsent = absent.get(p.id) ?? 0;
    out.set(p.id, {
      learnerId: p.id,
      name: p.name,
      studentCode: p.student_no,
      dateOfBirth: dateOnly(p.birthday),
      school: "",
      programme: year.programme,
      year: year.label,
      grade: p.grade,
      homeroom: p.homeroom,
      homeroomTeacher: p.teacher,
      subjects,
      conduct: cond,
      learning,
      title: gdptTitle(
        cond.year,
        learning.year,
        subjects.flatMap((s) => (s.year ? [s.year] : [])),
      ),
      daysAbsent,
      outcome: gdptOutcome(cond.year, learning.year, daysAbsent),
      comment,
      issues,
    });
  }
  return out;
}

async function releasesOf(tx: TenantTx, yearId: string, learnerIds: string[]) {
  if (!learnerIds.length) return new Map<string, { version: number; hash: string; at: Date }>();
  const rows = await sql<{ learner_id: string; version: number; hash: string; released_at: Date }>`
    select distinct on (learner_id) learner_id, version, hash, released_at from k12_hoc_ba_release
     where year_id = ${yearId} and learner_id = any(${learnerIds}::text[])
     order by learner_id, version desc`.execute(tx);
  return new Map(
    rows.rows.map((r) => [r.learner_id, { version: r.version, hash: r.hash, at: r.released_at }]),
  );
}

async function homeroomTeacherIs(tx: TenantTx, c: Caller, homeroomId: string) {
  const me = await whoAmI(tx, c);
  if (!me?.teacherId) return false;
  return !!(await tx
    .selectFrom("k12_homeroom")
    .select("id")
    .where("id", "=", homeroomId)
    .where("teacher_id", "=", me.teacherId)
    .executeTakeFirst());
}

export function registerSchoolHocBa(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const academic = (c: Caller) => c.ctx.role === "staff" || c.ctx.role === "teacher";

  // ── a homeroom's học bạ for a year ─────────────────────────────────────────────────────────
  app.secured("GET", "/v1/school/hoc-ba", async (caller, req, reply) => {
    if (!(await isK12(caller)) || !academic(caller))
      return reply.code(404).send({ error: "not_found" });
    const q = (req.query ?? {}) as { year?: string; homeroom?: string };
    return caller.tenant(async (tx): Promise<HocBaView> => {
      const sc = await academicScope(tx, caller);
      const years = await yearsOf(tx);
      const year = years.find((y) => y.id === q.year) ?? years[0];
      const empty = {
        years: years.map(({ id, label, programme }) => ({ id, label, programme })),
        yearId: year?.id ?? null,
        homerooms: [] as { id: string; name: string }[],
        homeroomId: null,
        rows: [] as HocBaRow[],
        canComment: false,
        canRelease: false,
      };
      if (!year) return empty;
      const homerooms = await homeroomsOf(tx, caller, sc, year);
      const h = homerooms.find((x) => x.id === q.homeroom) ?? homerooms[0];
      if (!h) return { ...empty, homerooms };
      const ids = (
        await sql<{ learner_id: string }>`
          select m.learner_id from k12_homeroom_member m join learner l on l.id = m.learner_id
           where m.homeroom_id = ${h.id} order by l.display_name`.execute(tx)
      ).rows.map((r) => r.learner_id);
      const cards = await hocBaOf(tx, year, ids);
      const rel = await releasesOf(tx, year.id, ids);
      return {
        ...empty,
        homerooms,
        homeroomId: h.id,
        rows: ids.flatMap((id) => {
          const card = cards.get(id);
          if (!card) return [];
          const r = rel.get(id);
          return [
            {
              learnerId: id,
              name: card.name,
              card,
              state: !r ? "draft" : r.hash === hocBaHash(card) ? "released" : "changed",
              version: r?.version ?? null,
              releasedAt: r ? new Date(r.at).toISOString() : null,
            },
          ];
        }),
        canComment:
          sc.all ||
          sc.programmes.has(year.programme_id) ||
          (await homeroomTeacherIs(tx, caller, h.id)),
        canRelease: sc.manager,
      };
    });
  });

  type Out = { status: number; body: unknown; audit: object };
  const write = (
    url: string,
    step: string,
    Body: z.ZodTypeAny,
    fn: (tx: TenantTx, caller: Caller, b: never, sc: AcademicScope, year: Year) => Promise<Out>,
  ) =>
    app.secured("POST", url, async (caller, req, reply) => {
      if (!(await isK12(caller)) || !academic(caller))
        return reply.code(404).send({ ok: false, reason: "not_found" });
      const B = Body.safeParse(req.body);
      if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
      await caller.write<unknown>(`POST ${url}`, B.data, async (tx) => {
        const no = (reason: string, status = 422) => ({
          status,
          body: { ok: false, reason },
          audit: {
            action: "school:hoc-ba",
            resource: { step },
            outcome: "denied" as const,
            reason,
          },
        });
        const year = (await yearsOf(tx)).find(
          (y) => y.id === (B.data as { yearId: string }).yearId,
        );
        if (!year) return no("not_found", 404);
        const sc = await academicScope(tx, caller);
        return (await fn(tx, caller, B.data as never, sc, year)) as never;
      });
    });

  /** the homeroom teacher's comment for the year */
  write(
    "/v1/school/hoc-ba/comment",
    "hoc-ba-comment",
    z
      .object({
        yearId: z.string().uuid(),
        learnerId: z.string().min(1).max(64),
        comment: z.string().trim().max(2000),
      })
      .strict(),
    async (tx, caller, b: { yearId: string; learnerId: string; comment: string }, sc, year) => {
      const deny = (reason: string, status = 403): Out => ({
        status,
        body: { ok: false, reason },
        audit: {
          action: "school:hoc-ba",
          resource: { step: "hoc-ba-comment" },
          outcome: "denied",
          reason,
        },
      });
      const me = await whoAmI(tx, caller);
      const hr = (
        await sql<{ teacher_id: string | null }>`
          select h.teacher_id from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
           where m.learner_id = ${b.learnerId} and m.year_id = ${year.id}`.execute(tx)
      ).rows[0];
      if (!hr) return deny("not_in_homeroom", 422);
      const may =
        sc.all ||
        sc.programmes.has(year.programme_id) ||
        (!!me?.teacherId && hr.teacher_id === me.teacherId);
      if (!may) return deny("not_allowed");
      const v = {
        comment: b.comment || null,
        set_by: caller.ctx.principalId,
        set_at: new Date(caller.now()),
      };
      await tx
        .insertInto("k12_hoc_ba")
        .values({ org_id: caller.ctx.orgId, learner_id: b.learnerId, year_id: year.id, ...v })
        .onConflict((oc) => oc.columns(["org_id", "learner_id", "year_id"]).doUpdateSet(v))
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: "school:hoc-ba",
          resource: { step: "hoc-ba-comment", learnerId: b.learnerId, yearId: year.id },
          outcome: "allowed",
        },
      };
    },
  );

  /** the principal's step: release complete học bạ to the family (again, with a reason, when changed) */
  write(
    "/v1/school/hoc-ba/release",
    "hoc-ba-release",
    z
      .object({
        yearId: z.string().uuid(),
        learnerIds: z.array(z.string().min(1).max(64)).min(1).max(200),
        reason: z.string().trim().min(3).max(500).optional(),
      })
      .strict(),
    async (tx, caller, b: { yearId: string; learnerIds: string[]; reason?: string }, sc, year) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:hoc-ba",
        resource: { step: "hoc-ba-release", yearId: year.id },
        outcome,
        ...extra,
      });
      if (!sc.manager)
        return {
          status: 403,
          body: { ok: false, reason: "not_principal" },
          audit: audit("denied"),
        };
      const cards = await hocBaOf(tx, year, b.learnerIds);
      const rel = await releasesOf(tx, year.id, b.learnerIds);
      const released: string[] = [];
      const held: { learnerId: string; reason: string }[] = [];
      const now = new Date(caller.now());
      for (const id of b.learnerIds) {
        const card = cards.get(id);
        if (!card) {
          held.push({ learnerId: id, reason: "not_found" });
          continue;
        }
        if (card.issues.length) {
          held.push({ learnerId: id, reason: "incomplete" });
          continue;
        }
        const hash = hocBaHash(card);
        const prev = rel.get(id);
        if (prev?.hash === hash) {
          held.push({ learnerId: id, reason: "unchanged" });
          continue;
        }
        if (prev && !b.reason) {
          held.push({ learnerId: id, reason: "reason_required" });
          continue;
        }
        await tx
          .insertInto("k12_hoc_ba_release")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            year_id: year.id,
            learner_id: id,
            version: (prev?.version ?? 0) + 1,
            card: JSON.stringify(card),
            hash,
            reason: prev ? b.reason! : null,
            released_by: caller.ctx.principalId,
            released_at: now,
          })
          .execute();
        released.push(id);
      }
      return {
        status: 200,
        body: { ok: true, released: released.length, held },
        audit: audit("allowed", { after: { released, held, reason: b.reason ?? null } }),
      };
    },
  );

  // ── families: the latest released học bạ ──────────────────────────────────────────────────
  const familyLearners = async (tx: TenantTx, caller: Caller) =>
    caller.ctx.role === "learner"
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
  const latestFor = async (tx: TenantTx, ids: string[]) =>
    (
      await sql<{
        id: string;
        learner_id: string;
        version: number;
        released_at: Date;
        year: string;
        programme: string;
      }>`
        select distinct on (r.learner_id, r.year_id) r.id, r.learner_id, r.version, r.released_at,
               y.label as year, g.name as programme
          from k12_hoc_ba_release r join k12_year y on y.id = r.year_id
          join k12_programme g on g.id = y.programme_id
         where r.learner_id = any(${ids.length ? ids : [NONE]}::text[])
         order by r.learner_id, r.year_id, r.version desc`.execute(tx)
    ).rows;
  app.secured("GET", "/v1/me/hoc-ba", async (caller, _req, reply) => {
    if (caller.ctx.role !== "learner" && caller.ctx.role !== "guardian")
      return reply.code(403).send({ error: "not_family" });
    return caller.tenant(async (tx): Promise<MyHocBa> => {
      const ls = await familyLearners(tx, caller);
      const rows = await latestFor(
        tx,
        ls.map((l) => l.id),
      );
      return {
        learners: ls.map((l) => ({
          id: l.id,
          name: l.display_name,
          cards: rows
            .filter((r) => r.learner_id === l.id)
            .sort((a, b) => b.year.localeCompare(a.year))
            .map((r) => ({
              id: r.id,
              year: r.year,
              programme: r.programme,
              version: r.version,
              releasedAt: new Date(r.released_at).toISOString(),
            })),
        })),
      };
    });
  });
  app.secured("GET", "/v1/me/hoc-ba/:id", async (caller, req, reply) => {
    if (caller.ctx.role !== "learner" && caller.ctx.role !== "guardian")
      return reply.code(403).send({ error: "not_family" });
    const id = String((req.params as { id: string }).id);
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: "invalid" });
    const out = await caller.tenant(async (tx): Promise<ReleasedHocBa | null> => {
      const ls = await familyLearners(tx, caller);
      const r = (
        await latestFor(
          tx,
          ls.map((l) => l.id),
        )
      ).find((x) => x.id === id);
      if (!r) return null;
      const row = await tx
        .selectFrom("k12_hoc_ba_release")
        .select(["card", "version", "released_at"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      return {
        ...(row.card as HocBa),
        released: { version: row.version, releasedAt: new Date(row.released_at).toISOString() },
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });
}
