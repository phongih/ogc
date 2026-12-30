/*
 * IB-2 (owner 30/12): progress in the IB core, after ManageBac's "Reviewing Community Engagement
 * (MYP) progress" (help centre): MYP Community Engagement and DP CAS share one model.
 *
 *  - The student proposes experiences (planned hours, targeted learning outcomes, CAS strands)
 *    and writes reflections and evidence; the advisor (IB Manager: CE / CAS advisor), the
 *    programme's coordinator, the academic manager and the school's administrators approve, ask
 *    for a revision, mark complete, hold meetings, comment, tick the learning outcomes reached,
 *    set the progress indicator, mark "completed the programme" (the worksheet locks) and write a
 *    term evaluation. Bulk: approve every proposed experience of the students shown.
 *  - The family reads everything but the school's private notes; it writes nothing.
 *  - A student's year is their current enrolment in the MYP (CE) or the DP (CAS).
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  CAS_STRANDS,
  CORE_OUTCOMES,
  CORE_PRESET,
  type CoreEntry,
  type CoreKind,
  type CoreRoster,
  type CoreWorksheet,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";
import { whoAmI } from "./contactBook.js";
import { profileSide } from "./studentProfile.js";

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODES = CORE_OUTCOMES.map((o) => o.code);
const KIND = z.enum(["ce", "cas"]);
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const ymd = (d: unknown): string | null => {
  if (d === null || d === undefined) return null;
  if (typeof d === "string") return d.slice(0, 10);
  const x = d as Date;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

type Year = { year_id: string; label: string; programme_id: string; grade: string | null };
async function yearOf(tx: TenantTx, learnerId: string, kind: CoreKind): Promise<Year | null> {
  return (
    (
      await sql<Year>`
        select y.id as year_id, y.label, y.programme_id, gr.label as grade
          from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
          join k12_programme g on g.id = y.programme_id
          left join k12_grade gr on gr.id = e.grade_id
         where e.learner_id = ${learnerId} and g.preset = ${CORE_PRESET[kind]} limit 1`.execute(tx)
    ).rows[0] ?? null
  );
}

type Access = {
  viewer: "school" | "guardian" | "learner";
  canReview: boolean;
  canWrite: boolean;
  year: Year;
  completed: boolean;
};
export async function accessFor(
  tx: TenantTx,
  c: Caller,
  learnerId: string,
  kind: CoreKind,
): Promise<Access | null> {
  const year = await yearOf(tx, learnerId, kind);
  if (!year) return null;
  const me = c.ctx.role === "teacher" || c.ctx.role === "staff" ? await whoAmI(tx, c) : null;
  const advises = me?.teacherId
    ? !!(await tx
        .selectFrom("k12_advisor")
        .select("learner_id")
        .where("year_id", "=", year.year_id)
        .where("learner_id", "=", learnerId)
        .where("teacher_id", "=", me.teacherId)
        .where("role", "in", [kind, "homeroom"])
        .executeTakeFirst())
    : false;
  const side = await profileSide(tx, c, learnerId);
  if (!side && !advises) return null;
  const p = await tx
    .selectFrom("k12_core_progress")
    .select("completed")
    .where("kind", "=", kind)
    .where("year_id", "=", year.year_id)
    .where("learner_id", "=", learnerId)
    .executeTakeFirst();
  const completed = !!p?.completed;
  if (!side || side.side === "school") {
    const sc = await academicScope(tx, c);
    const coordinates = sc.all || sc.manager || sc.programmes.has(year.programme_id);
    const reviewAdvisor = me?.teacherId
      ? !!(await tx
          .selectFrom("k12_advisor")
          .select("learner_id")
          .where("year_id", "=", year.year_id)
          .where("learner_id", "=", learnerId)
          .where("teacher_id", "=", me.teacherId)
          .where("role", "=", kind)
          .executeTakeFirst())
      : false;
    const canReview = coordinates || reviewAdvisor;
    return { viewer: "school", canReview, canWrite: canReview, year, completed };
  }
  if (c.ctx.role === "learner")
    return { viewer: "learner", canReview: false, canWrite: !completed, year, completed };
  return { viewer: "guardian", canReview: false, canWrite: false, year, completed };
}

async function authorOf(tx: TenantTx, c: Caller, learnerId: string) {
  if (c.ctx.role === "learner") {
    const l = await tx
      .selectFrom("learner")
      .select("display_name")
      .where("id", "=", learnerId)
      .executeTakeFirst();
    return { name: l?.display_name ?? "—", role: "learner" as const };
  }
  const me = await whoAmI(tx, c);
  return {
    name: me?.name ?? "—",
    role: c.ctx.role === "staff" ? ("staff" as const) : ("teacher" as const),
  };
}

async function worksheet(
  tx: TenantTx,
  c: Caller,
  learnerId: string,
  kind: CoreKind,
  a: Access,
): Promise<CoreWorksheet> {
  const l = await tx
    .selectFrom("learner")
    .select(["id", "display_name"])
    .where("id", "=", learnerId)
    .executeTakeFirstOrThrow();
  const exps = await tx
    .selectFrom("k12_core_experience")
    .selectAll()
    .where("kind", "=", kind)
    .where("year_id", "=", a.year.year_id)
    .where("learner_id", "=", learnerId)
    .where("hidden_at", "is", null)
    .orderBy("created_at", "desc")
    .execute();
  const entries = exps.length
    ? await tx
        .selectFrom("k12_core_entry as n")
        .leftJoin("k12_portfolio_post as pp", (j) =>
          j.onRef("pp.id", "=", "n.portfolio_post_id").on("pp.hidden_at", "is", null),
        )
        .selectAll("n")
        .select("pp.title as post_title")
        .where(
          "n.experience_id",
          "in",
          exps.map((e) => e.id),
        )
        .where("n.hidden_at", "is", null)
        .orderBy("n.created_at")
        .execute()
    : [];
  const p = await tx
    .selectFrom("k12_core_progress")
    .selectAll()
    .where("kind", "=", kind)
    .where("year_id", "=", a.year.year_id)
    .where("learner_id", "=", learnerId)
    .executeTakeFirst();
  const terms = (
    await sql<{
      id: string;
      label: string;
      descriptor: string | null;
      comment: string | null;
      by: string | null;
    }>`
      select t.id, t.label, e.descriptor, e.comment, e.updated_name as by
        from k12_term t
        left join k12_core_term_eval e on e.term_id = t.id and e.kind = ${kind} and e.learner_id = ${learnerId}
       where t.year_id = ${a.year.year_id}
         and not exists (select 1 from k12_term o where o.year_id = t.year_id and o.id <> t.id
                          and o.starts_on <= t.starts_on and o.ends_on >= t.ends_on
                          and (o.starts_on, o.ends_on) <> (t.starts_on, t.ends_on))
       order by t.starts_on`.execute(tx)
  ).rows;
  const advisor = (
    await sql<{ name: string }>`
      select t.name from k12_advisor x join teacher t on t.id = x.teacher_id
       where x.year_id = ${a.year.year_id} and x.learner_id = ${learnerId} and x.role = ${kind}`.execute(
      tx,
    )
  ).rows[0]?.name;
  const pid = c.ctx.principalId;
  return {
    kind,
    learner: { id: l.id, name: l.display_name },
    yearId: a.year.year_id,
    year: a.year.label,
    viewer: a.viewer,
    canReview: a.canReview,
    canWrite: a.canWrite,
    advisor: advisor ?? null,
    experiences: exps.map((e) => ({
      id: e.id,
      title: e.title,
      description: e.description,
      plannedHours: num(e.planned_hours),
      hours: num(e.hours),
      startsOn: ymd(e.starts_on),
      endsOn: ymd(e.ends_on),
      outcomes: e.outcomes,
      strands: e.strands,
      state: e.state,
      reviewNote: e.review_note,
      reviewedBy: e.reviewed_name,
      reviewedAt: e.reviewed_at ? new Date(e.reviewed_at).toISOString() : null,
      byLearner: e.author_role === "learner",
      canEdit:
        a.canReview ||
        (a.viewer === "learner" && a.canWrite && e.author_pid === pid && e.state !== "complete"),
      entries: entries
        .filter((x) => x.experience_id === e.id && (a.viewer === "school" || x.kind !== "note"))
        .map((x): CoreEntry => ({
          id: x.id,
          kind: x.kind,
          body: x.body,
          url: x.url,
          author: x.author_name,
          authorRole: x.author_role,
          at: new Date(x.created_at).toISOString(),
          mine: x.author_pid === pid,
          portfolioPost:
            x.portfolio_post_id && x.post_title
              ? { id: x.portfolio_post_id, title: x.post_title }
              : null,
        })),
    })),
    progress: {
      outcomes: p?.outcomes ?? [],
      indicator: p?.indicator ?? null,
      completed: !!p?.completed,
    },
    terms: terms.map((t) => ({
      id: t.id,
      label: t.label,
      descriptor: (t.descriptor as CoreWorksheet["terms"][number]["descriptor"]) ?? null,
      comment: a.viewer === "school" || t.comment ? t.comment : null,
      by: t.by,
    })),
  };
}

export function registerIbCore(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const audit = (action: string, resource: Record<string, unknown>, after?: unknown) => ({
    action: `ib-core:${action}`,
    resource,
    outcome: "allowed" as const,
    ...(after !== undefined ? { after } : {}),
  });
  const denied = (reason: string, status = 403) => ({
    status,
    body: { ok: false, reason },
    audit: { action: "ib-core:write", resource: {}, outcome: "denied" as const, reason },
  });

  // ── the coordinator's roster ────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/ib-core/:kind/roster", async (caller, req, reply) => {
    const k = KIND.safeParse((req.params as { kind: string }).kind);
    if (!k.success || !["staff", "teacher"].includes(caller.ctx.role) || !(await isK12(caller)))
      return reply.code(404).send({ error: "not_found" });
    const kind = k.data;
    return caller.tenant(async (tx): Promise<CoreRoster> => {
      const y = (
        await sql<{ id: string; label: string; programme_id: string }>`
          select y.id, y.label, y.programme_id from k12_year y join k12_programme g on g.id = y.programme_id
           where y.is_current and g.preset = ${CORE_PRESET[kind]} order by g.sort limit 1`.execute(
          tx,
        )
      ).rows[0];
      if (!y)
        return { kind, yearId: null, year: null, programmeId: null, canReview: false, rows: [] };
      const sc = await academicScope(tx, caller);
      const all =
        caller.ctx.role === "staff" ||
        sc.all ||
        sc.manager ||
        sc.qa ||
        sc.programmes.has(y.programme_id);
      const me = await whoAmI(tx, caller);
      // an advisor sees their advisees; the coordinator and the school everyone
      const rows = (
        await sql<{
          learner_id: string;
          name: string;
          grade: string | null;
          advisor: string | null;
          indicator: CoreRoster["rows"][number]["indicator"];
          completed: boolean | null;
          outcomes: string[] | null;
          experiences: number;
          to_review: number;
          planned: string | null;
          hours: string | null;
          reflections: number;
          evidence: number;
          meetings: number;
          strands: string[] | null;
          last: Date | null;
        }>`
          select e.learner_id, l.display_name as name, gr.label as grade,
                 (select t.name from k12_advisor a join teacher t on t.id = a.teacher_id
                   where a.year_id = e.year_id and a.learner_id = e.learner_id and a.role = ${kind}) as advisor,
                 p.indicator, p.completed, p.outcomes,
                 (select count(*) from k12_core_experience x where x.kind = ${kind} and x.year_id = e.year_id
                   and x.learner_id = e.learner_id and x.hidden_at is null)::int as experiences,
                 (select count(*) from k12_core_experience x where x.kind = ${kind} and x.year_id = e.year_id
                   and x.learner_id = e.learner_id and x.hidden_at is null and x.state = 'proposed')::int as to_review,
                 (select sum(x.planned_hours) from k12_core_experience x where x.kind = ${kind} and x.year_id = e.year_id
                   and x.learner_id = e.learner_id and x.hidden_at is null)::text as planned,
                 (select sum(x.hours) from k12_core_experience x where x.kind = ${kind} and x.year_id = e.year_id
                   and x.learner_id = e.learner_id and x.hidden_at is null)::text as hours,
                 (select count(*) from k12_core_entry n join k12_core_experience x on x.id = n.experience_id
                   where x.kind = ${kind} and x.year_id = e.year_id and x.learner_id = e.learner_id
                     and n.hidden_at is null and n.kind = 'reflection')::int as reflections,
                 (select count(*) from k12_core_entry n join k12_core_experience x on x.id = n.experience_id
                   where x.kind = ${kind} and x.year_id = e.year_id and x.learner_id = e.learner_id
                     and n.hidden_at is null and n.kind = 'evidence')::int as evidence,
                 (select count(*) from k12_core_entry n join k12_core_experience x on x.id = n.experience_id
                   where x.kind = ${kind} and x.year_id = e.year_id and x.learner_id = e.learner_id
                     and n.hidden_at is null and n.kind = 'meeting')::int as meetings,
                 (select array_agg(s) from k12_core_experience x, unnest(x.strands) s where x.kind = ${kind}
                   and x.year_id = e.year_id and x.learner_id = e.learner_id and x.hidden_at is null) as strands,
                 greatest(
                   (select max(x.updated_at) from k12_core_experience x where x.kind = ${kind} and x.year_id = e.year_id and x.learner_id = e.learner_id),
                   (select max(n.created_at) from k12_core_entry n join k12_core_experience x on x.id = n.experience_id
                     where x.kind = ${kind} and x.year_id = e.year_id and x.learner_id = e.learner_id)) as last
            from k12_enrolment e join learner l on l.id = e.learner_id
            left join k12_grade gr on gr.id = e.grade_id
            left join k12_student s on s.learner_id = e.learner_id
            left join k12_core_progress p on p.kind = ${kind} and p.year_id = e.year_id and p.learner_id = e.learner_id
           where e.year_id = ${y.id} and coalesce(s.status, 'active') = 'active'
             and (${all} or exists (select 1 from k12_advisor a where a.year_id = e.year_id and a.learner_id = e.learner_id
                                     and a.role in (${kind}, 'homeroom') and a.teacher_id = ${me?.teacherId ?? ""}))
           order by gr.number nulls last, l.display_name`.execute(tx)
      ).rows;
      return {
        kind,
        yearId: y.id,
        year: y.label,
        programmeId: y.programme_id,
        canReview: sc.all || sc.manager || sc.programmes.has(y.programme_id) || !!me?.teacherId,
        rows: rows.map((r) => {
          const strands: Record<string, number> = {};
          for (const s of r.strands ?? []) strands[s] = (strands[s] ?? 0) + 1;
          return {
            learnerId: r.learner_id,
            name: r.name,
            grade: r.grade,
            advisor: r.advisor,
            indicator: r.indicator ?? null,
            completed: !!r.completed,
            outcomes: (r.outcomes ?? []).length,
            experiences: r.experiences,
            toReview: r.to_review,
            plannedHours: Number(r.planned ?? 0),
            hours: Number(r.hours ?? 0),
            reflections: r.reflections,
            evidence: r.evidence,
            meetings: r.meetings,
            strands,
            lastActivity: r.last ? new Date(r.last).toISOString() : null,
          };
        }),
      };
    });
  });

  // ── one student's worksheet ─────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/ib-core/:kind/learners/:id", async (caller, req, reply) => {
    const { kind: kk, id } = req.params as { kind: string; id: string };
    const k = KIND.safeParse(kk);
    if (!k.success || !ID.test(id) || !(await isK12(caller)))
      return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx) => {
      const a = await accessFor(tx, caller, id, k.data);
      return a ? worksheet(tx, caller, id, k.data, a) : null;
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  const ExpIn = z
    .object({
      title: z.string().trim().min(1).max(200),
      description: z.string().trim().max(4000).optional(),
      plannedHours: z.number().min(0).max(999).nullable().optional(),
      hours: z.number().min(0).max(999).nullable().optional(),
      startsOn: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable()
        .optional(),
      endsOn: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable()
        .optional(),
      outcomes: z
        .array(z.enum(CODES as [string, ...string[]]))
        .max(7)
        .optional(),
      strands: z.array(z.enum(CAS_STRANDS)).max(3).optional(),
    })
    .strict();
  const fields = (b: Omit<z.infer<typeof ExpIn>, never>) => ({
    title: b.title,
    description: b.description || null,
    planned_hours: b.plannedHours ?? null,
    hours: b.hours ?? null,
    starts_on: b.startsOn ?? null,
    ends_on: b.endsOn ?? null,
    outcomes: [...new Set(b.outcomes ?? [])],
    strands: [...new Set(b.strands ?? [])],
  });

  app.secured("POST", "/v1/ib-core/:kind/learners/:id/experiences", async (caller, req, reply) => {
    const { kind: kk, id } = req.params as { kind: string; id: string };
    const k = KIND.safeParse(kk);
    const B = ExpIn.safeParse(req.body);
    if (!k.success || !ID.test(id) || !(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const kind = k.data;
    return caller.write<unknown>(
      "POST /v1/ib-core/:kind/learners/:id/experiences",
      { kind, id, ...B.data },
      async (tx) => {
        const a = await accessFor(tx, caller, id, kind);
        if (!a) return denied("not_found", 404);
        if (!a.canWrite) return denied(a.completed ? "completed" : "cannot_write");
        const au = await authorOf(tx, caller, id);
        const now = new Date(caller.now());
        const xid = randomUUID();
        // the school's own experience needs no approval
        const school = a.viewer === "school";
        await tx
          .insertInto("k12_core_experience")
          .values({
            org_id: caller.ctx.orgId,
            id: xid,
            kind,
            year_id: a.year.year_id,
            learner_id: id,
            ...fields(B.data),
            state: school ? "approved" : "proposed",
            ...(school
              ? { reviewed_by: caller.ctx.principalId, reviewed_name: au.name, reviewed_at: now }
              : {}),
            author_pid: caller.ctx.principalId,
            author_role: au.role,
            created_at: now,
            updated_at: now,
          })
          .execute();
        return {
          status: 200,
          body: { ok: true, id: xid },
          audit: audit("propose", { kind, learnerId: id, experienceId: xid }),
        };
      },
    );
  });

  const Act = z.discriminatedUnion("action", [
    ExpIn.extend({ action: z.literal("edit") }).strict(),
    z
      .object({
        action: z.enum(["approve", "complete", "reopen", "hide"]),
        note: z.string().trim().max(2000).optional(),
      })
      .strict(),
    z.object({ action: z.literal("revise"), note: z.string().trim().min(1).max(2000) }).strict(),
  ]);
  app.secured("POST", "/v1/ib-core/experiences/:id", async (caller, req, reply) => {
    const xid = String((req.params as { id: string }).id);
    const B = Act.safeParse(req.body);
    if (!UUID.test(xid) || !(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return caller.write<unknown>("POST /v1/ib-core/experiences/:id", { xid, ...b }, async (tx) => {
      const x = await tx
        .selectFrom("k12_core_experience")
        .selectAll()
        .where("id", "=", xid)
        .where("hidden_at", "is", null)
        .executeTakeFirst();
      if (!x) return denied("not_found", 404);
      const a = await accessFor(tx, caller, x.learner_id, x.kind);
      if (!a || a.year.year_id !== x.year_id) return denied("not_found", 404);
      const mineAsLearner =
        a.viewer === "learner" && a.canWrite && x.author_pid === caller.ctx.principalId;
      const now = new Date(caller.now());
      if (b.action === "edit" || b.action === "hide") {
        const learnerMay =
          mineAsLearner && (b.action === "edit" ? x.state !== "complete" : x.state === "proposed");
        if (!a.canReview && !learnerMay) return denied("not_yours");
        if (b.action === "hide")
          await tx
            .updateTable("k12_core_experience")
            .set({ hidden_at: now, updated_at: now })
            .where("id", "=", xid)
            .execute();
        else if (b.action === "edit") {
          const v = fields(b);
          // a student's change of the plan goes back to the advisor; logged hours alone do not
          const replan = !a.canReview && x.state === "needs_revision";
          await tx
            .updateTable("k12_core_experience")
            .set({ ...v, ...(replan ? { state: "proposed" } : {}), updated_at: now })
            .where("id", "=", xid)
            .execute();
        }
      } else {
        if (!a.canReview) return denied("not_reviewer");
        const au = await authorOf(tx, caller, x.learner_id);
        const state = {
          approve: "approved",
          revise: "needs_revision",
          complete: "complete",
          reopen: "approved",
        }[b.action] as "approved" | "needs_revision" | "complete";
        await tx
          .updateTable("k12_core_experience")
          .set({
            state,
            review_note: b.note || (b.action === "revise" ? b.note : x.review_note),
            reviewed_by: caller.ctx.principalId,
            reviewed_name: au.name,
            reviewed_at: now,
            updated_at: now,
          })
          .where("id", "=", xid)
          .execute();
      }
      return {
        status: 200,
        body: { ok: true },
        audit: audit(b.action, { experienceId: xid, learnerId: x.learner_id }),
      };
    });
  });

  const EntryIn = z
    .object({
      kind: z.enum(["reflection", "evidence", "meeting", "comment", "note"]),
      body: z.string().trim().min(1).max(8000),
      url: z.string().trim().url().startsWith("https://").max(1000).optional(),
    })
    .strict();
  app.secured("POST", "/v1/ib-core/experiences/:id/entries", async (caller, req, reply) => {
    const xid = String((req.params as { id: string }).id);
    const B = EntryIn.safeParse(req.body);
    if (!UUID.test(xid) || !(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return caller.write<unknown>(
      "POST /v1/ib-core/experiences/:id/entries",
      { xid, ...b },
      async (tx) => {
        const x = await tx
          .selectFrom("k12_core_experience")
          .selectAll()
          .where("id", "=", xid)
          .where("hidden_at", "is", null)
          .executeTakeFirst();
        if (!x) return denied("not_found", 404);
        const a = await accessFor(tx, caller, x.learner_id, x.kind);
        if (!a || a.year.year_id !== x.year_id) return denied("not_found", 404);
        // the student writes reflections and evidence; the school meetings, comments, private notes
        const ok =
          a.viewer === "learner"
            ? a.canWrite && (b.kind === "reflection" || b.kind === "evidence")
            : a.viewer === "school" && a.canReview && b.kind !== "reflection";
        if (!ok) return denied("cannot_write");
        const au = await authorOf(tx, caller, x.learner_id);
        const eid = randomUUID();
        await tx
          .insertInto("k12_core_entry")
          .values({
            org_id: caller.ctx.orgId,
            id: eid,
            experience_id: xid,
            kind: b.kind,
            body: b.body,
            url: b.url ?? null,
            author_pid: caller.ctx.principalId,
            author_name: au.name,
            author_role: au.role,
            created_at: new Date(caller.now()),
            hidden_at: null,
            portfolio_post_id: null,
          })
          .execute();
        await tx
          .updateTable("k12_core_experience")
          .set({ updated_at: new Date(caller.now()) })
          .where("id", "=", xid)
          .execute();
        // the entry's text is never audited
        return {
          status: 200,
          body: { ok: true, id: eid },
          audit: audit("entry", { experienceId: xid, kind: b.kind }),
        };
      },
    );
  });

  app.secured("PUT", "/v1/ib-core/:kind/learners/:id/progress", async (caller, req, reply) => {
    const { kind: kk, id } = req.params as { kind: string; id: string };
    const k = KIND.safeParse(kk);
    const B = z
      .object({
        outcomes: z.array(z.enum(CODES as [string, ...string[]])).max(7),
        indicator: z.enum(["excellent", "on_track", "concern"]).nullable(),
        completed: z.boolean(),
      })
      .strict()
      .safeParse(req.body);
    if (!k.success || !ID.test(id) || !(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const kind = k.data;
    const b = B.data;
    return caller.write<unknown>(
      "PUT /v1/ib-core/:kind/learners/:id/progress",
      { kind, id, ...b },
      async (tx) => {
        const a = await accessFor(tx, caller, id, kind);
        if (!a) return denied("not_found", 404);
        if (!a.canReview) return denied("not_reviewer");
        // "completed the programme" marks every outcome (as ManageBac does) and locks the worksheet
        const v = {
          outcomes: b.completed ? CODES : [...new Set(b.outcomes)],
          indicator: b.indicator,
          completed: b.completed,
          updated_by: caller.ctx.principalId,
          updated_at: new Date(caller.now()),
        };
        await tx
          .insertInto("k12_core_progress")
          .values({ org_id: caller.ctx.orgId, kind, year_id: a.year.year_id, learner_id: id, ...v })
          .onConflict((oc) =>
            oc.columns(["org_id", "kind", "year_id", "learner_id"]).doUpdateSet(v),
          )
          .execute();
        return {
          status: 200,
          body: { ok: true },
          audit: audit(
            "progress",
            { kind, learnerId: id },
            { indicator: b.indicator, completed: b.completed, outcomes: v.outcomes.length },
          ),
        };
      },
    );
  });

  app.secured("PUT", "/v1/ib-core/:kind/learners/:id/term", async (caller, req, reply) => {
    const { kind: kk, id } = req.params as { kind: string; id: string };
    const k = KIND.safeParse(kk);
    const B = z
      .object({
        termId: z.string().regex(UUID),
        descriptor: z.enum(["excellent", "on_track", "concern"]).nullable(),
        comment: z.string().trim().max(2000),
      })
      .strict()
      .safeParse(req.body);
    if (!k.success || !ID.test(id) || !(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const kind = k.data;
    const b = B.data;
    return caller.write<unknown>(
      "PUT /v1/ib-core/:kind/learners/:id/term",
      { kind, id, ...b },
      async (tx) => {
        const a = await accessFor(tx, caller, id, kind);
        if (!a) return denied("not_found", 404);
        if (!a.canReview) return denied("not_reviewer");
        const term = await tx
          .selectFrom("k12_term")
          .select("id")
          .where("id", "=", b.termId)
          .where("year_id", "=", a.year.year_id)
          .executeTakeFirst();
        if (!term) return denied("unknown_term", 422);
        const au = await authorOf(tx, caller, id);
        const v = {
          descriptor: b.descriptor,
          comment: b.comment || null,
          updated_by: caller.ctx.principalId,
          updated_name: au.name,
          updated_at: new Date(caller.now()),
        };
        await tx
          .insertInto("k12_core_term_eval")
          .values({ org_id: caller.ctx.orgId, kind, term_id: b.termId, learner_id: id, ...v })
          .onConflict((oc) =>
            oc.columns(["org_id", "kind", "term_id", "learner_id"]).doUpdateSet(v),
          )
          .execute();
        return {
          status: 200,
          body: { ok: true },
          audit: audit(
            "term",
            { kind, learnerId: id, termId: b.termId },
            { descriptor: b.descriptor },
          ),
        };
      },
    );
  });

  // "Mark all activities approved" for the students shown
  app.secured("POST", "/v1/ib-core/:kind/approve", async (caller, req, reply) => {
    const k = KIND.safeParse((req.params as { kind: string }).kind);
    const B = z
      .object({ learnerIds: z.array(z.string().regex(ID)).min(1).max(500) })
      .strict()
      .safeParse(req.body);
    if (!k.success || !(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const kind = k.data;
    return caller.write<unknown>(
      "POST /v1/ib-core/:kind/approve",
      { kind, ...B.data },
      async (tx) => {
        let approved = 0;
        let skipped = 0;
        const now = new Date(caller.now());
        for (const l of B.data.learnerIds) {
          const a = await accessFor(tx, caller, l, kind);
          if (!a?.canReview) {
            skipped++;
            continue;
          }
          const au = await authorOf(tx, caller, l);
          const r = await tx
            .updateTable("k12_core_experience")
            .set({
              state: "approved",
              reviewed_by: caller.ctx.principalId,
              reviewed_name: au.name,
              reviewed_at: now,
              updated_at: now,
            })
            .where("kind", "=", kind)
            .where("year_id", "=", a.year.year_id)
            .where("learner_id", "=", l)
            .where("state", "=", "proposed")
            .where("hidden_at", "is", null)
            .executeTakeFirst();
          approved += Number(r.numUpdatedRows);
        }
        return {
          status: 200,
          body: { ok: true, approved, skipped },
          audit: audit("approve-all", { kind }, { approved, skipped }),
        };
      },
    );
  });
}
