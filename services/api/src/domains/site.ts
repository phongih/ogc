/*
 * WS-1 (owner 31/12, design doc OGC_Website_CMS_thiet_ke.md): the school's website.
 *  - staff with brand:manage edit and publish (the marketing roles hold it); every write is audited;
 *  - a page has a draft (with a revision: a save over someone else's newer save is refused) and
 *    fixed published versions; publishing refuses blocks with errors (a video with no YouTube
 *    link, a button with no link…); restoring copies a version back into the draft;
 *  - visitors (no sign-in) get HTML at /s/<school>/… only when the site is live, only published
 *    versions; library images are served at /s/<school>/_img/<id> only when the site uses them;
 *  - staff preview the draft (a banner, noindex) through a signed-in route.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  siteBlockIssue,
  SITE_LIMITS,
  SITE_RESERVED,
  SITE_SLUG,
  type SiteCategory,
  type SitePageKind,
  type ShowcaseCard,
  type SiteDoc,
  type SiteImage,
  type SiteLang,
  type SitePage,
  type SitePageSummary,
  type SiteSettings,
  type SiteView,
  type Txt,
} from "@ogc/contracts";
import { withTenant, type Db, type TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import type { Unsplash } from "../unsplash.js";
import { UnsplashError } from "../unsplash.js";
import { centerToday, publicBrandBlock } from "./brand.js";
import { cardsOf } from "./showcase.js";
import {
  cleanDoc,
  DEFAULT_SETTINGS,
  Image,
  mediaIdsOf,
  SettingsBody,
  Txt as TxtZ,
} from "./siteDoc.js";
import {
  notOpen,
  renderNewsList,
  renderSite,
  type PostCard,
  type RenderCtx,
} from "./siteRender.js";
import { actorName } from "./workforceK12.js";

const may = (c: Caller) =>
  c.ctx.role === "staff" && authorize(c.ctx, "brand:manage", { orgId: c.ctx.orgId }).allow;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type PageRow = {
  id: string;
  kind: string;
  category_id: string | null;
  post_date: string | Date | null;
  cover: unknown;
  excerpt: unknown;
  pinned: boolean;
  slug: string;
  title: unknown;
  description: unknown;
  share_image: unknown;
  doc: unknown;
  rev: number;
  version: number | null;
  changed: boolean;
  updated_name: string;
  updated_at: Date;
};
const ymd = (d: unknown): string | null => {
  if (d === null || d === undefined) return null;
  if (typeof d === "string") return d.slice(0, 10);
  const x = d as Date;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};
const reserved = (slug: string) => SITE_RESERVED.includes(slug);
export async function categoriesOf(tx: TenantTx): Promise<SiteCategory[]> {
  return (
    await tx
      .selectFrom("site_category")
      .select(["id", "slug", "name"])
      .orderBy("sort")
      .orderBy("slug")
      .execute()
  ).map((c) => ({ id: c.id, slug: c.slug, name: c.name as Txt }));
}
const statusOf = (r: { version: number | null; changed: boolean }) =>
  r.version === null ? "draft" : r.changed ? "changed" : "published";

async function settingsOf(tx: TenantTx, fallbackName: string): Promise<SiteSettings> {
  const r = await tx.selectFrom("site").select("settings").executeTakeFirst();
  return { ...DEFAULT_SETTINGS(fallbackName), ...((r?.settings ?? {}) as Partial<SiteSettings>) };
}
async function orgName(tx: TenantTx): Promise<{ slug: string | null; name: string }> {
  const r = await sql<{ slug: string; name: string }>`
    select slug, name from public_org where org_id = ogc_current_org()`.execute(tx);
  if (r.rows[0]) return r.rows[0];
  const o = await sql<{ name: string }>`select name from org where id = ogc_current_org()`
    .execute(tx)
    .catch(() => ({ rows: [] as { name: string }[] }));
  return { slug: null, name: o.rows[0]?.name ?? "" };
}

/** every library image the site uses (drafts too: the staff preview shows them) */
async function usedImages(tx: TenantTx): Promise<Set<string>> {
  const out = new Set<string>();
  const s = await tx.selectFrom("site").select("settings").executeTakeFirst();
  mediaIdsOf(s?.settings, out);
  for (const r of await tx.selectFrom("site_page").select(["doc", "share_image"]).execute())
    mediaIdsOf([r.doc, r.share_image], out);
  for (const r of await tx.selectFrom("site_page_version").select(["doc", "share_image"]).execute())
    mediaIdsOf([r.doc, r.share_image], out);
  return out;
}

/** cached HTML of public pages, per org; dropped on every write of the site */
const cache = new Map<string, { at: number; html: string; status: number }>();
const dropCache = (orgId: string) => {
  for (const k of cache.keys()) if (k.startsWith(`${orgId}|`)) cache.delete(k);
};

export function registerSite(app: Api, db: Db, now: () => number, unsplash?: Unsplash): void {
  // ── staff ─────────────────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/site", async (caller, _req, reply) => {
    if (!may(caller)) return reply.code(403).send({ error: "access_policy" });
    return caller.tenant(async (tx): Promise<SiteView> => {
      const o = await orgName(tx);
      const settings = await settingsOf(tx, o.name);
      const rows = await tx
        .selectFrom("site_page")
        .select([
          "id",
          "kind",
          "slug",
          "title",
          "version",
          "changed",
          "updated_name",
          "updated_at",
          "category_id",
          "post_date",
          "pinned",
        ])
        .orderBy("created_at")
        .execute();
      const b = await publicBrandBlock(tx, centerToday(now()));
      const pages: SitePageSummary[] = rows.map((r) => ({
        id: r.id,
        kind: r.kind as SitePageKind,
        slug: r.slug,
        title: r.title as Txt,
        categoryId: r.category_id,
        postDate: ymd(r.post_date),
        pinned: r.pinned,
        status: statusOf(r),
        version: r.version,
        updatedBy: r.updated_name,
        updatedAt: r.updated_at.toISOString(),
        home: settings.homeId === r.id,
      }));
      return {
        slug: o.slug,
        settings,
        pages,
        categories: await categoriesOf(tx),
        brand: { primary: b.primaryColor, accent: b.accentColor, hasLogo: b.hasLogo, name: o.name },
        canEdit: true,
      };
    });
  });

  /** one write: access, then the change, audited; the public cache of the org is dropped */
  const write = (
    caller: Caller,
    route: string,
    body: unknown,
    resource: Record<string, unknown>,
    run: (tx: TenantTx, who: string) => Promise<string | Record<string, unknown>>,
  ) =>
    caller.write<unknown>(route, body, async (tx) => {
      if (!may(caller))
        return {
          status: 403,
          body: { ok: false, reason: "access_policy" },
          audit: {
            action: "brand:manage",
            resource,
            outcome: "denied" as const,
            reason: "access_policy",
          },
        };
      const out = await run(tx, await actorName(tx, caller));
      dropCache(caller.ctx.orgId);
      if (typeof out === "string")
        return {
          status: out === "not_found" ? 404 : out === "conflict" ? 409 : 422,
          body: { ok: false, reason: out },
          audit: { action: "brand:manage", resource, outcome: "denied" as const, reason: out },
        };
      return {
        status: 200,
        body: { ok: true, ...out },
        audit: { action: "brand:manage", resource, outcome: "allowed" as const },
      };
    });

  const mediaOk = async (tx: TenantTx, v: unknown) => {
    const ids = [...mediaIdsOf(v)];
    if (!ids.length) return true;
    const n = await tx.selectFrom("media_image").select("id").where("id", "in", ids).execute();
    return n.length === ids.length;
  };

  app.secured("PUT", "/v1/site", async (caller, req, reply) => {
    const B = SettingsBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const s = B.data as SiteSettings;
    return write(caller, "PUT /v1/site", s, { site: "settings" }, async (tx, who) => {
      if (!(await mediaOk(tx, s))) return "unknown_image";
      if (
        s.homeId &&
        !(await tx
          .selectFrom("site_page")
          .select("id")
          .where("id", "=", s.homeId)
          .executeTakeFirst())
      )
        return "unknown_page";
      if (s.live && !(await orgName(tx)).slug) return "no_public_address";
      const v = {
        settings: JSON.stringify(s),
        updated_by: caller.ctx.principalId,
        updated_name: who,
        updated_at: new Date(caller.now()),
      };
      await tx
        .insertInto("site")
        .values({ org_id: caller.ctx.orgId, ...v })
        .onConflict((oc) => oc.column("org_id").doUpdateSet(v))
        .execute();
      return {};
    });
  });

  // an Unsplash photo chosen for the site (the guideline's "download" event is sent)
  app.secured("POST", "/v1/site/unsplash/:photoId", async (caller, req, reply) => {
    if (!may(caller)) return reply.code(403).send({ error: "access_policy" });
    if (!unsplash) return reply.code(404).send({ error: "unsplash_off" });
    try {
      const p = await unsplash.choose(String((req.params as { photoId: string }).photoId));
      const image: SiteImage = {
        kind: "unsplash",
        url: p.url,
        photoUrl: p.photoUrl,
        author: p.author,
      };
      return { ok: true, image, alt: p.alt };
    } catch (e) {
      return reply
        .code(e instanceof UnsplashError && e.code === "rate_limited" ? 429 : 422)
        .send({ ok: false, reason: "unsplash" });
    }
  });

  const PageNew = z
    .object({
      slug: z.string().regex(SITE_SLUG).max(SITE_LIMITS.slug),
      title: TxtZ(),
      kind: z.enum(["page", "post"]).optional(),
      copyOf: z.string().regex(UUID).optional(),
    })
    .strict();
  app.secured("POST", "/v1/site/pages", async (caller, req, reply) => {
    const B = PageNew.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    const id = randomUUID();
    return write(caller, "POST /v1/site/pages", b, { page: id }, async (tx, who) => {
      const n = await tx
        .selectFrom("site_page")
        .select((e) => e.fn.countAll().as("n"))
        .executeTakeFirst();
      if (Number(n?.n ?? 0) >= SITE_LIMITS.pages) return "too_many";
      if (
        reserved(b.slug) ||
        (await tx
          .selectFrom("site_page")
          .select("id")
          .where("slug", "=", b.slug)
          .executeTakeFirst())
      )
        return "slug_taken";
      const from = b.copyOf
        ? await tx.selectFrom("site_page").selectAll().where("id", "=", b.copyOf).executeTakeFirst()
        : undefined;
      if (b.copyOf && !from) return "not_found";
      const at = new Date(caller.now());
      await tx
        .insertInto("site_page")
        .values({
          org_id: caller.ctx.orgId,
          id,
          kind: from?.kind ?? b.kind ?? "page",
          slug: b.slug,
          title: JSON.stringify(b.title),
          category_id: from?.category_id ?? null,
          cover: from?.cover ? JSON.stringify(from.cover) : null,
          excerpt: JSON.stringify(from?.excerpt ?? { vi: "", en: "" }),
          description: JSON.stringify(from?.description ?? { vi: "", en: "" }),
          share_image: from?.share_image ? JSON.stringify(from.share_image) : null,
          doc: JSON.stringify(from?.doc ?? { v: 1, blocks: [] }),
          version: null,
          created_at: at,
          updated_by: caller.ctx.principalId,
          updated_name: who,
          updated_at: at,
        })
        .execute();
      // the first page becomes the home page
      const s = await tx.selectFrom("site").select("settings").executeTakeFirst();
      if (
        (from?.kind ?? b.kind ?? "page") === "page" &&
        (!s || !(s.settings as SiteSettings).homeId)
      ) {
        const o = await orgName(tx);
        const v = {
          settings: JSON.stringify({ ...(await settingsOf(tx, o.name)), homeId: id }),
          updated_by: caller.ctx.principalId,
          updated_name: who,
          updated_at: at,
        };
        await tx
          .insertInto("site")
          .values({ org_id: caller.ctx.orgId, ...v })
          .onConflict((oc) => oc.column("org_id").doUpdateSet(v))
          .execute();
      }
      return { id };
    });
  });

  const pageOf = async (tx: TenantTx, id: string): Promise<SitePage | null> => {
    const r: PageRow | undefined = await tx
      .selectFrom("site_page")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
    if (!r) return null;
    const vs = await tx
      .selectFrom("site_page_version")
      .select(["version", "published_name", "published_at"])
      .where("page_id", "=", id)
      .orderBy("version", "desc")
      .limit(SITE_LIMITS.versionsShown)
      .execute();
    return {
      id: r.id,
      kind: r.kind as SitePageKind,
      slug: r.slug,
      title: r.title as Txt,
      description: r.description as Txt,
      shareImage: (r.share_image as SiteImage | null) ?? null,
      categoryId: r.category_id,
      postDate: ymd(r.post_date),
      cover: (r.cover as SiteImage | null) ?? null,
      excerpt: r.excerpt as Txt,
      pinned: r.pinned,
      doc: r.doc as SiteDoc,
      rev: r.rev,
      status: statusOf(r),
      version: r.version,
      updatedBy: r.updated_name,
      updatedAt: r.updated_at.toISOString(),
      versions: vs.map((v) => ({
        version: v.version,
        by: v.published_name,
        at: v.published_at.toISOString(),
      })),
    };
  };

  app.secured("GET", "/v1/site/pages/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!may(caller)) return reply.code(403).send({ error: "access_policy" });
    if (!UUID.test(id)) return reply.code(404).send({ error: "not_found" });
    const p = await caller.tenant((tx) => pageOf(tx, id));
    return p ?? reply.code(404).send({ error: "not_found" });
  });

  const PageBody = z
    .object({
      slug: z.string().regex(SITE_SLUG).max(SITE_LIMITS.slug),
      title: TxtZ(),
      description: TxtZ(300),
      shareImage: Image.nullable(),
      doc: z.unknown(),
      rev: z.number().int().min(1),
      categoryId: z.string().regex(UUID).nullable(),
      postDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable(),
      cover: Image.nullable(),
      excerpt: TxtZ(400),
      pinned: z.boolean(),
    })
    .strict();
  app.secured("PUT", "/v1/site/pages/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!UUID.test(id)) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = PageBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const c = cleanDoc(B.data.doc);
    if ("error" in c) return reply.code(422).send({ ok: false, reason: c.error });
    const b = { ...B.data, doc: c.doc };
    return write(caller, "PUT /v1/site/pages/:id", { id, ...b }, { page: id }, async (tx, who) => {
      const cur = await tx
        .selectFrom("site_page")
        .select(["rev", "slug"])
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!cur) return "not_found";
      if (cur.rev !== b.rev) return "conflict";
      if (
        b.slug !== cur.slug &&
        (reserved(b.slug) ||
          (await tx
            .selectFrom("site_page")
            .select("id")
            .where("slug", "=", b.slug)
            .executeTakeFirst()))
      )
        return "slug_taken";
      if (!(await mediaOk(tx, [b.doc, b.shareImage, b.cover]))) return "unknown_image";
      if (
        b.categoryId &&
        !(await tx
          .selectFrom("site_category")
          .select("id")
          .where("id", "=", b.categoryId)
          .executeTakeFirst())
      )
        return "unknown_category";
      await tx
        .updateTable("site_page")
        .set({
          slug: b.slug,
          title: JSON.stringify(b.title),
          description: JSON.stringify(b.description),
          share_image: b.shareImage ? JSON.stringify(b.shareImage) : null,
          category_id: b.categoryId,
          post_date: b.postDate,
          cover: b.cover ? JSON.stringify(b.cover) : null,
          excerpt: JSON.stringify(b.excerpt),
          pinned: b.pinned,
          doc: JSON.stringify(b.doc),
          rev: b.rev + 1,
          changed: true,
          updated_by: caller.ctx.principalId,
          updated_name: who,
          updated_at: new Date(caller.now()),
        })
        .where("id", "=", id)
        .execute();
      return { rev: b.rev + 1 };
    });
  });

  app.secured("POST", "/v1/site/pages/:id/publish", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!UUID.test(id)) return reply.code(404).send({ ok: false, reason: "not_found" });
    const rev = Number((req.body as { rev?: unknown } | undefined)?.rev);
    return write(
      caller,
      "POST /v1/site/pages/:id/publish",
      { id, rev },
      { page: id },
      async (tx, who) => {
        const p = await tx
          .selectFrom("site_page")
          .selectAll()
          .where("id", "=", id)
          .forUpdate()
          .executeTakeFirst();
        if (!p) return "not_found";
        if (Number.isFinite(rev) && rev !== p.rev) return "conflict";
        const doc = p.doc as SiteDoc;
        if (doc.blocks.some((b) => siteBlockIssue(b)?.level === "error"))
          return "blocks_with_errors";
        if (!(p.title as Txt).vi.trim() && !(p.title as Txt).en.trim()) return "no_title";
        const last = await tx
          .selectFrom("site_page_version")
          .select((e) => e.fn.max("version").as("v"))
          .where("page_id", "=", id)
          .executeTakeFirst();
        const version = Number(last?.v ?? 0) + 1;
        // a post with no date takes the day it is first published (Việt Nam)
        const postDate = p.kind === "post" ? (ymd(p.post_date) ?? centerToday(caller.now())) : null;
        if (p.kind === "post" && !p.post_date)
          await tx
            .updateTable("site_page")
            .set({ post_date: postDate })
            .where("id", "=", id)
            .execute();
        await tx
          .insertInto("site_page_version")
          .values({
            org_id: caller.ctx.orgId,
            page_id: id,
            version,
            slug: p.slug,
            title: JSON.stringify(p.title),
            description: JSON.stringify(p.description),
            share_image: p.share_image ? JSON.stringify(p.share_image) : null,
            category_id: p.category_id,
            post_date: postDate,
            cover: p.cover ? JSON.stringify(p.cover) : null,
            excerpt: JSON.stringify(p.excerpt),
            pinned: p.pinned,
            doc: JSON.stringify(p.doc),
            published_by: caller.ctx.principalId,
            published_name: who,
            published_at: new Date(caller.now()),
          })
          .execute();
        await tx
          .updateTable("site_page")
          .set({ version, changed: false })
          .where("id", "=", id)
          .execute();
        return { version };
      },
    );
  });

  app.secured("POST", "/v1/site/pages/:id/unpublish", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!UUID.test(id)) return reply.code(404).send({ ok: false, reason: "not_found" });
    return write(caller, "POST /v1/site/pages/:id/unpublish", { id }, { page: id }, async (tx) => {
      const n = await tx
        .updateTable("site_page")
        .set({ version: null, changed: true })
        .where("id", "=", id)
        .executeTakeFirst();
      return Number(n.numUpdatedRows) ? {} : "not_found";
    });
  });

  app.secured("POST", "/v1/site/pages/:id/restore", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    const version = Number((req.body as { version?: unknown } | undefined)?.version);
    if (!UUID.test(id) || !Number.isInteger(version))
      return reply.code(400).send({ ok: false, reason: "invalid" });
    return write(
      caller,
      "POST /v1/site/pages/:id/restore",
      { id, version },
      { page: id, version },
      async (tx, who) => {
        const v = await tx
          .selectFrom("site_page_version")
          .selectAll()
          .where("page_id", "=", id)
          .where("version", "=", version)
          .executeTakeFirst();
        if (!v) return "not_found";
        const taken = await tx
          .selectFrom("site_page")
          .select("id")
          .where("slug", "=", v.slug)
          .where("id", "<>", id)
          .executeTakeFirst();
        await tx
          .updateTable("site_page")
          .set((e) => ({
            ...(taken ? {} : { slug: v.slug }),
            title: JSON.stringify(v.title),
            description: JSON.stringify(v.description),
            share_image: v.share_image ? JSON.stringify(v.share_image) : null,
            category_id: v.category_id,
            post_date: v.post_date,
            cover: v.cover ? JSON.stringify(v.cover) : null,
            excerpt: JSON.stringify(v.excerpt),
            pinned: v.pinned,
            doc: JSON.stringify(v.doc),
            rev: e("rev", "+", 1),
            changed: true,
            updated_by: caller.ctx.principalId,
            updated_name: who,
            updated_at: new Date(caller.now()),
          }))
          .where("id", "=", id)
          .execute();
        return {};
      },
    );
  });

  app.secured("DELETE", "/v1/site/pages/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!UUID.test(id)) return reply.code(404).send({ ok: false, reason: "not_found" });
    return write(caller, "DELETE /v1/site/pages/:id", { id }, { page: id }, async (tx) => {
      const s = await tx.selectFrom("site").select("settings").executeTakeFirst();
      if ((s?.settings as SiteSettings | undefined)?.homeId === id) return "home_page";
      const n = await tx.deleteFrom("site_page").where("id", "=", id).executeTakeFirst();
      return Number(n.numDeletedRows) ? {} : "not_found";
    });
  });

  // ── rendering ───────────────────────────────────────────────────────────────────────────
  const originOf = (req: { headers: Record<string, unknown> }) => {
    const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "app.ogc.eduos.vn");
    return `https://${/^[a-z0-9.:-]+$/i.test(host) ? host : "app.ogc.eduos.vn"}`;
  };
  const csp = (nonce: string) =>
    [
      "default-src 'none'",
      `style-src 'nonce-${nonce}'`,
      `script-src 'nonce-${nonce}'`,
      "img-src 'self' https://images.unsplash.com",
      "frame-src https://www.youtube-nocookie.com",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'self'",
    ].join("; ");

  /** what a page needs to render, in the org's tenant */
  async function ctxOf(
    tx: TenantTx,
    slug: string,
    lang: SiteLang,
    origin: string,
    published: boolean,
  ): Promise<Omit<RenderCtx, "nonce"> & { settings: SiteSettings; name: string }> {
    const o = await orgName(tx);
    const settings = await settingsOf(tx, o.name);
    const rows = await tx
      .selectFrom("site_page")
      .select(["id", "slug", "title", "version"])
      .execute();
    const pages = new Map<string, Txt>();
    for (const r of rows) if (!published || r.version !== null) pages.set(r.slug, r.title as Txt);
    const home = rows.find((r) => r.id === settings.homeId);
    const b = await publicBrandBlock(tx, centerToday(now()));
    const courses: ShowcaseCard[] = (await cardsOf(tx, now())).cards;
    const posts: PostCard[] = (
      await tx
        .selectFrom("site_page as p")
        .innerJoin("site_page_version as v", (j) =>
          j.onRef("v.page_id", "=", "p.id").onRef("v.version", "=", "p.version"),
        )
        .select([
          "p.slug",
          "v.title",
          "v.excerpt",
          "v.cover",
          "v.category_id",
          "v.post_date",
          "v.pinned",
        ])
        .where("p.kind", "=", "post")
        .orderBy("v.pinned", "desc")
        .orderBy("v.post_date", "desc")
        .orderBy("v.published_at", "desc")
        .limit(500)
        .execute()
    ).map((r) => ({
      slug: r.slug,
      title: r.title as Txt,
      excerpt: r.excerpt as Txt,
      cover: (r.cover as SiteImage | null) ?? null,
      categoryId: r.category_id,
      date: ymd(r.post_date) ?? "",
      pinned: r.pinned,
    }));
    return {
      posts,
      categories: await categoriesOf(tx),
      slug,
      lang,
      origin,
      settings,
      name: o.name,
      brand: { name: o.name, primary: b.primaryColor, accent: b.accentColor, hasLogo: b.hasLogo },
      pages,
      homeSlug: home && (!published || home.version !== null) ? home.slug : null,
      courses,
    };
  }

  // WS-2: the news categories (the whole list; a removed category leaves its posts without one)
  const CatBody = z
    .object({
      categories: z
        .array(
          z
            .object({
              id: z.string().regex(UUID).nullable(),
              slug: z.string().regex(SITE_SLUG).max(SITE_LIMITS.slug),
              name: TxtZ(60),
            })
            .strict(),
        )
        .max(30),
    })
    .strict();
  app.secured("PUT", "/v1/site/categories", async (caller, req, reply) => {
    const B = CatBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const list = B.data.categories;
    if (new Set(list.map((c) => c.slug)).size !== list.length)
      return reply.code(422).send({ ok: false, reason: "duplicate" });
    return write(caller, "PUT /v1/site/categories", B.data, { site: "categories" }, async (tx) => {
      const have = await tx.selectFrom("site_category").select("id").execute();
      const keep = new Set(list.map((c) => c.id).filter(Boolean));
      const gone = have.map((h) => h.id).filter((h) => !keep.has(h));
      if (list.some((c) => c.id && !have.some((h) => h.id === c.id))) return "not_found";
      if (gone.length) {
        await tx
          .updateTable("site_page")
          .set({ category_id: null })
          .where("category_id", "in", gone)
          .execute();
        await tx.deleteFrom("site_category").where("id", "in", gone).execute();
      }
      // slugs move in two steps so that swapping two is possible
      for (const c of list.filter((c) => c.id))
        await tx
          .updateTable("site_category")
          .set({ slug: `tmp-${c.id}` })
          .where("id", "=", c.id!)
          .execute();
      for (const [i, c] of list.entries()) {
        if (c.id)
          await tx
            .updateTable("site_category")
            .set({ slug: c.slug, name: JSON.stringify(c.name), sort: i })
            .where("id", "=", c.id)
            .execute();
        else
          await tx
            .insertInto("site_category")
            .values({
              org_id: caller.ctx.orgId,
              id: randomUUID(),
              slug: c.slug,
              name: JSON.stringify(c.name),
              sort: i,
            })
            .execute();
      }
      return {};
    });
  });

  // staff: a link (10 minutes) to the draft of a page as visitors would see it — a real page,
  // so it runs under the site's own CSP, not the app's
  const previews = new Map<string, { orgId: string; pageId: string; exp: number }>();
  app.secured("POST", "/v1/site/pages/:id/preview", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!may(caller)) return reply.code(403).send({ error: "access_policy" });
    if (!UUID.test(id)) return reply.code(404).send({ error: "not_found" });
    const ok = await caller.tenant((tx) =>
      tx.selectFrom("site_page").select("id").where("id", "=", id).executeTakeFirst(),
    );
    if (!ok) return reply.code(404).send({ error: "not_found" });
    for (const [k, v] of previews) if (v.exp < now()) previews.delete(k);
    if (previews.size > 1000) previews.clear();
    const token = randomBytes(18).toString("base64url");
    previews.set(token, { orgId: caller.ctx.orgId, pageId: id, exp: now() + 10 * 60_000 });
    return { ok: true, url: `/s/_preview/${token}` };
  });

  // ── visitors ────────────────────────────────────────────────────────────────────────────
  const orgOf = async (slug: string) =>
    /^[a-z0-9-]{1,40}$/.test(slug)
      ? ((await db
          .selectFrom("public_org")
          .select(["slug", "org_id", "name"])
          .where("slug", "=", slug)
          .executeTakeFirst()) ?? null)
      : null;
  const scope = (orgId: string, requestId: string) => ({ orgId, principalId: "public", requestId });

  type What =
    | { kind: "page"; slug: string | null }
    | { kind: "post"; slug: string }
    | { kind: "news"; category: string | null; page: number };
  async function serve(
    req: { id: string; headers: Record<string, unknown> },
    reply: {
      code: (n: number) => typeof reply;
      header: (k: string, v: string) => typeof reply;
      send: (b: unknown) => unknown;
    },
    slug: string,
    lang: SiteLang,
    what: What,
  ) {
    const o = await orgOf(slug);
    const nonce = randomBytes(12).toString("base64");
    const send = (status: number, html: string) =>
      reply
        .code(status)
        .header("content-type", "text/html; charset=utf-8")
        .header("content-security-policy", csp(nonce))
        .header("x-content-type-options", "nosniff")
        .header("referrer-policy", "strict-origin-when-cross-origin")
        .header("cache-control", status === 200 ? "public, max-age=60" : "no-store")
        .send(html.replace(/__NONCE__/g, nonce));
    if (!o) return send(404, notOpen(lang, "OGC"));
    const key = `${o.org_id}|${lang}|${JSON.stringify(what)}|${originOf(req)}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < 60_000) return send(hit.status, hit.html);
    const out = await withTenant(db, scope(o.org_id, req.id), async (tx) => {
      const c = await ctxOf(tx, o.slug, lang, originOf(req), true);
      const none = { status: 404, html: notOpen(lang, c.settings.name.vi || o.name) };
      if (!c.settings.live || (lang === "en" && !c.settings.english)) return none;
      const ctx = { ...c, nonce: "__NONCE__" };
      if (what.kind === "news") {
        const r = renderNewsList(ctx, what.category, what.page);
        return r.found ? { status: 200, html: r.html } : none;
      }
      const target = what.slug ?? c.homeSlug;
      if (!target) return none;
      const p = await tx
        .selectFrom("site_page as p")
        .innerJoin("site_page_version as v", (j) =>
          j.onRef("v.page_id", "=", "p.id").onRef("v.version", "=", "p.version"),
        )
        .select([
          "p.slug",
          "p.kind",
          "v.title",
          "v.description",
          "v.share_image",
          "v.doc",
          "v.category_id",
          "v.post_date",
          "v.cover",
        ])
        .where("p.slug", "=", target)
        .where("p.kind", "=", what.kind)
        .executeTakeFirst();
      if (!p) return none;
      return {
        status: 200,
        html: renderSite(ctx, {
          slug: p.slug,
          title: p.title as Txt,
          description: p.description as Txt,
          shareImage: (p.share_image as SiteImage | null) ?? null,
          doc: p.doc as SiteDoc,
          ...(p.kind === "post"
            ? {
                post: {
                  categoryId: p.category_id,
                  date: ymd(p.post_date),
                  cover: (p.cover as SiteImage | null) ?? null,
                },
              }
            : {}),
        }),
      };
    });
    if (cache.size > 2000) cache.clear();
    cache.set(key, { at: now(), ...out });
    return send(out.status, out.html);
  }

  const P = { config: { public: true } };
  const PAGE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const newsQ = (q: unknown): What => {
    const x = (q ?? {}) as { c?: unknown; p?: unknown };
    const cat = typeof x.c === "string" && PAGE.test(x.c) ? x.c : null;
    const n = Number(x.p);
    return { kind: "news", category: cat, page: Number.isInteger(n) && n >= 1 && n <= 500 ? n : 1 };
  };
  app.get("/s/:slug", P, (req, reply) =>
    serve(req, reply as never, (req.params as { slug: string }).slug, "vi", {
      kind: "page",
      slug: null,
    }),
  );
  app.get("/s/:slug/en", P, (req, reply) =>
    serve(req, reply as never, (req.params as { slug: string }).slug, "en", {
      kind: "page",
      slug: null,
    }),
  );
  app.get("/s/:slug/:page", P, (req, reply) => {
    const { slug, page } = req.params as { slug: string; page: string };
    if (!PAGE.test(page)) return reply.code(404).send("");
    return serve(req, reply as never, slug, "vi", { kind: "page", slug: page });
  });
  app.get("/s/:slug/en/:page", P, (req, reply) => {
    const { slug, page } = req.params as { slug: string; page: string };
    if (!PAGE.test(page)) return reply.code(404).send("");
    return serve(req, reply as never, slug, "en", { kind: "page", slug: page });
  });
  // WS-2: the news list and posts
  app.get("/s/:slug/tin-tuc", P, (req, reply) =>
    serve(req, reply as never, (req.params as { slug: string }).slug, "vi", newsQ(req.query)),
  );
  app.get("/s/:slug/en/news", P, (req, reply) =>
    serve(req, reply as never, (req.params as { slug: string }).slug, "en", newsQ(req.query)),
  );
  app.get("/s/:slug/tin-tuc/:post", P, (req, reply) => {
    const { slug, post } = req.params as { slug: string; post: string };
    if (!PAGE.test(post)) return reply.code(404).send("");
    return serve(req, reply as never, slug, "vi", { kind: "post", slug: post });
  });
  app.get("/s/:slug/en/news/:post", P, (req, reply) => {
    const { slug, post } = req.params as { slug: string; post: string };
    if (!PAGE.test(post)) return reply.code(404).send("");
    return serve(req, reply as never, slug, "en", { kind: "post", slug: post });
  });
  // RSS of the news (Vietnamese)
  app.get("/s/:slug/rss.xml", P, async (req, reply) => {
    const o = await orgOf((req.params as { slug: string }).slug);
    if (!o) return reply.code(404).send("");
    const origin = originOf(req);
    const xml = await withTenant(db, scope(o.org_id, req.id), async (tx) => {
      const c = await ctxOf(tx, o.slug, "vi", origin, true);
      if (!c.settings.live) return null;
      const x = (s: string) =>
        s
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      const name = c.settings.name.vi || o.name;
      return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${x(name)}</title><link>${x(`${origin}/s/${o.slug}/tin-tuc`)}</link><description>${x(c.settings.tagline.vi || name)}</description><language>vi</language>${c.posts
        .slice(0, 30)
        .map(
          (p) =>
            `<item><title>${x(p.title.vi || p.title.en)}</title><link>${x(`${origin}/s/${o.slug}/tin-tuc/${p.slug}`)}</link><guid>${x(`${origin}/s/${o.slug}/tin-tuc/${p.slug}`)}</guid>${p.date ? `<pubDate>${new Date(`${p.date}T00:00:00+07:00`).toUTCString()}</pubDate>` : ""}<description>${x(p.excerpt.vi || p.excerpt.en)}</description></item>`,
        )
        .join("")}</channel></rss>`;
    });
    if (!xml) return reply.code(404).send("");
    return reply
      .header("content-type", "application/rss+xml; charset=utf-8")
      .header("cache-control", "public, max-age=300")
      .send(xml);
  });

  app.get("/s/_preview/:token", P, async (req, reply) => {
    const t = previews.get(String((req.params as { token: string }).token));
    const lang: SiteLang = (req.query as { lang?: string })?.lang === "en" ? "en" : "vi";
    const nonce = randomBytes(12).toString("base64");
    const r = reply
      .header("content-type", "text/html; charset=utf-8")
      .header("content-security-policy", csp(nonce))
      .header("x-content-type-options", "nosniff")
      .header("x-robots-tag", "noindex")
      .header("cache-control", "no-store");
    if (!t || t.exp < now()) return r.code(404).send(notOpen(lang, "OGC"));
    const html = await withTenant(db, scope(t.orgId, req.id), async (tx) => {
      const p = await tx
        .selectFrom("site_page")
        .selectAll()
        .where("id", "=", t.pageId)
        .executeTakeFirst();
      if (!p) return null;
      const o = await orgName(tx);
      const c = await ctxOf(tx, o.slug ?? "_", lang, originOf(req), false);
      return renderSite(
        {
          ...c,
          nonce,
          preview:
            lang === "en"
              ? "Preview of the draft — visitors do not see it"
              : "Bản xem trước của nháp — khách chưa thấy",
        },
        {
          slug: p.slug,
          title: p.title as Txt,
          description: p.description as Txt,
          shareImage: (p.share_image as SiteImage | null) ?? null,
          doc: p.doc as SiteDoc,
          ...(p.kind === "post"
            ? {
                post: {
                  categoryId: p.category_id,
                  date: ymd(p.post_date) ?? centerToday(now()),
                  cover: (p.cover as SiteImage | null) ?? null,
                },
              }
            : {}),
        },
      );
    });
    return html ? r.code(200).send(html) : r.code(404).send(notOpen(lang, "OGC"));
  });

  app.get("/s/:slug/_img/:id", P, async (req, reply) => {
    const { slug, id } = req.params as { slug: string; id: string };
    const o = await orgOf(slug);
    if (!o || !UUID.test(id)) return reply.code(404).send("");
    const img = await withTenant(db, scope(o.org_id, req.id), async (tx) => {
      if (!(await usedImages(tx)).has(id)) return null;
      return tx
        .selectFrom("media_image")
        .select(["content_type", "bytes"])
        .where("id", "=", id)
        .executeTakeFirst();
    });
    if (!img) return reply.code(404).send("");
    return reply
      .header("content-type", img.content_type)
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'")
      .header("cache-control", "public, max-age=86400")
      .send(img.bytes);
  });

  app.get("/s/:slug/sitemap.xml", P, async (req, reply) => {
    const o = await orgOf((req.params as { slug: string }).slug);
    if (!o) return reply.code(404).send("");
    const origin = originOf(req);
    const xml = await withTenant(db, scope(o.org_id, req.id), async (tx) => {
      const settings = await settingsOf(tx, o.name);
      if (!settings.live) return null;
      const rows = await tx
        .selectFrom("site_page")
        .select(["id", "slug", "kind", "updated_at"])
        .where("version", "is not", null)
        .execute();
      const url = (s: string, en: boolean) => {
        const r = rows.find((x) => x.slug === s)!;
        const path =
          r.kind === "post"
            ? `/${en ? "news" : "tin-tuc"}/${s}`
            : r.id === settings.homeId
              ? ""
              : `/${s}`;
        return `${origin}/s/${o.slug}${en ? "/en" : ""}${path}`;
      };
      const langs = [false, ...(settings.english ? [true] : [])];
      const news = rows.some((r) => r.kind === "post")
        ? langs
            .map(
              (en) => `<url><loc>${origin}/s/${o.slug}${en ? "/en/news" : "/tin-tuc"}</loc></url>`,
            )
            .join("")
        : "";
      return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${news}${rows
        .flatMap((r) =>
          [false, ...(settings.english ? [true] : [])].map(
            (en) =>
              `<url><loc>${url(r.slug, en)}</loc><lastmod>${r.updated_at.toISOString().slice(0, 10)}</lastmod></url>`,
          ),
        )
        .join("")}</urlset>`;
    });
    if (!xml) return reply.code(404).send("");
    return reply.header("content-type", "application/xml; charset=utf-8").send(xml);
  });
}
