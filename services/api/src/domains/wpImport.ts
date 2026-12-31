/*
 * WS-9 (owner 31/12): bring a WordPress site's news into the website — through its REST API
 * (/wp-json/wp/v2/, or ?rest_route= when pretty links are off), read only:
 *  - categories → news categories (invisible to visitors until a published post uses one);
 *  - posts → news posts as DRAFTS (WS-5: someone sends them for review, another person publishes);
 *    the HTML becomes WS-8 documents (wpHtml.ts) — never stored; the featured picture becomes the
 *    cover, pictures in the text go to the school's library (sizes up to 1.5 MB);
 *  - a 301 table from every old address to the new one: served by the website as soon as the post
 *    is published, and given as files for the old server (Apache / nginx / CSV).
 * Long work is done in steps the page calls one after another (nginx waits ~15 s): each step
 * reads one page of posts, fetches pictures while time is left, and saves what is complete; a
 * step can stop anywhere and the next one carries on (what was saved is never fetched again).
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
import { checkUrl, FetchRefused, type Fetcher } from "../safeFetch.js";
import { sniffImage } from "./appearance.js";
import { cleanDoc } from "./siteDoc.js";
import { actorName } from "./workforceK12.js";
import { htmlText, htmlToRich, imagesOfHtml, oldPath, slugify, type WpImage } from "./wpHtml.js";

const MAX_IMAGE = 1_572_864; // the library's limit (media.ts)
const MAX_IMAGES = 300;
const PER_STEP = 5;
const BUDGET_MS = 7_000;

const canEdit = (c: Caller) =>
  c.ctx.role === "staff" && authorize(c.ctx, "brand:manage", { orgId: c.ctx.orgId }).allow;

class WpError extends Error {}
type Mode = "pretty" | "query";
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

export function registerWpImport(app: Api, now: () => number, fetcher: Fetcher): void {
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

  /** finds the REST API (pretty links, then ?rest_route=) and what there is to import */
  async function check(source: string): Promise<SiteWpCheck & { mode: Mode }> {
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
    const cats = await json(
      apiUrl(source, mode, "wp/v2/categories", { per_page: 100, _fields: "id,name,count" }),
    );
    return {
      ok: true,
      mode,
      source,
      name: String((root.body as { name?: unknown }).name ?? "").slice(0, 160),
      posts: Number(posts.headers["x-wp-total"]) || 0,
      categories: Array.isArray(cats.body)
        ? (cats.body as { name: string; count: number }[])
            .map((c) => ({
              name: htmlText(String(c.name)).slice(0, 60),
              count: Number(c.count) || 0,
            }))
            .slice(0, 100)
        : [],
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
       limit 2000`.execute(tx);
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
      };
      return out;
    } catch (e) {
      return fail(reply, e);
    }
  });

  // ── start: the job, then the categories (and their redirects) ───────────────────────────
  const Start = z.object({ url: z.string().min(4).max(300), lang: z.enum(["vi", "en"]) }).strict();
  app.secured("POST", "/v1/site/wp-import/start", async (caller, req, reply) => {
    if (!canEdit(caller)) return reply.code(403).send({ error: "access_policy" });
    const B = Start.safeParse(req.body);
    const source = B.success ? sourceOf(B.data.url) : null;
    if (!B.success || !source) return reply.code(400).send({ ok: false, reason: "bad_url" });
    const lang = B.data.lang;
    let info: Awaited<ReturnType<typeof check>>;
    const cats: { id: number; name: string; slug: string; link: string }[] = [];
    try {
      info = await check(source);
      for (let page = 1; page <= 3; page++) {
        const r = await json(
          apiUrl(source, info.mode, "wp/v2/categories", {
            per_page: 100,
            page,
            _fields: "id,name,slug,link,count",
          }),
        );
        if (r.status !== 200 || !Array.isArray(r.body)) break;
        const xs = r.body as {
          id: number;
          name: string;
          slug: string;
          link: string;
          count: number;
        }[];
        cats.push(...xs.filter((c) => Number(c.count) > 0));
        if (xs.length < 100) break;
      }
    } catch (e) {
      return fail(reply, e);
    }
    await caller.write<unknown>("POST /v1/site/wp-import/start", { source, lang }, async (tx) => {
      const who = await actorName(tx, caller);
      const at = new Date(now());
      const row = {
        source,
        api_mode: info.mode,
        lang,
        page: 1,
        total: info.posts,
        imported: 0,
        images: 0,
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
      // categories (at most 30 in all, like the editor)
      const have = await tx.selectFrom("site_category").select(["id", "slug"]).execute();
      const mapped = new Map(
        (
          await tx
            .selectFrom("site_wp_item")
            .select(["wp_id", "local_id"])
            .where("kind", "=", "category")
            .execute()
        ).map((x) => [Number(x.wp_id), x.local_id]),
      );
      const slugs = new Set(have.map((h) => h.slug));
      let n = have.length;
      const warnings: { what: string; reason: string }[] = [];
      for (const c of cats) {
        let id = mapped.get(c.id);
        if (!id || !have.some((h) => h.id === id)) {
          if (n >= 30) {
            warnings.push({ what: htmlText(c.name), reason: "too_many_categories" });
            continue;
          }
          let s = slugify(decodeSafe(c.slug) || htmlText(c.name)) || `chuyen-muc-${c.id}`;
          for (let k = 2; slugs.has(s); k++) s = `${s.replace(/-\d+$/, "")}-${k}`;
          slugs.add(s);
          id = randomUUID();
          const name = htmlText(c.name).slice(0, 60) || s;
          await tx
            .insertInto("site_category")
            .values({
              org_id: caller.ctx.orgId,
              id,
              slug: s,
              name: JSON.stringify({
                vi: lang === "vi" ? name : "",
                en: lang === "en" ? name : "",
              }),
              sort: n++,
            })
            .execute();
          await tx
            .insertInto("site_wp_item")
            .values({ org_id: caller.ctx.orgId, kind: "category", wp_id: c.id, local_id: id })
            .onConflict((oc) =>
              oc.columns(["org_id", "kind", "wp_id"]).doUpdateSet({ local_id: id! }),
            )
            .execute();
        }
        const from = oldPath(c.link);
        if (from && from !== "/")
          await tx
            .insertInto("site_redirect")
            .values({
              org_id: caller.ctx.orgId,
              from_path: from,
              target_kind: "category",
              target_id: id,
              created_at: at,
            })
            .onConflict((oc) => oc.columns(["org_id", "from_path"]).doNothing())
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
          resource: { wpImport: source, lang },
          outcome: "allowed" as const,
          after: { posts: info.posts, categories: cats.length },
        },
      };
    });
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
  /** tries the sizes of a picture, largest first, until one fits the library */
  async function download(
    candidates: string[],
  ): Promise<{ bytes: Buffer; type: string } | { reason: string }> {
    let reason = "unreachable";
    for (const u of candidates.slice(0, 4)) {
      try {
        const r = await fetcher(u, { maxBytes: MAX_IMAGE, timeoutMs: 5_000 });
        if (r.status !== 200) {
          reason = `http_${r.status}`;
          continue;
        }
        const type = sniffImage(r.body);
        if (!type) {
          reason = "not_an_image";
          continue;
        }
        return { bytes: r.body, type };
      } catch (e) {
        reason = e instanceof FetchRefused ? e.message : "unreachable";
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
    const lang = job.lang as SiteLang;
    let posts: WpPost[] = [];
    let lastPage = false;
    try {
      const r = await json(
        apiUrl(job.source, mode, "wp/v2/posts", {
          per_page: PER_STEP,
          page: job.page,
          orderby: "date",
          order: "asc",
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
        (await tx.selectFrom("site_wp_asset").select(["src", "media_id"]).execute()).map((a) => [
          a.src,
          a.media_id,
        ]),
      ),
    }));
    // pictures of the posts to bring in, while time is left
    const got = new Map<string, { bytes: Buffer; type: string } | { reason: string }>();
    const ready: { post: WpPost; images: WpImage[]; cover: WpImage | null }[] = [];
    let stopped = false;
    for (const p of posts) {
      if (known.posts.has(p.id)) continue;
      let cover: WpImage | null = null;
      if (p.featured_media > 0) {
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
      const images = imagesOfHtml(p.content.rendered, job.source);
      for (const i of [...(cover ? [cover] : []), ...images]) {
        if (known.assets.has(i.key) || got.has(i.key)) continue;
        if (now() - start > BUDGET_MS) {
          stopped = true;
          break;
        }
        got.set(i.key, await download(i.candidates));
      }
      if (stopped) break;
      ready.push({ post: p, images, cover });
    }

    await caller.write<unknown>("POST /v1/site/wp-import/step", { page: job.page }, async (tx) => {
      await sql`select pg_advisory_xact_lock(hashtext(${`wp:${caller.ctx.orgId}`}))`.execute(tx);
      const who = await actorName(tx, caller);
      const at = new Date(now());
      const warnings = (
        ((await tx.selectFrom("site_wp_import").select("warnings").executeTakeFirst())?.warnings ??
          []) as { what: string; reason: string }[]
      ).slice(-200);
      // the pictures
      let count = Number(
        (
          await tx
            .selectFrom("media_image")
            .select((e) => e.fn.countAll<string>().as("n"))
            .executeTakeFirstOrThrow()
        ).n,
      );
      let images = 0;
      const media = new Map(known.assets);
      for (const [src, r] of got) {
        let id: string | null = null;
        let reason: string | null = "reason" in r ? r.reason : null;
        if (!reason && "bytes" in r) {
          if (count >= MAX_IMAGES) reason = "library_full";
          else {
            id = randomUUID();
            await tx
              .insertInto("media_image")
              .values({
                org_id: caller.ctx.orgId,
                id,
                content_type: r.type as "image/jpeg" | "image/png" | "image/webp",
                bytes: r.bytes,
                sha256: createHash("sha256").update(r.bytes).digest("hex"),
                uploaded_by: caller.ctx.principalId,
              })
              .execute();
            count++;
            images++;
          }
        }
        if (reason) warnings.push({ what: src.slice(0, 200), reason });
        await tx
          .insertInto("site_wp_asset")
          .values({ org_id: caller.ctx.orgId, src: src.slice(0, 1000), media_id: id, reason })
          .onConflict((oc) => oc.columns(["org_id", "src"]).doNothing())
          .execute();
        media.set(src, id);
      }
      const asImage = (key: string): SiteImage | null => {
        const id = media.get(key);
        return id ? { kind: "media", id } : null;
      };
      // the posts whose pictures are all settled
      const cats = new Map(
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
      for (const { post: p, images: imgs, cover } of ready) {
        const done = await tx
          .selectFrom("site_wp_item")
          .select("local_id")
          .where("kind", "=", "post")
          .where("wp_id", "=", p.id)
          .executeTakeFirst();
        if (done) continue;
        const title = htmlText(p.title.rendered).slice(0, 160) || `WordPress #${p.id}`;
        const map = new Map(imgs.map((i) => [i.key, asImage(i.key)]));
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
        const coverImg = cover ? asImage(cover.key) : null;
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
            category_id: cats.get(p.categories?.[0] ?? -1) ?? null,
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
        posts.every((p) => known.posts.has(p.id) || ready.some((r) => r.post.id === p.id));
      await tx
        .updateTable("site_wp_import")
        .set((e) => ({
          imported: e("imported", "+", imported),
          images: e("images", "+", images),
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
          after: { imported, images },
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
