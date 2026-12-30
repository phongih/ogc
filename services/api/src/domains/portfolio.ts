/*
 * Portfolio (SP-5a, grown into a module by PF-1, owner 30/12; design: OGC_Portfolio_thiet_ke.md
 * in the project). A post: a title, a reflection or note, any mix of photos, videos, voice notes,
 * files and outside links; for one student or several (a teacher's photo of a group).
 *
 *  - Who sees a post, per student on it: the student's school side (as the Student Profile) sees
 *    every post but another person's drafts; the student sees published posts shared with
 *    students, and their own posts in any state; their parents see published posts shared with
 *    families. A group post shows a family only their own child.
 *  - Per programme (ManageBac's Access & Permissions): students post / read / nothing; parents
 *    read / nothing; the default sharing of a new post.
 *  - A student's post waits ("pending") until a teacher of theirs publishes it, or returns it
 *    with a note (owner 30/12). Teachers post at once, or keep a draft.
 *  - Comments and hearts run per (post, student): the school, the student on their own thread,
 *    the student's parents; never a thread of another child.
 *  - Files go to the school's Shared Drive (gdrive.ts): the browser sends 4 MiB chunks, the API
 *    forwards each to a resumable session it keeps. A post with files shows once they are ready
 *    (its author sees it uploading). Reading a file: a link signed by this process (30 minutes).
 *  - Hiding never deletes: the post is hidden and its files go to Drive's trash. The audit trail
 *    records actions, never the text.
 */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import { sql } from "kysely";
import { z } from "zod";
import {
  PORTFOLIO_CHUNK,
  PORTFOLIO_FILES,
  PORTFOLIO_MAX_FILES,
  PORTFOLIO_MAX_LEARNERS,
  PORTFOLIO_MAX_LINKS,
  portfolioKindOf,
  type PortfolioClassRoster,
  type PortfolioCreated,
  type PortfolioFeed,
  type PortfolioPost,
  type PortfolioSettings,
  type PortfolioView,
} from "@ogc/contracts";
import { withTenant, type Db, type TenantTx } from "../db.js";
import type { DriveClient } from "../gdrive.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";
import { schoolLearners, whoAmI } from "./contactBook.js";
import { profileSide } from "./studentProfile.js";
import { tagsForPost, tagsOf } from "./portfolioTags.js";

const LINK_KEY = randomBytes(32);
const LINK_MS = 30 * 60_000;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COMMENTS_PER_DAY = 30;
type Viewer = "school" | "guardian" | "learner";
type Access = {
  student: "full" | "read" | "none";
  parent: "read" | "none";
  shareStudents: boolean;
  shareFamilies: boolean;
};
const DEFAULT: Access = {
  student: "full",
  parent: "read",
  shareStudents: false,
  shareFamilies: true,
};

const sign = (s: string) => createHmac("sha256", LINK_KEY).update(s).digest("base64url");
export function mediaLink(orgId: string, fileId: string, now: number): string {
  const p = `${orgId}/${fileId}/${now + LINK_MS}`;
  return `/v1/public/portfolio/media/${p}/${sign(p)}`;
}
/** org / file / expiry / signature: four path segments (each under the router's 100 characters) */
function readLink(token: string, now: number): { orgId: string; fileId: string } | null {
  const m = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\/(\d{13})\/([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const p = `${m[1]}/${m[2]}/${m[3]}`;
  const a = Buffer.from(sign(p));
  const b = Buffer.from(m[4]!);
  if (a.length !== b.length || !timingSafeEqual(a, b) || Number(m[3]) < now) return null;
  return { orgId: m[1]!, fileId: m[2]! };
}
const ymd = (d: unknown): string => {
  if (typeof d === "string") return d.slice(0, 10);
  const x = d as Date;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
/** why a Drive call failed, for the API's log: the step and Google's status, never a token */
const driveWhy = (e: unknown) =>
  e instanceof Error ? e.message.replace(/Bearer\s+\S+/g, "Bearer …").slice(0, 200) : String(e);

/** the access the learner's current programmes give (the most open one when several) */
async function accessOf(tx: TenantTx, learnerId: string): Promise<Access> {
  const rows = (
    await sql<{
      student_access: Access["student"] | null;
      parent_access: Access["parent"] | null;
      share_students: boolean | null;
      share_families: boolean | null;
    }>`
      select s.student_access, s.parent_access, s.share_students, s.share_families
        from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
        left join k12_portfolio_setting s on s.programme_id = y.programme_id
       where e.learner_id = ${learnerId}`.execute(tx)
  ).rows;
  if (!rows.length) return DEFAULT;
  const rank = { none: 0, read: 1, full: 2 } as const;
  let out = null as Access | null;
  for (const r of rows) {
    const a: Access = {
      student: r.student_access ?? DEFAULT.student,
      parent: r.parent_access ?? DEFAULT.parent,
      shareStudents: r.share_students ?? DEFAULT.shareStudents,
      shareFamilies: r.share_families ?? DEFAULT.shareFamilies,
    };
    if (!out) out = a;
    else
      out = {
        ...out,
        student: rank[a.student] > rank[out.student] ? a.student : out.student,
        parent: a.parent === "read" || out.parent === "read" ? "read" : "none",
      };
  }
  return out!;
}

/** who the caller is for this learner's portfolio; null = nothing to see */
export async function viewerOf(
  tx: TenantTx,
  c: Caller,
  learnerId: string,
): Promise<{ viewer: Viewer; access: Access } | null> {
  const side = await profileSide(tx, c, learnerId);
  if (!side) return null;
  const access = await accessOf(tx, learnerId);
  if (side.side === "school") return { viewer: "school", access };
  if (c.ctx.role === "learner")
    return access.student === "none" ? null : { viewer: "learner", access };
  return access.parent === "none" ? null : { viewer: "guardian", access };
}

type PostRow = {
  id: string;
  title: string;
  body: string | null;
  on_date: string | Date;
  class_id: string | null;
  class_name: string | null;
  status: "draft" | "pending" | "returned" | "published";
  share_students: boolean;
  share_families: boolean;
  review_note: string | null;
  reviewed_name: string | null;
  reviewed_at: Date | null;
  published_at: Date | null;
  author_pid: string;
  author_name: string;
  author_role: "staff" | "teacher" | "learner";
  created_at: Date;
};
/** may this viewer see this post (for one student on it)? */
export function seesPost(
  viewer: Viewer,
  p: { status: string; share_students: boolean; share_families: boolean; author_pid: string },
  pid: string,
): boolean {
  const mine = p.author_pid === pid;
  if (viewer === "school") return p.status !== "draft" || mine;
  if (viewer === "learner") return mine || (p.status === "published" && p.share_students);
  return p.status === "published" && p.share_families;
}
const POST_COLS = sql`p.id, p.title, p.body, p.on_date, p.class_id, c.name as class_name, p.status,
  p.share_students, p.share_families, p.review_note, p.reviewed_name, p.reviewed_at,
  p.published_at, p.author_pid, p.author_name, p.author_role, p.created_at`;

/**
 * Posts as one viewer reads them. `thread`: the student in view (a profile), or null for the
 * school's feed (every student on the post, every thread's comments).
 */
async function materialize(
  tx: TenantTx,
  c: Caller,
  rows: PostRow[],
  viewer: Viewer,
  thread: string | null,
): Promise<PortfolioPost[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const pid = c.ctx.principalId;
  const [media, learners, comments, hearts] = await Promise.all([
    tx
      .selectFrom("k12_portfolio_media")
      .select(["id", "post_id", "kind", "name", "mime", "size", "state", "received", "url"])
      .where("post_id", "in", ids)
      .orderBy("sort")
      .orderBy("created_at")
      .execute(),
    tx
      .selectFrom("k12_portfolio_post_learner as pl")
      .innerJoin("learner as l", "l.id", "pl.learner_id")
      .select(["pl.post_id", "pl.learner_id", "pl.starred", "l.display_name"])
      .where("pl.post_id", "in", ids)
      .orderBy("l.display_name")
      .execute(),
    tx
      .selectFrom("k12_portfolio_comment")
      .select([
        "id",
        "post_id",
        "learner_id",
        "body",
        "author_pid",
        "author_name",
        "author_role",
        "created_at",
      ])
      .where("post_id", "in", ids)
      .where("hidden_at", "is", null)
      .$if(!!thread, (q) => q.where("learner_id", "=", thread!))
      .orderBy("created_at")
      .execute(),
    tx
      .selectFrom("k12_portfolio_reaction")
      .select(["post_id", "learner_id", "principal_id", "author_name"])
      .where("post_id", "in", ids)
      .$if(!!thread, (q) => q.where("learner_id", "=", thread!))
      .execute(),
  ]);
  const me = viewer === "school" ? await whoAmI(tx, c) : null;
  const tags = await tagsOf(tx, ids);
  return rows.flatMap((r): PortfolioPost[] => {
    const mine = r.author_pid === pid;
    const ms = media.filter((m) => m.post_id === r.id);
    if (ms.some((m) => m.state !== "ready") && !mine) return [];
    if (!seesPost(viewer, r, pid)) return [];
    const ls = learners.filter((l) => l.post_id === r.id);
    const t = thread ?? ls[0]?.learner_id ?? "";
    const shown = viewer === "school" ? ls : ls.filter((l) => l.learner_id === t);
    const hs = hearts.filter((h) => h.post_id === r.id);
    return [
      {
        id: r.id,
        title: r.title,
        body: r.body,
        onDate: ymd(r.on_date),
        status: r.status,
        shareStudents: r.share_students,
        shareFamilies: r.share_families,
        classId: r.class_id,
        className: r.class_name,
        author: r.author_name,
        authorRole: r.author_role,
        canEdit:
          (viewer === "school" && (mine || c.ctx.role === "staff")) ||
          (viewer === "learner" && mine),
        canReview: viewer === "school" && r.author_role === "learner" && r.status === "pending",
        review:
          r.review_note || r.reviewed_at
            ? { note: r.review_note, by: r.reviewed_name, at: iso(r.reviewed_at) }
            : null,
        media: ms.map((m) => ({
          id: m.id,
          kind: m.kind,
          name: m.name,
          mime: m.mime,
          size: m.size === null ? null : Number(m.size),
          state: m.state,
          received: Number(m.received),
          url: m.url,
        })),
        learners: shown.map((l) => ({ id: l.learner_id, name: l.display_name })),
        learnerId: t,
        starred: ls.find((l) => l.learner_id === t)?.starred ?? false,
        comments: comments
          .filter((x) => x.post_id === r.id)
          .map((x) => ({
            id: x.id,
            body: x.body,
            author: x.author_name,
            authorRole: x.author_role,
            at: new Date(x.created_at).toISOString(),
            canHide: x.author_pid === pid || viewer === "school",
          })),
        hearts: {
          count: hs.length,
          mine: hs.some((h) => h.principal_id === pid),
          names:
            viewer === "school" || viewer === "guardian"
              ? [...new Set(hs.map((h) => h.author_name))]
              : [],
        },
        canComment: r.status === "published" && (viewer !== "school" || !!me),
        tags: tagsForPost(tags, r.id, thread),
        canTag: viewer === "school" || (viewer === "learner" && mine),
        createdAt: new Date(r.created_at).toISOString(),
        publishedAt: iso(r.published_at),
      },
    ];
  });
}

/** a post as the caller may see it, for any student on it */
export async function postFor(tx: TenantTx, c: Caller, postId: string) {
  const p = await tx
    .selectFrom("k12_portfolio_post")
    .selectAll()
    .where("id", "=", postId)
    .executeTakeFirst();
  if (!p || p.hidden_at) return null;
  const ls = (
    await tx
      .selectFrom("k12_portfolio_post_learner")
      .select("learner_id")
      .where("post_id", "=", postId)
      .execute()
  ).map((x) => x.learner_id);
  const views = new Map<string, { viewer: Viewer; access: Access }>();
  for (const l of ls) {
    const w = await viewerOf(tx, c, l);
    if (w && seesPost(w.viewer, p, c.ctx.principalId)) views.set(l, w);
  }
  if (!views.size) return null;
  const school = [...views.values()].some((w) => w.viewer === "school");
  return { p, learners: ls, views, school, mine: p.author_pid === c.ctx.principalId };
}

/** the caller's own learner record (a learner signed in) */
async function selfLearner(tx: TenantTx, c: Caller) {
  return tx
    .selectFrom("learner")
    .select(["id", "display_name"])
    .where("principal_id", "=", c.ctx.principalId)
    .executeTakeFirst();
}
async function authorName(tx: TenantTx, c: Caller): Promise<string> {
  if (c.ctx.role === "learner") return (await selfLearner(tx, c))?.display_name ?? "—";
  return (await whoAmI(tx, c))?.name ?? "—";
}
/** current K-12 classes the caller teaches (main or co-teacher); every one for null */
async function myClasses(tx: TenantTx, c: Caller): Promise<Set<string> | null> {
  const sc = await academicScope(tx, c);
  if (c.ctx.role === "staff" || sc.all || sc.manager) return null;
  const me = await whoAmI(tx, c);
  const rows = (
    await sql<{ class_id: string }>`
      select k.class_id from k12_class k join k12_year y on y.id = k.year_id and y.is_current
        join class c on c.id = k.class_id
       where c.teacher_id = ${me?.teacherId ?? ""}
          or exists (select 1 from k12_class_teacher x where x.class_id = k.class_id
                      and x.teacher_id = ${me?.teacherId ?? ""} and x.role = 'co_teacher')
          or y.programme_id = any(${[...sc.programmes]}::uuid[])`.execute(tx)
  ).rows;
  return new Set(rows.map((r) => r.class_id));
}

export function registerPortfolio(
  app: Api,
  db: Db,
  isK12: (c: Caller) => Promise<boolean>,
  drive: DriveClient | null,
  now: () => number = Date.now,
): void {
  // a chunk of a file arrives as raw bytes
  app.addContentTypeParser(
    "application/octet-stream",
    { parseAs: "buffer", bodyLimit: PORTFOLIO_CHUNK + 1024 },
    (_req, body, done) => done(null, body),
  );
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

  // ── one student's portfolio (the Student Profile's tab) ───────────────────────────────────
  app.secured("GET", "/v1/portfolio/:learnerId", async (caller, req, reply) => {
    const id = String((req.params as { learnerId: string }).learnerId);
    if (!(await isK12(caller)) || !ID.test(id)) return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<PortfolioView | null> => {
      const w = await viewerOf(tx, caller, id);
      if (!w) return null;
      const l = await tx
        .selectFrom("learner")
        .select(["id", "display_name"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      const classes = (
        await sql<{ id: string; name: string }>`
          select c.id, c.name from roster r join k12_class k on k.class_id = r.class_id
            join k12_year y on y.id = k.year_id and y.is_current
            join class c on c.id = r.class_id
           where r.learner_id = ${id} order by c.name`.execute(tx)
      ).rows;
      const rows = (
        await sql<PostRow>`
          select ${POST_COLS} from k12_portfolio_post p
            join k12_portfolio_post_learner pl on pl.post_id = p.id and pl.learner_id = ${id}
            left join class c on c.id = p.class_id
           where p.hidden_at is null
           order by p.on_date desc, p.created_at desc`.execute(tx)
      ).rows;
      return {
        learner: { id: l.id, name: l.display_name },
        viewer: w.viewer,
        canAdd: w.viewer === "school" || (w.viewer === "learner" && w.access.student === "full"),
        defaults: { shareStudents: w.access.shareStudents, shareFamilies: w.access.shareFamilies },
        storage: !!drive,
        classes,
        posts: await materialize(tx, caller, rows, w.viewer, id),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // ── the school's feed: posts on the students in reach; student posts waiting for review ───
  app.secured("GET", "/v1/portfolio/feed", async (caller, req, reply) => {
    if (!(await isK12(caller)) || !["staff", "teacher"].includes(caller.ctx.role))
      return reply.code(404).send({ error: "not_found" });
    const Q = z
      .object({
        classId: z.string().regex(ID).optional(),
        status: z.enum(["all", "pending", "drafts"]).optional(),
        before: z.string().datetime().optional(),
      })
      .safeParse(req.query);
    if (!Q.success) return reply.code(400).send({ error: "invalid" });
    const q = Q.data;
    return caller.tenant(async (tx): Promise<PortfolioFeed> => {
      const me = await whoAmI(tx, caller);
      const reach = me && caller.ctx.role !== "staff" ? await schoolLearners(tx, caller, me) : null;
      const mine = await myClasses(tx, caller);
      const classes = (
        await sql<{ id: string; name: string; programme: string | null; students: number }>`
          select c.id, c.name, g.name as programme,
                 (select count(*) from roster r where r.class_id = c.id)::int as students
            from k12_class k join k12_year y on y.id = k.year_id and y.is_current
            join k12_programme g on g.id = y.programme_id
            join class c on c.id = k.class_id
           where ${mine === null} or k.class_id = any(${[...(mine ?? [])]}::text[])
           order by g.sort, c.name`.execute(tx)
      ).rows;
      const pid = caller.ctx.principalId;
      const inReach = reach === null ? sql`true` : sql`pl.learner_id = any(${[...reach]}::text[])`;
      const inClass = q.classId
        ? sql`(p.class_id = ${q.classId} or pl.learner_id in (select learner_id from roster where class_id = ${q.classId}))`
        : sql`true`;
      const state =
        q.status === "pending"
          ? sql`p.status = 'pending'`
          : q.status === "drafts"
            ? sql`p.status = 'draft' and p.author_pid = ${pid}`
            : sql`(p.status <> 'draft' or p.author_pid = ${pid})`;
      const rows = (
        await sql<PostRow>`
          select ${POST_COLS} from k12_portfolio_post p left join class c on c.id = p.class_id
           where p.hidden_at is null and ${state}
             and (${q.before ?? null}::timestamptz is null or p.created_at < ${q.before ?? null}::timestamptz)
             and exists (select 1 from k12_portfolio_post_learner pl
                          where pl.post_id = p.id and ${inReach} and ${inClass})
           order by p.created_at desc limit 21`.execute(tx)
      ).rows;
      const pending = (
        await sql<{ n: number }>`
          select count(*)::int as n from k12_portfolio_post p
           where p.hidden_at is null and p.status = 'pending'
             and exists (select 1 from k12_portfolio_post_learner pl where pl.post_id = p.id and ${inReach})`.execute(
          tx,
        )
      ).rows[0]!.n;
      const drafts = (
        await sql<{ n: number }>`
          select count(*)::int as n from k12_portfolio_post
           where hidden_at is null and status = 'draft' and author_pid = ${pid}`.execute(tx)
      ).rows[0]!.n;
      const page = rows.slice(0, 20);
      return {
        classes,
        pending,
        drafts,
        storage: !!drive,
        posts: await materialize(tx, caller, page, "school", null),
        next: rows.length > 20 ? new Date(page[page.length - 1]!.created_at).toISOString() : null,
      };
    });
  });

  // a class's students, to pick who a post is for
  app.secured("GET", "/v1/portfolio/classes/:id", async (caller, req, reply) => {
    const cid = String((req.params as { id: string }).id);
    if (!(await isK12(caller)) || !ID.test(cid) || !["staff", "teacher"].includes(caller.ctx.role))
      return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<PortfolioClassRoster | null> => {
      const mine = await myClasses(tx, caller);
      if (mine !== null && !mine.has(cid)) return null;
      const k = (
        await sql<{ name: string; programme_id: string }>`
          select c.name, y.programme_id from k12_class k join class c on c.id = k.class_id
            join k12_year y on y.id = k.year_id and y.is_current
           where k.class_id = ${cid}`.execute(tx)
      ).rows[0];
      if (!k) return null;
      const set = await tx
        .selectFrom("k12_portfolio_setting")
        .select(["share_students", "share_families"])
        .where("programme_id", "=", k.programme_id)
        .executeTakeFirst();
      const students = (
        await sql<{ id: string; name: string }>`
          select l.id, l.display_name as name from roster r join learner l on l.id = r.learner_id
            left join k12_student s on s.learner_id = l.id
           where r.class_id = ${cid} and coalesce(s.status, 'active') = 'active'
           order by l.display_name`.execute(tx)
      ).rows;
      return {
        classId: cid,
        name: k.name,
        defaults: {
          shareStudents: set?.share_students ?? DEFAULT.shareStudents,
          shareFamilies: set?.share_families ?? DEFAULT.shareFamilies,
        },
        students,
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // ── a new post ────────────────────────────────────────────────────────────────────────────
  const PostIn = z
    .object({
      learnerIds: z.array(z.string().regex(ID)).min(1).max(PORTFOLIO_MAX_LEARNERS),
      title: z.string().trim().min(1).max(200),
      body: z.string().trim().max(8000).optional(),
      onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      classId: z.string().regex(ID).optional(),
      shareStudents: z.boolean(),
      shareFamilies: z.boolean(),
      /** the school: draft or publish; a learner: draft or submit (it waits for a teacher) */
      status: z.enum(["draft", "publish", "submit"]),
      files: z
        .array(
          z
            .object({
              name: z.string().trim().min(1).max(200),
              mime: z.string().min(3).max(120),
              size: z.number().int().min(1),
            })
            .strict(),
        )
        .max(PORTFOLIO_MAX_FILES)
        .optional(),
      links: z
        .array(
          z
            .object({
              url: z.string().trim().url().max(1000).startsWith("https://"),
              label: z.string().trim().max(200).optional(),
            })
            .strict(),
        )
        .max(PORTFOLIO_MAX_LINKS)
        .optional(),
    })
    .strict();
  app.secured("POST", "/v1/portfolio/posts", async (caller, req, reply) => {
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = PostIn.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    const learnerIds = [...new Set(b.learnerIds)];
    const files = (b.files ?? []).map((f) => ({ ...f, kind: portfolioKindOf(f.mime) }));
    for (const f of files)
      if (!f.kind || f.size > PORTFOLIO_FILES[f.kind].maxBytes)
        return reply.code(400).send({ ok: false, reason: "file_not_allowed", file: f.name });
    const today = new Date(caller.now() + 7 * 3600_000).toISOString().slice(0, 10);
    if (b.onDate > today) return reply.code(400).send({ ok: false, reason: "future_date" });
    const isLearner = caller.ctx.role === "learner";
    if (isLearner ? b.status === "publish" : b.status === "submit")
      return reply.code(400).send({ ok: false, reason: "invalid_status" });
    const check = await caller.tenant(async (tx) => {
      if (isLearner) {
        const self = await selfLearner(tx, caller);
        if (!self || learnerIds.length !== 1 || learnerIds[0] !== self.id) return "cannot_add";
        const w = await viewerOf(tx, caller, self.id);
        if (!w || w.access.student !== "full") return "cannot_add";
      } else
        for (const l of learnerIds) {
          const w = await viewerOf(tx, caller, l);
          if (!w || w.viewer !== "school") return "not_found";
        }
      if (b.classId) {
        const n = (
          await sql<{ n: number }>`
            select count(*)::int as n from roster
             where class_id = ${b.classId} and learner_id = any(${learnerIds}::text[])`.execute(tx)
        ).rows[0]!.n;
        if (n !== learnerIds.length) return "not_in_class";
      }
      return null;
    });
    if (check)
      return reply
        .code(check === "not_found" ? 404 : check === "not_in_class" ? 400 : 403)
        .send({ ok: false, reason: check });
    if (files.length && !drive) return reply.code(409).send({ ok: false, reason: "no_storage" });
    // the Drive sessions first (no transaction is held over the network); ids only, never names
    const postId = randomUUID();
    const ups: {
      id: string;
      name: string;
      mime: string;
      size: number;
      kind: string;
      session: string;
    }[] = [];
    try {
      if (files.length) {
        const folder = await drive!.ensureFolder([
          "ogc-portfolio",
          caller.ctx.orgId,
          learnerIds.length === 1 ? learnerIds[0]! : "group",
        ]);
        for (const f of files) {
          const fid = randomUUID();
          const ext = /(\.[A-Za-z0-9]{1,8})$/.exec(f.name)?.[1]?.toLowerCase() ?? "";
          const mime = f.mime.split(";")[0]!.trim().toLowerCase();
          ups.push({
            id: fid,
            name: f.name,
            mime,
            size: f.size,
            kind: f.kind!,
            session: await drive!.startUpload(folder, `${fid}${ext}`, mime, f.size),
          });
        }
      }
    } catch (e) {
      req.log.warn({ drive: driveWhy(e) }, "portfolio: Drive upload session failed");
      return reply.code(502).send({ ok: false, reason: "storage_unreachable" });
    }
    const role = caller.ctx.role === "staff" ? "staff" : isLearner ? "learner" : "teacher";
    const status = b.status === "draft" ? "draft" : b.status === "submit" ? "pending" : "published";
    return caller.write<unknown>("POST /v1/portfolio/posts", b, async (tx) => {
      const at = new Date(caller.now());
      const year = b.classId
        ? (
            await tx
              .selectFrom("k12_class")
              .select("year_id")
              .where("class_id", "=", b.classId)
              .executeTakeFirst()
          )?.year_id
        : (
            await sql<{ year_id: string }>`
              select e.year_id from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
               where e.learner_id = ${learnerIds[0]!} limit 1`.execute(tx)
          ).rows[0]?.year_id;
      await tx
        .insertInto("k12_portfolio_post")
        .values({
          org_id: caller.ctx.orgId,
          id: postId,
          title: b.title,
          body: b.body || null,
          on_date: b.onDate,
          class_id: b.classId ?? null,
          year_id: year ?? null,
          status,
          share_students: b.shareStudents,
          share_families: b.shareFamilies,
          review_note: null,
          reviewed_by: null,
          reviewed_name: null,
          reviewed_at: null,
          published_at: status === "published" ? at : null,
          author_pid: caller.ctx.principalId,
          author_name: (await authorName(tx, caller)).slice(0, 120),
          author_role: role,
          created_at: at,
          updated_at: at,
          hidden_at: null,
        })
        .execute();
      await tx
        .insertInto("k12_portfolio_post_learner")
        .values(
          learnerIds.map((l) => ({ org_id: caller.ctx.orgId, post_id: postId, learner_id: l })),
        )
        .execute();
      let sort = 0;
      for (const u of ups)
        await tx
          .insertInto("k12_portfolio_media")
          .values({
            org_id: caller.ctx.orgId,
            id: u.id,
            post_id: postId,
            kind: u.kind as "photo",
            name: u.name,
            mime: u.mime,
            size: u.size,
            state: "uploading",
            session: u.session,
            drive_id: null,
            url: null,
            sort: sort++,
            created_at: at,
          })
          .execute();
      for (const l of b.links ?? [])
        await tx
          .insertInto("k12_portfolio_media")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            post_id: postId,
            kind: "link",
            name: (l.label || l.url).slice(0, 200),
            mime: null,
            size: null,
            state: "ready",
            session: null,
            drive_id: null,
            url: l.url,
            sort: 100 + sort++,
            created_at: at,
          })
          .execute();
      const row = (
        await sql<PostRow>`
          select ${POST_COLS} from k12_portfolio_post p left join class c on c.id = p.class_id
           where p.id = ${postId}`.execute(tx)
      ).rows;
      const post = (
        await materialize(
          tx,
          caller,
          row,
          isLearner ? "learner" : "school",
          isLearner ? learnerIds[0]! : null,
        )
      )[0]!;
      const out: PortfolioCreated = {
        post,
        uploads: ups.map((u) => ({ id: u.id, name: u.name, size: u.size })),
        chunk: PORTFOLIO_CHUNK,
      };
      return {
        status: 200,
        body: { ok: true, ...out },
        audit: {
          action: "portfolio:post",
          resource: { postId, learners: learnerIds.length },
          outcome: "allowed" as const,
          after: {
            status,
            shareStudents: b.shareStudents,
            shareFamilies: b.shareFamilies,
            files: ups.length,
            links: (b.links ?? []).length,
          },
        },
      };
    });
  });

  // a chunk of a file: only its post's author, in order
  app.secured(
    "PUT",
    "/v1/portfolio/files/:id/chunk",
    async (caller, req, reply) => {
      const fid = String((req.params as { id: string }).id);
      const offset = Number((req.query as { offset?: string }).offset);
      const bytes = req.body;
      if (
        !drive ||
        !UUID.test(fid) ||
        !Number.isInteger(offset) ||
        offset < 0 ||
        !Buffer.isBuffer(bytes) ||
        !bytes.length
      )
        return reply.code(400).send({ ok: false, reason: "invalid" });
      const f = await caller.tenant((tx) =>
        tx
          .selectFrom("k12_portfolio_media as f")
          .innerJoin("k12_portfolio_post as i", "i.id", "f.post_id")
          .select(["f.size", "f.received", "f.state", "f.session", "i.author_pid", "i.hidden_at"])
          .where("f.id", "=", fid)
          .where("f.kind", "<>", "link")
          .executeTakeFirst(),
      );
      if (!f || f.author_pid !== caller.ctx.principalId || f.hidden_at)
        return reply.code(404).send({ ok: false, reason: "not_found" });
      const size = Number(f.size);
      const received = Number(f.received);
      if (f.state === "ready") return reply.send({ ok: true, received: size, done: true });
      if (offset !== received)
        return reply.code(409).send({ ok: false, reason: "offset", received });
      const last = offset + bytes.length >= size;
      if (offset + bytes.length > size || (!last && bytes.length % (256 * 1024) !== 0))
        return reply.code(400).send({ ok: false, reason: "chunk_size" });
      let r: { received: number; fileId: string | null };
      try {
        r = await drive.putChunk(f.session!, bytes, offset, size);
      } catch (e) {
        req.log.warn({ drive: driveWhy(e) }, "portfolio: Drive chunk failed");
        return reply.code(502).send({ ok: false, reason: "storage_unreachable" });
      }
      let ready = false;
      if (r.fileId) {
        const st = await drive.stat(r.fileId).catch((e: unknown) => {
          req.log.warn({ drive: driveWhy(e) }, "portfolio: Drive stat failed");
          return null;
        });
        if (!st || st.size !== size)
          return reply.code(502).send({ ok: false, reason: "storage_mismatch" });
        ready = true;
      }
      return caller.write<unknown>(
        "PUT /v1/portfolio/files/:id/chunk",
        { fid, offset, n: bytes.length },
        async (tx) => {
          await tx
            .updateTable("k12_portfolio_media")
            .set(
              ready
                ? { state: "ready", received: size, drive_id: r.fileId, session: null }
                : { received: r.received },
            )
            .where("id", "=", fid)
            .execute();
          return {
            status: 200,
            body: { ok: true, received: ready ? size : r.received, done: ready },
            audit: {
              action: "portfolio:upload",
              resource: { fileId: fid },
              outcome: "allowed" as const,
              after: { received: ready ? size : r.received, done: ready },
            },
          };
        },
      );
    },
    { bodyLimit: PORTFOLIO_CHUNK + 1024 },
  );

  // a short link to read one file (img / video / audio / download)
  app.secured("POST", "/v1/portfolio/files/:id/link", async (caller, req, reply) => {
    const fid = String((req.params as { id: string }).id);
    if (!drive || !UUID.test(fid)) return reply.code(404).send({ ok: false, reason: "not_found" });
    const ok = await caller.tenant(async (tx) => {
      const f = await tx
        .selectFrom("k12_portfolio_media")
        .select(["state", "post_id", "kind"])
        .where("id", "=", fid)
        .executeTakeFirst();
      if (!f || f.state !== "ready" || f.kind === "link") return false;
      return !!(await postFor(tx, caller, f.post_id));
    });
    if (!ok) return reply.code(404).send({ ok: false, reason: "not_found" });
    return reply.send({ ok: true, url: mediaLink(caller.ctx.orgId, fid, caller.now()) });
  });

  const serve = async (
    token: string,
    thumb: boolean,
    req: {
      id: string;
      headers: Record<string, unknown>;
      log: { warn: (o: object, m: string) => void };
    },
    reply: import("fastify").FastifyReply,
  ) => {
    reply.header("cache-control", "private, max-age=600");
    const l = readLink(token, now());
    if (!l || !drive) return reply.code(404).send({ error: "not_found" });
    const f = await withTenant(
      db,
      { orgId: l.orgId, principalId: "portfolio-link", requestId: req.id },
      (tx) =>
        tx
          .selectFrom("k12_portfolio_media")
          .select(["drive_id", "mime", "name", "size"])
          .where("id", "=", l.fileId)
          .where("state", "=", "ready")
          .where("kind", "<>", "link")
          .executeTakeFirst(),
    );
    if (!f?.drive_id) return reply.code(404).send({ error: "not_found" });
    if (thumb) {
      const t = await drive.thumbnail(f.drive_id, 800).catch(() => null);
      if (!t) return reply.code(404).send({ error: "no_preview" });
      return reply.type(t.type).send(Buffer.from(t.bytes));
    }
    const range =
      typeof req.headers.range === "string" && /^bytes=\d*-\d*$/.test(req.headers.range)
        ? req.headers.range
        : undefined;
    const r = await drive.download(f.drive_id, range).catch((e: unknown) => {
      req.log.warn({ drive: driveWhy(e) }, "portfolio: Drive download failed");
      return null;
    });
    if (!r || !(r.status === 200 || r.status === 206) || !r.body)
      return reply.code(502).send({ error: "storage_unreachable" });
    const mime = f.mime ?? "application/octet-stream";
    reply.code(r.status).type(mime);
    for (const h of ["content-length", "content-range", "accept-ranges"]) {
      const v = r.headers.get(h);
      if (v) reply.header(h, v);
    }
    const inline = /^(image|video|audio)\//.test(mime) || mime === "application/pdf";
    reply.header(
      "content-disposition",
      `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    );
    reply.header("x-content-type-options", "nosniff");
    return reply.send(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream));
  };
  type P = { org: string; file: string; exp: string; sig: string };
  const tokenOf = (p: P) => `${p.org}/${p.file}/${p.exp}/${p.sig}`;
  app.get(
    "/v1/public/portfolio/media/:org/:file/:exp/:sig",
    { config: { public: true } },
    async (req, reply) => serve(tokenOf(req.params as P), false, req, reply),
  );
  // the same link, with /thumb in place of /media: Drive's preview (photos, PDFs, videos)
  app.get(
    "/v1/public/portfolio/thumb/:org/:file/:exp/:sig",
    { config: { public: true } },
    async (req, reply) => serve(tokenOf(req.params as P), true, req, reply),
  );

  // ── a post: edit, share, submit, publish, review, star, hide ───────────────────────────────
  const Act = z.discriminatedUnion("action", [
    z
      .object({
        action: z.literal("edit"),
        title: z.string().trim().min(1).max(200),
        body: z.string().trim().max(8000).optional(),
        onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        shareStudents: z.boolean(),
        shareFamilies: z.boolean(),
      })
      .strict(),
    z.object({ action: z.enum(["publish", "submit", "hide"]) }).strict(),
    z
      .object({
        action: z.literal("approve"),
        shareStudents: z.boolean(),
        shareFamilies: z.boolean(),
        note: z.string().trim().max(1000).optional(),
      })
      .strict(),
    z.object({ action: z.literal("return"), note: z.string().trim().min(1).max(1000) }).strict(),
    z.object({ action: z.enum(["star", "unstar"]), learnerId: z.string().regex(ID) }).strict(),
  ]);
  app.secured("POST", "/v1/portfolio/posts/:id", async (caller, req, reply) => {
    const postId = String((req.params as { id: string }).id);
    const B = Act.safeParse(req.body);
    if (!(await isK12(caller)) || !UUID.test(postId))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const a = B.data;
    const found = await caller.tenant(async (tx) => {
      const f = await postFor(tx, caller, postId);
      if (!f) return null;
      const files =
        a.action === "hide"
          ? await tx
              .selectFrom("k12_portfolio_media")
              .select("drive_id")
              .where("post_id", "=", postId)
              .execute()
          : [];
      return { ...f, files };
    });
    if (!found) return reply.code(404).send({ ok: false, reason: "not_found" });
    const { p, school, mine, views } = found;
    const learnerSelf = !school && mine && caller.ctx.role === "learner";
    const owner = (school && (mine || caller.ctx.role === "staff")) || learnerSelf;
    const fail = (reason: string, status = 403) => reply.code(status).send({ ok: false, reason });
    switch (a.action) {
      case "edit":
      case "hide":
        if (!owner) return fail("not_yours");
        break;
      case "publish":
        if (!owner || learnerSelf || p.status !== "draft") return fail("cannot_publish");
        break;
      case "submit":
        if (!learnerSelf || !["draft", "returned", "pending"].includes(p.status))
          return fail("cannot_submit");
        break;
      case "approve":
      case "return":
        if (!school || p.author_role !== "learner" || p.status !== "pending")
          return fail("cannot_review");
        break;
      case "star":
      case "unstar": {
        const w = views.get(a.learnerId);
        if (
          !w ||
          !(w.viewer === "school" || (w.viewer === "learner" && w.access.student === "full"))
        )
          return fail("cannot_star");
        break;
      }
    }
    if (a.action === "hide" && drive)
      for (const f of found.files)
        if (f.drive_id)
          await drive.trash(f.drive_id).catch((e: unknown) => {
            req.log.warn({ drive: driveWhy(e) }, "portfolio: Drive trash failed");
          });
    return caller.write<unknown>("POST /v1/portfolio/posts/:id", { postId, ...a }, async (tx) => {
      const at = new Date(caller.now());
      const upd = tx.updateTable("k12_portfolio_post").where("id", "=", postId);
      if (a.action === "edit")
        await upd
          .set({
            title: a.title,
            body: a.body || null,
            on_date: a.onDate,
            share_students: a.shareStudents,
            share_families: a.shareFamilies,
            // a student's published post goes back to their teacher once it changes
            ...(learnerSelf && p.status === "published"
              ? { status: "pending" as const, published_at: null }
              : {}),
            updated_at: at,
          })
          .execute();
      else if (a.action === "hide") await upd.set({ hidden_at: at, updated_at: at }).execute();
      else if (a.action === "publish")
        await upd.set({ status: "published", published_at: at, updated_at: at }).execute();
      else if (a.action === "submit")
        await upd.set({ status: "pending", updated_at: at }).execute();
      else if (a.action === "approve" || a.action === "return") {
        const me = await whoAmI(tx, caller);
        await upd
          .set({
            ...(a.action === "approve"
              ? {
                  status: "published" as const,
                  published_at: at,
                  share_students: a.shareStudents,
                  share_families: a.shareFamilies,
                  review_note: a.note || null,
                }
              : { status: "returned" as const, review_note: a.note }),
            reviewed_by: caller.ctx.principalId,
            reviewed_name: (me?.name ?? "—").slice(0, 120),
            reviewed_at: at,
            updated_at: at,
          })
          .execute();
      } else if (a.action === "star" || a.action === "unstar")
        await tx
          .updateTable("k12_portfolio_post_learner")
          .set({ starred: a.action === "star" })
          .where("post_id", "=", postId)
          .where("learner_id", "=", a.learnerId)
          .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: `portfolio:${a.action}`,
          resource: { postId },
          outcome: "allowed" as const,
          // what changed, never the text
          after:
            a.action === "edit" || a.action === "approve"
              ? { shareStudents: a.shareStudents, shareFamilies: a.shareFamilies }
              : {},
        },
      };
    });
  });

  // ── comments and hearts, one thread per (post, student) ────────────────────────────────────
  const threadOf = async (tx: TenantTx, c: Caller, postId: string, learnerId: string) => {
    const f = await postFor(tx, c, postId);
    const w = f?.views.get(learnerId);
    if (!f || !w || f.p.status !== "published") return null;
    // a learner writes on their own thread only (they see no other)
    return { f, w };
  };
  app.secured("POST", "/v1/portfolio/posts/:id/comments", async (caller, req, reply) => {
    const postId = String((req.params as { id: string }).id);
    const B = z
      .object({ learnerId: z.string().regex(ID), body: z.string().trim().min(1).max(2000) })
      .strict()
      .safeParse(req.body);
    if (!(await isK12(caller)) || !UUID.test(postId))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return caller.write<unknown>(
      "POST /v1/portfolio/posts/:id/comments",
      { postId, ...b },
      async (tx) => {
        const t = await threadOf(tx, caller, postId, b.learnerId);
        if (!t) return denied("comment", "not_found", 404, { postId });
        const n = (
          await sql<{ n: number }>`
            select count(*)::int as n from k12_portfolio_comment
             where author_pid = ${caller.ctx.principalId}
               and created_at > ${new Date(caller.now() - 86_400_000)}`.execute(tx)
        ).rows[0]!.n;
        if (t.w.viewer !== "school" && n >= COMMENTS_PER_DAY)
          return denied("comment", "too_many", 429, { postId });
        const id = randomUUID();
        await tx
          .insertInto("k12_portfolio_comment")
          .values({
            org_id: caller.ctx.orgId,
            id,
            post_id: postId,
            learner_id: b.learnerId,
            body: b.body,
            author_pid: caller.ctx.principalId,
            author_name: (await authorName(tx, caller)).slice(0, 120),
            author_role:
              caller.ctx.role === "learner"
                ? "learner"
                : caller.ctx.role === "guardian"
                  ? "guardian"
                  : caller.ctx.role === "staff"
                    ? "staff"
                    : "teacher",
            created_at: new Date(caller.now()),
            hidden_at: null,
          })
          .execute();
        return {
          status: 200,
          body: { ok: true, id },
          audit: {
            action: "portfolio:comment",
            resource: { postId, learnerId: b.learnerId },
            outcome: "allowed" as const,
          },
        };
      },
    );
  });
  app.secured("POST", "/v1/portfolio/comments/:id/hide", async (caller, req, reply) => {
    const cid = String((req.params as { id: string }).id);
    if (!(await isK12(caller)) || !UUID.test(cid))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    return caller.write<unknown>("POST /v1/portfolio/comments/:id/hide", { cid }, async (tx) => {
      const x = await tx
        .selectFrom("k12_portfolio_comment")
        .select(["post_id", "learner_id", "author_pid", "hidden_at"])
        .where("id", "=", cid)
        .executeTakeFirst();
      if (!x || x.hidden_at) return denied("comment-hide", "not_found", 404);
      const w = await viewerOf(tx, caller, x.learner_id);
      if (!w || !(x.author_pid === caller.ctx.principalId || w.viewer === "school"))
        return denied("comment-hide", "not_yours");
      await tx
        .updateTable("k12_portfolio_comment")
        .set({ hidden_at: new Date(caller.now()) })
        .where("id", "=", cid)
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: "portfolio:comment-hide",
          resource: { commentId: cid, postId: x.post_id },
          outcome: "allowed" as const,
        },
      };
    });
  });
  app.secured("POST", "/v1/portfolio/posts/:id/heart", async (caller, req, reply) => {
    const postId = String((req.params as { id: string }).id);
    const B = z
      .object({ learnerId: z.string().regex(ID), on: z.boolean() })
      .strict()
      .safeParse(req.body);
    if (!(await isK12(caller)) || !UUID.test(postId))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return caller.write<unknown>(
      "POST /v1/portfolio/posts/:id/heart",
      { postId, ...b },
      async (tx) => {
        const t = await threadOf(tx, caller, postId, b.learnerId);
        if (!t) return denied("heart", "not_found", 404, { postId });
        const key = {
          post_id: postId,
          learner_id: b.learnerId,
          principal_id: caller.ctx.principalId,
        };
        if (b.on)
          await tx
            .insertInto("k12_portfolio_reaction")
            .values({
              org_id: caller.ctx.orgId,
              ...key,
              author_name: (await authorName(tx, caller)).slice(0, 120),
              created_at: new Date(caller.now()),
            })
            .onConflict((oc) =>
              oc.columns(["org_id", "post_id", "learner_id", "principal_id"]).doNothing(),
            )
            .execute();
        else
          await tx
            .deleteFrom("k12_portfolio_reaction")
            .where("post_id", "=", postId)
            .where("learner_id", "=", b.learnerId)
            .where("principal_id", "=", caller.ctx.principalId)
            .execute();
        return {
          status: 200,
          body: { ok: true },
          audit: {
            action: "portfolio:heart",
            resource: { postId, learnerId: b.learnerId },
            outcome: "allowed" as const,
            after: { on: b.on },
          },
        };
      },
    );
  });

  // ── access per programme (ManageBac's Access & Permissions) ───────────────────────────────
  app.secured("GET", "/v1/portfolio/settings", async (caller, _req, reply) => {
    if (!(await isK12(caller)) || caller.ctx.role === "guardian" || caller.ctx.role === "learner")
      return reply.code(404).send({ error: "not_found" });
    return caller.tenant(async (tx): Promise<PortfolioSettings> => {
      const sc = await academicScope(tx, caller);
      const rows = (
        await sql<{
          id: string;
          name: string;
          student_access: Access["student"] | null;
          parent_access: Access["parent"] | null;
          share_students: boolean | null;
          share_families: boolean | null;
        }>`
          select g.id, g.name, s.student_access, s.parent_access, s.share_students, s.share_families
            from k12_programme g left join k12_portfolio_setting s on s.programme_id = g.id
           order by g.sort, g.name`.execute(tx)
      ).rows;
      return {
        canEdit: sc.all || sc.manager || sc.programmes.size > 0,
        storage: !!drive,
        programmes: rows.map((r) => ({
          id: r.id,
          name: r.name,
          studentAccess: r.student_access ?? DEFAULT.student,
          parentAccess: r.parent_access ?? DEFAULT.parent,
          shareStudents: r.share_students ?? DEFAULT.shareStudents,
          shareFamilies: r.share_families ?? DEFAULT.shareFamilies,
        })),
      };
    });
  });
  app.secured("PUT", "/v1/portfolio/settings", async (caller, req, reply) => {
    const B = z
      .object({
        programmeId: z.string().regex(UUID),
        studentAccess: z.enum(["full", "read", "none"]),
        parentAccess: z.enum(["read", "none"]),
        shareStudents: z.boolean(),
        shareFamilies: z.boolean(),
      })
      .strict()
      .safeParse(req.body);
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return caller.write<unknown>("PUT /v1/portfolio/settings", b, async (tx) => {
      const sc = await academicScope(tx, caller);
      if (!(sc.all || sc.manager || sc.programmes.has(b.programmeId)))
        return denied("settings", "not_your_programme", 403, { programmeId: b.programmeId });
      const v = {
        student_access: b.studentAccess,
        parent_access: b.parentAccess,
        share_students: b.shareStudents,
        share_families: b.shareFamilies,
        updated_by: caller.ctx.principalId,
        updated_at: new Date(caller.now()),
      };
      await tx
        .insertInto("k12_portfolio_setting")
        .values({ org_id: caller.ctx.orgId, programme_id: b.programmeId, ...v })
        .onConflict((oc) => oc.columns(["org_id", "programme_id"]).doUpdateSet(v))
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: "portfolio:settings",
          resource: { programmeId: b.programmeId },
          outcome: "allowed" as const,
          after: b,
        },
      };
    });
  });
}
