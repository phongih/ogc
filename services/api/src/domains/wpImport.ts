/*
 * WS-9 (owner 31/12): bring a WordPress site's news into the website — through its REST API
 * (/wp-json/wp/v2/, or ?rest_route= when pretty links are off), read only:
 *  - the categories the school chooses → news categories; categories given the same name are
 *    merged (WS-9b: "News" and "News (ko)" → one), invisible until a published post uses one;
 *  - their posts → news posts as DRAFTS (WS-5: someone sends them for review, another publishes);
 *    the HTML becomes WS-8 documents (wpHtml.ts) — never stored; WS-9b: the language comes from
 *    the address (/vi/ → Vietnamese, /en/ → English, /kr/ /ko/… → left out, else the default);
 *  - pictures (WS-9b: on the school's Shared Drive, not in the DB — the cover only, or the cover
 *    and the pictures in the text, or none);
 *  - a 301 table from every old address to the new one: served by the website as soon as the post
 *    is published, and given as files for the old server (Apache / nginx / CSV).
 * Long work is done in steps the page calls one after another (nginx waits ~15 s): each step
 * reads one page of posts, fetches pictures while time is left, and saves what is complete; a
 * step can stop anywhere and the next one carries on (what was saved is never fetched again).
 * WS-9b: "undo" deletes the imported posts that were never published (pictures stay on Drive and
 * are used again by a new import).
 * Every request to the other site goes through safeFetch (public https addresses only).
 */
import { createHash, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  richToText,
  type SiteImage,
  type SiteLang,
  type SiteWpCheck,
  type SiteWpView,
  type Txt,
} from "@ogc/contracts";
import type { Api, Caller } from "../server.js";
import type { TenantTx } from "../db.js";
import type { DriveClient } from "../gdrive.js";
import { checkUrl, FetchRefused, type Fetcher } from "../safeFetch.js";
import { sniffImage } from "./appearance.js";
import { cleanDoc } from "./siteDoc.js";
import { actorName } from "./workforceK12.js";
import { htmlText, htmlToRich, imagesOfHtml, oldPath, slugify, type WpImage } from "./wpHtml.js";

const MAX_IMAGE = 5 * 1024 * 1024;
const PER_STEP = 5;
const BUDGET_MS = 7_000;
const MAX_CATEGORIES = 30;

const canEdit = (c: Caller) =>
  c.ctx.role === "staff" && authorize(c.ctx, "brand:manage", { orgId: c.ctx.orgId }).allow;

class WpError extends Error {}
type Mode = "pretty" | "query";
type ImageMode = "none" | "covers" | "all";
const apiUrl = (source: string, mode: Mode, path: string, q: Record<string, string | number>) => {
  const qs = new URLSearchParams(
    Object.entries(q).map(([k, v]): [string, string] => [k, String(v)]),
  ).toString();
  return mode === "pretty"
    ? `${source}/wp-json/${path}${qs ? `?${qs}` : ""}`
    : `${source}/?rest_route=/${path}${qs ? `&${qs}` : ""}`;
};

/** the site's address as the importer keeps it: https, no query, no trailing slash */
function sourceOf(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    return null;
  }
  if (u.protocol === "http:") u.protocol = "https:";
  const path = u.pathname.replace(/\/(wp-json.*)?$/, "").replace(/\/+$/, "");
  return `https://${u.host}${path}`.slice(0, 200);
}

/** WS-9b: a post's language from its address (null: another language, left out) */
export function langOfLink(link: string, fallback: SiteLang): SiteLang | null {
  let seg = "";
  try {
    seg = (new URL(link).pathname.split("/")[1] ?? "").toLowerCase();
  } catch {
    return fallback;
  }
  if (seg === "vi") return "vi";
  if (seg === "en") return "en";
  if (/^(kr|ko|ja|jp|zh|cn|fr|de|es|ru|th)$/.test(seg)) return null;
  return fallback;
}

export function registerWpImport(
  app: Api,
  now: () => number,
  fetcher: Fetcher,
  drive: DriveClient | null,
): void {
  const json = async (url: string, timeoutMs = 6_000) => {
    let r;
    try {
      r = await fetcher(url, { maxBytes: 8 * 1024 * 1024, timeoutMs });
    } catch (e) {
      throw new WpError(e instanceof FetchRefused ? e.message : "unreachable");
    }
    let body: unknown = null;
    try {
      body = JSON.parse(r.body.toString("utf8"));
    } catch {
      /* not JSON */
    }
    return { status: r.status, headers: r.headers, body };
  };

  type WpCat = { id: number; name: string; slug: string; link: string; count: number };
  /** finds the REST API (pretty links, then ?rest_route=) and what there is to import */
  async function check(source: string): Promise<SiteWpCheck & { mode: Mode; cats: WpCat[] }> {
    try {
      checkUrl(source);
    } catch (e) {
      throw new WpError(e instanceof FetchRefused ? e.message : "bad_url");
    }
    let mode: Mode = "pretty";
    let root = await json(apiUrl(source, "pretty", "", {}));
    if (root.status !== 200 || !(root.body as { namespaces?: unknown })?.namespaces) {
      mode = "query";
      root = await json(apiUrl(source, "query", "", {}));
    }
    const ns = (root.body as { namespaces?: string[] } | null)?.namespaces;
    if (root.status !== 200 || !Array.isArray(ns)) throw new WpError("not_wordpress");
    if (!ns.includes("wp/v2")) throw new WpError("rest_disabled");
    const posts = await json(apiUrl(source, mode, "wp/v2/posts", { per_page: 1, _fields: "id" }));
    if (posts.status !== 200) throw new WpError("rest_disabled");
    const cats: WpCat[] = [];
    for (let page = 1; page <= 3; page++) {
      const r = await json(
        apiUrl(source, mode, "wp/v2/categories", {
          per_page: 100,
          page,
          _fields: "id,name,slug,link,count",
        }),
      );
      if (r.status !== 200 || !Array.isArray(r.body)) break;
      const xs = r.body as WpCat[];
      cats.push(...xs.map((c) => ({ ...c, id: Number(c.id), count: Number(c.count) || 0 })));
      if (xs.length < 100) break;
    }
    return {
      ok: true,
      mode,
      source,
      cats,
      drive: !!drive,
      name: htmlText(String((root.body as { name?: unknown }).name ?? "")).slice(0, 160),
      posts: Number(posts.headers["x-wp-total"]) || 0,
      categories: cats.map((c) => ({
        id: c.id,
        name: htmlText(String(c.name)).slice(0, 60),
        count: c.count,
      })),
    };
  }
  const fail = (reply: { code: (n: number) => { send: (b: unknown) => unknown } }, e: unknown) => {
    if (e instanceof WpError) return reply.code(422).send({ ok: false, reason: e.message });
    throw e;
  };

  // ── the view: the job and the redirect table ────────────────────────────────────────────
  const viewOf = async (tx: TenantTx): Promise<SiteWpView> => {
    const j = await tx.selectFrom("site_wp_import").selectAll().executeTakeFirst();
    const o = await sql<{ slug: string }>`
      select slug from public_org where org_id = ogc_current_org()`.execute(tx);
    const slug = o.rows[0]?.slug ?? null;
    const rs = await sql<{
      from_path: string;
      target_kind: string;
      title: unknown;
      name: unknown;
      slug: string | null;
      version: number | null;
    }>`
      select r.from_path, r.target_kind, p.title, c.name,
             coalesce(p.slug, c.slug) as slug, p.version
        from site_redirect r
        left join site_page p on r.target_kind = 'post' and p.id = r.target_id
        left join site_category c on r.target_kind = 'category' and c.id = r.target_id
       order by r.created_at, r.from_path
       limit 6000`.execute(tx);
    const t = (x: unknown) => {
      const v = x as Txt | null;
      return (v?.vi || v?.en || "").slice(0, 160);
    };
    return {
      slug,
      job: j
        ? {
            source: j.source,
            lang: j.lang as SiteLang,
            status: j.status as "running" | "done",
            total: j.total,
            imported: j.imported,
            images: j.images,
            skipped: j.skipped,
            imageMode: j.image_mode as ImageMode,
            warnings: (j.warnings as { what: string; reason: string }[]).slice(-50),
            startedBy: j.started_name,
            startedAt: j.started_at.toISOString(),
          }
        : null,
      redirects: rs.rows
        .filter((r) => r.slug)
        .map((r) => ({
          from: r.from_path,
          kind: r.target_kind as "post" | "category",
          title: t(r.target_kind === "post" ? r.title : r.name),
          to: !slug
            ? null
            : r.target_kind === "category"
              ? `/s/${slug}/tin-tuc?c=${r.slug}`
              : r.version !== null
                ? `/s/${slug}/tin-tuc/${r.slug}`
                : null,
        })),
    };
  };
  app.secured("GET", "/v1/site/wp-import", async (caller, _req, reply) => {
    if (!canEdit(caller)) return reply.code(403).send({ error: "access_policy" });
    return caller.tenant(viewOf);
  });

  const UrlBody = z.object({ url: z.string().min(4).max(300) }).strict();
  app.secured("POST", "/v1/site/wp-import/check", async (caller, req, reply) => {
    if (!canEdit(caller)) return reply.code(403).send({ error: "access_policy" });
    const B = UrlBody.safeParse(req.body);
    const source = B.success ? sourceOf(B.data.url) : null;
    if (!source) return reply.code(400).send({ ok: false, reason: "bad_url" });
    try {
      const r = await check(source);
      const out: SiteWpCheck = {
        ok: true,
        name: r.name,
        source: r.source,
        posts: r.posts,
        categories: r.categories,
        drive: r.drive,
      };
      return out;
    } catch (e) {
      return fail(reply, e);
    }
  });

  // ── start: the job, then the chosen categories (merged by name) and their redirects ──────
  const Start = z
    .object({
      url: z.string().min(4).max(300),
      lang: z.enum(["vi", "en"]),
      images: z.enum(["none", "covers", "all"]),
      categories: z
        .array(z.object({ id: z.number().int().positive(), target: z.string().max(60) }).strict())
        .max(300),
    })
    .strict();
  app.secured("POST", "/v1/site/wp-import/start", async (caller, req, reply) => {
    if (!canEdit(caller)) return reply.code(403).send({ error: "access_policy" });
    const B = Start.safeParse(req.body);
    const source = B.success ? sourceOf(B.data.url) : null;
    if (!B.success || !source) return reply.code(400).send({ ok: false, reason: "bad_url" });
    const { lang, images } = B.data;
    if (images !== "none" && !drive) return reply.code(422).send({ ok: false, reason: "no_drive" });
    const chosen = B.data.categories
      .map((c) => ({ id: c.id, target: c.target.replace(/\s+/g, " ").trim() }))
      .filter((c) => c.target);
    if (!chosen.length) return reply.code(422).send({ ok: false, reason: "no_categories" });
    let info: Awaited<ReturnType<typeof check>>;
    let total = 0;
    try {
      info = await check(source);
      const ids = chosen.map((c) => c.id).filter((id) => info.cats.some((x) => x.id === id));
      if (!ids.length) throw new WpError("no_categories");
      const r = await json(
        apiUrl(source, info.mode, "wp/v2/posts", {
          per_page: 1,
          categories: ids.join(","),
          _fields: "id",
        }),
      );
      total = Number(r.headers["x-wp-total"]) || 0;
    } catch (e) {
      return fail(reply, e);
    }
    const wanted = chosen.filter((c) => info.cats.some((x) => x.id === c.id));
    await caller.write<unknown>(
      "POST /v1/site/wp-import/start",
      { source, lang, images, categories: wanted },
      async (tx) => {
        const who = await actorName(tx, caller);
        const at = new Date(now());
        const row = {
          source,
          api_mode: info.mode,
          lang,
          page: 1,
          total,
          imported: 0,
          images: 0,
          skipped: 0,
          image_mode: images,
          cats: JSON.stringify(wanted.map((c) => c.id)),
          warnings: JSON.stringify([]),
          status: "running",
          started_name: who,
          started_at: at,
          updated_at: at,
        };
        await tx
          .insertInto("site_wp_import")
          .values({ org_id: caller.ctx.orgId, ...row })
          .onConflict((oc) => oc.column("org_id").doUpdateSet(row))
          .execute();
        // the categories: one per name (an existing one with that name is used again)
        const have = await tx.selectFrom("site_category").select(["id", "slug", "name"]).execute();
        const byName = new Map<string, string>();
        for (const h of have) {
          const n = h.name as Txt;
          for (const x of [n.vi, n.en]) if (x.trim()) byName.set(x.trim().toLowerCase(), h.id);
        }
        const slugs = new Set(have.map((h) => h.slug));
        let n = have.length;
        const warnings: { what: string; reason: string }[] = [];
        for (const c of wanted) {
          const key = c.target.toLowerCase();
          let id = byName.get(key);
          if (!id) {
            if (n >= MAX_CATEGORIES) {
              warnings.push({ what: c.target, reason: "too_many_categories" });
              continue;
            }
            let s = slugify(c.target) || `chuyen-muc-${c.id}`;
            for (let k = 2; slugs.has(s); k++) s = `${s.replace(/-\d+$/, "")}-${k}`;
            slugs.add(s);
            id = randomUUID();
            await tx
              .insertInto("site_category")
              .values({
                org_id: caller.ctx.orgId,
                id,
                slug: s,
                name: JSON.stringify({ vi: c.target, en: c.target }),
                sort: n++,
              })
              .execute();
            byName.set(key, id);
          }
          const local = id;
          await tx
            .insertInto("site_wp_item")
            .values({ org_id: caller.ctx.orgId, kind: "category", wp_id: c.id, local_id: local })
            .onConflict((oc) =>
              oc.columns(["org_id", "kind", "wp_id"]).doUpdateSet({ local_id: local }),
            )
            .execute();
          const wp = info.cats.find((x) => x.id === c.id)!;
          const from = oldPath(wp.link);
          if (from && from !== "/")
            await tx
              .insertInto("site_redirect")
              .values({
                org_id: caller.ctx.orgId,
                from_path: from,
                target_kind: "category",
                target_id: local,
                created_at: at,
              })
              .onConflict((oc) =>
                oc
                  .columns(["org_id", "from_path"])
                  .doUpdateSet({ target_kind: "category", target_id: local }),
              )
              .execute();
        }
        if (warnings.length)
          await tx
            .updateTable("site_wp_import")
            .set({ warnings: JSON.stringify(warnings) })
            .execute();
        return {
          status: 200,
          body: { ok: true, ...(await viewOf(tx)) },
          audit: {
            action: "brand:manage",
            resource: { wpImport: source, lang, images },
            outcome: "allowed" as const,
            after: { posts: total, categories: wanted.length },
          },
        };
      },
    );
  });

  // ── a step: one page of posts, as far as time allows ────────────────────────────────────
  type WpPost = {
    id: number;
    date: string;
    slug: string;
    link: string;
    title: { rendered: string };
    excerpt: { rendered: string };
    content: { rendered: string };
    categories: number[];
    featured_media: number;
  };
  type Got =
    { reason: string } | { id: string; fileId: string; type: string; size: number; sha256: string };
  /** tries the sizes of a picture, largest first, then keeps it on the Shared Drive */
  async function fetchToDrive(candidates: string[], folder: () => Promise<string>): Promise<Got> {
    let reason = "unreachable";
    for (const u of candidates.slice(0, 4)) {
      let bytes: Buffer;
      let type: string | null;
      try {
        const r = await fetcher(u, { maxBytes: MAX_IMAGE, timeoutMs: 5_000 });
        if (r.status !== 200) {
          reason = `http_${r.status}`;
          continue;
        }
        bytes = r.body;
        type = sniffImage(bytes);
        if (!type) {
          reason = "not_an_image";
          continue;
        }
      } catch (e) {
        reason = e instanceof FetchRefused ? e.message : "unreachable";
        continue;
      }
      try {
        const id = randomUUID();
        const ext = type === "image/png" ? ".png" : type === "image/webp" ? ".webp" : ".jpg";
        const session = await drive!.startUpload(await folder(), `${id}${ext}`, type, bytes.length);
        const put = await drive!.putChunk(session, bytes, 0, bytes.length);
        if (!put.fileId) return { reason: "drive" };
        return {
          id,
          fileId: put.fileId,
          type,
          size: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        };
      } catch {
        return { reason: "drive" };
      }
    }
    return { reason };
  }

  app.secured("POST", "/v1/site/wp-import/step", async (caller, _req, reply) => {
    if (!canEdit(caller)) return reply.code(403).send({ error: "access_policy" });
    const start = now();
    const job = await caller.tenant((tx) =>
      tx.selectFrom("site_wp_import").selectAll().executeTakeFirst(),
    );
    if (!job || job.status !== "running") return { ok: true, ...(await caller.tenant(viewOf)) };
    const mode = job.api_mode as Mode;
    const imageMode = (drive ? job.image_mode : "none") as ImageMode;
    const cats = (job.cats as number[]) ?? [];
    let posts: WpPost[] = [];
    let lastPage = false;
    try {
      const r = await json(
        apiUrl(job.source, mode, "wp/v2/posts", {
          per_page: PER_STEP,
          page: job.page,
          orderby: "date",
          order: "asc",
          ...(cats.length ? { categories: cats.join(",") } : {}),
          _fields: "id,date,slug,link,title,excerpt,content,categories,featured_media",
        }),
      );
      if (r.status === 400) lastPage = true;
      else if (r.status !== 200 || !Array.isArray(r.body)) throw new WpError("unreachable");
      else {
        posts = r.body as WpPost[];
        const pages = Number(r.headers["x-wp-totalpages"]) || job.page;
        lastPage = job.page >= pages;
      }
    } catch (e) {
      return fail(reply, e);
    }
    const known = await caller.tenant(async (tx) => ({
      posts: new Set(
        (
          await tx
            .selectFrom("site_wp_item")
            .select("wp_id")
            .where("kind", "=", "post")
            .where("wp_id", "in", posts.length ? posts.map((p) => p.id) : [-1])
            .execute()
        ).map((x) => Number(x.wp_id)),
      ),
      assets: new Map(
        (
          await tx.selectFrom("site_wp_asset").select(["src", "media_id", "drive_image"]).execute()
        ).map((a): [string, SiteImage | null] => [
          a.src,
          a.drive_image
            ? { kind: "drive", id: a.drive_image }
            : a.media_id
              ? { kind: "media", id: a.media_id }
              : null,
        ]),
      ),
    }));
    let folderId: string | null = null;
    const folder = async () =>
      (folderId ??= await drive!.ensureFolder(["ogc-site", caller.ctx.orgId]));
    // pictures of the posts to bring in, while time is left
    const got = new Map<string, Got>();
    const ready: { post: WpPost; lang: SiteLang; images: WpImage[]; cover: WpImage | null }[] = [];
    let skipped = 0;
    let stopped = false;
    for (const p of posts) {
      if (known.posts.has(p.id)) continue;
      const lang = langOfLink(p.link, job.lang as SiteLang);
      if (!lang) {
        skipped++;
        continue;
      }
      let cover: WpImage | null = null;
      if (imageMode !== "none" && p.featured_media > 0) {
        try {
          const m = await json(
            apiUrl(job.source, mode, `wp/v2/media/${Number(p.featured_media)}`, {
              _fields: "source_url,alt_text,media_details",
            }),
            5_000,
          );
          const b = m.body as {
            source_url?: string;
            alt_text?: string;
            media_details?: { sizes?: Record<string, { source_url: string; width: number }> };
          } | null;
          if (m.status === 200 && b?.source_url) {
            const sizes = Object.values(b.media_details?.sizes ?? {})
              .filter((s) => s.width <= 1600)
              .sort((x, y) => y.width - x.width)
              .map((s) => s.source_url);
            cover = {
              key: b.source_url,
              candidates: [...new Set([...sizes, b.source_url])].filter((u) =>
                /^https:\/\//.test(u),
              ),
              alt: String(b.alt_text ?? "").slice(0, 200),
            };
          }
        } catch {
          /* no cover */
        }
      }
      const images = imageMode === "all" ? imagesOfHtml(p.content.rendered, job.source) : [];
      for (const i of [...(cover ? [cover] : []), ...images]) {
        if (known.assets.has(i.key) || got.has(i.key)) continue;
        if (now() - start > BUDGET_MS) {
          stopped = true;
          break;
        }
        got.set(i.key, await fetchToDrive(i.candidates, folder));
      }
      if (stopped) break;
      ready.push({ post: p, lang, images, cover });
    }

    await caller.write<unknown>("POST /v1/site/wp-import/step", { page: job.page }, async (tx) => {
      await sql`select pg_advisory_xact_lock(hashtext(${`wp:${caller.ctx.orgId}`}))`.execute(tx);
      const who = await actorName(tx, caller);
      const at = new Date(now());
      const warnings = (
        ((await tx.selectFrom("site_wp_import").select("warnings").executeTakeFirst())?.warnings ??
          []) as { what: string; reason: string }[]
      ).slice(-200);
      // the pictures (on Drive; the DB keeps only where they are)
      let images = 0;
      const media = new Map(known.assets);
      for (const [src, r] of got) {
        let image: SiteImage | null = null;
        if ("reason" in r) warnings.push({ what: src.slice(0, 200), reason: r.reason });
        else {
          await tx
            .insertInto("site_drive_image")
            .values({
              org_id: caller.ctx.orgId,
              id: r.id,
              file_id: r.fileId,
              content_type: r.type as "image/jpeg" | "image/png" | "image/webp",
              size: r.size,
              sha256: r.sha256,
              created_at: at,
            })
            .execute();
          image = { kind: "drive", id: r.id };
          images++;
        }
        await tx
          .insertInto("site_wp_asset")
          .values({
            org_id: caller.ctx.orgId,
            src: src.slice(0, 1000),
            media_id: null,
            drive_image: image?.id ?? null,
            reason: "reason" in r ? r.reason.slice(0, 40) : null,
          })
          .onConflict((oc) => oc.columns(["org_id", "src"]).doNothing())
          .execute();
        media.set(src, image);
      }
      const catMap = new Map(
        (
          await tx
            .selectFrom("site_wp_item")
            .select(["wp_id", "local_id"])
            .where("kind", "=", "category")
            .execute()
        ).map((x) => [Number(x.wp_id), x.local_id]),
      );
      const slugs = new Set(
        (await tx.selectFrom("site_page").select("slug").execute()).map((x) => x.slug),
      );
      let imported = 0;
      for (const { post: p, lang, images: imgs, cover } of ready) {
        const done = await tx
          .selectFrom("site_wp_item")
          .select("local_id")
          .where("kind", "=", "post")
          .where("wp_id", "=", p.id)
          .executeTakeFirst();
        if (done) continue;
        const title = htmlText(p.title.rendered).slice(0, 160) || `WordPress #${p.id}`;
        const map = new Map(imgs.map((i) => [i.key, media.get(i.key) ?? null]));
        let docs = htmlToRich(p.content.rendered, job.source, map).slice(0, 50);
        const blocks = (ds: typeof docs) =>
          ds.map((d, i) => ({
            id: i ? `body-${i + 1}` : "body",
            kind: "text",
            align: "left",
            text: { vi: "", en: "", [lang]: richToText(d).slice(0, 4000) },
            rich: { vi: null, en: null, [lang]: d },
          }));
        let clean = cleanDoc({ v: 1, blocks: blocks(docs) });
        if ("error" in clean) {
          // what the website does not accept is kept as plain paragraphs
          warnings.push({ what: title, reason: "plain_text" });
          const text = htmlText(p.content.rendered);
          docs = (text.match(/[\s\S]{1,3500}(?:\s|$)/g) ?? []).slice(0, 50).map((t) => ({
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: t.trim() }] }],
          }));
          clean = cleanDoc({ v: 1, blocks: blocks(docs) });
          if ("error" in clean) {
            warnings.push({ what: title, reason: "skipped" });
            continue;
          }
        }
        let slug = slugify(decodeSafe(p.slug) || title) || `bai-${p.id}`;
        for (
          let k = 2;
          slugs.has(slug) || ["tin-tuc", "news", "en", "su-kien", "events"].includes(slug);
          k++
        )
          slug = `${slug.replace(/-\d+$/, "").slice(0, 54)}-${k}`;
        slugs.add(slug);
        const id = randomUUID();
        const excerpt = htmlText(p.excerpt.rendered)
          .replace(/\s*(\[…\]|\[\.\.\.\]|…|Read more|Đọc tiếp|Xem thêm)\s*$/i, "")
          .slice(0, 400);
        const txt = (s: string) =>
          JSON.stringify({ vi: lang === "vi" ? s : "", en: lang === "en" ? s : "" });
        const coverImg = cover ? (media.get(cover.key) ?? null) : null;
        const cat = (p.categories ?? []).map((c) => catMap.get(c)).find(Boolean) ?? null;
        await tx
          .insertInto("site_page")
          .values({
            org_id: caller.ctx.orgId,
            id,
            kind: "post",
            slug,
            title: txt(title),
            description: txt(excerpt.slice(0, 300)),
            share_image: null,
            category_id: cat,
            post_date: /^\d{4}-\d{2}-\d{2}/.test(p.date) ? p.date.slice(0, 10) : null,
            cover: coverImg ? JSON.stringify(coverImg) : null,
            excerpt: txt(excerpt),
            event: null,
            doc: JSON.stringify(clean.doc),
            version: null,
            created_at: at,
            updated_by: caller.ctx.principalId,
            updated_name: who,
            updated_at: at,
          })
          .execute();
        await tx
          .insertInto("site_wp_item")
          .values({ org_id: caller.ctx.orgId, kind: "post", wp_id: p.id, local_id: id })
          .execute();
        const from = oldPath(p.link);
        if (from && from !== "/")
          await tx
            .insertInto("site_redirect")
            .values({
              org_id: caller.ctx.orgId,
              from_path: from,
              target_kind: "post",
              target_id: id,
              created_at: at,
            })
            .onConflict((oc) =>
              oc
                .columns(["org_id", "from_path"])
                .doUpdateSet({ target_id: id, target_kind: "post" }),
            )
            .execute();
        imported++;
      }
      const pageDone =
        !stopped &&
        posts.every(
          (p) =>
            known.posts.has(p.id) ||
            !langOfLink(p.link, job.lang as SiteLang) ||
            ready.some((r) => r.post.id === p.id),
        );
      await tx
        .updateTable("site_wp_import")
        .set((e) => ({
          imported: e("imported", "+", imported),
          images: e("images", "+", images),
          // posts of another language are counted once, when their page is done
          skipped: e("skipped", "+", pageDone ? skipped : 0),
          warnings: JSON.stringify(warnings.slice(-200)),
          page: pageDone ? job.page + 1 : job.page,
          status: pageDone && (lastPage || posts.length < PER_STEP) ? "done" : "running",
          updated_at: at,
        }))
        .execute();
      return {
        status: 200,
        body: { ok: true, ...(await viewOf(tx)) },
        audit: {
          action: "brand:manage",
          resource: { wpImport: job.source, page: job.page },
          outcome: "allowed" as const,
          after: { imported, images, skipped },
        },
      };
    });
  });

  // ── WS-9b: undo — the imported posts never published go; the job is forgotten ──────────────
  app.secured("POST", "/v1/site/wp-import/undo", async (caller, _req, reply) => {
    if (!canEdit(caller)) return reply.code(403).send({ error: "access_policy" });
    await caller.write<unknown>("POST /v1/site/wp-import/undo", {}, async (tx) => {
      await sql`select pg_advisory_xact_lock(hashtext(${`wp:${caller.ctx.orgId}`}))`.execute(tx);
      // a post published at least once has versions: it stays (with its redirect)
      const gone = await sql<{ id: string }>`
        delete from site_page p
         using site_wp_item i
         where i.kind = 'post' and i.local_id = p.id
           and not exists (select 1 from site_page_version v where v.page_id = p.id)
        returning p.id`.execute(tx);
      const ids = gone.rows.map((r) => r.id);
      if (ids.length) {
        await tx.deleteFrom("site_wp_item").where("local_id", "in", ids).execute();
        await tx
          .deleteFrom("site_redirect")
          .where("target_kind", "=", "post")
          .where("target_id", "in", ids)
          .execute();
      }
      // categories made by the import that no post uses any more
      const cats = await sql<{ id: string }>`
        delete from site_category c
         using site_wp_item i
         where i.kind = 'category' and i.local_id = c.id
           and not exists (select 1 from site_page p where p.category_id = c.id)
        returning c.id`.execute(tx);
      const cids = cats.rows.map((r) => r.id);
      if (cids.length) {
        await tx.deleteFrom("site_wp_item").where("local_id", "in", cids).execute();
        await tx
          .deleteFrom("site_redirect")
          .where("target_kind", "=", "category")
          .where("target_id", "in", cids)
          .execute();
      }
      await tx.deleteFrom("site_wp_import").execute();
      return {
        status: 200,
        body: { ok: true, posts: ids.length, categories: cids.length, ...(await viewOf(tx)) },
        audit: {
          action: "brand:manage",
          resource: { wpImport: "undo" },
          outcome: "allowed" as const,
          after: { posts: ids.length, categories: cids.length },
        },
      };
    });
  });
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
