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
 *
 * RC-2 (owner 28/12): approval, release, versions.
 *  - The programme's coordinator (the academic manager, the administrators) approves a card once
 *    nothing is left to fix; the approval holds the card's content hash, so a card that changes
 *    afterwards (a grade reopened, a comment edited) needs approving again.
 *  - Releasing (not before the period's release date, when one is set) freezes the approved card
 *    as a version the family sees, on the web and in the Zalo Mini App. A released version is
 *    never changed (the table only takes inserts); a correction is reissued as the next version,
 *    with a reason, and the family sees the latest.
 */
import { createHash, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  gradeFor,
  levelLabel,
  MYP_BOUNDARIES,
  type CriterionScale,
  type GradeBoundary,
  type MyReportCards,
  type ReportCard,
  type ReportCardState,
  type ReportCardVersion,
  type ReportCardSubject,
  type ReportIssue,
  type ReportLearners,
  type ReportPeriod,
  type ReportPeriodsView,
  type ReportSections,
  type ReportLetter,
  type AtlLevel,
  type AtlSkill,
  type ReportCore,
  type ReportCoreKind,
  type ReportUnit,
  CORE_STATUS,
  TOK_GRADES,
} from "@ogc/contracts";
import { tagsForPost, tagsOf } from "./portfolioTags.js";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";
import { centerToday } from "./brand.js";
import { taskPlanOf } from "./classTaskLinks.js";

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
  letter: unknown;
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
             sections, letter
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
  letter: (p.letter as ReportLetter | null) ?? null,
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
  // RC-3: the classes' ATL skills of the period and the learners' levels
  const atlSkills = await tx
    .selectFrom("k12_report_atl_skill")
    .select(["class_id", "skills"])
    .where("period_id", "=", period.id)
    .execute();
  const atl = await tx
    .selectFrom("k12_report_atl")
    .select(["class_id", "learner_id", "skill", "level"])
    .where("period_id", "=", period.id)
    .where("learner_id", "in", ids.length ? ids : none)
    .execute();
  // RC-3b: IDU and the DP Core
  const core = await tx
    .selectFrom("k12_report_core")
    .select(["learner_id", "kind", "data", "comment"])
    .where("period_id", "=", period.id)
    .where("learner_id", "in", ids.length ? ids : none)
    .execute();
  // PF-2: the portfolio posts each subject shows (published, shared with families)
  const evidence = (
    await sql<{
      class_id: string;
      learner_id: string;
      post_id: string;
      title: string;
      on_date: string;
      photo: string | null;
    }>`
      select e.class_id, e.learner_id, p.id as post_id, p.title, to_char(p.on_date, 'YYYY-MM-DD') as on_date,
             (select m.id from k12_portfolio_media m where m.post_id = p.id and m.kind = 'photo'
               and m.state = 'ready' order by m.sort limit 1) as photo
        from k12_term_evidence e join k12_portfolio_post p on p.id = e.post_id
       where e.term_id = ${term.id}
         and e.learner_id = any(${ids.length ? ids : [""]}::text[])
         and p.hidden_at is null and p.status = 'published' and p.share_families
       order by e.sort`.execute(tx)
  ).rows;
  const evTags = await tagsOf(
    tx,
    evidence.map((e) => e.post_id),
  );
  return {
    evidence: evidence.map((e) => ({
      ...e,
      tags: tagsForPost(evTags, e.post_id, e.learner_id)
        .filter((t) => ["criterion", "atl", "learner_profile"].includes(t.target))
        .map((t) => (t.levelLabel ? `${t.label} (${t.levelLabel})` : t.label)),
    })),
    core,
    learners,
    classes,
    co,
    roster,
    grades,
    criteria,
    att,
    homerooms,
    hrAtt,
    comments,
    atlSkills,
    atl,
  };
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
  const skillsOf = new Map(g.atlSkills.map((x) => [x.class_id, x.skills as AtlSkill[]]));
  const atlOf = new Map(g.atl.map((x) => [`${x.class_id}:${x.learner_id}:${x.skill}`, x.level]));
  const coreOf = new Map(g.core.map((x) => [`${x.learner_id}:${x.kind}`, x]));
  const evidenceOf = new Map<string, NonNullable<ReportCardSubject["evidence"]>>();
  for (const e of g.evidence) {
    const k = `${e.class_id}:${e.learner_id}`;
    evidenceOf.set(k, [
      ...(evidenceOf.get(k) ?? []),
      {
        postId: e.post_id,
        title: e.title,
        onDate: e.on_date,
        tags: e.tags ?? [],
        photoId: e.photo,
      },
    ]);
  }
  // RC-3b: which core parts this card shows
  const coreKinds: ReportCoreKind[] = [
    ...(period.sections.idu && preset === "ib_myp" ? (["idu"] as const) : []),
    ...(period.sections.core && preset === "ib_dp" ? (["tok", "ee", "cas"] as const) : []),
  ];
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
      const ev = evidenceOf.get(`${c.class_id}:${l.id}`);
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
        ...(period.sections.atl
          ? {
              atl: (skillsOf.get(c.class_id) ?? []).map((skill) => ({
                skill,
                level:
                  (atlOf.get(`${c.class_id}:${l.id}:${skill}`) as AtlLevel | undefined) ?? null,
              })),
            }
          : {}),
        // only when there is some: a card without it keeps its hash (and its approval)
        ...(ev?.length ? { evidence: ev } : {}),
      });
      // the checks of §5.6 (ATL: at least one skill with a level)
      if (
        period.sections.atl &&
        !(skillsOf.get(c.class_id) ?? []).some((k) => atlOf.has(`${c.class_id}:${l.id}:${k}`))
      )
        issues.push({ code: "atl_missing", subject });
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
    const core: ReportCore = {};
    for (const kind of coreKinds) {
      const r = coreOf.get(`${l.id}:${kind}`);
      if (!r) issues.push({ code: "core_missing", kind });
      (core as Record<string, unknown>)[kind] = r
        ? { ...(r.data as object), comment: r.comment }
        : emptyCore(kind);
    }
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
      ...(coreKinds.length ? { core } : {}),
    });
  }
  return out;
}

function emptyCore(kind: ReportCoreKind): ReportCore[ReportCoreKind] {
  switch (kind) {
    case "idu":
      return { title: null, levels: {}, comment: null };
    case "tok":
      return { grade: null, comment: null };
    case "ee":
      return { title: null, status: null, comment: null };
    case "cas":
      return { status: null, achieved: null, planned: null, experiences: null, comment: null };
  }
}

/** RC-3b, PYP: each learner's units of inquiry running in the term, from their classes' plans */
async function unitsOf(
  tx: TenantTx,
  g: Awaited<ReturnType<typeof gather>>,
  term: Term,
): Promise<Map<string, ReportUnit[]>> {
  const placed = new Map<string, { id: string; title: string; from: string; to: string }[]>();
  const classIds = [...new Set(g.roster.map((r) => r.class_id))].filter((c) =>
    g.classes.some((k) => k.class_id === c),
  );
  for (const c of classIds) placed.set(c, (await taskPlanOf(tx, c)).units);
  const unitIds = [...new Set([...placed.values()].flat().map((u) => u.id))];
  const answers = new Map(
    unitIds.length
      ? (
          await tx
            .selectFrom("k12_unit")
            .select(["id", "answers"])
            .where("id", "in", unitIds)
            .execute()
        ).map((u) => [u.id, (u.answers ?? {}) as Record<string, string | string[]>])
      : [],
  );
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
  const text = (v: unknown) => (Array.isArray(v) ? v.join("\n") : v ? String(v) : null) || null;
  const out = new Map<string, ReportUnit[]>();
  for (const l of g.learners) {
    const seen = new Map<string, ReportUnit>();
    for (const r of g.roster.filter((x) => x.learner_id === l.id))
      for (const u of placed.get(r.class_id) ?? []) {
        if (u.to < term.from || u.from > term.to || seen.has(u.id)) continue;
        const a = answers.get(u.id) ?? {};
        // a unit of inquiry: one with a transdisciplinary theme or a central idea
        if (!list(a.theme).length && !text(a.central_idea)) continue;
        seen.set(u.id, {
          id: u.id,
          title: u.title,
          from: u.from,
          to: u.to,
          theme: list(a.theme),
          centralIdea: text(a.central_idea),
          lines: text(a.lines),
          keyConcepts: list(a.key_concepts),
        });
      }
    out.set(
      l.id,
      [...seen.values()].sort((a, b) => a.from.localeCompare(b.from)),
    );
  }
  return out;
}

/** what a card says (not its checks or state): approvals and releases hold its hash */
export function cardHash(c: ReportCard): string {
  // the period's dates are not the card's content: moving them keeps approvals
  const p = c.period;
  const content = {
    period: {
      id: p.id,
      label: p.label,
      kind: p.kind,
      seq: p.seq,
      sections: p.sections,
      letter: p.letter,
    },
    programme: c.programme,
    year: c.year,
    learner: c.learner,
    homeroom: c.homeroom,
    subjects: c.subjects,
    boundaries: c.boundaries,
    core: c.core ?? null,
    units: c.units ?? null,
  };
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

/** the approvals and the latest releases of a period's cards */
async function stateRows(tx: TenantTx, periodId: string) {
  const approvals = await tx
    .selectFrom("k12_report_approval")
    .selectAll()
    .where("period_id", "=", periodId)
    .execute();
  const latest = (
    await sql<{ learner_id: string; version: number; hash: string; released_at: Date }>`
      select distinct on (learner_id) learner_id, version, hash, released_at
        from k12_report_release where period_id = ${periodId}
       order by learner_id, version desc`.execute(tx)
  ).rows;
  return {
    approval: new Map(approvals.map((a) => [a.learner_id, a])),
    latest: new Map(latest.map((r) => [r.learner_id, r])),
  };
}
function stateOf(
  rows: Awaited<ReturnType<typeof stateRows>>,
  learnerId: string,
  hash: string,
): ReportCardState {
  const a = rows.approval.get(learnerId);
  const r = rows.latest.get(learnerId);
  return {
    approved: !!a && a.hash === hash,
    changedSinceApproval: !!a && a.hash !== hash,
    version: r?.version ?? null,
    releasedAt: r ? new Date(r.released_at).toISOString() : null,
    changedSinceRelease: !!r && r.hash !== hash,
  };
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

  /** the full cards of a period for some (or all) learners */
  const fullCards = async (
    tx: TenantTx,
    ctx: NonNullable<Awaited<ReturnType<typeof load>>>,
    only?: string[],
  ) => {
    const g = await gather(tx, ctx.period, ctx.term, only);
    const cards = cardsOf(
      g,
      ctx.period,
      await boundariesOf(tx, ctx.y.preset, ctx.y.programme_id, ctx.y.id),
      ctx.y.preset,
    );
    const units =
      ctx.period.sections.uoi && ctx.y.preset === "ib_pyp" ? await unitsOf(tx, g, ctx.term) : null;
    const out = new Map<string, ReportCard>();
    for (const [id, c] of cards) {
      const mine = units?.get(id);
      const issues =
        units && !mine?.length ? [...c.issues, { code: "units_missing" as const }] : c.issues;
      out.set(id, {
        period: ctx.period,
        school: "",
        programme: ctx.y.programme,
        year: ctx.y.label,
        ...c,
        issues,
        ...(units ? { units: mine ?? [] } : {}),
      });
    }
    return { g, cards: out };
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
        .object({
          homeroom: z.boolean(),
          finalGrade: z.boolean(),
          attendance: z.boolean(),
          atl: z.boolean().optional(),
          idu: z.boolean().optional(),
          core: z.boolean().optional(),
          uoi: z.boolean().optional(),
        })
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
      const preset = (await yearOf(tx, b.yearId))?.preset ?? "";
      const ib = preset.startsWith("ib_");
      const v = {
        term_id: b.termId,
        label: b.label,
        kind: b.kind,
        seq: b.seq ?? 1,
        closes_on: b.closesOn ?? null,
        releases_on: b.releasesOn ?? null,
        sections: JSON.stringify(
          b.sections ?? {
            ...DEFAULT_SECTIONS,
            finalGrade: b.kind === "final",
            atl: ib,
            idu: preset === "ib_myp" && b.kind === "final",
            core: preset === "ib_dp",
            uoi: preset === "ib_pyp",
          },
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
      const { g, cards } = await fullCards(tx, ctx, ctx.all ? undefined : [...ctx.mine]);
      const st = await stateRows(tx, id);
      const hr = new Map(g.homerooms.map((h) => [h.learner_id, h]));
      return {
        period: ctx.period,
        canApprove: ctx.coordinator,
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
          state: stateOf(st, l.id, cardHash(cards.get(l.id)!)),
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
        const card = (await fullCards(tx, ctx, [p.learnerId])).cards.get(p.learnerId);
        if (!card) return null;
        // the school's name comes from the session (IIOS), filled in by the page
        const versions = await tx
          .selectFrom("k12_report_release")
          .select(["id", "version", "released_at", "released_by", "approved_by", "reason"])
          .where("period_id", "=", p.id)
          .where("learner_id", "=", p.learnerId)
          .orderBy("version", "desc")
          .execute();
        return {
          ...card,
          state: stateOf(await stateRows(tx, p.id), p.learnerId, cardHash(card)),
          canCore: await mayCore(tx, caller, ctx, p.learnerId),
          versions: versions.map((v): ReportCardVersion => ({
            id: v.id,
            version: v.version,
            releasedAt: new Date(v.released_at).toISOString(),
            releasedBy: v.released_by,
            approvedBy: v.approved_by,
            reason: v.reason,
          })),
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

  // ── RC-3: the period's letter to families (the programme's coordinator) ──────────────────────
  const LetterBody = z
    .object({
      en: z.string().max(8000),
      vi: z.string().max(8000),
      signers: z
        .array(
          z
            .object({ name: z.string().trim().min(1).max(120), title: z.string().trim().max(120) })
            .strict(),
        )
        .max(3),
    })
    .strict();
  app.secured("POST", "/v1/school/report-periods/:id/letter", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    const B = LetterBody.safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/school/report-periods/${id}/letter`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:manage",
        resource: { step: "report-letter", period: id },
        outcome,
        ...extra,
      });
      const ctx = await load(tx, caller, id);
      if (!ctx)
        return { status: 404, body: { ok: false, reason: "not_found" }, audit: audit("denied") };
      if (!ctx.coordinator)
        return { status: 403, body: { ok: false, reason: "not_allowed" }, audit: audit("denied") };
      const empty = !b.en.trim() && !b.vi.trim() && !b.signers.length;
      const letter: ReportLetter | null = empty
        ? null
        : { en: b.en.trim(), vi: b.vi.trim(), signers: b.signers };
      await tx
        .updateTable("k12_report_period")
        .set({
          letter: letter ? JSON.stringify(letter) : null,
          updated_by: caller.ctx.principalId,
          updated_at: new Date(caller.now()),
        })
        .where("id", "=", id)
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: audit("allowed", { after: { signers: b.signers } }),
      };
    });
  });

  // ── RC-3b: a learner's IDU (MYP) or Core (DP) for the period ────────────────────────────────
  const note = z.string().trim().max(4000).nullable();
  const short = z.string().trim().max(200).nullable();
  const level08 = z.number().int().min(0).max(8);
  const status = z.enum(CORE_STATUS).nullable();
  const CoreBody = z.discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("idu"),
        learnerId: z.string().min(1).max(64),
        title: short,
        levels: z
          .object({ A: level08.optional(), B: level08.optional(), C: level08.optional() })
          .strict(),
        comment: note,
      })
      .strict(),
    z
      .object({
        kind: z.literal("tok"),
        learnerId: z.string().min(1).max(64),
        grade: z.enum(TOK_GRADES).nullable(),
        comment: note,
      })
      .strict(),
    z
      .object({
        kind: z.literal("ee"),
        learnerId: z.string().min(1).max(64),
        title: short,
        status,
        comment: note,
      })
      .strict(),
    z
      .object({
        kind: z.literal("cas"),
        learnerId: z.string().min(1).max(64),
        status,
        achieved: z.number().int().min(0).max(7).nullable(),
        planned: z.number().int().min(0).max(7).nullable(),
        experiences: z.string().trim().max(1000).nullable(),
        comment: note,
      })
      .strict(),
  ]);
  /** the coordinator, or a teacher who is the learner's homeroom teacher or adviser this year */
  const mayCore = async (
    tx: TenantTx,
    caller: Caller,
    ctx: NonNullable<Awaited<ReturnType<typeof load>>>,
    learnerId: string,
  ) => {
    if (ctx.coordinator || ctx.mine.has(learnerId)) return true;
    const teacher = await teacherIdOf(tx, caller);
    if (!teacher) return false;
    return !!(await tx
      .selectFrom("k12_advisor")
      .select("role")
      .where("year_id", "=", ctx.period.yearId)
      .where("learner_id", "=", learnerId)
      .where("teacher_id", "=", teacher)
      .executeTakeFirst());
  };
  app.secured("POST", "/v1/school/report-periods/:id/core", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    const B = CoreBody.safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/school/report-periods/${id}/core`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "report-core", period: id, kind: b.kind, learner: b.learnerId },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      const ctx = await load(tx, caller, id);
      if (!ctx) return no("not_found", 404);
      if (!(await mayCore(tx, caller, ctx, b.learnerId))) return no("not_allowed", 403);
      const want = b.kind === "idu" ? "ib_myp" : "ib_dp";
      if (ctx.y.preset !== want) return no("not_this_programme");
      const enrolled = await tx
        .selectFrom("k12_enrolment")
        .select("learner_id")
        .where("year_id", "=", ctx.period.yearId)
        .where("learner_id", "=", b.learnerId)
        .executeTakeFirst();
      if (!enrolled) return no("not_enrolled");
      const { kind, learnerId, comment, ...data } = b;
      const empty =
        !comment &&
        Object.values(data).every(
          (v) => v === null || (typeof v === "object" && !Object.keys(v).length),
        );
      const key = tx
        .deleteFrom("k12_report_core")
        .where("period_id", "=", id)
        .where("learner_id", "=", learnerId)
        .where("kind", "=", kind);
      if (empty) await key.execute();
      else {
        const v = {
          data: JSON.stringify(data),
          comment: comment || null,
          set_by: caller.ctx.principalId,
          set_at: new Date(caller.now()),
        };
        await tx
          .insertInto("k12_report_core")
          .values({ org_id: caller.ctx.orgId, period_id: id, learner_id: learnerId, kind, ...v })
          .onConflict((oc) =>
            oc.columns(["org_id", "period_id", "learner_id", "kind"]).doUpdateSet(v),
          )
          .execute();
      }
      return { status: 200, body: { ok: true }, audit: audit("allowed") };
    });
  });

  // ── RC-2: approve, release ──────────────────────────────────────────────────────────────────
  const Many = z
    .object({
      learnerIds: z.array(z.string().min(1).max(64)).min(1).max(1500),
      undo: z.boolean().optional(),
      reason: z.string().trim().min(3).max(500).optional(),
    })
    .strict();
  type Skip = { learnerId: string; reason: string };
  app.secured("POST", "/v1/school/report-periods/:id/approve", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    const B = Many.safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/school/report-periods/${id}/approve`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:manage",
        resource: { step: "report-approve", period: id },
        outcome,
        ...extra,
      });
      const ctx = await load(tx, caller, id);
      if (!ctx)
        return { status: 404, body: { ok: false, reason: "not_found" }, audit: audit("denied") };
      if (!ctx.coordinator)
        return { status: 403, body: { ok: false, reason: "not_allowed" }, audit: audit("denied") };
      const ids = [...new Set(b.learnerIds)];
      if (b.undo) {
        const r = await tx
          .deleteFrom("k12_report_approval")
          .where("period_id", "=", id)
          .where("learner_id", "in", ids)
          .executeTakeFirst();
        const n = Number(r.numDeletedRows);
        return {
          status: 200,
          body: { ok: true, approved: 0, undone: n, held: [] },
          audit: audit("allowed", { after: { undone: n } }),
        };
      }
      const { cards } = await fullCards(tx, ctx, ids);
      const held: Skip[] = [];
      let approved = 0;
      const now = new Date(caller.now());
      for (const learnerId of ids) {
        const c = cards.get(learnerId);
        if (!c) held.push({ learnerId, reason: "not_found" });
        else if (c.issues.length) held.push({ learnerId, reason: "issues" });
        else {
          const v = { hash: cardHash(c), approved_by: caller.ctx.principalId, approved_at: now };
          await tx
            .insertInto("k12_report_approval")
            .values({ org_id: caller.ctx.orgId, period_id: id, learner_id: learnerId, ...v })
            .onConflict((oc) => oc.columns(["org_id", "period_id", "learner_id"]).doUpdateSet(v))
            .execute();
          approved++;
        }
      }
      return {
        status: 200,
        body: { ok: true, approved, held },
        audit: audit("allowed", { after: { approved, held: held.length } }),
      };
    });
  });

  app.secured("POST", "/v1/school/report-periods/:id/release", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    const B = Many.safeParse(req.body);
    if (!B.success || B.data.undo || !z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/school/report-periods/${id}/release`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:manage",
        resource: { step: "report-release", period: id },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      const ctx = await load(tx, caller, id);
      if (!ctx) return no("not_found", 404);
      if (!ctx.coordinator) return no("not_allowed", 403);
      // not before the release date the academic manager set (none set: when the coordinator says)
      if (ctx.period.releasesOn && centerToday(caller.now()) < ctx.period.releasesOn)
        return no("before_release_date");
      const ids = [...new Set(b.learnerIds)];
      const { cards } = await fullCards(tx, ctx, ids);
      const st = await stateRows(tx, id);
      const held: Skip[] = [];
      let released = 0;
      const now = new Date(caller.now());
      for (const learnerId of ids) {
        const c = cards.get(learnerId);
        const a = st.approval.get(learnerId);
        const last = st.latest.get(learnerId);
        if (!c) {
          held.push({ learnerId, reason: "not_found" });
          continue;
        }
        const hash = cardHash(c);
        if (c.issues.length) held.push({ learnerId, reason: "issues" });
        else if (!a) held.push({ learnerId, reason: "not_approved" });
        else if (a.hash !== hash) held.push({ learnerId, reason: "changed_since_approval" });
        else if (last && last.hash === hash) held.push({ learnerId, reason: "already_released" });
        else if (last && !b.reason) held.push({ learnerId, reason: "reason_required" });
        else {
          const frozen: ReportCard = { ...c, issues: [] };
          delete frozen.state;
          delete frozen.versions;
          await tx
            .insertInto("k12_report_release")
            .values({
              org_id: caller.ctx.orgId,
              id: randomUUID(),
              period_id: id,
              learner_id: learnerId,
              version: (last?.version ?? 0) + 1,
              card: JSON.stringify(frozen),
              hash,
              reason: last ? b.reason! : null,
              approved_by: a.approved_by,
              approved_at: a.approved_at,
              released_by: caller.ctx.principalId,
              released_at: now,
            })
            .execute();
          released++;
        }
      }
      return {
        status: 200,
        body: { ok: true, released, held },
        audit: audit("allowed", {
          after: { released, held: held.length, reason: b.reason ?? null },
        }),
      };
    });
  });

  // ── RC-2: the family's released cards (the latest version of each) ──────────────────────────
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
  const latestFor = async (tx: TenantTx, learnerIds: string[]) =>
    learnerIds.length
      ? (
          await sql<{
            id: string;
            learner_id: string;
            period_id: string;
            version: number;
            released_at: Date;
            label: string;
            seq: number;
            year: string;
            programme: string;
            starts_on: string;
          }>`
            select x.*, p.label, p.seq, y.label as year, g.name as programme,
                   to_char(y.starts_on, 'YYYY-MM-DD') as starts_on
              from (select distinct on (period_id, learner_id) id, learner_id, period_id, version, released_at
                      from k12_report_release where learner_id in (${sql.join(learnerIds)})
                     order by period_id, learner_id, version desc) x
              join k12_report_period p on p.id = x.period_id
              join k12_year y on y.id = p.year_id
              join k12_programme g on g.id = y.programme_id
             order by y.starts_on desc, p.seq desc, x.released_at desc`.execute(tx)
        ).rows
      : [];
  app.secured("GET", "/v1/me/report-cards", async (caller, _req, reply) => {
    if (caller.ctx.role !== "learner" && caller.ctx.role !== "guardian")
      return reply.code(403).send({ error: "not_family" });
    return caller.tenant(async (tx): Promise<MyReportCards> => {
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
            .map((r) => ({
              id: r.id,
              period: r.label,
              programme: r.programme,
              year: r.year,
              version: r.version,
              releasedAt: new Date(r.released_at).toISOString(),
            })),
        })),
      };
    });
  });
  app.secured("GET", "/v1/me/report-cards/:id", async (caller, req, reply) => {
    if (caller.ctx.role !== "learner" && caller.ctx.role !== "guardian")
      return reply.code(403).send({ error: "not_family" });
    const id = String((req.params as { id: string }).id);
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: "invalid" });
    const out = await caller.tenant(async (tx): Promise<ReportCard | null> => {
      const ls = await familyLearners(tx, caller);
      // only the latest version of a card of the caller's own (or own children's)
      const r = (
        await latestFor(
          tx,
          ls.map((l) => l.id),
        )
      ).find((x) => x.id === id);
      if (!r) return null;
      const row = await tx
        .selectFrom("k12_report_release")
        .select(["card", "version", "released_at"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      return {
        ...(row.card as ReportCard),
        released: { version: row.version, releasedAt: new Date(row.released_at).toISOString() },
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });
}

export const _test = { namesOf };
