/*
 * WS-1 (owner 31/12, design doc OGC_Website_CMS_thiet_ke.md): the school's website.
 *  - WS-5 (owner 31/12, like Course Studio): staff with brand:manage write drafts and send them
 *    for review; staff with site:publish publish what ANOTHER person sent, or ask for changes with
 *    a note, and change what visitors see at once (menu, settings, categories, hiding a page).
 *    A draft in review is locked. Every write is audited;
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
  siteMenuItem,
  DEFAULT_SITE_THEME,
  SITE_STYLE_PRESETS,
  SITE_TEMPLATES,
  SITE_LIMITS,
  inLang,
  SITE_EVENT_CONSENT,
  SITE_RESERVED,
  SITE_SLUG,
  type SiteBlock,
  type SiteCategory,
  type SiteEventFields,
  type SiteRegistrations,
  type SiteRegistrationStatus,
  type SitePageKind,
  type SiteReview,
  type SiteReviewAction,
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
import { contactOf, createWebsiteLead, purgeContacts } from "./admissions.js";
import { LIMITS, rateLimiter } from "./growth.js";
import {
  cleanDoc,
  DEFAULT_SETTINGS,
  EventBody,
  Image,
  mediaIdsOf,
  SettingsBody,
  Txt as TxtZ,
} from "./siteDoc.js";
import {
  notOpen,
  renderEventsList,
  renderNewsList,
  renderSite,
  type EventCard,
  type PostCard,
  type RenderCtx,
} from "./siteRender.js";
import { actorName } from "./workforceK12.js";
import { oldPath } from "./wpHtml.js";
import type { DriveClient } from "../gdrive.js";

const allows = (c: Caller, a: "brand:manage" | "site:publish" | "admissions:manage") =>
  c.ctx.role === "staff" && authorize(c.ctx, a, { orgId: c.ctx.orgId }).allow;
const canEdit = (c: Caller) => allows(c, "brand:manage");
const canPublish = (c: Caller) => allows(c, "site:publish");
const may = (c: Caller) => canEdit(c) || canPublish(c);
/** WS-3: event registrations are admissions data too */
const mayRegs = (c: Caller) => canEdit(c) || allows(c, "admissions:manage");
type Need = "edit" | "publish" | "regs";
const NEED: Record<Need, { ok: (c: Caller) => boolean; action: string }> = {
  edit: { ok: canEdit, action: "brand:manage" },
  publish: { ok: canPublish, action: "site:publish" },
  regs: { ok: mayRegs, action: "brand:manage" },
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type PageRow = {
  id: string;
  event: unknown;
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
  review_state: string | null;
  review_by: string | null;
  review_name: string | null;
  review_at: Date | null;
  review_note: string | null;
};
const reviewOf = (r: {
  review_state: string | null;
  review_name: string | null;
  review_at: Date | null;
  review_note: string | null;
}): SiteReview | null =>
  r.review_state
    ? {
        state: r.review_state as SiteReview["state"],
        by: r.review_name ?? "",
        at: (r.review_at ?? new Date(0)).toISOString(),
        note: r.review_note,
      }
    : null;
/** WS-5: append a step to a page's review history */
async function logReview(
  tx: TenantTx,
  orgId: string,
  pageId: string,
  action: SiteReviewAction,
  by: { id: string; name: string },
  at: Date,
  version: number | null,
  note: string | null,
): Promise<void> {
  await sql`insert into site_page_review (org_id, page_id, seq, action, by_id, by_name, at, version, note)
    select ${orgId}, ${pageId}, coalesce(max(seq), 0) + 1, ${action}, ${by.id}, ${by.name}, ${at},
           ${version}, ${note}
      from site_page_review where page_id = ${pageId}`.execute(tx);
}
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
/** places taken at an event (registered or attended; the waiting list does not count) */
async function takenOf(tx: TenantTx, pageId: string): Promise<number> {
  const r = await sql<{ n: number }>`
    select coalesce(sum(1 + guests), 0)::int as n from site_registration
     where page_id = ${pageId} and status in ('registered', 'attended')`.execute(tx);
  return r.rows[0]?.n ?? 0;
}
/** registrations past their date (12 months after the event) */
async function purgeRegistrations(tx: TenantTx, at: Date): Promise<void> {
  await tx.deleteFrom("site_registration").where("purge_at", "<", at).execute();
}
const statusOf = (r: { version: number | null; changed: boolean }) =>
  r.version === null ? "draft" : r.changed ? "changed" : "published";

async function settingsOf(tx: TenantTx, fallbackName: string): Promise<SiteSettings> {
  const r = await tx.selectFrom("site").select("settings").executeTakeFirst();
  const v = {
    ...DEFAULT_SETTINGS(fallbackName),
    ...((r?.settings ?? {}) as Partial<SiteSettings>),
  };
  // WS-6: items saved before mega menus are dropdowns
  return {
    ...v,
    menu: v.menu.map(siteMenuItem),
    ctaBar: v.ctaBar ?? [],
    theme: { ...DEFAULT_SITE_THEME, ...(v.theme ?? {}) },
  };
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
  for (const r of await tx
    .selectFrom("site_page")
    .select(["doc", "share_image", "cover"])
    .execute())
    mediaIdsOf([r.doc, r.share_image, r.cover], out);
  for (const r of await tx
    .selectFrom("site_page_version")
    .select(["doc", "share_image", "cover"])
    .execute())
    mediaIdsOf([r.doc, r.share_image, r.cover], out);
  return out;
}

/** cached HTML of public pages, per org; dropped on every write of the site */
const cache = new Map<string, { at: number; html: string; status: number; location?: string }>();
const dropCache = (orgId: string) => {
  for (const k of cache.keys()) if (k.startsWith(`${orgId}|`)) cache.delete(k);
};

/** WS-9b: Shared Drive pictures recently served (bytes, by id), so a busy page does not ask Drive
 *  every time; at most ~64 MB, the oldest go first */
const driveCache = new Map<string, { type: string; bytes: Buffer }>();
let driveCached = 0;
const remember = (key: string, v: { type: string; bytes: Buffer }) => {
  if (v.bytes.length > 8 * 1024 * 1024) return;
  driveCache.set(key, v);
  driveCached += v.bytes.length;
  for (const [k, x] of driveCache) {
    if (driveCached <= 64 * 1024 * 1024) break;
    driveCache.delete(k);
    driveCached -= x.bytes.length;
  }
};

/** WS-9b: the bytes of a Shared Drive picture (the file must still be on the configured Shared
 *  Drive and not in its trash), through the cache */
async function driveBytesOf(
  drive: DriveClient | null,
  orgId: string,
  id: string,
  f: { content_type: string; file_id: string },
): Promise<{ content_type: string; bytes: Buffer } | null> {
  const key = `${orgId}|${id}`;
  const hit = driveCache.get(key);
  if (hit) return { content_type: hit.type, bytes: hit.bytes };
  if (!drive) return null;
  try {
    const st = await drive.stat(f.file_id);
    if (!st || st.trashed) return null;
    const r = await drive.download(f.file_id);
    if (!r.ok) return null;
    const bytes = Buffer.from(await r.arrayBuffer());
    remember(key, { type: f.content_type, bytes });
    return { content_type: f.content_type, bytes };
  } catch {
    return null;
  }
}

export function registerSite(
  app: Api,
  db: Db,
  now: () => number,
  unsplash?: Unsplash,
  drive?: DriveClient | null,
): void {
  const driveBytes = (orgId: string, id: string, f: { content_type: string; file_id: string }) =>
    driveBytesOf(drive ?? null, orgId, id, f);
  // ── staff ─────────────────────────────────────────────────────────────────────────────────
  // WS-9b: a Shared Drive picture of the website, for the editor (drafts included)
  app.secured("GET", "/v1/site/images/:id", async (caller, req, reply) => {
    if (!may(caller)) return reply.code(403).send({ error: "access_policy" });
    const { id } = req.params as { id: string };
    if (!UUID.test(id)) return reply.code(404).send({ error: "not_found" });
    const f = await caller.tenant((tx) =>
      tx
        .selectFrom("site_drive_image")
        .select(["content_type", "file_id"])
        .where("id", "=", id)
        .executeTakeFirst(),
    );
    const img = f ? await driveBytes(caller.ctx.orgId, id, f) : null;
    if (!img) return reply.code(404).send({ error: "not_found" });
    return reply
      .header("content-type", img.content_type)
      .header("x-content-type-options", "nosniff")
      .send(img.bytes);
  });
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
          "event",
          "review_state",
          "review_name",
          "review_at",
          "review_note",
        ])
        .orderBy("created_at")
        .execute();
      const regs = await sql<{ page_id: string; status: string; n: number }>`
        select page_id, status, count(*)::int as n from site_registration
         where status in ('registered', 'attended', 'waitlist') group by page_id, status`.execute(
        tx,
      );
      const regOf = (id: string, st: string[]) =>
        regs.rows
          .filter((r) => r.page_id === id && st.includes(r.status))
          .reduce((a, r) => a + r.n, 0);
      const b = await publicBrandBlock(tx, centerToday(now()));
      const pages: SitePageSummary[] = rows.map((r) => ({
        id: r.id,
        kind: r.kind as SitePageKind,
        slug: r.slug,
        title: r.title as Txt,
        categoryId: r.category_id,
        postDate: ymd(r.post_date),
        pinned: r.pinned,
        event: r.event
          ? {
              startsAt: (r.event as SiteEventFields).startsAt,
              capacity: (r.event as SiteEventFields).capacity,
              registered: regOf(r.id, ["registered", "attended"]),
              waitlist: regOf(r.id, ["waitlist"]),
            }
          : null,
        status: statusOf(r),
        version: r.version,
        updatedBy: r.updated_name,
        updatedAt: r.updated_at.toISOString(),
        home: settings.homeId === r.id,
        review: reviewOf(r),
      }));
      return {
        slug: o.slug,
        settings,
        pages,
        categories: await categoriesOf(tx),
        catalog: await tx.selectFrom("course").select(["code", "name"]).orderBy("code").execute(),
        centers: await tx.selectFrom("center").select(["id", "name"]).orderBy("name").execute(),
        brand: { primary: b.primaryColor, accent: b.accentColor, hasLogo: b.hasLogo, name: o.name },
        canEdit: canEdit(caller),
        canPublish: canPublish(caller),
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
    need: Need | ((tx: TenantTx) => Promise<Need>) = "edit",
  ) =>
    caller.write<unknown>(route, body, async (tx) => {
      const n = NEED[typeof need === "string" ? need : await need(tx)];
      if (!n.ok(caller))
        return {
          status: 403,
          body: { ok: false, reason: "access_policy" },
          audit: {
            action: n.action,
            resource,
            outcome: "denied" as const,
            reason: "access_policy",
          },
        };
      const out = await run(tx, await actorName(tx, caller));
      dropCache(caller.ctx.orgId);
      if (typeof out === "string")
        return {
          status:
            out === "not_found"
              ? 404
              : out === "conflict" || out === "in_review"
                ? 409
                : out === "own_submission" || out === "access_policy"
                  ? 403
                  : 422,
          body: { ok: false, reason: out },
          audit: { action: n.action, resource, outcome: "denied" as const, reason: out },
        };
      return {
        status: 200,
        body: { ok: true, ...out },
        audit: { action: n.action, resource, outcome: "allowed" as const },
      };
    });

  const mediaOk = async (tx: TenantTx, v: unknown) => {
    const ids = [...mediaIdsOf(v)];
    if (!ids.length) return true;
    const n = await tx.selectFrom("media_image").select("id").where("id", "in", ids).execute();
    const d = await tx.selectFrom("site_drive_image").select("id").where("id", "in", ids).execute();
    return n.length + d.length === ids.length;
  };

  app.secured("PUT", "/v1/site", async (caller, req, reply) => {
    const B = SettingsBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const s = B.data as SiteSettings;
    return write(
      caller,
      "PUT /v1/site",
      s,
      { site: "settings" },
      async (tx, who) => {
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
      },
      "publish",
    );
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
      kind: z.enum(["page", "post", "event"]).optional(),
      copyOf: z.string().regex(UUID).optional(),
    })
    .strict();
  app.secured("POST", "/v1/site/pages", async (caller, req, reply) => {
    const B = PageNew.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    const id = randomUUID();
    return write(caller, "POST /v1/site/pages", b, { page: id }, async (tx, who) => {
      // WS-9b: news posts have their own, larger limit (a school's archive)
      const kind = b.kind ?? "page";
      const n = await tx
        .selectFrom("site_page")
        .select((e) => e.fn.countAll().as("n"))
        .where("kind", kind === "post" ? "=" : "<>", "post")
        .executeTakeFirst();
      if (Number(n?.n ?? 0) >= (kind === "post" ? SITE_LIMITS.posts : SITE_LIMITS.pages))
        return "too_many";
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
          event:
            (from?.kind ?? b.kind) === "event"
              ? JSON.stringify(
                  from?.event ?? {
                    startsAt: new Date(caller.now() + 14 * 86_400_000).toISOString(),
                    endsAt: new Date(caller.now() + 14 * 86_400_000 + 2 * 3_600_000).toISOString(),
                    venue: { vi: "", en: "" },
                    capacity: null,
                    open: true,
                    closesAt: null,
                    leadCourse: null,
                    askGrade: true,
                  },
                )
              : null,
          description: JSON.stringify(from?.description ?? { vi: "", en: "" }),
          share_image: from?.share_image ? JSON.stringify(from.share_image) : null,
          // WS-8: a new post or event starts with its text (the Tiptap editor)
          doc: JSON.stringify(
            from?.doc ?? {
              v: 1,
              blocks:
                (b.kind ?? "page") === "page"
                  ? []
                  : [{ id: "body", kind: "text", text: { vi: "", en: "" }, align: "left" }],
            },
          ),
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

  const pageOf = async (tx: TenantTx, id: string, caller?: Caller): Promise<SitePage | null> => {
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
      event: (r.event as SiteEventFields | null) ?? null,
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
      review: reviewOf(r),
      reviews: (
        await tx
          .selectFrom("site_page_review")
          .select(["action", "by_name", "at", "version", "note"])
          .where("page_id", "=", id)
          .orderBy("seq", "desc")
          .limit(30)
          .execute()
      ).map((x) => ({
        action: x.action as SiteReviewAction,
        by: x.by_name,
        at: x.at.toISOString(),
        version: x.version,
        note: x.note,
      })),
      publishBlock: !caller
        ? null
        : !canPublish(caller)
          ? "no_permission"
          : r.review_state !== "review"
            ? "not_in_review"
            : r.review_by === caller.ctx.principalId
              ? "own_submission"
              : null,
    };
  };

  app.secured("GET", "/v1/site/pages/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!may(caller)) return reply.code(403).send({ error: "access_policy" });
    if (!UUID.test(id)) return reply.code(404).send({ error: "not_found" });
    const p = await caller.tenant((tx) => pageOf(tx, id, caller));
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
      event: EventBody.nullable().optional(),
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
        .select(["rev", "slug", "review_state"])
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!cur) return "not_found";
      if (cur.review_state === "review") return "in_review";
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
      const kind = (
        await tx.selectFrom("site_page").select("kind").where("id", "=", id).executeTakeFirst()
      )?.kind;
      if ((kind === "event") !== !!b.event) return "invalid";
      if (
        b.event?.leadCourse &&
        !(await tx
          .selectFrom("course")
          .select("code")
          .where("code", "=", b.event.leadCourse)
          .executeTakeFirst())
      )
        return "unknown_course";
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
          event: b.event ? JSON.stringify(b.event) : null,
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

  /** a draft's content problems that stop sending it or publishing it */
  const contentIssue = (p: { doc: unknown; title: unknown }) => {
    const doc = p.doc as SiteDoc;
    if (doc.blocks.some((b) => siteBlockIssue(b)?.level === "error")) return "blocks_with_errors";
    if (!(p.title as Txt).vi.trim() && !(p.title as Txt).en.trim()) return "no_title";
    return null;
  };
  const lockPage = (tx: TenantTx, id: string) =>
    tx.selectFrom("site_page").selectAll().where("id", "=", id).forUpdate().executeTakeFirst();
  const clearReview = {
    review_state: null,
    review_by: null,
    review_name: null,
    review_at: null,
    review_note: null,
  };
  const step = (
    path: string,
    need: Need,
    run: (
      tx: TenantTx,
      who: { id: string; name: string },
      p: NonNullable<Awaited<ReturnType<typeof lockPage>>>,
      body: { rev?: number; note: string | null; at: Date },
    ) => Promise<string | Record<string, unknown>>,
  ) =>
    app.secured("POST", `/v1/site/pages/:id/${path}`, async (caller, req, reply) => {
      const id = String((req.params as { id: string }).id);
      if (!UUID.test(id)) return reply.code(404).send({ ok: false, reason: "not_found" });
      const raw = (req.body ?? {}) as { rev?: unknown; note?: unknown };
      const rev = raw.rev === undefined ? undefined : Number(raw.rev);
      const note = typeof raw.note === "string" ? raw.note.trim().slice(0, 600) || null : null;
      if (rev !== undefined && !Number.isInteger(rev))
        return reply.code(400).send({ ok: false, reason: "invalid" });
      return write(
        caller,
        `POST /v1/site/pages/:id/${path}`,
        { id, rev, note },
        { page: id, step: path },
        async (tx, name) => {
          const p = await lockPage(tx, id);
          if (!p) return "not_found";
          if (rev !== undefined && rev !== p.rev) return "conflict";
          return run(tx, { id: caller.ctx.principalId, name }, p, {
            rev,
            note,
            at: new Date(caller.now()),
          });
        },
        need,
      );
    });

  // WS-5: an editor sends the draft for review; it is locked until published, sent back or withdrawn
  step("submit", "edit", async (tx, who, p, b) => {
    if (p.review_state === "review") return "in_review";
    if (p.version !== null && !p.changed) return "nothing_to_publish";
    const issue = contentIssue(p);
    if (issue) return issue;
    const at = b.at;
    await tx
      .updateTable("site_page")
      .set({
        review_state: "review",
        review_by: who.id,
        review_name: who.name,
        review_at: at,
        review_note: b.note,
      })
      .where("id", "=", p.id)
      .execute();
    await logReview(tx, p.org_id, p.id, "submitted", who, at, null, b.note);
    return {};
  });
  // back to editing (the person who sent it, another editor, or a publisher)
  app.secured("POST", "/v1/site/pages/:id/withdraw", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!UUID.test(id)) return reply.code(404).send({ ok: false, reason: "not_found" });
    return write(
      caller,
      "POST /v1/site/pages/:id/withdraw",
      { id },
      { page: id, step: "withdraw" },
      async (tx, name) => {
        const p = await lockPage(tx, id);
        if (!p) return "not_found";
        if (p.review_state !== "review") return "not_in_review";
        await tx.updateTable("site_page").set(clearReview).where("id", "=", id).execute();
        await logReview(
          tx,
          p.org_id,
          id,
          "withdrawn",
          { id: caller.ctx.principalId, name },
          new Date(caller.now()),
          null,
          null,
        );
        return {};
      },
      async () => (canEdit(caller) ? "edit" : "publish"),
    );
  });
  // a publisher (never the person who sent it) publishes the draft as a fixed version
  step("approve", "publish", async (tx, who, p, b) => {
    if (p.review_state !== "review") return "not_in_review";
    if (p.review_by === who.id) return "own_submission";
    const issue = contentIssue(p);
    if (issue) return issue;
    const last = await tx
      .selectFrom("site_page_version")
      .select((e) => e.fn.max("version").as("v"))
      .where("page_id", "=", p.id)
      .executeTakeFirst();
    const version = Number(last?.v ?? 0) + 1;
    const at = b.at;
    // a post with no date takes the day it is first published (Việt Nam)
    const postDate = p.kind === "post" ? (ymd(p.post_date) ?? centerToday(at.getTime())) : null;
    await tx
      .insertInto("site_page_version")
      .values({
        org_id: p.org_id,
        page_id: p.id,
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
        event: p.event ? JSON.stringify(p.event) : null,
        doc: JSON.stringify(p.doc),
        published_by: who.id,
        published_name: who.name,
        published_at: at,
      })
      .execute();
    await tx
      .updateTable("site_page")
      .set({
        version,
        changed: false,
        ...(p.kind === "post" && !p.post_date ? { post_date: postDate } : {}),
        ...clearReview,
      })
      .where("id", "=", p.id)
      .execute();
    await logReview(tx, p.org_id, p.id, "approved", who, at, version, b.note);
    return { version };
  });
  // …or sends it back with a note (required)
  step("request-changes", "publish", async (tx, who, p, b) => {
    if (p.review_state !== "review") return "not_in_review";
    if (p.review_by === who.id) return "own_submission";
    if (!b.note) return "note_required";
    const at = b.at;
    await tx
      .updateTable("site_page")
      .set({
        review_state: "changes",
        review_by: who.id,
        review_name: who.name,
        review_at: at,
        review_note: b.note,
      })
      .where("id", "=", p.id)
      .execute();
    await logReview(tx, p.org_id, p.id, "changes", who, at, null, b.note);
    return {};
  });

  app.secured("POST", "/v1/site/pages/:id/unpublish", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!UUID.test(id)) return reply.code(404).send({ ok: false, reason: "not_found" });
    return write(
      caller,
      "POST /v1/site/pages/:id/unpublish",
      { id },
      { page: id },
      async (tx, name) => {
        const p = await lockPage(tx, id);
        if (!p) return "not_found";
        if (p.version === null) return {};
        await tx
          .updateTable("site_page")
          .set({ version: null, changed: true })
          .where("id", "=", id)
          .execute();
        await logReview(
          tx,
          p.org_id,
          id,
          "unpublished",
          { id: caller.ctx.principalId, name },
          new Date(caller.now()),
          p.version,
          null,
        );
        return {};
      },
      "publish",
    );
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
        const cur = await lockPage(tx, id);
        if (cur?.review_state === "review") return "in_review";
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
            event: v.event ? JSON.stringify(v.event) : null,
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
    return write(
      caller,
      "DELETE /v1/site/pages/:id",
      { id },
      { page: id },
      async (tx) => {
        const s = await tx.selectFrom("site").select("settings").executeTakeFirst();
        if ((s?.settings as SiteSettings | undefined)?.homeId === id) return "home_page";
        const n = await tx.deleteFrom("site_page").where("id", "=", id).executeTakeFirst();
        return Number(n.numDeletedRows) ? {} : "not_found";
      },
      // a page visitors see goes away at once: a publisher's call
      async (tx) =>
        (await tx.selectFrom("site_page").select("version").where("id", "=", id).executeTakeFirst())
          ?.version != null
          ? "publish"
          : "edit",
    );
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
    const events: EventCard[] = (
      await tx
        .selectFrom("site_page as p")
        .innerJoin("site_page_version as v", (j) =>
          j.onRef("v.page_id", "=", "p.id").onRef("v.version", "=", "p.version"),
        )
        .select(["p.slug", "v.title", "v.excerpt", "v.cover", "v.event"])
        .where("p.kind", "=", "event")
        .limit(500)
        .execute()
    )
      .filter((r) => r.event)
      .map((r) => ({
        slug: r.slug,
        title: r.title as Txt,
        excerpt: r.excerpt as Txt,
        cover: (r.cover as SiteImage | null) ?? null,
        event: r.event as SiteEventFields,
      }))
      .sort((x, y) => x.event.startsAt.localeCompare(y.event.startsAt));
    return {
      posts,
      events,
      centers: await tx.selectFrom("center").select(["id", "name"]).orderBy("name").execute(),
      now: now(),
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
    return write(
      caller,
      "PUT /v1/site/categories",
      B.data,
      { site: "categories" },
      async (tx) => {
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
      },
      "publish",
    );
  });

  // WS-7: a ready-made template — its pages come in as drafts (a writer may do that); taking its
  // menu, buttons and style changes what visitors see at once, so it needs site:publish
  app.secured("POST", "/v1/site/templates/:key/apply", async (caller, req, reply) => {
    const key = String((req.params as { key: string }).key);
    const tpl = SITE_TEMPLATES.find((x) => x.key === key);
    if (!tpl) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = z
      .object({ menu: z.boolean().default(false), style: z.boolean().default(false) })
      .strict()
      .safeParse(req.body ?? {});
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const { menu, style } = B.data;
    return write(
      caller,
      "POST /v1/site/templates/:key/apply",
      { key, menu, style },
      { template: key, menu, style },
      async (tx, who) => {
        if ((menu || style) && !canPublish(caller)) return "access_policy";
        const have = await tx.selectFrom("site_page").select(["slug", "kind"]).execute();
        if (have.filter((h) => h.kind !== "post").length + tpl.pages.length > SITE_LIMITS.pages)
          return "too_many";
        // the template's addresses, made unique (gioi-thieu → gioi-thieu-2…); links follow
        const taken = new Set([...have.map((h) => h.slug), ...SITE_RESERVED]);
        const slugOf = new Map<string, string>();
        for (const p of tpl.pages) {
          let sl = p.slug;
          for (let n = 2; taken.has(sl); n++) sl = `${p.slug}-${n}`.slice(0, SITE_LIMITS.slug);
          taken.add(sl);
          slugOf.set(p.slug, sl);
        }
        const relink = <T>(v: T): T =>
          JSON.parse(
            JSON.stringify(v).replace(
              /"page:([a-z0-9]+(?:-[a-z0-9]+)*)"/g,
              (_m, x: string) => `"page:${slugOf.get(x) ?? x}"`,
            ),
          ) as T;
        const o = await orgName(tx);
        const settings = await settingsOf(tx, o.name);
        const catalog = await tx
          .selectFrom("course")
          .select(["code", "name"])
          .orderBy("code")
          .limit(4)
          .execute();
        const ct = settings.contact;
        const at = caller.now();
        const created: { id: string; slug: string }[] = [];
        for (const [i, p] of tpl.pages.entries()) {
          const blocks = relink(p.blocks).map((b): SiteBlock => {
            // the enquiry form offers the school's own courses; the contact block its own details
            if (b.kind === "form")
              return {
                ...b,
                interests: catalog.map((c) => ({
                  label: { vi: c.name, en: c.name },
                  course: c.code,
                })),
              };
            if (b.kind === "contact")
              return {
                ...b,
                ...(ct.address.vi.trim() || ct.address.en.trim() ? { address: ct.address } : {}),
                phone: ct.phone,
                email: ct.email,
                zalo: ct.zalo,
              };
            return b;
          });
          const doc = cleanDoc({ v: 1, blocks });
          if ("error" in doc) return "invalid";
          const id = randomUUID();
          const when = new Date(at + i);
          await tx
            .insertInto("site_page")
            .values({
              org_id: caller.ctx.orgId,
              id,
              kind: "page",
              slug: slugOf.get(p.slug)!,
              title: JSON.stringify(p.title),
              description: JSON.stringify(p.description),
              share_image: null,
              category_id: null,
              cover: null,
              excerpt: JSON.stringify({ vi: "", en: "" }),
              event: null,
              doc: JSON.stringify(doc.doc),
              version: null,
              created_at: when,
              updated_by: caller.ctx.principalId,
              updated_name: who,
              updated_at: when,
            })
            .execute();
          created.push({ id, slug: slugOf.get(p.slug)! });
        }
        let next = settings;
        const homeOk =
          settings.homeId &&
          (await tx
            .selectFrom("site_page")
            .select("id")
            .where("id", "=", settings.homeId)
            .executeTakeFirst());
        if (!homeOk) next = { ...next, homeId: created[0]!.id };
        if (menu)
          next = {
            ...next,
            menu: relink(tpl.menu),
            menuCta: relink(tpl.menuCta),
            ctaBar: relink(tpl.ctaBar),
          };
        const preset = SITE_STYLE_PRESETS.find((x) => x.key === tpl.preset);
        if (style && preset)
          next = {
            ...next,
            primary: preset.primary,
            dark: preset.dark,
            theme: {
              preset: preset.key,
              font: preset.font,
              radius: preset.radius,
              header: preset.header,
            },
          };
        if (next !== settings) {
          const v = {
            settings: JSON.stringify(next),
            updated_by: caller.ctx.principalId,
            updated_name: who,
            updated_at: new Date(at),
          };
          await tx
            .insertInto("site")
            .values({ org_id: caller.ctx.orgId, ...v })
            .onConflict((oc) => oc.column("org_id").doUpdateSet(v))
            .execute();
        }
        return { pages: created, homeId: next.homeId };
      },
    );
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
    | { kind: "event"; slug: string }
    | { kind: "events" }
    | { kind: "news"; category: string | null; page: number };
  async function serve(
    req: { id: string; headers: Record<string, unknown>; url: string },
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
    // WS-9: an address the website does not have may be an old one (a WordPress post)
    const sub = (() => {
      const u = new URL(req.url, "https://x");
      const rest = u.pathname.replace(/^\/s\/[^/]+/, "") || "/";
      return oldPath(`https://x${rest}${u.search}`);
    })();
    const key = `${o.org_id}|${lang}|${JSON.stringify(what)}|${originOf(req)}|${sub}`;
    const moved = (location: string) =>
      reply
        .code(301)
        .header("location", location)
        .header("cache-control", "public, max-age=300")
        .send("");
    const hit = cache.get(key);
    if (hit && now() - hit.at < 60_000)
      return hit.location ? moved(hit.location) : send(hit.status, hit.html);
    const out = await withTenant(db, scope(o.org_id, req.id), async (tx) => {
      const c = await ctxOf(tx, o.slug, lang, originOf(req), true);
      const none: { status: number; html: string; location?: string } = {
        status: 404,
        html: notOpen(lang, c.settings.name.vi || o.name),
      };
      const missing = async () => {
        if (!sub || sub === "/") return none;
        const r = await tx
          .selectFrom("site_redirect")
          .select(["target_kind", "target_id"])
          .where("from_path", "=", sub)
          .executeTakeFirst();
        if (!r) return none;
        const to =
          r.target_kind === "post"
            ? await tx
                .selectFrom("site_page")
                .select("slug")
                .where("id", "=", r.target_id)
                .where("version", "is not", null)
                .executeTakeFirst()
                .then((x) => (x ? `/s/${o.slug}/tin-tuc/${x.slug}` : null))
            : await tx
                .selectFrom("site_category")
                .select("slug")
                .where("id", "=", r.target_id)
                .executeTakeFirst()
                .then((x) => (x ? `/s/${o.slug}/tin-tuc?c=${x.slug}` : null));
        return to ? { status: 301, html: "", location: to } : none;
      };
      if (!c.settings.live || (lang === "en" && !c.settings.english)) return none;
      const ctx = { ...c, nonce: "__NONCE__" };
      if (what.kind === "events") return { status: 200, html: renderEventsList(ctx) };
      if (what.kind === "news") {
        const r = renderNewsList(ctx, what.category, what.page);
        return r.found ? { status: 200, html: r.html } : missing();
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
          "v.event",
          "p.id",
        ])
        .where("p.slug", "=", target)
        .where("p.kind", "=", what.kind)
        .executeTakeFirst();
      if (!p) return missing();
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
          ...(p.kind === "event" && p.event
            ? {
                event: {
                  fields: p.event as SiteEventFields,
                  taken: await takenOf(tx, p.id),
                  cover: (p.cover as SiteImage | null) ?? null,
                },
              }
            : {}),
        }),
      };
    });
    if (cache.size > 2000) cache.clear();
    cache.set(key, { at: now(), ...out });
    return out.location ? moved(out.location) : send(out.status, out.html);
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
    // WS-9: not a page address of ours — maybe an old one (looked up in the redirect table)
    return serve(req, reply as never, slug, "vi", {
      kind: "page",
      slug: PAGE.test(page) ? page : "-",
    });
  });
  // WS-9: old addresses of more than one part (/2024/05/a-post/)
  app.get("/s/:slug/*", P, (req, reply) =>
    serve(req, reply as never, (req.params as { slug: string }).slug, "vi", {
      kind: "page",
      slug: "-",
    }),
  );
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
  // WS-3: events
  app.get("/s/:slug/su-kien", P, (req, reply) =>
    serve(req, reply as never, (req.params as { slug: string }).slug, "vi", { kind: "events" }),
  );
  app.get("/s/:slug/en/events", P, (req, reply) =>
    serve(req, reply as never, (req.params as { slug: string }).slug, "en", { kind: "events" }),
  );
  app.get("/s/:slug/su-kien/:ev", P, (req, reply) => {
    const { slug, ev } = req.params as { slug: string; ev: string };
    if (!PAGE.test(ev)) return reply.code(404).send("");
    return serve(req, reply as never, slug, "vi", { kind: "event", slug: ev });
  });
  app.get("/s/:slug/en/events/:ev", P, (req, reply) => {
    const { slug, ev } = req.params as { slug: string; ev: string };
    if (!PAGE.test(ev)) return reply.code(404).send("");
    return serve(req, reply as never, slug, "en", { kind: "event", slug: ev });
  });

  // ── WS-3: the enquiry form and event registrations (visitors) ────────────────────────────
  const allow = rateLimiter(now);
  const NAME_BAD = /\d{3,}|@|https?:/i;
  type Pub = { ok: true } | { ok: false; message: string };
  const say = (lang: SiteLang, vi: string, en: string): Pub => ({
    ok: false,
    message: lang === "en" ? en : vi,
  });
  const nameOk = (x: unknown) =>
    typeof x === "string" && x.trim().length >= 2 && x.trim().length <= 60 && !NAME_BAD.test(x);
  const str = (x: unknown, max: number) =>
    typeof x === "string"
      ? x
          // eslint-disable-next-line no-control-regex -- strip control characters from typed text
          .replace(/[\u0000-\u001f]/g, " ")
          .trim()
          .slice(0, max)
      : "";
  /** the center a lead goes to: the only one, or the one chosen */
  const centerFor = async (tx: TenantTx, chosen: unknown) => {
    const cs = await tx.selectFrom("center").select("id").execute();
    if (cs.length === 1) return cs[0]!.id;
    return typeof chosen === "string" && cs.some((x) => x.id === chosen) ? chosen : null;
  };
  const limited = (req: { ip: string }, orgId: string) =>
    !allow(`site-form|${req.ip}`, LIMITS.leadsPerAddress) ||
    !allow(`site-form-org|${orgId}`, LIMITS.leadsPerOrg);

  app.post("/v1/public/site/:slug/forms", P, async (req, reply) => {
    const o = await orgOf((req.params as { slug: string }).slug);
    const d = (req.body ?? {}) as Record<string, unknown>;
    const lang: SiteLang = d.lang === "en" ? "en" : "vi";
    if (!o) return reply.code(404).send({ ok: false, message: "not found" });
    if (limited(req, o.org_id))
      return reply
        .code(429)
        .send(
          say(
            lang,
            "Gửi quá nhiều lần. Thử lại sau ít phút.",
            "Too many tries. Try again in a few minutes.",
          ),
        );
    if (typeof d.website === "string" && d.website.trim()) return { ok: true }; // a bot
    const out = await withTenant(db, scope(o.org_id, req.id), async (tx): Promise<Pub> => {
      const settings = await settingsOf(tx, o.name);
      if (!settings.live) return say(lang, "Trang chưa mở.", "This site is not open.");
      const docs = await tx
        .selectFrom("site_page as p")
        .innerJoin("site_page_version as v", (j) =>
          j.onRef("v.page_id", "=", "p.id").onRef("v.version", "=", "p.version"),
        )
        .select(["p.slug", "v.doc"])
        .execute();
      let form: Extract<SiteDoc["blocks"][number], { kind: "form" }> | null = null;
      let page = "";
      for (const r of docs)
        for (const b of (r.doc as SiteDoc).blocks)
          if (b.kind === "form" && b.id === d.block) {
            form = b;
            page = r.slug;
          }
      if (!form) return say(lang, "Biểu mẫu không còn.", "This form is gone.");
      if (!nameOk(d.learnerName))
        return say(
          lang,
          "Họ tên học sinh: 2–60 chữ, không số điện thoại hay link.",
          "The student's name: 2–60 letters, no phone numbers or links.",
        );
      const contact = contactOf({
        contactPhone: d.contactPhone,
        contactName: d.contactName,
        consent: d.consent === true,
      });
      if (!contact)
        return say(
          lang,
          "Cần số điện thoại để nhà trường liên hệ.",
          "A phone number is needed so the school can call back.",
        );
      if ("error" in contact)
        return say(
          lang,
          d.consent !== true
            ? "Cần đánh dấu đồng ý."
            : "Số điện thoại di động Việt Nam, ví dụ 0912 345 678.",
          d.consent !== true
            ? "Please tick the consent."
            : "A Vietnamese mobile number, e.g. 0912 345 678.",
        );
      const interest = form.interests[Number(d.interest)];
      if (!interest?.course)
        return say(lang, "Chọn mục quan tâm.", "Choose what you are interested in.");
      const center = await centerFor(tx, d.center);
      if (!center) return say(lang, "Chọn cơ sở.", "Choose a campus.");
      const grade = str(d.grade, 40);
      const note = [grade ? `${lang === "en" ? "Grade" : "Lớp"}: ${grade}` : "", str(d.note, 240)]
        .filter(Boolean)
        .join(" · ");
      await sql`select pg_advisory_xact_lock(hashtext('admissions:' || ${o.org_id}))`.execute(tx);
      await purgeContacts(tx, new Date(now()));
      await createWebsiteLead(
        tx,
        o.org_id,
        {
          learnerName: str(d.learnerName, 60).replace(/\s+/g, " "),
          courseCode: interest.course,
          centerId: center,
          needs: [],
          origin: `Website · ${page} · ${inLang(interest.label, "vi")}`,
          contact,
          note,
        },
        new Date(now()),
      );
      return { ok: true };
    }).catch((e: unknown) => {
      req.log.warn({ err: (e as Error).message }, "site form failed");
      return say(lang, "Chưa gửi được. Thử lại sau.", "Could not send. Try again later.");
    });
    return reply.code(out.ok ? 200 : 422).send(out);
  });

  app.post("/v1/public/site/:slug/events/:ev/register", P, async (req, reply) => {
    const { slug, ev } = req.params as { slug: string; ev: string };
    const o = await orgOf(slug);
    const d = (req.body ?? {}) as Record<string, unknown>;
    const lang: SiteLang = d.lang === "en" ? "en" : "vi";
    if (!o || !PAGE.test(ev)) return reply.code(404).send({ ok: false, message: "not found" });
    if (limited(req, o.org_id))
      return reply
        .code(429)
        .send(
          say(
            lang,
            "Gửi quá nhiều lần. Thử lại sau ít phút.",
            "Too many tries. Try again in a few minutes.",
          ),
        );
    if (typeof d.website === "string" && d.website.trim()) return { ok: true };
    const out = await withTenant(db, scope(o.org_id, req.id), async (tx): Promise<Pub> => {
      const settings = await settingsOf(tx, o.name);
      const p = await tx
        .selectFrom("site_page as p")
        .innerJoin("site_page_version as v", (j) =>
          j.onRef("v.page_id", "=", "p.id").onRef("v.version", "=", "p.version"),
        )
        .select(["p.id", "p.slug", "v.event"])
        .where("p.slug", "=", ev)
        .where("p.kind", "=", "event")
        .executeTakeFirst();
      if (!settings.live || !p?.event)
        return say(lang, "Sự kiện không còn.", "This event is gone.");
      const e = p.event as SiteEventFields;
      if (!e.open || now() >= Date.parse(e.closesAt ?? e.startsAt))
        return say(lang, "Đã đóng đăng ký.", "Registration is closed.");
      if (!nameOk(d.parentName))
        return say(lang, "Họ tên phụ huynh: 2–60 chữ.", "The parent's name: 2–60 letters.");
      if (!nameOk(d.learnerName))
        return say(lang, "Họ tên học sinh: 2–60 chữ.", "The student's name: 2–60 letters.");
      const contact = contactOf({
        contactPhone: d.contactPhone,
        contactName: d.parentName,
        consent: d.consent === true,
      });
      if (!contact || "error" in contact)
        return say(
          lang,
          d.consent !== true
            ? "Cần đánh dấu đồng ý."
            : "Số điện thoại di động Việt Nam, ví dụ 0912 345 678.",
          d.consent !== true
            ? "Please tick the consent."
            : "A Vietnamese mobile number, e.g. 0912 345 678.",
        );
      const email = str(d.email, 120);
      if (email && !/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(email))
        return say(lang, "E-mail chưa đúng.", "The e-mail does not look right.");
      const guests = Math.min(5, Math.max(0, Math.round(Number(d.guests) || 0)));
      const learner = str(d.learnerName, 60).replace(/\s+/g, " ");
      await sql`select pg_advisory_xact_lock(hashtext('site-event:' || ${p.id}))`.execute(tx);
      await purgeRegistrations(tx, new Date(now()));
      const dup =
        await sql`select 1 from site_registration where page_id = ${p.id} and phone = ${contact.phone}
                              and lower(learner_name) = lower(${learner}) and status <> 'cancelled'`.execute(
          tx,
        );
      if (dup.rows.length)
        return say(lang, "Học sinh này đã được đăng ký.", "This student is already registered.");
      const full = e.capacity !== null && (await takenOf(tx, p.id)) + 1 + guests > e.capacity;
      let leadId: string | null = null;
      if (e.leadCourse) {
        const center = await centerFor(tx, d.center);
        if (!center) return say(lang, "Chọn cơ sở.", "Choose a campus.");
        await sql`select pg_advisory_xact_lock(hashtext('admissions:' || ${o.org_id}))`.execute(tx);
        leadId = await createWebsiteLead(
          tx,
          o.org_id,
          {
            learnerName: learner,
            courseCode: e.leadCourse,
            centerId: center,
            needs: [],
            origin: `Website event · ${p.slug}`,
            contact,
            source: "event",
            note: str(d.grade, 40) ? `${lang === "en" ? "Grade" : "Lớp"}: ${str(d.grade, 40)}` : "",
          },
          new Date(now()),
        );
      }
      const at = new Date(now());
      await sql`delete from site_registration where page_id = ${p.id} and phone = ${contact.phone}
                  and lower(learner_name) = lower(${learner}) and status = 'cancelled'`.execute(tx);
      await tx
        .insertInto("site_registration")
        .values({
          org_id: o.org_id,
          id: randomUUID(),
          page_id: p.id,
          parent_name: str(d.parentName, 60).replace(/\s+/g, " "),
          phone: contact.phone,
          email: email || null,
          learner_name: learner,
          grade: str(d.grade, 40) || null,
          guests,
          note: str(d.note, 240) || null,
          consent: SITE_EVENT_CONSENT,
          consent_at: at,
          status: full ? "waitlist" : "registered",
          lead_id: leadId,
          created_at: at,
          purge_at: new Date(Date.parse(e.endsAt) + 365 * 86_400_000),
        })
        .execute();
      dropCache(o.org_id);
      return { ok: true };
    }).catch((e: unknown) => {
      req.log.warn({ err: (e as Error).message }, "site registration failed");
      return say(lang, "Chưa gửi được. Thử lại sau.", "Could not send. Try again later.");
    });
    return reply.code(out.ok ? 200 : 422).send(out);
  });

  // ── WS-3: registrations (staff) ───────────────────────────────────────────────────────────
  app.secured("GET", "/v1/site/events/:id/registrations", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!mayRegs(caller)) return reply.code(403).send({ error: "access_policy" });
    if (!UUID.test(id)) return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<SiteRegistrations | null> => {
      const p = await tx
        .selectFrom("site_page")
        .select(["id", "title", "event"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!p?.event) return null;
      const e = p.event as SiteEventFields;
      const rows = await tx
        .selectFrom("site_registration")
        .selectAll()
        .where("page_id", "=", id)
        .orderBy("created_at")
        .execute();
      return {
        event: { id, title: p.title as Txt, startsAt: e.startsAt, capacity: e.capacity },
        registrations: rows
          .filter((r) => r.purge_at.getTime() > caller.now())
          .map((r) => ({
            id: r.id,
            parentName: r.parent_name,
            phone: r.phone,
            email: r.email,
            learnerName: r.learner_name,
            grade: r.grade,
            guests: r.guests,
            note: r.note,
            status: r.status as SiteRegistrationStatus,
            leadId: r.lead_id,
            createdAt: r.created_at.toISOString(),
          })),
        eraseOn: new Date(Date.parse(e.endsAt) + 365 * 86_400_000).toISOString().slice(0, 10),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.secured("PUT", "/v1/site/registrations/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    const B = z
      .object({ status: z.enum(["registered", "waitlist", "attended", "cancelled"]) })
      .strict()
      .safeParse(req.body);
    if (!UUID.test(id) || !B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    return write(
      caller,
      "PUT /v1/site/registrations/:id",
      { id, ...B.data },
      { registration: id, status: B.data.status },
      async (tx) => {
        await purgeRegistrations(tx, new Date(caller.now()));
        const n = await tx
          .updateTable("site_registration")
          .set({ status: B.data.status })
          .where("id", "=", id)
          .executeTakeFirst();
        return Number(n.numUpdatedRows) ? {} : "not_found";
      },
      "regs",
    );
  });

  app.secured("DELETE", "/v1/site/registrations/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!UUID.test(id)) return reply.code(404).send({ ok: false, reason: "not_found" });
    return write(
      caller,
      "DELETE /v1/site/registrations/:id",
      { id },
      { registration: id },
      async (tx) => {
        const n = await tx.deleteFrom("site_registration").where("id", "=", id).executeTakeFirst();
        return Number(n.numDeletedRows) ? {} : "not_found";
      },
      "regs",
    );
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
          ...(p.kind === "event" && p.event
            ? {
                event: {
                  fields: p.event as SiteEventFields,
                  taken: await takenOf(tx, p.id),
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
    const found = await withTenant(db, scope(o.org_id, req.id), async (tx) => {
      if (!(await usedImages(tx)).has(id)) return null;
      const m = await tx
        .selectFrom("media_image")
        .select(["content_type", "bytes"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (m) return { content_type: m.content_type as string, bytes: m.bytes };
      return (
        (await tx
          .selectFrom("site_drive_image")
          .select(["content_type", "file_id"])
          .where("id", "=", id)
          .executeTakeFirst()) ?? null
      );
    });
    if (!found) return reply.code(404).send("");
    const img = "bytes" in found ? found : await driveBytes(o.org_id, id, found);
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
