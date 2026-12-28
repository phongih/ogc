/*
 * QA-1a (owner 28/12): the QA measures of a term — the design doc's §5.2 (any term, a quarter's
 * set) and §5.3 (a semester: a term that contains another of the same year) — per class, per
 * grade or per group of parallel classes, with the evidence; no teacher is scored or ranked.
 *
 *  §5.2  planWeeks       a class's school weeks in the term with a unit of its plan running
 *        summative       summative tasks due in the term (at least one)
 *        formativeRatio  formative tasks per summative one
 *        weeklyLoad      per grade: the most summative tasks one learner has due in a week
 *        unitReview      units starting in the term commented on before they start
 *        gradedOnTime    summative results graded within N days of the due date
 *  §5.3  mypCriteria     MYP: each criterion of the subject assessed by a summative task
 *        gradebookComplete  summative tasks already due, graded for the whole class
 *        reflection      units ended in the term with a reflection written
 *        parallel        per subject × grade: summative counts of the parallel classes
 *
 * Thresholds are versioned (k12_qa_threshold): a term uses the version in force on its first day.
 * The academic manager or QA sets a new version from today or a later date; a version in force is
 * never changed.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  levelAtMost,
  levelOf,
  QA_EXCLUDED_SUBJECTS,
  QA_PERIOD_THRESHOLDS,
  type QaLevel,
  type QaPeriodItem,
  type QaPeriodMetric,
  type QaPeriodMetricKey,
  type QaPeriodReport,
  type QaPeriodThresholds,
  type QaReportDetail,
  type QaReportSummary,
  type QaReportsView,
  ATL_SKILLS,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";
import { taskPlanOf } from "./classTaskLinks.js";
import { teacherNames, type ClassRow } from "./schoolQa.js";

const VN = 7 * 3600_000;
const DAY = 86_400_000;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const mondayOf = (d: string) => {
  const w = new Date(`${d}T00:00:00Z`).getUTCDay();
  return addDays(d, w === 0 ? -6 : 1 - w);
};
const pct = (n: number, d: number) => `${n}/${d}`;
const REFLECTION_KEYS = ["during", "worked", "not_worked", "next_time"];
const filled = (v: unknown) =>
  Array.isArray(v) ? v.length > 0 : typeof v === "string" && v.trim().length > 0;

type Term = { id: string; label: string; from: string; to: string; year_id: string };

/** the thresholds in force on a day (the design doc's proposal when none is on record) */
export async function thresholdsOn(tx: TenantTx, day: string): Promise<QaPeriodThresholds> {
  const r = await tx
    .selectFrom("k12_qa_threshold")
    .select(["version", "vals"])
    .where("from_date", "<=", day)
    .orderBy("from_date", "desc")
    .executeTakeFirst();
  return r
    ? { ...QA_PERIOD_THRESHOLDS, ...(r.vals as object), version: r.version }
    : QA_PERIOD_THRESHOLDS;
}

/** a programme's measures of a term (or of its school year), as the caller may see them */
export async function periodReport(
  tx: TenantTx,
  caller: Caller,
  q: { programme?: string; term?: string; year?: boolean },
  now: number,
): Promise<QaPeriodReport | null> {
  const today = vnDay(now);
  const sc = await academicScope(tx, caller);
  if (!sc.all && !sc.qa && !sc.programmes.size) return null;
  const programmes = (
    await sql<{ id: string; name: string; preset: string }>`
      select g.id, g.name, g.preset from k12_programme g
       where exists (select 1 from k12_year y where y.programme_id = g.id and y.is_current)
       order by g.sort, g.name`.execute(tx)
  ).rows.filter((p) => sc.all || sc.qa || sc.programmes.has(p.id));
  const prog = programmes.find((p) => p.id === q.programme) ?? programmes[0] ?? null;
  const versions = (
    await sql<{ version: string; from: string }>`
      select version, to_char(from_date, 'YYYY-MM-DD') as "from"
        from k12_qa_threshold order by from_date desc`.execute(tx)
  ).rows;
  const base = {
    year: null,
    programmes,
    programme: prog?.id ?? null,
    versions: versions.map((v, i, all) => ({
      ...v,
      current: v.from <= today && !all.slice(0, i).some((x) => x.from <= today),
    })),
    canSetThresholds: sc.manager || !!sc.qa,
    generatedAt: new Date(now).toISOString(),
  };
  if (!prog)
    return {
      ...base,
      terms: [],
      term: null,
      semester: false,
      thresholds: await thresholdsOn(tx, today),
      metrics: [],
    };
  if (q.year) {
    const y = (
      await sql<{ id: string; label: string; from: string; to: string }>`
        select id, label, to_char(starts_on, 'YYYY-MM-DD') as "from", to_char(ends_on, 'YYYY-MM-DD') as "to"
          from k12_year where programme_id = ${prog.id} and is_current`.execute(tx)
    ).rows[0]!;
    const th = await thresholdsOn(tx, y.from);
    return {
      ...base,
      terms: [],
      term: null,
      semester: false,
      year: y,
      thresholds: th,
      metrics: await measureYear(tx, y, prog, th, today),
    };
  }
  const terms = (
    await sql<Term>`
      select t.id, t.label, to_char(t.starts_on, 'YYYY-MM-DD') as "from",
             to_char(t.ends_on, 'YYYY-MM-DD') as "to", t.year_id
        from k12_term t join k12_year y on y.id = t.year_id
       where y.programme_id = ${prog.id} and y.is_current
       order by t.starts_on, t.ends_on desc`.execute(tx)
  ).rows;
  const isSemester = (t: Term) =>
    terms.some((o) => o.id !== t.id && o.from >= t.from && o.to <= t.to);
  // the asked term, else the last one begun (the shortest running: a quarter first)
  const running = terms
    .filter((t) => t.from <= today && t.to >= today)
    .sort((a, b) => Date.parse(a.to) - Date.parse(b.to));
  const term =
    terms.find((t) => t.id === q.term) ??
    running[0] ??
    terms.filter((t) => t.from <= today).at(-1) ??
    terms[0];
  const termList = terms.map((t) => ({
    id: t.id,
    label: t.label,
    from: t.from,
    to: t.to,
    semester: isSemester(t),
  }));
  if (!term)
    return {
      ...base,
      terms: termList,
      term: null,
      semester: false,
      thresholds: await thresholdsOn(tx, today),
      metrics: [],
    };
  const th = await thresholdsOn(tx, term.from);
  const semester = isSemester(term);
  const metrics = await measure(tx, term, semester, prog.preset, th, today);
  return { ...base, terms: termList, term: term.id, semester, thresholds: th, metrics };
}

export function registerSchoolQaPeriod(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  app.secured("GET", "/v1/school/qa/period", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_allowed" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const q = (req.query ?? {}) as { programme?: string; term?: string; scope?: string };
    const now = caller.now();
    const out = await caller.tenant((tx) =>
      periodReport(
        tx,
        caller,
        { programme: q.programme, term: q.term, year: q.scope === "year" },
        now,
      ),
    );
    return out ?? reply.code(403).send({ error: "not_allowed" });
  });

  const Range = z
    .object({ green: z.number().min(0).max(100), amber: z.number().min(0).max(100) })
    .strict();
  const Body = z
    .object({
      version: z.string().trim().min(1).max(40),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      planWeeks: Range,
      summativeMin: z.number().int().min(0).max(20),
      formativeRatio: Range,
      weeklyLoad: Range,
      unitReview: Range,
      gradedOnTime: Range,
      gradingDays: z.number().int().min(1).max(60),
      gradebookComplete: Range,
      reflection: Range,
      parallel: Range,
      criterionPerYear: z.number().int().min(0).max(20).optional(),
      standardsCoverage: Range.optional(),
      atlCategories: Range.optional(),
      keyConceptShare: Range.optional(),
      attendanceTaken: Range.optional(),
    })
    .strict();
  app.secured("POST", "/v1/school/qa/thresholds", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = Body.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const { version, from, ...vals } = B.data;
    await caller.write<unknown>("POST /v1/school/qa/thresholds", B.data, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:manage",
        resource: { step: "qa-thresholds", version },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      const sc = await academicScope(tx, caller);
      if (!sc.manager && !sc.qa) return no("not_allowed", 403);
      const today = vnDay(caller.now());
      // a version in force is never changed: a new one starts today or later
      if (from < today) return no("from_in_past");
      const same = (
        await sql<{ version: string; from: string }>`
          select version, to_char(from_date, 'YYYY-MM-DD') as "from" from k12_qa_threshold
           where version = ${version} or from_date = ${from}::date`.execute(tx)
      ).rows;
      if (same.some((x) => x.from <= today)) return no("in_force");
      // a version not yet in force (same name or same day) is replaced
      if (same.length)
        await tx
          .deleteFrom("k12_qa_threshold")
          .where((w) => w.or([w("version", "=", version), w("from_date", "=", from)]))
          .execute();
      await tx
        .insertInto("k12_qa_threshold")
        .values({
          org_id: caller.ctx.orgId,
          version,
          from_date: from,
          vals: JSON.stringify(vals),
          set_by: caller.ctx.principalId,
          set_at: new Date(caller.now()),
        })
        .execute();
      return { status: 200, body: { ok: true }, audit: audit("allowed", { after: B.data }) };
    });
  });

  // ── QA-1b: QA reports — a term's or the year's measures frozen, with QA's comment ────────────
  const ReportBody = z
    .object({
      programme: z.string().uuid(),
      term: z.string().uuid().optional(),
      year: z.boolean().optional(),
      note: z.string().trim().max(8000),
    })
    .strict();
  const summaryOf = (r: {
    id: string;
    programme_id: string;
    programme: string;
    scope: "term" | "year";
    label: string;
    version: string;
    created_at: Date;
    created_by: string;
    note: string;
    metrics: unknown;
  }): QaReportSummary => {
    const counts = { green: 0, amber: 0, red: 0, none: 0 };
    for (const m of r.metrics as QaPeriodMetric[])
      for (const k of ["green", "amber", "red", "none"] as const) counts[k] += m.counts[k];
    return {
      id: r.id,
      programme: r.programme_id,
      programmeName: r.programme,
      scope: r.scope,
      label: r.label,
      version: r.version,
      createdAt: new Date(r.created_at).toISOString(),
      createdBy: r.created_by,
      note: r.note,
      counts,
    };
  };
  const reportRows = (tx: TenantTx) =>
    tx
      .selectFrom("k12_qa_report as r")
      .innerJoin("k12_programme as g", "g.id", "r.programme_id")
      .select([
        "r.id",
        "r.programme_id",
        "g.name as programme",
        "r.scope",
        "r.label",
        "r.version",
        "r.created_at",
        "r.created_by",
        "r.note",
        "r.metrics",
        "r.thresholds",
      ]);
  app.secured("GET", "/v1/school/qa/reports", async (caller, _req, reply) => {
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const out = await caller.tenant(async (tx): Promise<QaReportsView | null> => {
      const sc = await academicScope(tx, caller);
      if (!sc.all && !sc.qa && !sc.programmes.size) return null;
      const rows = await reportRows(tx).orderBy("r.created_at", "desc").limit(200).execute();
      const names = await namesOf(tx);
      return {
        reports: rows
          .filter((r) => sc.all || sc.qa || sc.programmes.has(r.programme_id))
          .map((r) => summaryOf({ ...r, created_by: names.get(r.created_by) ?? r.created_by })),
        canWrite: sc.manager || !!sc.qa,
      };
    });
    return out ?? reply.code(403).send({ error: "not_allowed" });
  });
  app.secured("GET", "/v1/school/qa/reports/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: "invalid" });
    const out = await caller.tenant(async (tx): Promise<QaReportDetail | "denied" | null> => {
      const sc = await academicScope(tx, caller);
      const r = await reportRows(tx).where("r.id", "=", id).executeTakeFirst();
      if (!r) return null;
      if (!sc.all && !sc.qa && !sc.programmes.has(r.programme_id)) return "denied";
      const prev = await reportRows(tx)
        .where("r.programme_id", "=", r.programme_id)
        .where("r.scope", "=", r.scope)
        .where("r.created_at", "<", r.created_at)
        .orderBy("r.created_at", "desc")
        .executeTakeFirst();
      const names = await namesOf(tx);
      return {
        ...summaryOf({ ...r, created_by: names.get(r.created_by) ?? r.created_by }),
        metrics: r.metrics as QaPeriodMetric[],
        thresholds: r.thresholds as QaPeriodThresholds,
        previous: prev
          ? {
              id: prev.id,
              label: prev.label,
              createdAt: new Date(prev.created_at).toISOString(),
              counts: Object.fromEntries(
                (prev.metrics as QaPeriodMetric[]).map((m) => [m.key, m.counts]),
              ),
            }
          : null,
      };
    });
    if (out === "denied") return reply.code(403).send({ error: "not_allowed" });
    return out ?? reply.code(404).send({ error: "not_found" });
  });
  app.secured("POST", "/v1/school/qa/reports", async (caller, req, reply) => {
    if (!(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = ReportBody.safeParse(req.body);
    if (!B.success || (!B.data.year && !B.data.term))
      return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/school/qa/reports", b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "school:manage",
        resource: { step: "qa-report", programme: b.programme },
        outcome,
        ...extra,
      });
      const sc = await academicScope(tx, caller);
      if (!sc.manager && !sc.qa)
        return { status: 403, body: { ok: false, reason: "not_allowed" }, audit: audit("denied") };
      const v = await periodReport(
        tx,
        caller,
        { programme: b.programme, term: b.term, year: !!b.year },
        caller.now(),
      );
      if (!v || v.programme !== b.programme || (!b.year && v.term !== b.term))
        return { status: 404, body: { ok: false, reason: "not_found" }, audit: audit("denied") };
      const yearId = b.year
        ? v.year!.id
        : (
            await tx
              .selectFrom("k12_term")
              .select("year_id")
              .where("id", "=", b.term!)
              .executeTakeFirstOrThrow()
          ).year_id;
      const label = b.year
        ? v.year!.label
        : `${v.terms.find((t) => t.id === b.term)!.label} · ${v.terms.find((t) => t.id === b.term)!.from}`;
      const id = randomUUID();
      await tx
        .insertInto("k12_qa_report")
        .values({
          org_id: caller.ctx.orgId,
          id,
          programme_id: b.programme,
          scope: b.year ? "year" : "term",
          year_id: yearId,
          term_id: b.year ? null : b.term!,
          label,
          version: v.thresholds.version,
          thresholds: JSON.stringify(v.thresholds),
          metrics: JSON.stringify(v.metrics),
          note: b.note,
          created_by: caller.ctx.principalId,
          // the database's clock: reports written one after another stay in order
          created_at: sql<Date>`clock_timestamp()`,
        })
        .execute();
      return {
        status: 200,
        body: { ok: true, id },
        audit: audit("allowed", { after: { id, label } }),
      };
    });
  });
}

async function namesOf(tx: TenantTx) {
  return new Map(
    (
      await sql<{ id: string; name: string }>`
        select principal_id as id, display_name as name from staff_member
        union all select coalesce(principal_id, id), name from teacher`.execute(tx)
    ).rows.map((r) => [r.id, r.name]),
  );
}

/** every measure of the term for the programme's classes of that year */
async function measure(
  tx: TenantTx,
  term: Term,
  semester: boolean,
  preset: string,
  th: QaPeriodThresholds,
  today: string,
): Promise<QaPeriodMetric[]> {
  const all = (
    await sql<ClassRow & { grade_id: string | null; grade: string | null; subject_id: string }>`
      select k.class_id, c.name, c.teacher_id, c.duration_min, y.programme_id,
             g.name as programme, s.name as subject, s.id as subject_id,
             to_char(y.starts_on, 'YYYY-MM-DD') as starts_on, k.grade_id, gr.label as grade
        from k12_class k
        join class c on c.id = k.class_id
        join k12_year y on y.id = k.year_id
        join k12_programme g on g.id = y.programme_id
        join k12_subject s on s.id = k.subject_id
        left join k12_grade gr on gr.id = k.grade_id
       where k.year_id = ${term.year_id}
       order by c.name`.execute(tx)
  ).rows;
  const excluded = new Set(QA_EXCLUDED_SUBJECTS.map((x) => x.toLowerCase()));
  const classes = all.filter((c) => !excluded.has(c.subject.toLowerCase()));
  const ids = classes.map((c) => c.class_id);
  const none = ["-"];
  const teachersOf = await teacherNames(tx, classes);
  const item = (
    c: (typeof classes)[number],
    value: number | null,
    detail: string,
    level: QaLevel | null,
  ): QaPeriodItem => ({
    id: c.class_id,
    name: c.name,
    subject: c.subject,
    teachers: teachersOf.get(c.class_id) ?? [],
    value,
    detail,
    level,
  });
  const metric = (
    key: QaPeriodMetricKey,
    scope: "quarter" | "semester",
    items: QaPeriodItem[],
  ): QaPeriodMetric => {
    const counts = { green: 0, amber: 0, red: 0, none: 0 };
    for (const i of items) counts[i.level ?? "none"]++;
    // the ones to follow up first
    const rank = { red: 0, amber: 1, green: 2 } as const;
    items.sort(
      (a, b) =>
        (a.level ? rank[a.level] : 3) - (b.level ? rank[b.level] : 3) ||
        a.name.localeCompare(b.name),
    );
    return { key, scope, counts, items };
  };

  // the term's tasks, sessions, rosters and results of these classes
  const tasks = (
    await sql<{
      id: string;
      class_id: string;
      kind: string;
      due: string;
      criteria: string[];
    }>`
      select id, class_id, kind, criteria,
             to_char((due_at at time zone 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') as due
        from k12_task
       where class_id = any(${ids.length ? ids : none}::text[]) and due_at is not null
         and (due_at at time zone 'Asia/Ho_Chi_Minh')::date between ${term.from}::date and ${term.to}::date`.execute(
      tx,
    )
  ).rows;
  const weeks = (
    await sql<{ class_id: string; week: string }>`
      select distinct s.class_id,
             to_char(date_trunc('week', (s.at at time zone 'Asia/Ho_Chi_Minh')::date), 'YYYY-MM-DD') as week
        from session s
       where s.class_id = any(${ids.length ? ids : none}::text[]) and s.kind = 'regular' and s.state = 'scheduled'
         and (s.at at time zone 'Asia/Ho_Chi_Minh')::date between ${term.from}::date and ${term.to}::date`.execute(
      tx,
    )
  ).rows;
  const roster = (
    await sql<{ class_id: string; learner_id: string }>`
      select class_id, learner_id from roster where class_id = any(${ids.length ? ids : none}::text[])`.execute(
      tx,
    )
  ).rows;
  const sumIds = tasks.filter((t) => t.kind === "summative").map((t) => t.id);
  const results = (
    await sql<{
      task_id: string;
      learner_id: string;
      status: string;
      at: string | null;
      levels: unknown;
    }>`
      select task_id, learner_id, status, levels,
             to_char((coalesce(graded_at, updated_at) at time zone 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') as at
        from k12_result where task_id = any(${sumIds.length ? sumIds : ["00000000-0000-0000-0000-000000000000"]}::uuid[])`.execute(
      tx,
    )
  ).rows;
  const rosterOf = new Map<string, string[]>();
  for (const r of roster)
    rosterOf.set(r.class_id, [...(rosterOf.get(r.class_id) ?? []), r.learner_id]);
  const tasksOf = new Map<string, typeof tasks>();
  for (const t of tasks) tasksOf.set(t.class_id, [...(tasksOf.get(t.class_id) ?? []), t]);
  const weeksOf = new Map<string, string[]>();
  for (const w of weeks) weeksOf.set(w.class_id, [...(weeksOf.get(w.class_id) ?? []), w.week]);
  const resultsOf = new Map<string, typeof results>();
  for (const r of results) resultsOf.set(r.task_id, [...(resultsOf.get(r.task_id) ?? []), r]);
  const done = (r: { status: string }) => ["graded", "na", "exempt", "complete"].includes(r.status);

  // the plans: each class's units placed in the year, with their content and comments
  const plans = new Map<string, { id: string; title: string; from: string; to: string }[]>();
  for (const c of classes) plans.set(c.class_id, (await taskPlanOf(tx, c.class_id)).units);
  const unitIds = [...new Set([...plans.values()].flat().map((u) => u.id))];
  const unitRows = new Map(
    (unitIds.length
      ? await tx
          .selectFrom("k12_unit")
          .select(["id", "answers"])
          .where("id", "in", unitIds)
          .execute()
      : []
    ).map((u) => [u.id, (u.answers ?? {}) as Record<string, unknown>]),
  );
  const comments = (
    unitIds.length
      ? await sql<{ unit_id: string; first: string }>`
          select unit_id, to_char(min((at at time zone 'Asia/Ho_Chi_Minh')::date), 'YYYY-MM-DD') as first
            from k12_unit_comment where unit_id = any(${unitIds}::uuid[]) group by unit_id`.execute(
          tx,
        )
      : { rows: [] }
  ).rows;
  const firstComment = new Map(comments.map((c) => [c.unit_id, c.first]));

  const out: QaPeriodMetric[] = [];
  // §5.2 planWeeks
  out.push(
    metric(
      "planWeeks",
      "quarter",
      classes.map((c) => {
        const ws = weeksOf.get(c.class_id) ?? [];
        const units = plans.get(c.class_id) ?? [];
        const covered = ws.filter((w) =>
          units.some((u) => u.from <= addDays(w, 6) && u.to >= w),
        ).length;
        const v = ws.length ? covered / ws.length : null;
        return item(c, v, ws.length ? pct(covered, ws.length) : "", levelOf(v, th.planWeeks));
      }),
    ),
  );
  // §5.2 summative, formative ratio
  out.push(
    metric(
      "summative",
      "quarter",
      classes.map((c) => {
        const n = (tasksOf.get(c.class_id) ?? []).filter((t) => t.kind === "summative").length;
        return item(c, n, String(n), n >= th.summativeMin ? "green" : "red");
      }),
    ),
  );
  out.push(
    metric(
      "formativeRatio",
      "quarter",
      classes.map((c) => {
        const ts = tasksOf.get(c.class_id) ?? [];
        const s = ts.filter((t) => t.kind === "summative").length;
        const f = ts.filter((t) => t.kind === "formative").length;
        const v = s ? f / s : null;
        return item(c, v, `${f} : ${s}`, levelOf(v, th.formativeRatio));
      }),
    ),
  );
  // §5.2 weeklyLoad, per grade: the most summative tasks one learner has due in a week
  const byGrade = new Map<string, { name: string; load: Map<string, number> }>();
  for (const c of classes) {
    const g = c.grade_id ?? "-";
    const e = byGrade.get(g) ?? { name: c.grade ?? "—", load: new Map<string, number>() };
    byGrade.set(g, e);
    for (const t of (tasksOf.get(c.class_id) ?? []).filter((x) => x.kind === "summative"))
      for (const l of rosterOf.get(c.class_id) ?? []) {
        const k = `${l}:${mondayOf(t.due)}`;
        e.load.set(k, (e.load.get(k) ?? 0) + 1);
      }
  }
  out.push(
    metric(
      "weeklyLoad",
      "quarter",
      [...byGrade.entries()].map(([id, e]) => {
        let max = 0;
        let week = "";
        let learners = 0;
        for (const [k, n] of e.load)
          if (n > max) {
            max = n;
            week = k.split(":")[1]!;
          }
        for (const [k, n] of e.load) if (n === max && k.endsWith(week)) learners++;
        return {
          id,
          name: e.name,
          subject: null,
          teachers: [],
          value: e.load.size ? max : null,
          detail: e.load.size ? `${max} · ${week} · ${learners}` : "",
          level: e.load.size ? levelAtMost(max, th.weeklyLoad) : null,
        };
      }),
    ),
  );
  // §5.2 unitReview: units starting in the term, commented on before they start
  out.push(
    metric(
      "unitReview",
      "quarter",
      classes.map((c) => {
        const us = (plans.get(c.class_id) ?? []).filter(
          (u) => u.from >= term.from && u.from <= term.to,
        );
        const ok = us.filter((u) => {
          const f = firstComment.get(u.id);
          return !!f && f < u.from;
        }).length;
        const v = us.length ? ok / us.length : null;
        return item(c, v, us.length ? pct(ok, us.length) : "", levelOf(v, th.unitReview));
      }),
    ),
  );
  // §5.2 gradedOnTime: summative results graded within N days of the due date (due long enough ago)
  out.push(
    metric(
      "gradedOnTime",
      "quarter",
      classes.map((c) => {
        const learners = rosterOf.get(c.class_id) ?? [];
        let expected = 0;
        let onTime = 0;
        for (const t of (tasksOf.get(c.class_id) ?? []).filter(
          (x) => x.kind === "summative" && addDays(x.due, th.gradingDays) < today,
        )) {
          expected += learners.length;
          const limit = addDays(t.due, th.gradingDays);
          onTime += (resultsOf.get(t.id) ?? []).filter(
            (r) => learners.includes(r.learner_id) && done(r) && !!r.at && r.at <= limit,
          ).length;
        }
        const v = expected ? onTime / expected : null;
        return item(c, v, expected ? pct(onTime, expected) : "", levelOf(v, th.gradedOnTime));
      }),
    ),
  );
  if (!semester) return out;

  // §5.3 mypCriteria: each criterion of the subject assessed by a summative task of the term
  if (preset === "ib_myp") {
    const crit = (
      await sql<{ id: string; subject_id: string; code: string }>`
        select id, subject_id, upper(code) as code from k12_criterion
         where active and subject_id = any(${[...new Set(classes.map((c) => c.subject_id))]}::uuid[])`.execute(
        tx,
      )
    ).rows;
    out.push(
      metric(
        "mypCriteria",
        "semester",
        classes.map((c) => {
          const cs = crit.filter((x) => x.subject_id === c.subject_id);
          const sums = (tasksOf.get(c.class_id) ?? []).filter((t) => t.kind === "summative");
          const assessed = cs.filter((x) =>
            sums.some(
              (t) =>
                (t.criteria ?? []).includes(x.id) ||
                (resultsOf.get(t.id) ?? []).some((r) =>
                  ((r.levels as { code: string }[]) ?? []).some(
                    (l) => l.code?.toUpperCase() === x.code,
                  ),
                ),
            ),
          );
          const missing = cs.filter((x) => !assessed.includes(x)).map((x) => x.code);
          return item(
            c,
            cs.length ? assessed.length / cs.length : null,
            cs.length
              ? `${pct(assessed.length, cs.length)}${missing.length ? ` · ${missing.join(", ")}` : ""}`
              : "",
            cs.length ? (missing.length ? "red" : "green") : null,
          );
        }),
      ),
    );
  }
  // §5.3 gradebookComplete: summative tasks already due, graded for the whole class
  out.push(
    metric(
      "gradebookComplete",
      "semester",
      classes.map((c) => {
        const learners = rosterOf.get(c.class_id) ?? [];
        const due = (tasksOf.get(c.class_id) ?? []).filter(
          (t) => t.kind === "summative" && t.due < today,
        );
        const full = due.filter((t) => {
          const got = new Set((resultsOf.get(t.id) ?? []).filter(done).map((r) => r.learner_id));
          return learners.every((l) => got.has(l));
        }).length;
        const v = due.length && learners.length ? full / due.length : null;
        return item(
          c,
          v,
          due.length ? pct(full, due.length) : "",
          levelOf(v, th.gradebookComplete),
        );
      }),
    ),
  );
  // §5.3 reflection: units ended in the term with a reflection written
  out.push(
    metric(
      "reflection",
      "semester",
      classes.map((c) => {
        const ended = (plans.get(c.class_id) ?? []).filter(
          (u) => u.to >= term.from && u.to <= term.to && u.to < today,
        );
        const ok = ended.filter((u) => {
          const a = unitRows.get(u.id) ?? {};
          return REFLECTION_KEYS.some((k) => filled(a[k]));
        }).length;
        const v = ended.length ? ok / ended.length : null;
        return item(c, v, ended.length ? pct(ok, ended.length) : "", levelOf(v, th.reflection));
      }),
    ),
  );
  // §5.3 parallel: per subject × grade, the classes' summative counts
  const groups = new Map<string, (typeof classes)[number][]>();
  for (const c of classes)
    if (c.grade_id) {
      const k = `${c.subject_id}:${c.grade_id}`;
      groups.set(k, [...(groups.get(k) ?? []), c]);
    }
  out.push(
    metric(
      "parallel",
      "semester",
      [...groups.entries()]
        .filter(([, cs]) => cs.length > 1)
        .map(([id, cs]) => {
          const counts = cs.map(
            (c) => (tasksOf.get(c.class_id) ?? []).filter((t) => t.kind === "summative").length,
          );
          const diff = Math.max(...counts) - Math.min(...counts);
          return {
            id,
            name: `${cs[0]!.subject} · ${cs[0]!.grade ?? ""}`,
            subject: cs[0]!.subject,
            teachers: [],
            value: diff,
            detail: cs.map((c, i) => `${c.name}: ${counts[i]}`).join(" · "),
            level: levelAtMost(diff, th.parallel),
          };
        }),
    ),
  );
  return out;
}

/*
 * QA-1b, the school year (§5.4): frames set, plans approved, MYP criteria assessed twice, GDPT
 * standards met, ATL categories, MYP key concepts spread, attendance taken, next year's plans.
 */
async function measureYear(
  tx: TenantTx,
  y: { id: string; label: string; from: string; to: string },
  prog: { id: string; preset: string },
  th: QaPeriodThresholds,
  today: string,
): Promise<QaPeriodMetric[]> {
  const excluded = new Set(QA_EXCLUDED_SUBJECTS.map((x) => x.toLowerCase()));
  const classes = (
    await sql<
      ClassRow & {
        grade_id: string | null;
        grade: string | null;
        grade_no: number | null;
        subject_id: string;
      }
    >`
      select k.class_id, c.name, c.teacher_id, c.duration_min, y.programme_id,
             g.name as programme, s.name as subject, s.id as subject_id,
             to_char(y.starts_on, 'YYYY-MM-DD') as starts_on, k.grade_id, gr.label as grade, gr.number as grade_no
        from k12_class k
        join class c on c.id = k.class_id
        join k12_year y on y.id = k.year_id
        join k12_programme g on g.id = y.programme_id
        join k12_subject s on s.id = k.subject_id
        left join k12_grade gr on gr.id = k.grade_id
       where k.year_id = ${y.id}
       order by c.name`.execute(tx)
  ).rows.filter((c) => !excluded.has(c.subject.toLowerCase()));
  const ids = classes.map((c) => c.class_id);
  const none = ["-"];
  const teachersOf = await teacherNames(tx, classes);
  const out: QaPeriodMetric[] = [];
  const metric = (key: QaPeriodMetricKey, items: QaPeriodItem[]): QaPeriodMetric => {
    const counts = { green: 0, amber: 0, red: 0, none: 0 };
    for (const i of items) counts[i.level ?? "none"]++;
    const rank = { red: 0, amber: 1, green: 2 } as const;
    items.sort(
      (a, b) =>
        (a.level ? rank[a.level] : 3) - (b.level ? rank[b.level] : 3) ||
        a.name.localeCompare(b.name),
    );
    return { key, scope: "year", counts, items };
  };
  const group = (
    id: string,
    name: string,
    subject: string | null,
    value: number | null,
    detail: string,
    level: QaLevel | null,
  ): QaPeriodItem => ({
    id,
    name,
    subject,
    teachers: [],
    value,
    detail,
    level,
  });
  // subject × grade pairs taught this year
  const pairs = new Map<
    string,
    {
      subject_id: string;
      grade_id: string | null;
      name: string;
      subject: string;
      grade_no: number | null;
      classes: string[];
    }
  >();
  for (const c of classes) {
    const k = `${c.subject_id}:${c.grade_id ?? ""}`;
    const p = pairs.get(k) ?? {
      subject_id: c.subject_id,
      grade_id: c.grade_id,
      name: `${c.subject}${c.grade ? ` · ${c.grade}` : ""}`,
      subject: c.subject,
      grade_no: c.grade_no,
      classes: [],
    };
    p.classes.push(c.class_id);
    pairs.set(k, p);
  }
  // the courses the classes follow, and their units
  const follows = (
    await sql<{ class_id: string; course_ref: string }>`
      select class_id, course_ref from k12_class_course where class_id = any(${ids.length ? ids : none}::text[])`.execute(
      tx,
    )
  ).rows;
  const courseOf = new Map(follows.map((f) => [f.class_id, f.course_ref]));
  const refs = [...new Set(follows.map((f) => f.course_ref))];
  const units = refs.length
    ? await tx
        .selectFrom("k12_unit")
        .select(["id", "course_ref", "answers"])
        .where("course_ref", "in", refs)
        .where("archived_at", "is", null)
        .execute()
    : [];
  const unitsOfCourse = new Map<string, { id: string; answers: Record<string, unknown> }[]>();
  for (const u of units)
    unitsOfCourse.set(u.course_ref, [
      ...(unitsOfCourse.get(u.course_ref) ?? []),
      { id: u.id, answers: (u.answers ?? {}) as Record<string, unknown> },
    ]);
  const unitsOfClasses = (cs: string[]) => {
    const seen = new Map<string, Record<string, unknown>>();
    for (const c of cs)
      for (const u of unitsOfCourse.get(courseOf.get(c) ?? "") ?? []) seen.set(u.id, u.answers);
    return [...seen.values()];
  };
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);

  // frames set and plans approved, per subject × grade
  const frames = await tx
    .selectFrom("k12_frame")
    .select(["subject_id", "grade_id"])
    .where("year_id", "=", y.id)
    .execute();
  const plans = await tx
    .selectFrom("k12_plan")
    .select(["year_id", "subject_id", "grade_id", "state"])
    .where("state", "!=", "archived")
    .execute();
  const pairList = [...pairs.entries()];
  out.push(
    metric(
      "frames",
      pairList.map(([k, p]) => {
        const has = frames.some(
          (f) =>
            f.subject_id === p.subject_id && (f.grade_id === p.grade_id || f.grade_id === null),
        );
        return group(
          k,
          p.name,
          p.subject,
          has ? 1 : 0,
          has ? "✓" : "—",
          has ? "green" : today < addDays(y.from, 14) ? "amber" : "red",
        );
      }),
    ),
  );
  out.push(
    metric(
      "plansApproved",
      pairList.map(([k, p]) => {
        const mine = plans.filter(
          (x) => x.year_id === y.id && x.subject_id === p.subject_id && x.grade_id === p.grade_id,
        );
        const state = mine.some((x) => x.state === "approved")
          ? "approved"
          : mine.some((x) => x.state === "submitted")
            ? "submitted"
            : mine.length
              ? "draft"
              : "none";
        return group(
          k,
          p.name,
          p.subject,
          state === "approved" ? 1 : 0,
          state,
          state === "approved" ? "green" : state === "submitted" ? "amber" : "red",
        );
      }),
    ),
  );
  // MYP: each criterion assessed by a summative task at least N times in the year
  if (prog.preset === "ib_myp") {
    const tasks = (
      await sql<{ id: string; class_id: string; criteria: string[] }>`
        select id, class_id, criteria from k12_task
         where class_id = any(${ids.length ? ids : none}::text[]) and kind = 'summative' and due_at is not null
           and (due_at at time zone 'Asia/Ho_Chi_Minh')::date between ${y.from}::date and ${y.to}::date`.execute(
        tx,
      )
    ).rows;
    const tIds = tasks.map((t) => t.id);
    const lv = (
      tIds.length
        ? await sql<{ task_id: string; code: string }>`
            select distinct r.task_id, upper(l->>'code') as code
              from k12_result r, jsonb_array_elements(case when jsonb_typeof(r.levels) = 'array' then r.levels else '[]'::jsonb end) l
             where r.task_id = any(${tIds}::uuid[])`.execute(tx)
        : { rows: [] }
    ).rows;
    const codesOf = new Map<string, Set<string>>();
    for (const r of lv) codesOf.set(r.task_id, (codesOf.get(r.task_id) ?? new Set()).add(r.code));
    const crit = (
      await sql<{ id: string; subject_id: string; code: string }>`
        select id, subject_id, upper(code) as code from k12_criterion
         where active and subject_id = any(${[...new Set(classes.map((c) => c.subject_id)), "00000000-0000-0000-0000-000000000000"]}::uuid[])`.execute(
        tx,
      )
    ).rows;
    out.push(
      metric(
        "mypCriteriaYear",
        classes.map((c) => {
          const cs = crit.filter((x) => x.subject_id === c.subject_id);
          const ts = tasks.filter((t) => t.class_id === c.class_id);
          const n = cs.map(
            (x) =>
              ts.filter((t) => (t.criteria ?? []).includes(x.id) || codesOf.get(t.id)?.has(x.code))
                .length,
          );
          const met = n.filter((k) => k >= th.criterionPerYear).length;
          return {
            id: c.class_id,
            name: c.name,
            subject: c.subject,
            teachers: teachersOf.get(c.class_id) ?? [],
            value: cs.length ? met / cs.length : null,
            detail: cs.map((x, i) => `${x.code}: ${n[i]}`).join(" · "),
            level: cs.length ? (met === cs.length ? "green" : "red") : null,
          };
        }),
      ),
    );
  }
  // GDPT: the grade's standards met by the lessons and units of the plans followed
  if (prog.preset.startsWith("gdpt_")) {
    const standards = await tx
      .selectFrom("k12_standard")
      .select(["id", "subject_id", "grade"])
      .where("active", "=", true)
      .where("subject_id", "in", [
        ...new Set(classes.map((c) => c.subject_id)),
        "00000000-0000-0000-0000-000000000000",
      ])
      .execute();
    const linked = refs.length
      ? await tx
          .selectFrom("k12_content_standard")
          .select(["course_ref", "standard_id"])
          .where("course_ref", "in", refs)
          .execute()
      : [];
    out.push(
      metric(
        "standardsCoverage",
        pairList.map(([k, p]) => {
          const mine = standards.filter(
            (x) => x.subject_id === p.subject_id && x.grade === p.grade_no,
          );
          const courses = new Set(p.classes.map((c) => courseOf.get(c)).filter(Boolean));
          const met = new Set(
            linked.filter((l) => courses.has(l.course_ref)).map((l) => l.standard_id),
          );
          for (const a of unitsOfClasses(p.classes))
            for (const v of Object.values(a)) for (const x of list(v)) met.add(x);
          const n = mine.filter((x) => met.has(x.id)).length;
          const v = mine.length ? n / mine.length : null;
          return group(
            k,
            p.name,
            p.subject,
            v,
            mine.length ? `${n}/${mine.length}` : "",
            levelOf(v, th.standardsCoverage),
          );
        }),
      ),
    );
  }
  // IB: the five ATL categories in each grade's units
  if (prog.preset.startsWith("ib_")) {
    const grades = new Map<string, { name: string; classes: string[] }>();
    for (const c of classes)
      if (c.grade_id) {
        const g = grades.get(c.grade_id) ?? { name: c.grade ?? "", classes: [] };
        g.classes.push(c.class_id);
        grades.set(c.grade_id, g);
      }
    out.push(
      metric(
        "atlCategories",
        [...grades.entries()].map(([id, g]) => {
          const us = unitsOfClasses(g.classes);
          const cats = new Set(us.flatMap((a) => list(a.atl_skills)));
          const missing = ATL_SKILLS.filter((x) => !cats.has(x));
          const n = ATL_SKILLS.length - missing.length;
          return group(
            id,
            g.name,
            null,
            us.length ? n : null,
            us.length ? `${n}/5${missing.length ? ` · ${missing.join(", ")}` : ""}` : "",
            us.length
              ? n >= th.atlCategories.green
                ? "green"
                : n >= th.atlCategories.amber
                  ? "amber"
                  : "red"
              : null,
          );
        }),
      ),
    );
  }
  // MYP: no key concept dominating a subject's units
  if (prog.preset === "ib_myp") {
    const subjects = new Map<string, { name: string; classes: string[] }>();
    for (const c of classes) {
      const e = subjects.get(c.subject_id) ?? { name: c.subject, classes: [] };
      e.classes.push(c.class_id);
      subjects.set(c.subject_id, e);
    }
    out.push(
      metric(
        "keyConcepts",
        [...subjects.entries()].map(([id, e]) => {
          const us = unitsOfClasses(e.classes)
            .map((a) => list(a.key_concepts))
            .filter((x) => x.length);
          const count = new Map<string, number>();
          for (const u of us) for (const k of new Set(u)) count.set(k, (count.get(k) ?? 0) + 1);
          const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
          const v = us.length && top ? top[1] / us.length : null;
          return group(
            id,
            e.name,
            e.name,
            v,
            top ? `${top[0]} · ${top[1]}/${us.length}` : "",
            levelAtMost(v, th.keyConceptShare),
          );
        }),
      ),
    );
  }
  // attendance taken: the year's ended lessons marked for the whole class
  const att = (
    await sql<{ class_id: string; ended: number; marked: number }>`
      select s.class_id, count(*)::int as ended,
             count(*) filter (where (select count(*) from attendance a where a.session_id = s.id)
                                    >= (select count(*) from roster r where r.class_id = s.class_id))::int as marked
        from session s
       where s.class_id = any(${ids.length ? ids : none}::text[]) and s.kind = 'regular' and s.state = 'scheduled'
         and s.at < now()
         and (s.at at time zone 'Asia/Ho_Chi_Minh')::date between ${y.from}::date and ${y.to}::date
       group by s.class_id`.execute(tx)
  ).rows;
  const attOf = new Map(att.map((a) => [a.class_id, a]));
  out.push(
    metric(
      "attendanceTaken",
      classes.map((c) => {
        const a = attOf.get(c.class_id);
        const v = a?.ended ? a.marked / a.ended : null;
        return {
          id: c.class_id,
          name: c.name,
          subject: c.subject,
          teachers: teachersOf.get(c.class_id) ?? [],
          value: v,
          detail: a?.ended ? `${a.marked}/${a.ended}` : "",
          level: levelOf(v, th.attendanceTaken),
        };
      }),
    ),
  );
  // next year's plans, per subject × grade
  const next = (
    await sql<{ id: string; label: string }>`
      select id, label from k12_year where programme_id = ${prog.id} and starts_on > ${y.from}::date
       order by starts_on limit 1`.execute(tx)
  ).rows[0];
  out.push(
    metric(
      "nextYearPlans",
      pairList.map(([k, p]) => {
        const has =
          !!next &&
          plans.some(
            (x) =>
              x.year_id === next.id && x.subject_id === p.subject_id && x.grade_id === p.grade_id,
          );
        return group(
          k,
          p.name,
          p.subject,
          has ? 1 : 0,
          next ? (has ? next.label : "—") : "no next year",
          has ? "green" : "red",
        );
      }),
    ),
  );
  return out;
}
