/*
 * SP-5a (owner 30/12): student portfolios, after ManageBac's portfolio (help centre, no code).
 *
 *  - Who sees: the learner's school side (as the Student Profile: staff, their teachers, the
 *    programme's coordinators); their parents; the learner. Each item has one of three privacy
 *    levels: all (student, parents, teachers), family (parents, teachers), school (teachers).
 *  - Per programme (ManageBac's Access & Permissions): students full / read / none; parents read /
 *    none; the default privacy. A learner with full access adds items and edits their own.
 *  - Who adds: the school side (owner 30/12: the learner's teachers, the homeroom teacher, staff)
 *    and the learner. Teachers edit their own items; staff edit any. Hiding never deletes: the
 *    item is hidden and its files go to Drive's trash.
 *  - Files go to the school's Shared Drive (gdrive.ts): the browser sends 4 MiB chunks, the API
 *    forwards each to a resumable session it keeps. An item with files shows once they are ready
 *    (its author sees it uploading).
 *  - Reading a file: a short link signed by this process (30 minutes) so <img> and <video> can
 *    stream with Range; the link names one file of one organization and nothing else.
 */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import { sql } from "kysely";
import { z } from "zod";
import {
  PORTFOLIO_CHUNK,
  PORTFOLIO_FILES,
  PORTFOLIO_KINDS,
  PORTFOLIO_MAX_FILES,
  PORTFOLIO_PRIVACIES,
  type PortfolioCreated,
  type PortfolioItem,
  type PortfolioPrivacy,
  type PortfolioSettings,
  type PortfolioView,
} from "@ogc/contracts";
import { withTenant, type Db, type TenantTx } from "../db.js";
import type { DriveClient } from "../gdrive.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";
import { whoAmI } from "./contactBook.js";
import { profileSide } from "./studentProfile.js";

const LINK_KEY = randomBytes(32);
const LINK_MS = 30 * 60_000;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Viewer = "school" | "guardian" | "learner";
type Access = {
  student: "full" | "read" | "none";
  parent: "read" | "none";
  privacy: PortfolioPrivacy;
};
const DEFAULT: Access = { student: "full", parent: "read", privacy: "family" };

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

/** the access the learner's current programmes give (the most open one when several) */
async function accessOf(tx: TenantTx, learnerId: string): Promise<Access> {
  const rows = (
    await sql<{
      student_access: Access["student"] | null;
      parent_access: Access["parent"] | null;
      default_privacy: PortfolioPrivacy | null;
    }>`
      select s.student_access, s.parent_access, s.default_privacy
        from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
        left join k12_portfolio_setting s on s.programme_id = y.programme_id
       where e.learner_id = ${learnerId}`.execute(tx)
  ).rows;
  if (!rows.length) return DEFAULT;
  const rank = { none: 0, read: 1, full: 2 } as const;
  let out: Access | null = null;
  for (const r of rows) {
    const a: Access = {
      student: r.student_access ?? DEFAULT.student,
      parent: r.parent_access ?? DEFAULT.parent,
      privacy: r.default_privacy ?? DEFAULT.privacy,
    };
    if (!out) out = a;
    else
      out = {
        student: rank[a.student] > rank[out.student] ? a.student : out.student,
        parent: a.parent === "read" || out.parent === "read" ? "read" : "none",
        privacy: out.privacy,
      };
  }
  return out!;
}

/** who the caller is for this learner's portfolio; null = nothing to see */
async function viewerOf(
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
const sees = (v: Viewer, p: PortfolioPrivacy) =>
  v === "school" || p === "all" || (v === "guardian" && p === "family");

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

  const itemsOf = async (
    tx: TenantTx,
    c: Caller,
    learnerId: string,
    viewer: Viewer,
  ): Promise<PortfolioItem[]> => {
    const rows = await tx
      .selectFrom("k12_portfolio_item as i")
      .leftJoin("class as k", "k.id", "i.class_id")
      .selectAll("i")
      .select("k.name as class_name")
      .where("i.learner_id", "=", learnerId)
      .where("i.hidden_at", "is", null)
      .orderBy("i.on_date", "desc")
      .orderBy("i.created_at", "desc")
      .execute();
    const files = rows.length
      ? await tx
          .selectFrom("k12_portfolio_file")
          .select(["id", "item_id", "name", "mime", "size", "state", "received", "created_at"])
          .where(
            "item_id",
            "in",
            rows.map((r) => r.id),
          )
          .orderBy("created_at")
          .execute()
      : [];
    const pid = c.ctx.principalId;
    return rows
      .filter((r) => sees(viewer, r.privacy))
      .flatMap((r): PortfolioItem[] => {
        const fs = files.filter((f) => f.item_id === r.id);
        const mine = r.author_pid === pid;
        // an item still uploading shows to its author only
        if (fs.some((f) => f.state !== "ready") && !mine) return [];
        return [
          {
            id: r.id,
            kind: r.kind,
            title: r.title,
            body: r.body,
            url: r.url,
            onDate: ymd(r.on_date),
            privacy: r.privacy,
            classId: r.class_id,
            className: r.class_name ?? null,
            starred: r.starred,
            author: r.author_name,
            authorRole: r.author_role,
            canEdit:
              (viewer === "school" && (mine || c.ctx.role === "staff")) ||
              (viewer === "learner" && mine),
            files: fs.map((f) => ({
              id: f.id,
              name: f.name,
              mime: f.mime,
              size: Number(f.size),
              state: f.state,
              received: Number(f.received),
            })),
            createdAt: new Date(r.created_at).toISOString(),
          },
        ];
      });
  };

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
      return {
        learner: { id: l.id, name: l.display_name },
        viewer: w.viewer,
        canAdd: w.viewer === "school" || (w.viewer === "learner" && w.access.student === "full"),
        privacies: [...PORTFOLIO_PRIVACIES],
        defaultPrivacy: w.access.privacy,
        storage: !!drive,
        classes,
        items: await itemsOf(tx, caller, id, w.viewer),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  const FileIn = z
    .object({
      name: z.string().trim().min(1).max(200),
      mime: z.string().min(3).max(120),
      size: z.number().int().min(1),
    })
    .strict();
  const ItemIn = z
    .object({
      kind: z.enum(PORTFOLIO_KINDS),
      title: z.string().trim().min(1).max(200),
      body: z.string().trim().max(8000).optional(),
      url: z.string().trim().url().max(1000).startsWith("https://").optional(),
      onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      privacy: z.enum(PORTFOLIO_PRIVACIES),
      classId: z.string().max(64).optional(),
      files: z.array(FileIn).max(PORTFOLIO_MAX_FILES).optional(),
    })
    .strict();

  app.secured("POST", "/v1/portfolio/:learnerId/items", async (caller, req, reply) => {
    const id = String((req.params as { learnerId: string }).learnerId);
    if (!(await isK12(caller)) || !ID.test(id))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = ItemIn.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    const files = b.files ?? [];
    const kind = b.kind;
    const fileRule =
      kind === "photo" || kind === "file" || kind === "video" ? PORTFOLIO_FILES[kind] : null;
    if (fileRule ? !files.length : files.length)
      return reply.code(400).send({ ok: false, reason: "files_mismatch" });
    if (kind === "link" && !b.url)
      return reply.code(400).send({ ok: false, reason: "url_required" });
    for (const f of files)
      if (!fileRule!.mimes.includes(f.mime) || f.size > fileRule!.maxBytes)
        return reply.code(400).send({ ok: false, reason: "file_not_allowed", file: f.name });
    const today = new Date(caller.now() + 7 * 3600_000).toISOString().slice(0, 10);
    if (b.onDate > today) return reply.code(400).send({ ok: false, reason: "future_date" });
    const w = await caller.tenant(async (tx) => {
      const v = await viewerOf(tx, caller, id);
      if (!v) return null;
      if (b.classId) {
        const inClass = await tx
          .selectFrom("roster")
          .select("class_id")
          .where("class_id", "=", b.classId)
          .where("learner_id", "=", id)
          .executeTakeFirst();
        if (!inClass) return { ...v, badClass: true };
      }
      return { ...v, badClass: false };
    });
    if (!w) return reply.code(404).send({ ok: false, reason: "not_found" });
    if (w.badClass) return reply.code(400).send({ ok: false, reason: "not_in_class" });
    if (!(w.viewer === "school" || (w.viewer === "learner" && w.access.student === "full")))
      return reply.code(403).send({ ok: false, reason: "cannot_add" });
    if (files.length && !drive) return reply.code(409).send({ ok: false, reason: "no_storage" });
    // the Drive sessions first (no transaction is held over the network)
    const itemId = randomUUID();
    const ups: { id: string; name: string; mime: string; size: number; session: string }[] = [];
    try {
      if (files.length) {
        const folder = await drive!.ensureFolder(["ogc-portfolio", caller.ctx.orgId, id]);
        for (const f of files) {
          const fid = randomUUID();
          const ext = /(\.[A-Za-z0-9]{1,8})$/.exec(f.name)?.[1]?.toLowerCase() ?? "";
          ups.push({
            id: fid,
            name: f.name,
            mime: f.mime,
            size: f.size,
            session: await drive!.startUpload(folder, `${fid}${ext}`, f.mime, f.size),
          });
        }
      }
    } catch {
      return reply.code(502).send({ ok: false, reason: "storage_unreachable" });
    }
    const role =
      caller.ctx.role === "staff" ? "staff" : caller.ctx.role === "learner" ? "learner" : "teacher";
    return caller.write<unknown>(
      "POST /v1/portfolio/:learnerId/items",
      { learnerId: id, ...b },
      async (tx) => {
        const now = new Date(caller.now());
        const author =
          role === "learner"
            ? ((
                await tx
                  .selectFrom("learner")
                  .select("display_name")
                  .where("id", "=", id)
                  .executeTakeFirst()
              )?.display_name ?? "—")
            : ((await whoAmI(tx, caller))?.name ?? "—");
        await tx
          .insertInto("k12_portfolio_item")
          .values({
            org_id: caller.ctx.orgId,
            id: itemId,
            learner_id: id,
            kind,
            title: b.title,
            body: b.body || null,
            url: b.url ?? null,
            on_date: b.onDate,
            privacy: b.privacy,
            class_id: b.classId ?? null,
            author_pid: caller.ctx.principalId,
            author_name: author.slice(0, 120),
            author_role: role,
            created_at: now,
            updated_at: now,
          })
          .execute();
        for (const u of ups)
          await tx
            .insertInto("k12_portfolio_file")
            .values({
              org_id: caller.ctx.orgId,
              id: u.id,
              item_id: itemId,
              name: u.name,
              mime: u.mime,
              size: u.size,
              state: "uploading",
              session: u.session,
              created_at: now,
            })
            .execute();
        const item = (await itemsOf(tx, caller, id, w.viewer)).find((x) => x.id === itemId)!;
        const out: PortfolioCreated = {
          item,
          uploads: ups.map((u) => ({ id: u.id, name: u.name, size: u.size })),
          chunk: PORTFOLIO_CHUNK,
        };
        return {
          status: 200,
          body: { ok: true, ...out },
          audit: {
            action: "portfolio:add",
            resource: { learnerId: id, itemId },
            outcome: "allowed" as const,
            after: { kind, privacy: b.privacy, files: ups.length },
          },
        };
      },
    );
  });

  // a chunk of a file: only its item's author, in order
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
          .selectFrom("k12_portfolio_file as f")
          .innerJoin("k12_portfolio_item as i", "i.id", "f.item_id")
          .select(["f.size", "f.received", "f.state", "f.session", "i.author_pid", "i.hidden_at"])
          .where("f.id", "=", fid)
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
      } catch {
        return reply.code(502).send({ ok: false, reason: "storage_unreachable" });
      }
      let ready = false;
      if (r.fileId) {
        const st = await drive.stat(r.fileId).catch(() => null);
        if (!st || st.size !== size)
          return reply.code(502).send({ ok: false, reason: "storage_mismatch" });
        ready = true;
      }
      return caller.write<unknown>(
        "PUT /v1/portfolio/files/:id/chunk",
        { fid, offset, n: bytes.length },
        async (tx) => {
          await tx
            .updateTable("k12_portfolio_file")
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

  // a short link to read one file (img / video / download)
  app.secured("POST", "/v1/portfolio/files/:id/link", async (caller, req, reply) => {
    const fid = String((req.params as { id: string }).id);
    if (!drive || !UUID.test(fid)) return reply.code(404).send({ ok: false, reason: "not_found" });
    const ok = await caller.tenant(async (tx) => {
      const f = await tx
        .selectFrom("k12_portfolio_file as f")
        .innerJoin("k12_portfolio_item as i", "i.id", "f.item_id")
        .select(["f.state", "i.learner_id", "i.privacy", "i.hidden_at"])
        .where("f.id", "=", fid)
        .executeTakeFirst();
      if (!f || f.state !== "ready" || f.hidden_at) return false;
      const w = await viewerOf(tx, caller, f.learner_id);
      return !!w && sees(w.viewer, f.privacy);
    });
    if (!ok) return reply.code(404).send({ ok: false, reason: "not_found" });
    return reply.send({ ok: true, url: mediaLink(caller.ctx.orgId, fid, caller.now()) });
  });

  const serve = async (
    token: string,
    thumb: boolean,
    req: { id: string; headers: Record<string, unknown> },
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
          .selectFrom("k12_portfolio_file")
          .select(["drive_id", "mime", "name", "size"])
          .where("id", "=", l.fileId)
          .where("state", "=", "ready")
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
    const r = await drive.download(f.drive_id, range).catch(() => null);
    if (!r || !(r.status === 200 || r.status === 206) || !r.body)
      return reply.code(502).send({ error: "storage_unreachable" });
    reply.code(r.status).type(f.mime);
    for (const h of ["content-length", "content-range", "accept-ranges"]) {
      const v = r.headers.get(h);
      if (v) reply.header(h, v);
    }
    const inline = /^(image|video)\//.test(f.mime) || f.mime === "application/pdf";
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

  const Act = z.discriminatedUnion("action", [
    z
      .object({
        action: z.literal("edit"),
        title: z.string().trim().min(1).max(200),
        body: z.string().trim().max(8000).optional(),
        onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        privacy: z.enum(PORTFOLIO_PRIVACIES),
        classId: z.string().max(64).nullable().optional(),
      })
      .strict(),
    z.object({ action: z.enum(["star", "unstar", "hide"]) }).strict(),
  ]);
  app.secured("POST", "/v1/portfolio/items/:id", async (caller, req, reply) => {
    const iid = String((req.params as { id: string }).id);
    const B = Act.safeParse(req.body);
    if (!(await isK12(caller)) || !UUID.test(iid))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const a = B.data;
    const found = await caller.tenant(async (tx) => {
      const it = await tx
        .selectFrom("k12_portfolio_item")
        .select(["learner_id", "author_pid", "privacy", "hidden_at"])
        .where("id", "=", iid)
        .executeTakeFirst();
      if (!it || it.hidden_at) return null;
      const w = await viewerOf(tx, caller, it.learner_id);
      if (!w || !sees(w.viewer, it.privacy)) return null;
      const mine = it.author_pid === caller.ctx.principalId;
      const may =
        a.action === "star" || a.action === "unstar"
          ? w.viewer === "school" || (w.viewer === "learner" && w.access.student === "full")
          : (w.viewer === "school" && (mine || caller.ctx.role === "staff")) ||
            (w.viewer === "learner" && mine && w.access.student === "full");
      const files =
        a.action === "hide"
          ? await tx
              .selectFrom("k12_portfolio_file")
              .select("drive_id")
              .where("item_id", "=", iid)
              .execute()
          : [];
      return { it, may, files };
    });
    if (!found) return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!found.may) return reply.code(403).send({ ok: false, reason: "not_yours" });
    if (a.action === "hide" && drive)
      for (const f of found.files) if (f.drive_id) await drive.trash(f.drive_id).catch(() => {});
    return caller.write<unknown>("POST /v1/portfolio/items/:id", { iid, ...a }, async (tx) => {
      const now = new Date(caller.now());
      if (a.action === "edit") {
        if (a.classId) {
          const inClass = await tx
            .selectFrom("roster")
            .select("class_id")
            .where("class_id", "=", a.classId)
            .where("learner_id", "=", found.it.learner_id)
            .executeTakeFirst();
          if (!inClass)
            return {
              status: 400,
              body: { ok: false, reason: "not_in_class" },
              audit: {
                action: "portfolio:edit",
                resource: { itemId: iid },
                outcome: "denied" as const,
                reason: "not_in_class",
              },
            };
        }
        await tx
          .updateTable("k12_portfolio_item")
          .set({
            title: a.title,
            body: a.body || null,
            on_date: a.onDate,
            privacy: a.privacy,
            ...(a.classId !== undefined ? { class_id: a.classId } : {}),
            updated_at: now,
          })
          .where("id", "=", iid)
          .execute();
      } else
        await tx
          .updateTable("k12_portfolio_item")
          .set(
            a.action === "hide"
              ? { hidden_at: now, updated_at: now }
              : { starred: a.action === "star", updated_at: now },
          )
          .where("id", "=", iid)
          .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: `portfolio:${a.action}`,
          resource: { itemId: iid, learnerId: found.it.learner_id },
          outcome: "allowed" as const,
          // what changed, never the text
          after: a.action === "edit" ? { privacy: a.privacy, onDate: a.onDate } : {},
        },
      };
    });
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
          student_access: string | null;
          parent_access: string | null;
          default_privacy: string | null;
        }>`
          select g.id, g.name, s.student_access, s.parent_access, s.default_privacy
            from k12_programme g left join k12_portfolio_setting s on s.programme_id = g.id
           order by g.sort, g.name`.execute(tx)
      ).rows;
      return {
        canEdit: sc.all || sc.manager || sc.programmes.size > 0,
        storage: !!drive,
        programmes: rows.map((r) => ({
          id: r.id,
          name: r.name,
          studentAccess: (r.student_access ?? DEFAULT.student) as Access["student"],
          parentAccess: (r.parent_access ?? DEFAULT.parent) as Access["parent"],
          defaultPrivacy: (r.default_privacy ?? DEFAULT.privacy) as PortfolioPrivacy,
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
        defaultPrivacy: z.enum(PORTFOLIO_PRIVACIES),
      })
      .strict()
      .safeParse(req.body);
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return caller.write<unknown>("PUT /v1/portfolio/settings", b, async (tx) => {
      const sc = await academicScope(tx, caller);
      if (!(sc.all || sc.manager || sc.programmes.has(b.programmeId)))
        return {
          status: 403,
          body: { ok: false, reason: "not_your_programme" },
          audit: {
            action: "portfolio:settings",
            resource: { programmeId: b.programmeId },
            outcome: "denied" as const,
            reason: "scope",
          },
        };
      const v = {
        student_access: b.studentAccess,
        parent_access: b.parentAccess,
        default_privacy: b.defaultPrivacy,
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

const ymd = (d: unknown): string => {
  if (typeof d === "string") return d.slice(0, 10);
  const x = d as Date;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};
