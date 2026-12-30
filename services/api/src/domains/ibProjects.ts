/*
 * IB-3 (owner 30/12): the IB projects by milestones — DP Extended Essay and TOK, MYP Personal and
 * Community Projects, the PYP Exhibition (contracts PROJECT_STEPS, in OGC's own words).
 *
 *  - Who has which: the IB Manager's roles by grade (ibRolesFor): EE / TOK in the DP, PP in the
 *    last MYP year, CP in the two before, the Exhibition in the last PYP year.
 *  - The student sets the title, question, subject (EE), group (CP / Exhibition), ticks their own
 *    milestones, writes reflections and attaches evidence (a link or one of their portfolio
 *    items). The supervisor (IB Manager role), the programme's coordinator, the academic manager
 *    and the school's administrators tick the supervisor's milestones, hold meetings, comment,
 *    keep private notes, record the grades and the status; the coordinator sets each milestone's
 *    deadline for the year. The family reads (never the private notes).
 *  - A project's row is made on its first write.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  ibRolesFor,
  PROJECT_GRADES,
  PROJECT_KINDS,
  PROJECT_PRESET,
  PROJECT_STEPS,
  type ProjectKind,
  type ProjectRoster,
  type ProjectWorksheet,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";
import { whoAmI } from "./contactBook.js";
import { profileSide } from "./studentProfile.js";

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const KIND = z.enum(PROJECT_KINDS as [ProjectKind, ...ProjectKind[]]);
const ymd = (d: unknown): string | null => {
  if (d === null || d === undefined) return null;
  if (typeof d === "string") return d.slice(0, 10);
  const x = d as Date;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

type Year = {
  year_id: string;
  label: string;
  programme_id: string;
  preset: string;
  grade: string | null;
  place: number | null;
  count: number;
};
/** the learner's current year in the project's programme, when their grade has the project */
async function yearOf(tx: TenantTx, learnerId: string, kind: ProjectKind): Promise<Year | null> {
  const y = (
    await sql<Year>`
      select y.id as year_id, y.label, y.programme_id, g.preset, gr.label as grade,
             case when gr.id is null then null else
               (select count(*) from k12_grade x where x.programme_id = g.id and x.number <= gr.number)::int end as place,
             (select count(*) from k12_grade x where x.programme_id = g.id)::int as count
        from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
        join k12_programme g on g.id = y.programme_id
        left join k12_grade gr on gr.id = e.grade_id
       where e.learner_id = ${learnerId} and g.preset = ${PROJECT_PRESET[kind]} limit 1`.execute(tx)
  ).rows[0];
  if (!y || !ibRolesFor(y.preset, y.place ?? undefined, y.count).includes(kind)) return null;
  return y;
}

type Access = {
  viewer: "school" | "guardian" | "learner";
  canReview: boolean;
  canWrite: boolean;
  year: Year;
};
async function accessFor(
  tx: TenantTx,
  c: Caller,
  learnerId: string,
  kind: ProjectKind,
): Promise<Access | null> {
  const year = await yearOf(tx, learnerId, kind);
  if (!year) return null;
  const me = c.ctx.role === "teacher" || c.ctx.role === "staff" ? await whoAmI(tx, c) : null;
  const roles = me?.teacherId
    ? (
        await tx
          .selectFrom("k12_advisor")
          .select("role")
          .where("year_id", "=", year.year_id)
          .where("learner_id", "=", learnerId)
          .where("teacher_id", "=", me.teacherId)
          .execute()
      ).map((r) => r.role as string)
    : [];
  const side = await profileSide(tx, c, learnerId);
  if (!side && !roles.length) return null;
  const p = await tx
    .selectFrom("k12_project")
    .select("status")
    .where("kind", "=", kind)
    .where("year_id", "=", year.year_id)
    .where("learner_id", "=", learnerId)
    .executeTakeFirst();
  const done = p?.status === "complete";
  if (!side || side.side === "school") {
    const sc = await academicScope(tx, c);
    const canReview =
      sc.all || sc.manager || sc.programmes.has(year.programme_id) || roles.includes(kind);
    return { viewer: "school", canReview, canWrite: canReview, year };
  }
  if (c.ctx.role === "learner")
    return { viewer: "learner", canReview: false, canWrite: !done, year };
  return { viewer: "guardian", canReview: false, canWrite: false, year };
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

/** the project's row, made on its first write */
async function projectRow(
  tx: TenantTx,
  c: Caller,
  kind: ProjectKind,
  a: Access,
  learnerId: string,
) {
  const have = await tx
    .selectFrom("k12_project")
    .selectAll()
    .where("kind", "=", kind)
    .where("year_id", "=", a.year.year_id)
    .where("learner_id", "=", learnerId)
    .executeTakeFirst();
  if (have) return have;
  const id = randomUUID();
  await tx
    .insertInto("k12_project")
    .values({
      org_id: c.ctx.orgId,
      id,
      kind,
      year_id: a.year.year_id,
      learner_id: learnerId,
      updated_by: c.ctx.principalId,
      updated_at: new Date(c.now()),
    })
    .execute();
  return tx.selectFrom("k12_project").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
}

async function worksheet(
  tx: TenantTx,
  learnerId: string,
  kind: ProjectKind,
  a: Access,
  principalId: string,
): Promise<ProjectWorksheet> {
  const l = await tx
    .selectFrom("learner")
    .select(["id", "display_name"])
    .where("id", "=", learnerId)
    .executeTakeFirstOrThrow();
  const p = await tx
    .selectFrom("k12_project")
    .selectAll()
    .where("kind", "=", kind)
    .where("year_id", "=", a.year.year_id)
    .where("learner_id", "=", learnerId)
    .executeTakeFirst();
  const steps = p
    ? await tx.selectFrom("k12_project_step").selectAll().where("project_id", "=", p.id).execute()
    : [];
  const deadlines = await tx
    .selectFrom("k12_project_deadline")
    .select(["code", "due_on"])
    .where("year_id", "=", a.year.year_id)
    .where("kind", "=", kind)
    .execute();
  const entries = p
    ? await tx
        .selectFrom("k12_project_entry as e")
        .leftJoin("k12_portfolio_post as i", "i.id", "e.portfolio_item_id")
        .selectAll("e")
        .select(["i.title as item_title", "i.hidden_at as item_hidden"])
        .where("e.project_id", "=", p.id)
        .where("e.hidden_at", "is", null)
        .orderBy("e.created_at")
        .execute()
    : [];
  const supervisor = (
    await sql<{ name: string }>`
      select t.name from k12_advisor x join teacher t on t.id = x.teacher_id
       where x.year_id = ${a.year.year_id} and x.learner_id = ${learnerId} and x.role = ${kind}`.execute(
      tx,
    )
  ).rows[0]?.name;
  const portfolio =
    a.viewer === "guardian"
      ? []
      : (
          await sql<{ id: string; title: string }>`
            select p.id, p.title from k12_portfolio_post p
              join k12_portfolio_post_learner pl on pl.post_id = p.id and pl.learner_id = ${learnerId}
             where p.hidden_at is null
               and (${a.viewer === "school"} and p.status <> 'draft'
                    or p.author_pid = ${principalId}
                    or p.status = 'published' and p.share_students)
             order by p.on_date desc limit 100`.execute(tx)
        ).rows;
  return {
    kind,
    learner: { id: l.id, name: l.display_name },
    yearId: a.year.year_id,
    year: a.year.label,
    viewer: a.viewer,
    canReview: a.canReview,
    canWrite: a.canWrite,
    supervisor: supervisor ?? null,
    title: p?.title ?? null,
    question: p?.question ?? null,
    subject: p?.subject ?? null,
    group: p?.group_name ?? null,
    status: p?.status ?? "in_progress",
    grades: p?.grades ?? {},
    steps: PROJECT_STEPS[kind].map((st) => {
      const d = steps.find((x) => x.code === st.code);
      return {
        ...st,
        dueOn: ymd(deadlines.find((x) => x.code === st.code)?.due_on),
        doneAt: d ? new Date(d.done_at).toISOString() : null,
        doneBy: d?.done_name ?? null,
      };
    }),
    entries: entries
      .filter((e) => a.viewer === "school" || e.kind !== "note")
      .map((e) => ({
        id: e.id,
        kind: e.kind,
        body: e.body,
        url: e.url,
        portfolioItem:
          e.portfolio_item_id && e.item_title && !e.item_hidden
            ? { id: e.portfolio_item_id, title: e.item_title }
            : null,
        author: e.author_name,
        authorRole: e.author_role,
        at: new Date(e.created_at).toISOString(),
      })),
    portfolio,
  };
}

export function registerIbProjects(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const denied = (reason: string, status = 403) => ({
    status,
    body: { ok: false, reason },
    audit: { action: "ib-project:write", resource: {}, outcome: "denied" as const, reason },
  });
  const ok = (action: string, resource: Record<string, unknown>, after?: unknown) => ({
    status: 200,
    body: { ok: true },
    audit: {
      action: `ib-project:${action}`,
      resource,
      outcome: "allowed" as const,
      ...(after !== undefined ? { after } : {}),
    },
  });

  // ── the coordinator's roster ────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/ib-projects/:kind/roster", async (caller, req, reply) => {
    const k = KIND.safeParse((req.params as { kind: string }).kind);
    if (!k.success || !["staff", "teacher"].includes(caller.ctx.role) || !(await isK12(caller)))
      return reply.code(404).send({ error: "not_found" });
    const kind = k.data;
    return caller.tenant(async (tx): Promise<ProjectRoster> => {
      const y = (
        await sql<{ id: string; label: string; programme_id: string; preset: string }>`
          select y.id, y.label, y.programme_id, g.preset from k12_year y join k12_programme g on g.id = y.programme_id
           where y.is_current and g.preset = ${PROJECT_PRESET[kind]} order by g.sort limit 1`.execute(
          tx,
        )
      ).rows[0];
      const empty = {
        kind,
        yearId: null,
        year: null,
        canReview: false,
        canSetDeadlines: false,
        deadlines: {},
        rows: [],
      };
      if (!y) return empty;
      const sc = await academicScope(tx, caller);
      const coordinates = sc.all || sc.manager || sc.programmes.has(y.programme_id);
      const all = caller.ctx.role === "staff" || coordinates || sc.qa;
      const me = await whoAmI(tx, caller);
      const counts = (
        await sql<{ id: string; number: number }>`
          select id, number from k12_grade where programme_id = ${y.programme_id} order by number`.execute(
          tx,
        )
      ).rows;
      const placeOf = new Map(counts.map((g, i) => [g.id, i + 1]));
      const students = (
        await sql<{ learner_id: string; name: string; grade_id: string; grade: string | null }>`
          select e.learner_id, l.display_name as name, e.grade_id, gr.label as grade
            from k12_enrolment e join learner l on l.id = e.learner_id
            left join k12_grade gr on gr.id = e.grade_id
            left join k12_student s on s.learner_id = e.learner_id
           where e.year_id = ${y.id} and coalesce(s.status, 'active') = 'active'
             and (${!!all} or exists (select 1 from k12_advisor a where a.year_id = e.year_id and a.learner_id = e.learner_id
                                       and a.role = ${kind} and a.teacher_id = ${me?.teacherId ?? ""}))
           order by gr.number nulls last, l.display_name`.execute(tx)
      ).rows.filter((s) =>
        ibRolesFor(y.preset, placeOf.get(s.grade_id), counts.length).includes(kind),
      );
      const projects = await tx
        .selectFrom("k12_project")
        .selectAll()
        .where("kind", "=", kind)
        .where("year_id", "=", y.id)
        .execute();
      const steps = projects.length
        ? await tx
            .selectFrom("k12_project_step")
            .select(["project_id", "code"])
            .where(
              "project_id",
              "in",
              projects.map((p) => p.id),
            )
            .execute()
        : [];
      const meet = projects.length
        ? (
            await sql<{ project_id: string; meetings: number; last: Date | null }>`
              select project_id, count(*) filter (where kind = 'meeting')::int as meetings, max(created_at) as last
                from k12_project_entry where project_id = any(${projects.map((p) => p.id)}::uuid[]) and hidden_at is null
               group by project_id`.execute(tx)
          ).rows
        : [];
      const sup = new Map(
        (
          await sql<{ learner_id: string; name: string }>`
            select a.learner_id, t.name from k12_advisor a join teacher t on t.id = a.teacher_id
             where a.year_id = ${y.id} and a.role = ${kind}`.execute(tx)
        ).rows.map((r) => [r.learner_id, r.name]),
      );
      const deadlines = Object.fromEntries(
        (
          await tx
            .selectFrom("k12_project_deadline")
            .select(["code", "due_on"])
            .where("year_id", "=", y.id)
            .where("kind", "=", kind)
            .execute()
        ).map((d) => [d.code, ymd(d.due_on)!]),
      );
      const today = new Date(caller.now() + 7 * 3600_000).toISOString().slice(0, 10);
      const tpl = PROJECT_STEPS[kind];
      return {
        kind,
        yearId: y.id,
        year: y.label,
        canReview: coordinates || !!me?.teacherId,
        canSetDeadlines: coordinates,
        deadlines,
        rows: students.map((s) => {
          const p = projects.find((x) => x.learner_id === s.learner_id);
          const done = new Set(steps.filter((x) => p && x.project_id === p.id).map((x) => x.code));
          const next = tpl.find((st) => !done.has(st.code));
          const m = p ? meet.find((x) => x.project_id === p.id) : undefined;
          return {
            learnerId: s.learner_id,
            name: s.name,
            grade: s.grade,
            supervisor: sup.get(s.learner_id) ?? null,
            title: p?.title ?? null,
            group: p?.group_name ?? null,
            status: p ? p.status : "not_started",
            done: done.size,
            total: tpl.length,
            next: next ? { label: next.label, dueOn: deadlines[next.code] ?? null } : null,
            overdue: tpl.filter(
              (st) => !done.has(st.code) && deadlines[st.code] && deadlines[st.code]! < today,
            ).length,
            grades: p?.grades ?? {},
            meetings: m?.meetings ?? 0,
            lastActivity: m?.last
              ? new Date(m.last).toISOString()
              : p
                ? new Date(p.updated_at).toISOString()
                : null,
          };
        }),
      };
    });
  });

  app.secured("PUT", "/v1/ib-projects/:kind/deadlines", async (caller, req, reply) => {
    const k = KIND.safeParse((req.params as { kind: string }).kind);
    const B = z
      .object({
        yearId: z.string().uuid(),
        deadlines: z.record(
          z.string().regex(/^[a-z_]{2,30}$/),
          z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .nullable(),
        ),
      })
      .strict()
      .safeParse(req.body);
    if (!k.success || !(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const kind = k.data;
    const b = B.data;
    return caller.write<unknown>(
      "PUT /v1/ib-projects/:kind/deadlines",
      { kind, ...b },
      async (tx) => {
        const y = await tx
          .selectFrom("k12_year")
          .select("programme_id")
          .where("id", "=", b.yearId)
          .executeTakeFirst();
        if (!y) return denied("not_found", 404);
        const sc = await academicScope(tx, caller);
        if (!(sc.all || sc.manager || sc.programmes.has(y.programme_id)))
          return denied("not_your_programme");
        const codes = new Set(PROJECT_STEPS[kind].map((s) => s.code));
        for (const [code, due] of Object.entries(b.deadlines)) {
          if (!codes.has(code)) continue;
          if (due === null)
            await tx
              .deleteFrom("k12_project_deadline")
              .where("year_id", "=", b.yearId)
              .where("kind", "=", kind)
              .where("code", "=", code)
              .execute();
          else {
            const v = {
              due_on: due,
              set_by: caller.ctx.principalId,
              set_at: new Date(caller.now()),
            };
            await tx
              .insertInto("k12_project_deadline")
              .values({ org_id: caller.ctx.orgId, year_id: b.yearId, kind, code, ...v })
              .onConflict((oc) => oc.columns(["org_id", "year_id", "kind", "code"]).doUpdateSet(v))
              .execute();
          }
        }
        return ok("deadlines", { kind, yearId: b.yearId }, b.deadlines);
      },
    );
  });

  // ── a student's projects (every one their grade has) ────────────────────────────────────────
  app.secured("GET", "/v1/ib-projects/learners/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!ID.test(id) || !(await isK12(caller))) return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx) => {
      const list: ProjectWorksheet[] = [];
      for (const kind of PROJECT_KINDS) {
        const a = await accessFor(tx, caller, id, kind);
        if (a) list.push(await worksheet(tx, id, kind, a, caller.ctx.principalId));
      }
      return list;
    });
    return { projects: out };
  });

  const Act = z.discriminatedUnion("action", [
    z
      .object({
        action: z.literal("details"),
        title: z.string().trim().max(300),
        question: z.string().trim().max(1000),
        subject: z.string().trim().max(120),
        group: z.string().trim().max(120),
      })
      .strict(),
    z
      .object({ action: z.enum(["step", "unstep"]), code: z.string().regex(/^[a-z_]{2,30}$/) })
      .strict(),
    z
      .object({
        action: z.literal("review"),
        status: z.enum(["in_progress", "submitted", "complete"]),
        grades: z.record(z.string().max(20), z.union([z.string().max(3), z.number()])),
      })
      .strict(),
    z
      .object({
        action: z.literal("entry"),
        kind: z.enum(["reflection", "evidence", "meeting", "comment", "note"]),
        body: z.string().trim().min(1).max(8000),
        url: z.string().trim().url().startsWith("https://").max(1000).optional(),
        portfolioItemId: z.string().uuid().optional(),
      })
      .strict(),
  ]);
  app.secured("POST", "/v1/ib-projects/:kind/learners/:id", async (caller, req, reply) => {
    const { kind: kk, id } = req.params as { kind: string; id: string };
    const k = KIND.safeParse(kk);
    const B = Act.safeParse(req.body);
    if (!k.success || !ID.test(id) || !(await isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const kind = k.data;
    const b = B.data;
    return caller.write<unknown>(
      "POST /v1/ib-projects/:kind/learners/:id",
      { kind, id, ...b },
      async (tx) => {
        const a = await accessFor(tx, caller, id, kind);
        if (!a) return denied("not_found", 404);
        if (!a.canWrite) return denied("cannot_write");
        const p = await projectRow(tx, caller, kind, a, id);
        const now = new Date(caller.now());
        const touch = () =>
          tx
            .updateTable("k12_project")
            .set({ updated_by: caller.ctx.principalId, updated_at: now })
            .where("id", "=", p.id)
            .execute();
        const res = { kind, learnerId: id };
        if (b.action === "details") {
          await tx
            .updateTable("k12_project")
            .set({
              title: b.title || null,
              question: b.question || null,
              subject: kind === "ee" ? b.subject || null : null,
              group_name: kind === "cp" || kind === "exhibition" ? b.group || null : null,
              updated_by: caller.ctx.principalId,
              updated_at: now,
            })
            .where("id", "=", p.id)
            .execute();
          return ok("details", res);
        }
        if (b.action === "step" || b.action === "unstep") {
          const st = PROJECT_STEPS[kind].find((s) => s.code === b.code);
          if (!st) return denied("unknown_step", 422);
          // the student ticks their own milestones; the supervisor's are the school's
          if (!a.canReview && st.by !== "learner") return denied("supervisor_step");
          if (b.action === "unstep") {
            if (!a.canReview) {
              const mine = await tx
                .selectFrom("k12_project_step")
                .select("done_by")
                .where("project_id", "=", p.id)
                .where("code", "=", b.code)
                .executeTakeFirst();
              if (mine && mine.done_by !== caller.ctx.principalId) return denied("not_yours");
            }
            await tx
              .deleteFrom("k12_project_step")
              .where("project_id", "=", p.id)
              .where("code", "=", b.code)
              .execute();
          } else {
            const au = await authorOf(tx, caller, id);
            await tx
              .insertInto("k12_project_step")
              .values({
                org_id: caller.ctx.orgId,
                project_id: p.id,
                code: b.code,
                done_at: now,
                done_by: caller.ctx.principalId,
                done_name: au.name,
              })
              .onConflict((oc) => oc.columns(["org_id", "project_id", "code"]).doNothing())
              .execute();
          }
          await touch();
          return ok(b.action, { ...res, code: b.code });
        }
        if (b.action === "review") {
          if (!a.canReview) return denied("not_reviewer");
          const keys = new Map(PROJECT_GRADES[kind].map((g) => [g.key, g.scale]));
          const grades: Record<string, string | number> = {};
          for (const [key, v] of Object.entries(b.grades)) {
            const scale = keys.get(key);
            if (!scale || v === "") continue;
            if (scale === "letter") {
              if (typeof v !== "string" || !/^[A-E]$/.test(v)) return denied("bad_grade", 422);
              grades[key] = v;
            } else {
              const n = Number(v);
              if (!Number.isInteger(n) || n < 0 || n > (scale === "ten" ? 10 : 8))
                return denied("bad_grade", 422);
              grades[key] = n;
            }
          }
          await tx
            .updateTable("k12_project")
            .set({
              status: b.status,
              grades: JSON.stringify(grades) as never,
              updated_by: caller.ctx.principalId,
              updated_at: now,
            })
            .where("id", "=", p.id)
            .execute();
          return ok("review", res, { status: b.status, grades: Object.keys(grades) });
        }
        if (b.action !== "entry") return denied("invalid", 400);
        // an entry: the student reflects and attaches evidence; the school meets, comments, notes
        const allowed =
          a.viewer === "learner"
            ? b.kind === "reflection" || b.kind === "evidence"
            : a.canReview && b.kind !== "reflection";
        if (!allowed) return denied("cannot_write");
        if (b.portfolioItemId) {
          const item = (
            await sql<{ ok: boolean }>`
              select (${a.viewer === "school"} and p.status <> 'draft'
                      or p.author_pid = ${caller.ctx.principalId}
                      or p.status = 'published' and p.share_students) as ok
                from k12_portfolio_post p
                join k12_portfolio_post_learner pl on pl.post_id = p.id and pl.learner_id = ${id}
               where p.id = ${b.portfolioItemId} and p.hidden_at is null`.execute(tx)
          ).rows[0];
          if (!item?.ok) return denied("unknown_item", 422);
        }
        const au = await authorOf(tx, caller, id);
        await tx
          .insertInto("k12_project_entry")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            project_id: p.id,
            kind: b.kind,
            body: b.body,
            url: b.url ?? null,
            portfolio_item_id: b.portfolioItemId ?? null,
            author_pid: caller.ctx.principalId,
            author_name: au.name,
            author_role: au.role,
            created_at: now,
          })
          .execute();
        await touch();
        return ok("entry", { ...res, entry: b.kind });
      },
    );
  });
}
