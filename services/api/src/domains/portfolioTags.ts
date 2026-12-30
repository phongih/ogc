/*
 * PF-2 (owner 30/12): tagging and assessing at the post, and the links out of the Portfolio
 * (design: OGC_Portfolio_thiet_ke.md in the project).
 *
 *  - A tag ties one student on a post to a target of OGC's catalogues: a criterion of the
 *    subject (with a level on its scale), an ATL skill cluster (Novice … Expert), a learner
 *    profile attribute, a standard of the subject, a CAS / CE learning outcome, a unit of the
 *    class. The school (whoever sees the student as the Student Profile does) tags and sets
 *    levels; a student tags their own post with ATL, profile and CAS / CE outcomes, no level.
 *    Whoever sees the post sees its tags and levels (the student's own work, their own family).
 *  - Evidence by target: a student's posts grouped by criterion, skill…, the levels over time.
 *  - The report card: in a class's term, the posts on each student (the class's, or tagged with
 *    the subject's criteria or the class's units) with their levels; the class's teachers choose
 *    up to three; the card shows those shared with families.
 *  - CAS / CE: a post becomes an experience's evidence (an entry linked to the post).
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  ATL_CLUSTERS,
  ATL_LEVEL_LABEL,
  ATL_LEVELS,
  CORE_OUTCOMES,
  LEARNER_PROFILE,
  PORTFOLIO_LEARNER_TARGETS,
  PORTFOLIO_TAG_TARGETS,
  REPORT_EVIDENCE_MAX,
  SCALE_RANGE,
  levelLabel,
  type AtlLevel,
  type ClassPortfolioEvidence,
  type CriterionScale,
  type PortfolioEvidence,
  type PortfolioTag,
  type PortfolioTagTarget,
  type PortfolioTargets,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { mayLinkTasks, taskPlanOf } from "./classTaskLinks.js";
import { whoAmI } from "./contactBook.js";
import { accessFor as coreAccessFor } from "./ibCore.js";
import { postFor, seesPost, viewerOf } from "./portfolio.js";

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ymd = (d: unknown): string => {
  if (typeof d === "string") return d.slice(0, 10);
  const x = d as Date;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

type TagRow = {
  post_id: string;
  learner_id: string;
  target: PortfolioTagTarget;
  target_id: string;
  label: string;
  level: string | null;
  scale: CriterionScale | null;
};
const ORDER: Record<PortfolioTagTarget, number> = {
  criterion: 0,
  atl: 1,
  learner_profile: 2,
  core_outcome: 3,
  standard: 4,
  unit: 5,
};
function toTag(r: TagRow): PortfolioTag {
  const lv =
    r.level === null
      ? null
      : r.target === "criterion" && r.scale
        ? levelLabel(r.scale, Number(r.level))
        : r.target === "atl"
          ? (ATL_LEVEL_LABEL[r.level as AtlLevel] ?? r.level)
          : r.level;
  return {
    target: r.target,
    targetId: r.target_id,
    label: r.label,
    level: r.level,
    levelLabel: lv,
  };
}
const sortTags = (a: PortfolioTag, b: PortfolioTag) =>
  ORDER[a.target] - ORDER[b.target] || a.label.localeCompare(b.label);

/** the tags on these posts: one student's (a profile), or every student's (the feed) */
export async function tagsOf(tx: TenantTx, postIds: string[]): Promise<TagRow[]> {
  if (!postIds.length) return [];
  return (
    await sql<TagRow>`
      select t.post_id, t.learner_id, t.target, t.target_id, t.label, t.level, c.scale
        from k12_portfolio_tag t
        left join k12_criterion c on t.target = 'criterion' and c.id::text = t.target_id
       where t.post_id = any(${postIds}::uuid[])`.execute(tx)
  ).rows;
}
/** a post's tags as one viewer sees them: the student in view, or (no thread) all of them */
export function tagsForPost(rows: TagRow[], postId: string, thread: string | null): PortfolioTag[] {
  const mine = rows.filter((r) => r.post_id === postId && (!thread || r.learner_id === thread));
  if (thread) return mine.map(toTag).sort(sortTags);
  // the feed: one entry per target; the level only when every student has the same one
  const by = new Map<string, TagRow[]>();
  for (const r of mine)
    by.set(`${r.target}:${r.target_id}`, [...(by.get(`${r.target}:${r.target_id}`) ?? []), r]);
  return [...by.values()]
    .map((rs) => {
      const same = rs.every((x) => x.level === rs[0]!.level);
      return toTag({ ...rs[0]!, level: same ? rs[0]!.level : null });
    })
    .sort(sortTags);
}

/** the students' current classes (and their subjects) this year */
async function classesOf(tx: TenantTx, learnerIds: string[]) {
  return (
    await sql<{ class_id: string; subject_id: string }>`
      select distinct k.class_id, k.subject_id from roster r
        join k12_class k on k.class_id = r.class_id
        join k12_year y on y.id = k.year_id and y.is_current
       where r.learner_id = any(${learnerIds}::text[])`.execute(tx)
  ).rows;
}

/** what these students can be tagged with on this post */
async function catalogue(
  tx: TenantTx,
  post: { class_id: string | null },
  learnerIds: string[],
): Promise<Omit<PortfolioTargets, "learnerIds" | "canLevel" | "current">> {
  const cls = post.class_id
    ? await tx
        .selectFrom("k12_class")
        .select(["class_id", "subject_id"])
        .where("class_id", "=", post.class_id)
        .execute()
    : await classesOf(tx, learnerIds);
  const subjects = [...new Set(cls.map((c) => c.subject_id))];
  const classIds = cls.map((c) => c.class_id);
  const none = ["00000000-0000-0000-0000-000000000000"];
  const criteria = (
    await sql<{ id: string; code: string; name: string; subject: string; scale: CriterionScale }>`
      select c.id, c.code, c.name, s.name as subject, c.scale from k12_criterion c
        join k12_subject s on s.id = c.subject_id
       where c.active and c.subject_id = any(${subjects.length ? subjects : none}::uuid[])
       order by s.name, c.sort, c.code`.execute(tx)
  ).rows;
  const standards = (
    await sql<{ id: string; code: string; description: string; subject: string }>`
      select t.id, t.code, t.description, s.name as subject from k12_standard t
        join k12_subject s on s.id = t.subject_id
       where t.active and t.subject_id = any(${subjects.length ? subjects : none}::uuid[])
       order by s.name, t.sort, t.code limit 600`.execute(tx)
  ).rows;
  const units = (
    await sql<{ id: string; title: string; course: string }>`
      select distinct u.id, u.title, coalesce(a.draft->>'title', '') as course, u.position from k12_unit u
        left join authored_course a on a.ref = u.course_ref
       where u.archived_at is null
         -- this school year's units: a course (ManageBac's by subject and grade) keeps past years'
         and (u.starts_on is null
              or exists (select 1 from k12_class k join k12_year y on y.id = k.year_id
                          where k.class_id = any(${classIds.length ? classIds : [""]}::text[])
                            and u.starts_on between y.starts_on and y.ends_on))
         and (u.course_ref in (select course_ref from k12_class_course
                                where class_id = any(${classIds.length ? classIds : [""]}::text[]))
              or u.id in (select unit_id from k12_unit_class
                           where class_id = any(${classIds.length ? classIds : [""]}::text[])))
       order by course, u.position limit 200`.execute(tx)
  ).rows.map((u) => ({ id: u.id, title: u.title, course: u.course }));
  const core = (
    await sql<{ n: number }>`
      select count(*)::int as n from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
        join k12_programme g on g.id = y.programme_id
       where e.learner_id = any(${learnerIds}::text[]) and g.preset in ('ib_dp', 'ib_myp')`.execute(
      tx,
    )
  ).rows[0]!.n;
  return {
    criteria,
    atl: ATL_CLUSTERS.map((a) => ({ code: a.code, name: a.name, category: a.category })),
    profile: [...LEARNER_PROFILE],
    outcomes: core ? CORE_OUTCOMES : [],
    units,
    standards,
  };
}

export function registerPortfolioTags(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const denied = (
    action: string,
    reason: string,
    status = 403,
    resource: Record<string, unknown> = {},
  ) => ({
    status,
    body: { ok: false, reason },
    audit: { action: `portfolio:${action}`, resource, outcome: "denied" as const, reason },
  });
  /** the students on a post the caller may tag, and whether they set levels */
  const scopeOf = async (tx: TenantTx, c: Caller, postId: string, want: string[] | null) => {
    const f = await postFor(tx, c, postId);
    if (!f) return null;
    const school = [...f.views.entries()].filter(([, w]) => w.viewer === "school").map(([l]) => l);
    const self =
      c.ctx.role === "learner" && f.mine
        ? [...f.views.entries()].filter(([, w]) => w.viewer === "learner").map(([l]) => l)
        : [];
    const may = school.length ? school : self;
    const ids = want ? want.filter((l) => may.includes(l)) : may;
    if (!ids.length || (want && ids.length !== want.length)) return null;
    return { f, ids, canLevel: school.length > 0 };
  };

  // ── what a post's students can be tagged with ──────────────────────────────────────────────
  app.secured("GET", "/v1/portfolio/posts/:id/targets", async (caller, req, reply) => {
    const postId = String((req.params as { id: string }).id);
    const learnerId = (req.query as { learnerId?: string }).learnerId;
    if (!(await isK12(caller)) || !UUID.test(postId) || (learnerId && !ID.test(learnerId)))
      return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<PortfolioTargets | null> => {
      const sc = await scopeOf(tx, caller, postId, learnerId ? [learnerId] : null);
      if (!sc) return null;
      const cat = await catalogue(tx, sc.f.p, sc.ids);
      const current = (await tagsOf(tx, [postId]))
        .filter((r) => r.learner_id === sc.ids[0])
        .map(toTag)
        .sort(sortTags);
      if (!sc.canLevel)
        return {
          learnerIds: sc.ids,
          canLevel: false,
          criteria: [],
          atl: cat.atl,
          profile: cat.profile,
          outcomes: cat.outcomes,
          units: [],
          standards: [],
          current,
        };
      return { learnerIds: sc.ids, canLevel: true, ...cat, current };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // ── set a post's tags for some of its students ─────────────────────────────────────────────
  const TagsIn = z
    .object({
      learnerIds: z.array(z.string().regex(ID)).min(1).max(60),
      tags: z
        .array(
          z
            .object({
              target: z.enum(
                PORTFOLIO_TAG_TARGETS as [PortfolioTagTarget, ...PortfolioTagTarget[]],
              ),
              targetId: z.string().min(1).max(64),
              level: z.string().max(20).nullable().optional(),
            })
            .strict(),
        )
        .max(40),
    })
    .strict();
  app.secured("PUT", "/v1/portfolio/posts/:id/tags", async (caller, req, reply) => {
    const postId = String((req.params as { id: string }).id);
    const B = TagsIn.safeParse(req.body);
    if (!(await isK12(caller)) || !UUID.test(postId))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return caller.write<unknown>(
      "PUT /v1/portfolio/posts/:id/tags",
      { postId, ...b },
      async (tx) => {
        const sc = await scopeOf(tx, caller, postId, [...new Set(b.learnerIds)]);
        if (!sc) return denied("tag", "not_found", 404, { postId });
        const cat = await catalogue(tx, sc.f.p, sc.ids);
        const known = new Map<string, { label: string; scale?: CriterionScale }>();
        for (const c of cat.criteria)
          known.set(`criterion:${c.id}`, { label: `${c.code} · ${c.name}`, scale: c.scale });
        for (const a of cat.atl) known.set(`atl:${a.code}`, { label: a.name });
        for (const p of cat.profile) known.set(`learner_profile:${p}`, { label: p });
        for (const o of cat.outcomes)
          known.set(`core_outcome:${o.code}`, { label: `${o.code} · ${o.label}` });
        for (const u of cat.units) known.set(`unit:${u.id}`, { label: u.title });
        for (const s of cat.standards)
          known.set(`standard:${s.id}`, { label: `${s.code} · ${s.description}`.slice(0, 200) });
        const rows: {
          target: PortfolioTagTarget;
          target_id: string;
          label: string;
          level: string | null;
        }[] = [];
        for (const t of b.tags) {
          const k = known.get(`${t.target}:${t.targetId}`);
          if (!k) return denied("tag", "unknown_target", 422, { postId });
          if (!sc.canLevel && !PORTFOLIO_LEARNER_TARGETS.includes(t.target))
            return denied("tag", "not_for_students", 403, { postId });
          const level = t.level ?? null;
          if (level !== null) {
            if (!sc.canLevel) return denied("tag", "levels_are_the_teachers", 403, { postId });
            if (t.target === "criterion") {
              const n = Number(level);
              const r = SCALE_RANGE[k.scale!];
              if (!Number.isInteger(n) || n < r.min || n > r.max)
                return denied("tag", "bad_level", 422, { postId });
            } else if (t.target === "atl") {
              if (!(ATL_LEVELS as readonly string[]).includes(level))
                return denied("tag", "bad_level", 422, { postId });
            } else return denied("tag", "bad_level", 422, { postId });
          }
          rows.push({
            target: t.target,
            target_id: t.targetId,
            label: k.label.slice(0, 200),
            level,
          });
        }
        const me = caller.ctx.role === "learner" ? null : await whoAmI(tx, caller);
        const name =
          me?.name ??
          (
            await tx
              .selectFrom("learner")
              .select("display_name")
              .where("principal_id", "=", caller.ctx.principalId)
              .executeTakeFirst()
          )?.display_name ??
          "—";
        const role = caller.ctx.role === "staff" ? "staff" : sc.canLevel ? "teacher" : "learner";
        const at = new Date(caller.now());
        for (const l of sc.ids) {
          // the school sets the whole set; a student only their own tags (a teacher's stay)
          await tx
            .deleteFrom("k12_portfolio_tag")
            .where("post_id", "=", postId)
            .where("learner_id", "=", l)
            .$if(!sc.canLevel, (q) => q.where("set_role", "=", "learner"))
            .execute();
          for (const r of rows)
            await tx
              .insertInto("k12_portfolio_tag")
              .values({
                org_id: caller.ctx.orgId,
                id: randomUUID(),
                post_id: postId,
                learner_id: l,
                ...r,
                set_role: role,
                set_by: caller.ctx.principalId,
                set_name: name.slice(0, 120),
                set_at: at,
              })
              .onConflict((oc) =>
                oc.columns(["org_id", "post_id", "learner_id", "target", "target_id"]).doNothing(),
              )
              .execute();
        }
        return {
          status: 200,
          body: { ok: true },
          audit: {
            action: "portfolio:tag",
            resource: { postId, learners: sc.ids.length },
            outcome: "allowed" as const,
            after: { tags: rows.length, levels: rows.filter((r) => r.level !== null).length },
          },
        };
      },
    );
  });

  // ── a student's evidence, by target ────────────────────────────────────────────────────────
  app.secured("GET", "/v1/portfolio/:learnerId/evidence", async (caller, req, reply) => {
    const id = String((req.params as { learnerId: string }).learnerId);
    if (!(await isK12(caller)) || !ID.test(id)) return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<PortfolioEvidence | null> => {
      const w = await viewerOf(tx, caller, id);
      if (!w) return null;
      const l = await tx
        .selectFrom("learner")
        .select(["id", "display_name"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      const posts = (
        await sql<{
          id: string;
          title: string;
          on_date: string | Date;
          status: string;
          share_students: boolean;
          share_families: boolean;
          author_pid: string;
        }>`
          select p.id, p.title, p.on_date, p.status, p.share_students, p.share_families, p.author_pid
            from k12_portfolio_post p
            join k12_portfolio_post_learner pl on pl.post_id = p.id and pl.learner_id = ${id}
           where p.hidden_at is null`.execute(tx)
      ).rows.filter((p) => seesPost(w.viewer, p, caller.ctx.principalId));
      const byPost = new Map(posts.map((p) => [p.id, p]));
      const tags = (
        await tagsOf(
          tx,
          posts.map((p) => p.id),
        )
      ).filter((t) => t.learner_id === id);
      const groups = new Map<string, PortfolioEvidence["targets"][number]>();
      for (const t of tags) {
        const k = `${t.target}:${t.target_id}`;
        const g = groups.get(k) ?? {
          target: t.target,
          targetId: t.target_id,
          label: t.label,
          items: [],
        };
        const p = byPost.get(t.post_id)!;
        const tag = toTag(t);
        g.items.push({
          postId: p.id,
          title: p.title,
          onDate: ymd(p.on_date),
          level: tag.level,
          levelLabel: tag.levelLabel,
        });
        groups.set(k, g);
      }
      const targets = [...groups.values()]
        .map((g) => ({ ...g, items: g.items.sort((a, b) => a.onDate.localeCompare(b.onDate)) }))
        .sort((a, b) => ORDER[a.target] - ORDER[b.target] || a.label.localeCompare(b.label));
      return { learner: { id: l.id, name: l.display_name }, targets };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // ── a class's evidence in a term; the posts each report card shows ─────────────────────────
  const termsOfClass = async (tx: TenantTx, classId: string) =>
    (
      await sql<{ id: string; label: string; from: string; to: string }>`
        select t.id, t.label, to_char(t.starts_on, 'YYYY-MM-DD') as "from", to_char(t.ends_on, 'YYYY-MM-DD') as "to"
          from k12_term t join k12_class k on k.year_id = t.year_id
         where k.class_id = ${classId} order by t.starts_on, t.ends_on desc`.execute(tx)
    ).rows;
  app.secured("GET", "/v1/portfolio/class-evidence", async (caller, req, reply) => {
    const Q = z
      .object({ classId: z.string().regex(ID), termId: z.string().regex(UUID).optional() })
      .safeParse(req.query);
    if (!(await isK12(caller)) || !Q.success || !["staff", "teacher"].includes(caller.ctx.role))
      return reply.code(404).send({ error: "not_found" });
    const q = Q.data;
    const out = await caller.tenant(async (tx): Promise<ClassPortfolioEvidence | null> => {
      const k = await tx
        .selectFrom("k12_class")
        .select(["subject_id"])
        .where("class_id", "=", q.classId)
        .executeTakeFirst();
      if (!k) return null;
      const plan = await taskPlanOf(tx, q.classId);
      const canEdit = await mayLinkTasks(tx, caller, q.classId, plan);
      const me = await whoAmI(tx, caller);
      // the class's teachers, its coordinator, the Subject Lead (the term grades' readers)
      if (!canEdit && caller.ctx.role !== "staff" && !me) return null;
      const terms = await termsOfClass(tx, q.classId);
      const today = new Date(caller.now() + 7 * 3600_000).toISOString().slice(0, 10);
      const term =
        terms.find((t) => t.id === q.termId) ??
        terms
          .filter((t) => t.from <= today && t.to >= today)
          .sort(
            (a, b) =>
              Date.parse(a.to) - Date.parse(a.from) - (Date.parse(b.to) - Date.parse(b.from)),
          )[0] ??
        terms.filter((t) => t.from <= today).at(-1) ??
        terms[0] ??
        null;
      const learners = (
        await sql<{ id: string; name: string }>`
          select l.id, l.display_name as name from roster r join learner l on l.id = r.learner_id
            left join k12_student s on s.learner_id = l.id
           where r.class_id = ${q.classId} and coalesce(s.status, 'active') = 'active'
           order by l.display_name`.execute(tx)
      ).rows;
      if (!term || !learners.length) return { term, terms, canEdit, learners: [] };
      const ids = learners.map((l) => l.id);
      const posts = (
        await sql<{
          id: string;
          learner_id: string;
          title: string;
          on_date: string | Date;
          share_families: boolean;
          photo: string | null;
        }>`
          select p.id, pl.learner_id, p.title, p.on_date, p.share_families,
                 (select m.id from k12_portfolio_media m where m.post_id = p.id and m.kind = 'photo'
                   and m.state = 'ready' order by m.sort limit 1) as photo
            from k12_portfolio_post p join k12_portfolio_post_learner pl on pl.post_id = p.id
           where pl.learner_id = any(${ids}::text[]) and p.hidden_at is null and p.status = 'published'
             and ((p.on_date between ${term.from}::date and ${term.to}::date
                   and (p.class_id = ${q.classId}
                        or exists (select 1 from k12_portfolio_tag t where t.post_id = p.id
                                    and t.learner_id = pl.learner_id
                                    and (t.target = 'criterion' and t.target_id in
                                           (select id::text from k12_criterion where subject_id = ${k.subject_id})
                                      or t.target = 'unit' and t.target_id in
                                           (select unit_id::text from k12_unit_class where class_id = ${q.classId})))))
                  or exists (select 1 from k12_term_evidence e where e.post_id = p.id and e.class_id = ${q.classId}
                              and e.term_id = ${term.id} and e.learner_id = pl.learner_id))
           order by p.on_date desc`.execute(tx)
      ).rows;
      const tags = await tagsOf(tx, [...new Set(posts.map((p) => p.id))]);
      const chosen = await tx
        .selectFrom("k12_term_evidence")
        .select(["learner_id", "post_id"])
        .where("class_id", "=", q.classId)
        .where("term_id", "=", term.id)
        .orderBy("sort")
        .execute();
      return {
        term,
        terms,
        canEdit,
        learners: learners.map((l) => ({
          learnerId: l.id,
          name: l.name,
          chosen: chosen.filter((c) => c.learner_id === l.id).map((c) => c.post_id),
          posts: posts
            .filter((p) => p.learner_id === l.id)
            .map((p) => ({
              id: p.id,
              title: p.title,
              onDate: ymd(p.on_date),
              shareFamilies: p.share_families,
              photoId: p.photo,
              tags: tagsForPost(tags, p.id, l.id),
            })),
        })),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });
  app.secured("PUT", "/v1/portfolio/class-evidence", async (caller, req, reply) => {
    const B = z
      .object({
        classId: z.string().regex(ID),
        termId: z.string().regex(UUID),
        learnerId: z.string().regex(ID),
        postIds: z.array(z.string().regex(UUID)).max(REPORT_EVIDENCE_MAX),
      })
      .strict()
      .safeParse(req.body);
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return caller.write<unknown>("PUT /v1/portfolio/class-evidence", b, async (tx) => {
      const plan = await taskPlanOf(tx, b.classId);
      if (!(await mayLinkTasks(tx, caller, b.classId, plan)))
        return denied("evidence", "not_allowed", 403, { classId: b.classId });
      const term = (await termsOfClass(tx, b.classId)).find((t) => t.id === b.termId);
      const inClass = await tx
        .selectFrom("roster")
        .select("learner_id")
        .where("class_id", "=", b.classId)
        .where("learner_id", "=", b.learnerId)
        .executeTakeFirst();
      if (!term || !inClass) return denied("evidence", "not_found", 404, { classId: b.classId });
      const ids = [...new Set(b.postIds)];
      if (ids.length) {
        const ok = (
          await sql<{ n: number }>`
            select count(*)::int as n from k12_portfolio_post p
              join k12_portfolio_post_learner pl on pl.post_id = p.id and pl.learner_id = ${b.learnerId}
             where p.id = any(${ids}::uuid[]) and p.hidden_at is null and p.status = 'published'`.execute(
            tx,
          )
        ).rows[0]!.n;
        if (ok !== ids.length)
          return denied("evidence", "unknown_post", 422, { classId: b.classId });
      }
      await tx
        .deleteFrom("k12_term_evidence")
        .where("class_id", "=", b.classId)
        .where("term_id", "=", b.termId)
        .where("learner_id", "=", b.learnerId)
        .execute();
      const at = new Date(caller.now());
      for (const [i, p] of ids.entries())
        await tx
          .insertInto("k12_term_evidence")
          .values({
            org_id: caller.ctx.orgId,
            class_id: b.classId,
            term_id: b.termId,
            learner_id: b.learnerId,
            post_id: p,
            sort: i,
            set_by: caller.ctx.principalId,
            set_at: at,
          })
          .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: "portfolio:report-evidence",
          resource: { classId: b.classId, termId: b.termId, learnerId: b.learnerId },
          outcome: "allowed" as const,
          after: { posts: ids.length },
        },
      };
    });
  });

  // ── a post as a CAS / CE experience's evidence ─────────────────────────────────────────────
  app.secured("POST", "/v1/portfolio/posts/:id/core", async (caller, req, reply) => {
    const postId = String((req.params as { id: string }).id);
    const B = z
      .object({ learnerId: z.string().regex(ID), experienceId: z.string().regex(UUID) })
      .strict()
      .safeParse(req.body);
    if (!(await isK12(caller)) || !UUID.test(postId))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return caller.write<unknown>(
      "POST /v1/portfolio/posts/:id/core",
      { postId, ...b },
      async (tx) => {
        const f = await postFor(tx, caller, postId);
        if (!f || !f.views.has(b.learnerId) || f.p.status !== "published")
          return denied("core", "not_found", 404, { postId });
        const x = await tx
          .selectFrom("k12_core_experience")
          .select(["kind", "learner_id"])
          .where("id", "=", b.experienceId)
          .executeTakeFirst();
        if (!x || x.learner_id !== b.learnerId) return denied("core", "not_found", 404, { postId });
        const a = await coreAccessFor(tx, caller, b.learnerId, x.kind);
        if (!a || !a.canWrite) return denied("core", "cannot_write", 403, { postId });
        const dup = await tx
          .selectFrom("k12_core_entry")
          .select("id")
          .where("experience_id", "=", b.experienceId)
          .where("portfolio_post_id", "=", postId)
          .where("hidden_at", "is", null)
          .executeTakeFirst();
        if (dup) return denied("core", "already_there", 409, { postId });
        const me = caller.ctx.role === "learner" ? null : await whoAmI(tx, caller);
        const name =
          me?.name ??
          (
            await tx
              .selectFrom("learner")
              .select("display_name")
              .where("id", "=", b.learnerId)
              .executeTakeFirst()
          )?.display_name ??
          "—";
        const body = [f.p.title, f.p.body ?? ""].join("\n").trim().slice(0, 2000);
        const id = randomUUID();
        await tx
          .insertInto("k12_core_entry")
          .values({
            org_id: caller.ctx.orgId,
            id,
            experience_id: b.experienceId,
            kind: "evidence",
            body,
            url: null,
            author_pid: caller.ctx.principalId,
            author_name: name.slice(0, 120),
            author_role:
              caller.ctx.role === "learner"
                ? "learner"
                : caller.ctx.role === "staff"
                  ? "staff"
                  : "teacher",
            created_at: new Date(caller.now()),
            hidden_at: null,
            portfolio_post_id: postId,
          })
          .execute();
        return {
          status: 200,
          body: { ok: true, id },
          audit: {
            action: "portfolio:to-core",
            resource: { postId, experienceId: b.experienceId, kind: x.kind },
            outcome: "allowed" as const,
          },
        };
      },
    );
  });
}
