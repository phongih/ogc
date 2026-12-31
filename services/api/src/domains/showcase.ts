/*
 * Public course showcase on the Platform API (owner 23/11; contracts/showcase.ts). SYNTHETIC:
 *  - staff with courses:author turn a course's showcase on / off outside its versions; the public
 *    always sees the LATEST PUBLISHED version (immutable content);
 *  - the public page (no grant) ranks courses by fit for what the visitor chose — level, needs,
 *    center — with the reasons; never by price or commission; nothing the visitor chose is stored;
 *  - the enquiry form takes a display name, a center, needs and the kind (consultation / trial
 *    lesson, trial only for a Trial course) — no contact details — and creates an Admissions lead
 *    (source "website") with its origin; rate-limited like /join. Partners get nothing from here.
 */
import { authorize, LEARNING_NEEDS, SHOWCASE_OFFERS } from "@ogc/contracts";
import type {
  LearningNeed,
  ShowcaseCard,
  ShowcaseDetail,
  ShowcaseEnquiry,
  ShowcaseOffer,
  ShowcaseOrg,
  ShowcasePage,
  ShowcaseSettings,
  PublicLearnCourse,
  CourseLesson,
} from "@ogc/contracts";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { withTenant, type Db, type TenantTx } from "../db.js";
import { audit } from "../audit.js";
import type { Api, Caller } from "../server.js";
import { latest, load as loadCourses } from "./courses.js";
import type { CourseCover, PublicCover } from "@ogc/contracts";
import { contactOf, createWebsiteLead, purgeContacts } from "./admissions.js";
import { LIMITS, rateLimiter } from "./growth.js";
import { publicBrandBlock, publicInstructors } from "./brand.js";

const NEED_LABEL: Record<LearningNeed, string> = {
  exam_prep: "Exam preparation",
  speaking_confidence: "Speaking confidence",
  school_support: "School support",
  work_english: "English for work",
  travel: "Travel",
  young_learner: "Young learners",
};
const OFFER_LABEL: Record<ShowcaseOffer, string> = { free: "Free", trial: "Trial", paid: "Paid" };
/** PB-4: a study pass is stored only as its SHA-256; it opens one free course for 180 days. */
const PASS_DAYS = 180;
const hashPass = (p: string) => createHash("sha256").update(`ogc-study-pass:${p}`).digest("hex");

/** Fit points per thing the visitor chose (price and commission are never part of it). */
export const FIT = { level: 40, needs: 30, center: 30 } as const;

const centerToday = (now: number) => new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
const isNeed = (x: unknown): x is LearningNeed =>
  typeof x === "string" && (LEARNING_NEEDS as readonly string[]).includes(x);

interface Row {
  ref: string;
  isPublic: boolean;
  offer: ShowcaseOffer;
  catalogCode: string | null;
  needs: LearningNeed[];
  updatedBy: string | null;
  updatedAt: string | null;
}

async function settingsOf(tx: TenantTx): Promise<Map<string, Row>> {
  const rows = await tx.selectFrom("course_showcase").selectAll().execute();
  return new Map(
    rows.map((r) => [
      r.course_ref,
      {
        ref: r.course_ref,
        isPublic: r.is_public,
        offer: r.offer as ShowcaseOffer,
        catalogCode: r.catalog_code,
        needs: (r.needs as string[]).filter(isNeed),
        updatedBy: r.updated_by,
        updatedAt: new Date(r.updated_at).toISOString(),
      },
    ]),
  );
}

/** The public cards of the organization in scope (published + shown), unranked. */
export async function cardsOf(tx: TenantTx, now: number) {
  const [settings, courses, centers, classes, tuition] = await Promise.all([
    settingsOf(tx),
    loadCourses(tx),
    tx.selectFrom("center").select(["id", "name"]).orderBy("name").execute(),
    sql<{ center_id: string; code: string }>`
      select k.center_id, co.code from class k join course co on co.id = k.course_id`.execute(tx),
    tx
      .selectFrom("fee_line")
      .select(["course_code", "amount_vnd"])
      .where("status", "=", "approved")
      .where("kind", "=", "tuition")
      .where("to_date", ">=", centerToday(now))
      .execute(),
  ]);
  const centerName = new Map(centers.map((c) => [c.id, c.name]));
  const out: (ShowcaseCard & { version: number; path: { title: string }[] })[] = [];
  for (const c of courses) {
    const s = settings.get(c.ref);
    const v = latest(c);
    if (!s?.isPublic || !v || !s.catalogCode) continue;
    const prices = tuition
      .filter((t) => t.course_code === s.catalogCode)
      .map((t) => Number(t.amount_vnd));
    out.push({
      ref: c.ref,
      title: v.content.title,
      level: v.content.level,
      summary: v.content.summary,
      lessons: v.content.lessons.length,
      offer: s.offer,
      priceFromVnd: s.offer === "free" || !prices.length ? null : Math.min(...prices),
      needs: s.needs,
      centers: [
        ...new Set(
          classes.rows
            .filter((k) => k.code === s.catalogCode)
            .map((k) => centerName.get(k.center_id) ?? ""),
        ),
      ]
        .filter(Boolean)
        .sort(),
      fit: { points: 0, reasons: [] },
      cover: publicCover(c.cover),
      version: v.version,
      path: v.content.lessons.map((l) => ({ title: l.title })),
    });
  }
  return { cards: out, centers: centers.map((c) => c.name), centerByName: centers };
}

/** PB-1: a cover as visitors may see it (a school image is served by the public cover route). */
function publicCover(c: CourseCover | null | undefined): PublicCover | null {
  if (!c) return null;
  if (c.kind === "image") return { kind: "image" };
  return {
    kind: "unsplash",
    url: c.url,
    color: c.color,
    alt: c.alt,
    author: c.author,
    photoUrl: c.photoUrl,
  };
}

/** How many courses the organization in scope shows (the brand page). */
export const shownCount = async (tx: TenantTx, now: number) =>
  (await cardsOf(tx, now)).cards.length;

/** Fit for what the visitor chose — the only thing that ranks (owner 23/11). */
export function fitOf(
  c: Pick<ShowcaseCard, "level" | "needs" | "centers">,
  q: { level?: string; needs: LearningNeed[]; center?: string },
) {
  let points = 0;
  const reasons: string[] = [];
  if (q.level && c.level === q.level) {
    points += FIT.level;
    reasons.push(`Level ${c.level}, as you chose`);
  }
  const shared = q.needs.filter((n) => c.needs.includes(n));
  if (shared.length) {
    points += FIT.needs;
    reasons.push(`For ${shared.map((n) => NEED_LABEL[n].toLowerCase()).join(", ")}`);
  }
  if (q.center && c.centers.includes(q.center)) {
    points += FIT.center;
    reasons.push(`A class runs at ${q.center}`);
  }
  return { points, reasons };
}

export function registerShowcase(app: Api, db: Db, now: () => number): void {
  // ── staff: the showcase settings of a course ───────────────────────────────────────────────
  const mayAuthor = (c: Caller) =>
    c.ctx.role === "staff" && authorize(c.ctx, "courses:author", { orgId: c.ctx.orgId }).allow;

  app.secured("GET", "/v1/courses/:ref/showcase", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff") return reply.code(403).send({ error: "not_staff" });
    const ref = (req.params as { ref: string }).ref;
    const out = await caller.tenant(async (tx): Promise<ShowcaseSettings | null> => {
      const [c] = await loadCourses(tx, ref);
      if (!c) return null;
      const s = (await settingsOf(tx)).get(ref);
      return {
        ref,
        isPublic: s?.isPublic ?? false,
        offer: s?.offer ?? "trial",
        catalogCode: s?.catalogCode ?? null,
        needs: s?.needs ?? [],
        updatedBy: s?.updatedBy ?? null,
        updatedAt: s?.updatedAt ?? null,
        publishedVersion: latest(c)?.version ?? null,
        title: c.draft.title,
        level: c.draft.level,
        catalog: await tx.selectFrom("course").select(["code", "name"]).orderBy("code").execute(),
        publicSlug:
          (
            await tx
              .selectFrom("public_org")
              .select("slug")
              .where("org_id", "=", caller.ctx.orgId)
              .executeTakeFirst()
          )?.slug ?? null,
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // PB-2: add a course to the school's catalog (enquiries, fees and leads name it by its code)
  app.secured("POST", "/v1/catalog/courses", async (caller, req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    type R = { ok: true; code: string } | { ok: false; reason: string; detail?: string };
    await caller.write<R>("POST /v1/catalog/courses", { body }, async (tx) => {
      const deny = (status: number, reason: string, detail?: string) => ({
        status,
        body: { ok: false as const, reason, ...(detail ? { detail } : {}) },
        audit: { action: "catalog:add", resource: {}, outcome: "denied" as const, reason },
      });
      if (caller.ctx.role !== "staff") return deny(403, "not_staff");
      if (!mayAuthor(caller)) return deny(403, "access_policy");
      const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (Object.keys(body).some((k) => k !== "code" && k !== "name"))
        return deny(422, "invalid", "unknown field");
      if (!/^[A-Z0-9][A-Z0-9-]{0,31}$/.test(code))
        return deny(422, "invalid", "a code of letters, digits and -, up to 32");
      if (name.length < 2 || name.length > 120)
        return deny(422, "invalid", "a name of 2–120 characters");
      const taken = await tx
        .selectFrom("course")
        .select("id")
        .where("code", "=", code)
        .executeTakeFirst();
      if (taken) return deny(409, "code_taken", "this code is already in the catalog");
      await tx
        .insertInto("course")
        .values({ org_id: caller.ctx.orgId, id: `course-${randomUUID()}`, code, name })
        .execute();
      return {
        status: 200,
        body: { ok: true as const, code },
        audit: {
          action: "catalog:add",
          resource: { code },
          outcome: "allowed" as const,
          after: { code, name },
        },
      };
    });
  });

  type Result = { ok: true; pass?: string } | { ok: false; reason: string; detail?: string };
  const STATUS: Record<string, number> = {
    not_staff: 403,
    access_policy: 403,
    not_found: 404,
    invalid: 422,
    invalid_step: 409,
  };
  app.secured("POST", "/v1/courses/:ref/showcase", async (caller, req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const params = req.params as { ref: string };
    await caller.write<Result>("POST /v1/courses/:ref/showcase", { params, body }, async (tx) => {
      let r: Result;
      if (caller.ctx.role !== "staff") r = { ok: false, reason: "not_staff" };
      else if (!mayAuthor(caller)) r = { ok: false, reason: "access_policy" };
      else {
        await sql`select pg_advisory_xact_lock(hashtext('courses:' || ${caller.ctx.orgId}))`.execute(
          tx,
        );
        r = await save(tx, caller, params.ref, body);
      }
      return {
        status: r.ok ? 200 : STATUS[r.reason],
        body: r,
        audit: {
          action: "courses:author",
          resource: { ref: params.ref, step: "showcase" },
          outcome: r.ok ? ("allowed" as const) : ("denied" as const),
          ...(r.ok ? { after: body } : { reason: r.reason }),
        },
      };
    });
  });

  async function save(
    tx: TenantTx,
    caller: Caller,
    ref: string,
    d: Record<string, unknown>,
  ): Promise<Result> {
    const known = new Set(["isPublic", "offer", "catalogCode", "needs"]);
    if (Object.keys(d).some((k) => !known.has(k)))
      return { ok: false, reason: "invalid", detail: "unknown field" };
    const [c] = await loadCourses(tx, ref);
    if (!c) return { ok: false, reason: "not_found" };
    if (typeof d.isPublic !== "boolean")
      return { ok: false, reason: "invalid", detail: "public is on or off" };
    if (!SHOWCASE_OFFERS.includes(d.offer as ShowcaseOffer))
      return { ok: false, reason: "invalid", detail: "offer is free, trial or paid" };
    if (
      !Array.isArray(d.needs) ||
      !d.needs.every(isNeed) ||
      new Set(d.needs).size !== d.needs.length
    )
      return { ok: false, reason: "invalid", detail: "unknown or repeated learning need" };
    const code = d.catalogCode === null || d.catalogCode === undefined ? null : d.catalogCode;
    if (code !== null) {
      const known = await tx
        .selectFrom("course")
        .select("code")
        .where("code", "=", typeof code === "string" ? code : "")
        .executeTakeFirst();
      if (!known) return { ok: false, reason: "invalid", detail: "unknown catalog course" };
    }
    if (d.isPublic) {
      if (!latest(c))
        return {
          ok: false,
          reason: "invalid_step",
          detail: "only a course with a published version can be shown",
        };
      if (code === null)
        return {
          ok: false,
          reason: "invalid",
          detail: "choose the catalog course enquiries are for",
        };
    }
    const by =
      (
        await tx
          .selectFrom("staff_member")
          .select("display_name")
          .where("principal_id", "=", caller.ctx.principalId)
          .executeTakeFirst()
      )?.display_name ?? caller.ctx.principalId;
    const v = {
      is_public: d.isPublic,
      offer: d.offer as ShowcaseOffer,
      catalog_code: code as string | null,
      needs: d.needs as string[],
      updated_by: by,
      updated_at: new Date(caller.now()),
    };
    await tx
      .insertInto("course_showcase")
      .values({ org_id: caller.ctx.orgId, course_ref: ref, ...v })
      .onConflict((oc) => oc.columns(["org_id", "course_ref"]).doUpdateSet(v))
      .execute();
    return { ok: true };
  }

  // ── public (no grant) ──────────────────────────────────────────────────────────────────────
  const allow = rateLimiter(now);
  const orgOf = async (slug: string) =>
    /^[a-z0-9-]{1,40}$/.test(slug)
      ? ((await db
          .selectFrom("public_org")
          .select(["slug", "org_id", "name"])
          .where("slug", "=", slug)
          .executeTakeFirst()) ?? null)
      : null;
  const scope = (orgId: string, requestId: string) => ({
    orgId,
    principalId: "public",
    requestId,
  });

  app.get("/v1/public/showcase", { config: { public: true } }, async (req) => {
    const orgs = await db.selectFrom("public_org").select(["slug", "org_id", "name"]).execute();
    const out: ShowcaseOrg[] = [];
    for (const o of orgs) {
      const n = await withTenant(
        db,
        scope(o.org_id, req.id),
        async (tx) => (await cardsOf(tx, now())).cards.length,
      );
      if (n) out.push({ slug: o.slug, name: o.name, courses: n });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  });

  app.get("/v1/public/showcase/:slug", { config: { public: true } }, async (req, reply) => {
    const o = await orgOf((req.params as { slug: string }).slug);
    if (!o) return reply.code(404).send({ error: "not_found" });
    const q = (req.query ?? {}) as Record<string, string>;
    const needs = (q.needs ?? "").split(",").filter(isNeed);
    return withTenant(db, scope(o.org_id, req.id), async (tx): Promise<ShowcasePage> => {
      const { cards, centers } = await cardsOf(tx, now());
      const choice = {
        level: typeof q.level === "string" ? q.level : undefined,
        needs,
        center: typeof q.center === "string" && centers.includes(q.center) ? q.center : undefined,
      };
      const ranked = cards
        .map(({ version: _v, path: _p, ...c }) => ({ ...c, fit: fitOf(c, choice) }))
        .sort((a, b) => b.fit.points - a.fit.points || a.title.localeCompare(b.title));
      const b = await publicBrandBlock(tx, centerToday(now()));
      return {
        org: { slug: o.slug, name: o.name },
        brand: {
          tagline: b.tagline,
          primaryColor: b.primaryColor,
          accentColor: b.accentColor,
          hasLogo: b.hasLogo,
        },
        levels: [...new Set(cards.map((c) => c.level))].sort(),
        centers,
        needs: [...new Set(cards.flatMap((c) => c.needs))].sort(
          (a, b) => LEARNING_NEEDS.indexOf(a) - LEARNING_NEEDS.indexOf(b),
        ),
        courses: ranked,
      };
    });
  });

  app.get(
    "/v1/public/showcase/:slug/courses/:ref",
    { config: { public: true } },
    async (req, reply) => {
      const p = req.params as { slug: string; ref: string };
      const o = await orgOf(p.slug);
      if (!o) return reply.code(404).send({ error: "not_found" });
      const out = await withTenant(
        db,
        scope(o.org_id, req.id),
        async (tx): Promise<ShowcaseDetail | null> => {
          const { cards, centers } = await cardsOf(tx, now());
          const c = cards.find((x) => x.ref === p.ref);
          if (!c) return null;
          const today = centerToday(now());
          const code = (await settingsOf(tx)).get(c.ref)!.catalogCode!;
          return {
            ...c,
            fit: { points: 0, reasons: [] },
            org: { slug: o.slug, name: o.name },
            allCenters: centers,
            brand: await publicBrandBlock(tx, today),
            instructors: await publicInstructors(tx, today, code),
          };
        },
      );
      return out ?? reply.code(404).send({ error: "not_found" });
    },
  );

  // PB-1: a public course's cover when it is one of the school's own images
  app.get(
    "/v1/public/showcase/:slug/courses/:ref/cover",
    { config: { public: true } },
    async (req, reply) => {
      const p = req.params as { slug: string; ref: string };
      const o = await orgOf(p.slug);
      if (!o) return reply.code(404).send({ error: "not_found" });
      const img = await withTenant(db, scope(o.org_id, req.id), async (tx) => {
        const { cards } = await cardsOf(tx, now());
        if (!cards.some((c) => c.ref === p.ref)) return null;
        const c = (await loadCourses(tx)).find((x) => x.ref === p.ref);
        const cover = c?.cover as CourseCover | null | undefined;
        if (cover?.kind !== "image") return null;
        return tx
          .selectFrom("media_image")
          .select(["content_type", "bytes"])
          .where("id", "=", cover.imageId)
          .executeTakeFirst();
      });
      if (!img) return reply.code(404).send({ error: "not_found" });
      reply
        .header("content-type", img.content_type)
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", "default-src 'none'")
        .header("cache-control", "public, max-age=3600");
      return reply.send(img.bytes);
    },
  );

  app.post(
    "/v1/public/showcase/:slug/courses/:ref/enquiries",
    { config: { public: true } },
    async (req, reply) => {
      const p = req.params as { slug: string; ref: string };
      const o = await orgOf(p.slug);
      if (!o) return reply.code(404).send({ ok: false, reason: "not_found" });
      if (
        !allow(`enquiry|${req.ip}`, LIMITS.leadsPerAddress) ||
        !allow(`enquiry-org|${o.org_id}`, LIMITS.leadsPerOrg)
      )
        return reply.code(429).send({ ok: false, reason: "too_many_requests" });
      const d = (req.body ?? {}) as Partial<ShowcaseEnquiry> & Record<string, unknown>;
      const r = await withTenant(db, scope(o.org_id, req.id), async (tx): Promise<Result> => {
        await sql`select pg_advisory_xact_lock(hashtext('admissions:' || ${o.org_id}))`.execute(tx);
        const { cards, centerByName } = await cardsOf(tx, now());
        const c = cards.find((x) => x.ref === p.ref);
        const name =
          typeof d.learnerName === "string" ? d.learnerName.trim().replace(/\s+/g, " ") : "";
        const center = centerByName.find((x) => x.name === d.centerName);
        const needs = Array.isArray(d.needs) ? d.needs : [];
        const contact = contactOf(d);
        await purgeContacts(tx, new Date(now()));
        let out: Result;
        if (!c) out = { ok: false, reason: "not_found" };
        else if (name.length < 2 || name.length > 60)
          out = { ok: false, reason: "invalid", detail: "name must be 2–60 characters" };
        else if (/\d{3,}|@|https?:/i.test(name))
          out = {
            ok: false,
            reason: "invalid",
            detail: "a name only — no phone numbers, e-mail addresses or links",
          };
        else if (!center) out = { ok: false, reason: "invalid", detail: "unknown center" };
        else if (!needs.every(isNeed) || needs.length > LEARNING_NEEDS.length)
          out = { ok: false, reason: "invalid", detail: "unknown learning need" };
        else if (d.kind !== "consult" && d.kind !== "trial")
          out = { ok: false, reason: "invalid", detail: "consultation or trial lesson" };
        else if (d.kind === "trial" && c.offer !== "trial")
          out = { ok: false, reason: "invalid", detail: "this course has no trial lesson" };
        else if (contact && "error" in contact)
          out = { ok: false, reason: "invalid", detail: contact.error };
        else {
          const leadId = await createWebsiteLead(
            tx,
            o.org_id,
            {
              learnerName: name,
              courseCode: (await tx
                .selectFrom("course_showcase")
                .select("catalog_code")
                .where("course_ref", "=", c.ref)
                .executeTakeFirstOrThrow())!.catalog_code!,
              centerId: center.id,
              needs: [...new Set(needs as LearningNeed[])],
              origin: `Showcase · ${c.ref} v${c.version} · ${OFFER_LABEL[c.offer]} · ${d.kind === "trial" ? "trial lesson" : "consultation"}`,
              contact,
            },
            new Date(now()),
          );
          out = { ok: true };
          // PB-4: a free course opens at once — a pass for this browser, valid 180 days
          if (c.offer === "free") {
            const pass = randomBytes(24).toString("base64url");
            await tx
              .insertInto("study_pass")
              .values({
                org_id: o.org_id,
                id: randomUUID(),
                token_hash: hashPass(pass),
                course_ref: c.ref,
                lead_id: leadId,
                created_at: new Date(now()),
                expires_at: new Date(now() + PASS_DAYS * 86_400_000),
              })
              .execute();
            out = { ok: true, pass };
          }
        }
        await audit(
          tx,
          { orgId: o.org_id, principalId: "public", requestId: null } as never,
          req.id,
          {
            action: "showcase:enquiry",
            resource: { ref: p.ref },
            outcome: out.ok ? "allowed" : "denied",
            ...(out.ok ? {} : { reason: out.reason }),
          },
        );
        return out;
      });
      return reply.code(r.ok ? 200 : (STATUS[r.reason] ?? 422)).send(r);
    },
  );

  // PB-4: the free course for a visitor holding a study pass (sent in a header, never the URL)
  app.get(
    "/v1/public/showcase/:slug/courses/:ref/learn",
    { config: { public: true } },
    async (req, reply) => {
      reply.header("cache-control", "no-store");
      const p = req.params as { slug: string; ref: string };
      const raw = req.headers["x-study-pass"];
      const pass = typeof raw === "string" && /^[A-Za-z0-9_-]{20,64}$/.test(raw) ? raw : null;
      const o = await orgOf(p.slug);
      if (!o || !pass) return reply.code(404).send({ error: "not_found" });
      if (!allow(`learn|${req.ip}`, { n: 120, ms: 10 * 60_000 }))
        return reply.code(429).send({ error: "too_many_requests" });
      const out = await withTenant(
        db,
        scope(o.org_id, req.id),
        async (tx): Promise<PublicLearnCourse | null> => {
          const ok = await tx
            .selectFrom("study_pass")
            .select("id")
            .where("token_hash", "=", hashPass(pass))
            .where("course_ref", "=", p.ref)
            .where("expires_at", ">", new Date(now()))
            .executeTakeFirst();
          if (!ok) return null;
          // still shown, and still free
          const card = (await cardsOf(tx, now())).cards.find((x) => x.ref === p.ref);
          if (!card || card.offer !== "free") return null;
          const [c] = await loadCourses(tx, p.ref);
          const v = c ? latest(c) : null;
          if (!c || !v) return null;
          return {
            ref: c.ref,
            title: v.content.title,
            summary: v.content.summary,
            version: v.version,
            cover: publicCover(c.cover),
            lessons: v.content.lessons as CourseLesson[],
          };
        },
      );
      return out ?? reply.code(404).send({ error: "not_found" });
    },
  );
}
