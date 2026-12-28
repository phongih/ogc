/*
 * RC-1 (owner 28/12, design OGC_K12_Ke_hoach_chuong_trinh_va_QA §5.6, §9.6): report periods, the
 * checks before cards go out, and the card itself.
 *
 *  - The academic manager (or an administrator) sets a year's report periods: a name, the term it
 *    reports, its kind (interim, term, final) and number, the closing and release dates (chosen
 *    later, owner 28/12), and the card's parts (homeroom, MYP final grade, attendance).
 *  - A card gathers each subject's term grade (K12-3c: levels by criterion, MYP's total and 1–7,
 *    DP's grade, the comment), the subject's attendance in the term, the homeroom teacher's
 *    comment and the homeroom's attendance.
 *  - The checks (§5.6): a subject's grade missing or not final, its comment missing or naming
 *    another learner of the class, no level (or, on a final card, not all criteria), the homeroom
 *    comment missing, sessions of the term not marked.
 *  - Who: the programme's coordinator, the academic manager, the administrators and QA see every
 *    learner; a homeroom teacher sees, and comments for, their homeroom's learners.
 *  Approval, release to families and versions come with RC-2.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  gradeFor,
  levelLabel,
  MYP_BOUNDARIES,
  type CriterionScale,
  type GradeBoundary,
  type ReportCard,
  type ReportCardSubject,
  type ReportIssue,
  type ReportLearners,
  type ReportPeriod,
  type ReportPeriodsView,
  type ReportSections,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";

const DEFAULT_SECTIONS: ReportSections = { homeroom: true, finalGrade: false, attendance: true };

type Term = { id: string; label: string; from: string; to: string };
type PeriodRow = {
  id: string;
  year_id: string;
  term_id: string;
  label: string;
  kind: "interim" | "term" | "final";
  seq: number;
  closes_on: string | null;
  releases_on: string | null;
  sections: unknown;
};

async function termsOf(tx: TenantTx, yearId: string): Promise<Term[]> {
  return (
    await sql<Term>`
      select id, label, to_char(starts_on, 'YYYY-MM-DD') as "from", to_char(ends_on, 'YYYY-MM-DD') as "to"
        from k12_term where year_id = ${yearId} order by starts_on, ends_on desc`.execute(tx)
  ).rows;
}
async function periodRows(tx: TenantTx, where: { id?: string; year?: string }) {
  return (
    await sql<PeriodRow>`
      select id, year_id, term_id, label, kind, seq,
             to_char(closes_on, 'YYYY-MM-DD') as closes_on, to_char(releases_on, 'YYYY-MM-DD') as releases_on,
             sections
        from k12_report_period
       where (${where.id ?? null}::uuid is null or id = ${where.id ?? null}::uuid)
         and (${where.year ?? null}::uuid is null or year_id = ${where.year ?? null}::uuid)
       order by seq, label`.execute(tx)
  ).rows;
}
const toPeriod = (p: PeriodRow, terms: Term[]): ReportPeriod => ({
  id: p.id,
  yearId: p.year_id,
  termId: p.term_id,
  termLabel: terms.find((t) => t.id === p.term_id)?.label ?? "",
  label: p.label,
  kind: p.kind,
  seq: p.seq,
  closesOn: p.closes_on,
  releasesOn: p.releases_on,
  sections: { ...DEFAULT_SECTIONS, ...((p.sections as Partial<ReportSections>) ?? {}) },
});

async function yearOf(tx: TenantTx, yearId: string) {
  return (
    await sql<{
      id: string;
      label: string;
      programme_id: string;
      programme: string;
      preset: string;
    }>`
      select y.id, y.label, y.programme_id, g.name as programme, g.preset
        from k12_year y join k12_programme g on g.id = y.programme_id where y.id = ${yearId}`.execute(
      tx,
    )
  ).rows[0];
}
async function teacherIdOf(tx: TenantTx, caller: Caller) {
  if (caller.ctx.role !== "teacher") return null;
  return (
    (
      await tx
        .selectFrom("teacher")
        .select("id")
        .where("principal_id", "=", caller.ctx.principalId)
        .executeTakeFirst()
    )?.id ?? null
  );
}

/** names a comment might wrongly carry: another learner's full name, given name, or nickname */
function namesOf(display: string): string[] {
  const out = new Set<string>();
  const full = display.trim();
  if (full.length >= 4) out.add(full);
  const nick = /\(([^)]+)\)/.exec(full)?.[1]?.trim();
  if (nick && nick.length >= 3) out.add(nick);
  const given = full
    .replace(/\([^)]*\)/, "")
    .split(",")[1]
    ?.trim();
  if (given && given.length >= 3) out.add(given);
  return [...out];
}

/**
 * Everything the year's cards need for a period, in a few queries: each learner's subject classes
 * with their term grades and attendance, the homerooms, comments, and unmarked sessions.
 */
async function gather(tx: TenantTx, period: ReportPeriod, term: Term, only?: string[]) {
  const learners = (
    await sql<{ id: string; name: string; grade: string | null }>`
      select l.id, l.display_name as name, g.label as grade
        from k12_enrolment e join learner l on l.id = e.learner_id
        left join k12_grade g on g.id = e.grade_id
       where e.year_id = ${period.yearId}
         and (${only ?? null}::text[] is null or l.id = any(${only ?? null}::text[]))
       order by l.display_name`.execute(tx)
  ).rows;
  const ids = learners.map((l) => l.id);
  const classes = (
    await sql<{
      class_id: string;
      name: string;
      subject_id: string;
      subject: string;
      group_name: string;
      teacher: string | null;
    }>`
      select k.class_id, c.name, k.subject_id, s.name as subject, s.group_name, t.name as teacher
        from k12_class k join class c on c.id = k.class_id
        join k12_subject s on s.id = k.subject_id
        left join teacher t on t.id = c.teacher_id
       where k.year_id = ${period.yearId}
       order by s.group_name, s.name`.execute(tx)
  ).rows;
  const classIds = classes.map((c) => c.class_id);
  const none = ["-"];
  const co = (
    await sql<{ class_id: string; name: string }>`
      select x.class_id, t.name from k12_class_teacher x join teacher t on t.id = x.teacher_id
       where x.class_id = any(${classIds.length ? classIds : none}::text[]) and x.role = 'co_teacher'`.execute(
      tx,
    )
  ).rows;
  const roster = (
    await sql<{ class_id: string; learner_id: string; name: string }>`
      select r.class_id, r.learner_id, l.display_name as name from roster r join learner l on l.id = r.learner_id
       where r.class_id = any(${classIds.length ? classIds : none}::text[])`.execute(tx)
  ).rows;
  const grades = await tx
    .selectFrom("k12_term_grade")
    .select(["class_id", "learner_id", "levels", "grade", "comment", "state"])
    .where("term_id", "=", term.id)
    .where("class_id", "in", classIds.length ? classIds : none)
    .where("learner_id", "in", ids.length ? ids : none)
    .execute();
  const criteria = (
    await sql<{ subject_id: string; code: string; name: string; scale: CriterionScale }>`
      select subject_id, upper(code) as code, name, scale from k12_criterion
       where active and subject_id in (select subject_id from k12_class where year_id = ${period.yearId})
       order by sort, code`.execute(tx)
  ).rows;
  const att = (
    await sql<{
      class_id: string;
      learner_id: string;
      present: number;
      late: number;
      absent: number;
      sessions: number;
    }>`
      select s.class_id, r.learner_id,
             count(*) filter (where a.mark = 'present')::int as present,
             count(*) filter (where a.mark = 'late')::int as late,
             count(*) filter (where a.mark = 'absent')::int as absent,
             count(*)::int as sessions
        from session s join roster r on r.class_id = s.class_id
        left join attendance a on a.session_id = s.id and a.learner_id = r.learner_id
       where s.class_id = any(${classIds.length ? classIds : none}::text[])
         and s.kind = 'regular' and s.state = 'scheduled'
         and (s.at at time zone 'Asia/Ho_Chi_Minh')::date between ${term.from}::date and ${term.to}::date
         and s.at < now()
         and r.learner_id = any(${ids.length ? ids : none}::text[])
       group by s.class_id, r.learner_id`.execute(tx)
  ).rows;
  const homerooms = (
    await sql<{
      learner_id: string;
      homeroom_id: string;
      name: string;
      teacher_id: string | null;
      teacher: string | null;
    }>`
      select m.learner_id, h.id as homeroom_id, h.name, h.teacher_id, t.name as teacher
        from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
        left join teacher t on t.id = h.teacher_id
       where m.year_id = ${period.yearId}`.execute(tx)
  ).rows;
  const hrAtt = (
    await sql<{
      learner_id: string;
      present: number;
      late: number;
      absent: number;
      excused: number;
      days: number;
    }>`
      select learner_id,
             count(*) filter (where mark = 'present')::int as present,
             count(*) filter (where mark = 'late')::int as late,
             count(*) filter (where mark = 'absent')::int as absent,
             count(*) filter (where mark = 'excused')::int as excused,
             count(*)::int as days
        from k12_homeroom_attendance
       where on_date between ${term.from}::date and ${term.to}::date
         and learner_id = any(${ids.length ? ids : none}::text[])
       group by learner_id`.execute(tx)
  ).rows;
  const comments = await tx
    .selectFrom("k12_report_comment")
    .select(["learner_id", "comment"])
    .where("period_id", "=", period.id)
    .execute();
  return { learners, classes, co, roster, grades, criteria, att, homerooms, hrAtt, comments };
}

function cardsOf(
  g: Awaited<ReturnType<typeof gather>>,
  period: ReportPeriod,
  boundaries: GradeBoundary[] | null,
  preset: string,
): Map<string, Omit<ReportCard, "period" | "school" | "programme" | "year">> {
  const out = new Map<string, Omit<ReportCard, "period" | "school" | "programme" | "year">>();
  const classOf = new Map(g.classes.map((c) => [c.class_id, c]));
  const coOf = new Map<string, string[]>();
  for (const c of g.co) coOf.set(c.class_id, [...(coOf.get(c.class_id) ?? []), c.name]);
  const critOf = new Map<string, { code: string; name: string; scale: CriterionScale }[]>();
  for (const c of g.criteria) critOf.set(c.subject_id, [...(critOf.get(c.subject_id) ?? []), c]);
  const gradeOf = new Map(g.grades.map((x) => [`${x.class_id}:${x.learner_id}`, x]));
  const attOf = new Map(g.att.map((x) => [`${x.class_id}:${x.learner_id}`, x]));
  const hrOf = new Map(g.homerooms.map((x) => [x.learner_id, x]));
  const hrAttOf = new Map(g.hrAtt.map((x) => [x.learner_id, x]));
  const commentOf = new Map(g.comments.map((x) => [x.learner_id, x.comment]));
  const rosterOf = new Map<string, { learner_id: string; name: string }[]>();
  for (const r of g.roster) rosterOf.set(r.class_id, [...(rosterOf.get(r.class_id) ?? []), r]);
  const myp = preset === "ib_myp";
  for (const l of g.learners) {
    const issues: ReportIssue[] = [];
    const subjects: ReportCardSubject[] = [];
    let unmarked = 0;
    for (const r of g.roster.filter((x) => x.learner_id === l.id)) {
      const c = classOf.get(r.class_id);
      if (!c) continue;
      const crit = critOf.get(c.subject_id) ?? [];
      const tg = gradeOf.get(`${c.class_id}:${l.id}`);
      const levels = new Map(
        ((tg?.levels as { code: string; score: number }[]) ?? []).map((x) => [
          x.code.toUpperCase(),
          x.score,
        ]),
      );
      const vals = crit.map((x) => levels.get(x.code));
      const total =
        myp && crit.length && vals.every((x) => x !== undefined)
          ? vals.reduce((a, b) => a! + b!, 0)!
          : null;
      const a = attOf.get(`${c.class_id}:${l.id}`);
      const att = {
        present: a?.present ?? 0,
        late: a?.late ?? 0,
        absent: a?.absent ?? 0,
        sessions: a?.sessions ?? 0,
      };
      unmarked += att.sessions - att.present - att.late - att.absent;
      const subject = c.subject;
      subjects.push({
        classId: c.class_id,
        className: c.name,
        subject,
        group: c.group_name,
        teachers: [...(c.teacher ? [c.teacher] : []), ...(coOf.get(c.class_id) ?? [])],
        criteria: crit.map((x) => ({
          code: x.code,
          name: x.name,
          level: levels.has(x.code) ? levelLabel(x.scale, levels.get(x.code)!) : null,
        })),
        total,
        grade: myp ? (total !== null ? gradeFor(total, boundaries) : null) : (tg?.grade ?? null),
        comment: tg?.comment ?? null,
        state: tg?.state ?? null,
        attendance: att,
      });
      // the checks of §5.6
      if (!tg) issues.push({ code: "grade_missing", subject });
      else {
        if (tg.state !== "final") issues.push({ code: "grade_not_final", subject });
        if (!tg.comment?.trim()) issues.push({ code: "comment_missing", subject });
        else {
          const lower = tg.comment.toLocaleLowerCase();
          const own = namesOf(l.name).map((x) => x.toLocaleLowerCase());
          for (const o of rosterOf.get(c.class_id) ?? []) {
            if (o.learner_id === l.id) continue;
            const hit = namesOf(o.name).find(
              (n) => !own.includes(n.toLocaleLowerCase()) && lower.includes(n.toLocaleLowerCase()),
            );
            if (hit) {
              issues.push({ code: "other_name", subject, name: hit });
              break;
            }
          }
        }
        if (crit.length && !levels.size && !tg.grade) issues.push({ code: "no_level", subject });
        if (period.sections.finalGrade && crit.length && levels.size < crit.length)
          issues.push({ code: "criteria_incomplete", subject });
      }
    }
    const hr = hrOf.get(l.id);
    const comment = commentOf.get(l.id) ?? null;
    if (period.sections.homeroom && hr && !comment)
      issues.push({ code: "homeroom_comment_missing" });
    if (unmarked > 0) issues.push({ code: "attendance_unmarked", sessions: unmarked });
    const ha = hrAttOf.get(l.id);
    out.set(l.id, {
      learner: { id: l.id, name: l.name, grade: l.grade },
      homeroom: hr
        ? {
            name: hr.name,
            teacher: hr.teacher,
            comment,
            attendance: {
              present: ha?.present ?? 0,
              late: ha?.late ?? 0,
              absent: ha?.absent ?? 0,
              excused: ha?.excused ?? 0,
              days: ha?.days ?? 0,
            },
          }
        : null,
      subjects,
      boundaries,
      issues,
    });
  }
  return out;
}

export function registerSchoolReports(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const boundariesOf = async (tx: TenantTx, preset: string, programme: string, year: string) => {
    const b = await tx
      .selectFrom("k12_boundaries")
      .select("bands")
      .where("programme_id", "=", programme)
      .where("year_id", "=", year)
      .executeTakeFirst();
    return b ? (b.bands as GradeBoundary[]) : preset === "ib_myp" ? MYP_BOUNDARIES : null;
  };
  /** the period, its term and year, and what the caller may see in it */
  const load = async (tx: TenantTx, caller: Caller, id: string) => {
    const row = (await periodRows(tx, { id }))[0];
    if (!row) return null;
    const y = (await yearOf(tx, row.year_id))!;
    const terms = await termsOf(tx, row.year_id);
    const term = terms.find((t) => t.id === row.term_id)!;
    const period = toPeriod(row, terms);
    const sc = await academicScope(tx, caller);
    const all = sc.programmes.has(y.programme_id) || !!sc.qa;
    const teacher = await teacherIdOf(tx, caller);
    // a homeroom teacher: the learners of their homerooms this year
    const mine = teacher
      ? (
          await sql<{ learner_id: string }>`
            select m.learner_id from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
             where m.year_id = ${row.year_id} and h.teacher_id = ${teacher}
            union
            select learner_id from k12_advisor where year_id = ${row.year_id} and role = 'homeroom' and teacher_id = ${teacher}`.execute(
            tx,
          )
        ).rows.map((r) => r.learner_id)
      : [];
    return {
      period,
      term,
      y,
      all,
      mine: new Set(mine),
      coordinator: sc.programmes.has(y.programme_id),
    };
  };

  // ── periods ─────────────────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/school/report-periods", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const yearId = String((req.query as { year?: string }).year ?? "");
    if (!z.string().uuid().safeParse(yearId).success)
      return reply.code(400).send({ error: "invalid" });
    const v = await caller.tenant(async (tx): Promise<ReportPeriodsView | null> => {
      const y = await yearOf(tx, yearId);
      if (!y) return null;
      const terms = await termsOf(tx, yearId);
      return {
        yearId,
        terms,
        periods: (await periodRows(tx, { year: yearId })).map((p) => toPeriod(p, terms)),
        canManage: (await academicScope(tx, caller)).manager,
      };
    });
    return v ?? reply.code(404).send({ error: "not_found" });
  });

  const day = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional();
  const PeriodBody = z
    .object({
      id: z.string().uuid().optional(),
      yearId: z.string().uuid(),
      termId: z.string().uuid(),
      label: z.string().trim().min(1).max(80),
      kind: z.enum(["interim", "term", "final"]),
      seq: z.number().int().min(1).max(20).optional(),
      closesOn: day,
      releasesOn: day,
      sections: z
        .object({ homeroom: z.boolean(), finalGrade: z.boolean(), attendance: z.boolean() })
        .strict()
        .optional(),
    })
    .strict();
  app.secured("POST", "/v1/school/report-periods", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = PeriodBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    if (b.closesOn && b.releasesOn && b.releasesOn < b.closesOn)
      return reply.code(422).send({ ok: false, reason: "release_before_close" });
    await caller.write<unknown>("POST /v1/school/report-periods", b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:manage",
        resource: { step: "report-period" },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      // the academic manager (owner 28/12: they choose the dates)
      if (!(await academicScope(tx, caller)).manager) return no("not_allowed", 403);
      const terms = await termsOf(tx, b.yearId);
      if (!terms.some((t) => t.id === b.termId)) return no("not_found", 404);
      const v = {
        term_id: b.termId,
        label: b.label,
        kind: b.kind,
        seq: b.seq ?? 1,
        closes_on: b.closesOn ?? null,
        releases_on: b.releasesOn ?? null,
        sections: JSON.stringify(
          b.sections ?? { ...DEFAULT_SECTIONS, finalGrade: b.kind === "final" },
        ),
        updated_by: caller.ctx.principalId,
        updated_at: new Date(caller.now()),
      };
      let id = b.id;
      if (id) {
        const r = await tx
          .updateTable("k12_report_period")
          .set(v)
          .where("id", "=", id)
          .where("year_id", "=", b.yearId)
          .executeTakeFirst();
        if (!Number(r.numUpdatedRows)) return no("not_found", 404);
      } else {
        id = randomUUID();
        await tx
          .insertInto("k12_report_period")
          .values({ org_id: caller.ctx.orgId, id, year_id: b.yearId, ...v })
          .execute();
      }
      return { status: 200, body: { ok: true, id }, audit: audit("allowed", { after: b }) };
    });
  });

  // ── the period's learners and their checks ──────────────────────────────────────────────────
  app.secured("GET", "/v1/school/report-periods/:id/learners", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_staff" });
    const id = String((req.params as { id: string }).id);
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: "invalid" });
    const out = await caller.tenant(async (tx): Promise<ReportLearners | "denied" | null> => {
      const ctx = await load(tx, caller, id);
      if (!ctx) return null;
      if (!ctx.all && !ctx.mine.size) return "denied";
      const g = await gather(tx, ctx.period, ctx.term, ctx.all ? undefined : [...ctx.mine]);
      const cards = cardsOf(
        g,
        ctx.period,
        await boundariesOf(tx, ctx.y.preset, ctx.y.programme_id, ctx.y.id),
        ctx.y.preset,
      );
      const hr = new Map(g.homerooms.map((h) => [h.learner_id, h]));
      return {
        period: ctx.period,
        homerooms: [
          ...new Map(
            g.homerooms.map((h) => [h.homeroom_id, { id: h.homeroom_id, name: h.name }]),
          ).values(),
        ].sort((a, b) => a.name.localeCompare(b.name)),
        rows: g.learners.map((l) => ({
          learnerId: l.id,
          name: l.name,
          homeroom: hr.get(l.id)?.name ?? null,
          subjects: cards.get(l.id)!.subjects.length,
          issues: cards.get(l.id)!.issues,
          canComment: ctx.coordinator || ctx.mine.has(l.id),
        })),
      };
    });
    if (out === "denied") return reply.code(403).send({ error: "not_allowed" });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // ── one card ────────────────────────────────────────────────────────────────────────────────
  app.secured(
    "GET",
    "/v1/school/report-periods/:id/cards/:learnerId",
    async (caller, req, reply) => {
      if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
        return reply.code(403).send({ error: "not_staff" });
      const p = req.params as { id: string; learnerId: string };
      if (!z.string().uuid().safeParse(p.id).success)
        return reply.code(400).send({ error: "invalid" });
      const out = await caller.tenant(async (tx): Promise<ReportCard | "denied" | null> => {
        const ctx = await load(tx, caller, p.id);
        if (!ctx) return null;
        if (!ctx.all && !ctx.mine.has(p.learnerId)) return "denied";
        const g = await gather(tx, ctx.period, ctx.term, [p.learnerId]);
        const card = cardsOf(
          g,
          ctx.period,
          await boundariesOf(tx, ctx.y.preset, ctx.y.programme_id, ctx.y.id),
          ctx.y.preset,
        ).get(p.learnerId);
        if (!card) return null;
        // the school's name comes from the session (IIOS), filled in by the page
        return {
          period: ctx.period,
          school: "",
          programme: ctx.y.programme,
          year: ctx.y.label,
          ...card,
        };
      });
      if (out === "denied") return reply.code(403).send({ error: "not_allowed" });
      return out ?? reply.code(404).send({ error: "not_found" });
    },
  );

  // ── the homeroom teacher's comment ──────────────────────────────────────────────────────────
  app.secured(
    "POST",
    "/v1/school/report-periods/:id/homeroom-comment",
    async (caller, req, reply) => {
      const id = String((req.params as { id: string }).id);
      const B = z
        .object({ learnerId: z.string().min(1).max(64), comment: z.string().trim().max(8000) })
        .strict()
        .safeParse(req.body);
      if (!B.success || !z.string().uuid().safeParse(id).success)
        return reply.code(400).send({ ok: false, reason: "invalid" });
      const b = B.data;
      await caller.write<unknown>(
        `POST /v1/school/report-periods/${id}/homeroom-comment`,
        b,
        async (tx) => {
          const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
            action: "school:manage",
            resource: { step: "report-homeroom-comment", period: id, learner: b.learnerId },
            outcome,
            ...extra,
          });
          const ctx = await load(tx, caller, id);
          if (!ctx)
            return {
              status: 404,
              body: { ok: false, reason: "not_found" },
              audit: audit("denied"),
            };
          if (!ctx.coordinator && !ctx.mine.has(b.learnerId))
            return {
              status: 403,
              body: { ok: false, reason: "not_allowed" },
              audit: audit("denied"),
            };
          if (!b.comment)
            await tx
              .deleteFrom("k12_report_comment")
              .where("period_id", "=", id)
              .where("learner_id", "=", b.learnerId)
              .execute();
          else {
            const v = {
              comment: b.comment,
              set_by: caller.ctx.principalId,
              set_at: new Date(caller.now()),
            };
            await tx
              .insertInto("k12_report_comment")
              .values({ org_id: caller.ctx.orgId, period_id: id, learner_id: b.learnerId, ...v })
              .onConflict((oc) =>
                oc.columns(["org_id", "period_id", "learner_id", "kind"]).doUpdateSet(v),
              )
              .execute();
          }
          return { status: 200, body: { ok: true }, audit: audit("allowed") };
        },
      );
    },
  );
}

export const _test = { namesOf };
