/*
 * The school's image library and Unsplash search (owner 21/12, C-1: course covers).
 *  - Library: JPEG / PNG / WebP up to 1.5 MB, checked by their bytes, at most 300 per organization.
 *    Course authors (teachers and staff with courses:author) add them; every member may see them
 *    (learners see course covers). Whoever added one, or staff, may delete it; a course that used it
 *    loses its cover. Served from the API with a strict CSP and nosniff.
 *  - Unsplash: course authors search through the API (the key never leaves it), safety-filtered.
 * RLS keeps every row in the caller's organization.
 */
import { createHash, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import { authorize } from "@ogc/contracts";
import type { Api } from "../server.js";
import type { Unsplash } from "../unsplash.js";
import { UnsplashError } from "../unsplash.js";
import { sniffImage } from "./appearance.js";
import { whoAmI } from "./courses.js";

const MAX_BYTES = 1_572_864;
const MAX_IMAGES = 300;
const Upload = z.object({ dataUrl: z.string().max(2_200_000) });

export function registerMedia(app: Api, unsplash?: Unsplash): void {
  app.secured("GET", "/v1/media/images", async (caller, _req, reply) =>
    caller.tenant(async (tx) => {
      const me = await whoAmI(tx, caller);
      if (!me.authors) return reply.code(403).send({ error: "not_author" });
      const rows = await tx
        .selectFrom("media_image")
        .select(["id", "uploaded_by", "created_at"])
        .orderBy("created_at", "desc")
        .execute();
      return {
        images: rows.map((r) => ({
          id: r.id,
          createdAt: new Date(r.created_at).toISOString(),
          mine: r.uploaded_by === caller.ctx.principalId,
          canDelete: me.staff || r.uploaded_by === caller.ctx.principalId,
        })),
        unsplash: !!unsplash,
      };
    }),
  );

  app.secured(
    "POST",
    "/v1/media/images",
    async (caller, req, reply) => {
      const b = Upload.safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "bad_request" });
      const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(b.data.dataUrl);
      if (!m) return reply.code(400).send({ error: "bad_image" });
      const bytes = Buffer.from(m[2]!, "base64");
      if (bytes.length === 0 || bytes.length > MAX_BYTES)
        return reply.code(413).send({ error: "image_too_large" });
      const type = sniffImage(bytes);
      if (!type) return reply.code(400).send({ error: "bad_image" });
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      await caller.write<unknown>("POST /v1/media/images", { sha256 }, async (tx) => {
        const me = await whoAmI(tx, caller);
        if (!me.authors)
          return {
            status: 403,
            body: { error: "not_author" },
            audit: { action: "media:image", resource: {}, outcome: "denied", reason: "not_author" },
          };
        const n = await tx
          .selectFrom("media_image")
          .select((e) => e.fn.countAll<string>().as("n"))
          .executeTakeFirstOrThrow();
        if (Number(n.n) >= MAX_IMAGES)
          return {
            status: 409,
            body: { error: "too_many_images" },
            audit: {
              action: "media:image",
              resource: {},
              outcome: "denied",
              reason: "too_many_images",
            },
          };
        const id = randomUUID();
        await tx
          .insertInto("media_image")
          .values({
            org_id: caller.ctx.orgId,
            id,
            content_type: type,
            bytes,
            sha256,
            uploaded_by: caller.ctx.principalId,
          })
          .execute();
        return {
          status: 201,
          body: { id, contentType: type },
          audit: {
            action: "media:image",
            resource: { id },
            outcome: "allowed",
            after: { bytes: bytes.length, type },
          },
        };
      });
    },
    { bodyLimit: 2_300_000 },
  );

  app.secured("DELETE", "/v1/media/images/:id", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    if (!z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`DELETE /v1/media/images/${id}`, {}, async (tx) => {
      const me = await whoAmI(tx, caller);
      const img = await tx
        .selectFrom("media_image")
        .select(["id", "uploaded_by"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!img)
        return {
          status: 404,
          body: { error: "unknown_image" },
          audit: {
            action: "media:image-delete",
            resource: { id },
            outcome: "denied",
            reason: "unknown_image",
          },
        };
      if (!me.authors || !(me.staff || img.uploaded_by === caller.ctx.principalId))
        return {
          status: 403,
          body: { error: "not_allowed" },
          audit: {
            action: "media:image-delete",
            resource: { id },
            outcome: "denied",
            reason: "not_allowed",
          },
        };
      await tx
        .updateTable("authored_course")
        .set({ cover: null })
        .where(sql<string>`cover->>'imageId'`, "=", id)
        .execute();
      await tx
        .updateTable("school_mascot")
        .set({ image_id: null })
        .where("image_id", "=", id)
        .execute();
      // BR-1: and from the mascot's moods and the school's logo
      await sql`update school_mascot set moods = coalesce((select jsonb_object_agg(k, case when v->>'imageId' = ${id} then jsonb_set(v, '{imageId}', 'null') else v end) from jsonb_each(moods) as e(k, v)), '{}'::jsonb)`.execute(
        tx,
      );
      await tx
        .updateTable("brand_profile")
        .set({ logo_image_id: null })
        .where("logo_image_id", "=", id)
        .execute();
      await tx.deleteFrom("media_image").where("id", "=", id).execute();
      return {
        status: 200,
        body: { ok: true },
        audit: { action: "media:image-delete", resource: { id }, outcome: "allowed" },
      };
    });
  });

  app.secured("GET", "/v1/media/images/:id", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    if (!z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ error: "bad_request" });
    const img = await caller.tenant((tx) =>
      tx
        .selectFrom("media_image")
        .select(["content_type", "bytes"])
        .where("id", "=", id)
        .executeTakeFirst(),
    );
    if (!img) return reply.code(404).send({ error: "unknown_image" });
    reply
      .header("content-type", img.content_type)
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'")
      .header("content-disposition", "inline")
      .header("cache-control", "private, max-age=86400");
    return reply.send(img.bytes);
  });

  // C-5: the school's mascot (any member reads it; staff with brand:manage set it)
  const mayManage = (c: Parameters<Parameters<typeof app.secured>[2]>[0]) =>
    c.ctx.role === "staff" && authorize(c.ctx, "brand:manage", { orgId: c.ctx.orgId }).allow;
  app.secured("GET", "/v1/mascot", async (caller) =>
    caller.tenant(async (tx) => {
      const m = await tx
        .selectFrom("school_mascot")
        .select(["name", "image_id", "moods"])
        .executeTakeFirst();
      return {
        name: m?.name ?? "",
        imageId: m?.image_id ?? null,
        moods: m?.moods ?? {},
        canManage: mayManage(caller),
      };
    }),
  );
  // BR-1: per mood, a picture and up to 4 short lines
  const Mood = z.object({
    imageId: z.string().uuid().nullable(),
    lines: z.array(z.string().trim().min(1).max(120)).max(4),
  });
  const PutMascot = z
    .object({
      name: z.string().trim().min(1).max(40),
      imageId: z.string().uuid().nullable(),
      moods: z
        .object({ welcome: Mood, thinking: Mood, encouraging: Mood, celebrating: Mood })
        .partial()
        .strict()
        .optional(),
    })
    .nullable();
  app.secured("PUT", "/v1/mascot", async (caller, req, reply) => {
    if (!mayManage(caller)) return reply.code(403).send({ error: "not_allowed" });
    const b = PutMascot.safeParse(req.body ?? null);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>("PUT /v1/mascot", b.data, async (tx) => {
      if (b.data === null) {
        await tx.deleteFrom("school_mascot").execute();
        return {
          status: 200,
          body: { ok: true },
          audit: { action: "brand:mascot", resource: {}, outcome: "allowed", after: null },
        };
      }
      const ids = [
        b.data.imageId,
        ...Object.values(b.data.moods ?? {}).map((m) => m?.imageId ?? null),
      ].filter((x): x is string => !!x);
      const known = ids.length
        ? (await tx.selectFrom("media_image").select("id").where("id", "in", ids).execute()).map(
            (r) => r.id,
          )
        : [];
      if (ids.some((x) => !known.includes(x)))
        return {
          status: 404,
          body: { error: "unknown_image" },
          audit: {
            action: "brand:mascot",
            resource: {},
            outcome: "denied",
            reason: "unknown_image",
          },
        };
      const row = {
        name: b.data.name,
        image_id: b.data.imageId,
        moods: JSON.stringify(b.data.moods ?? {}) as never,
        updated_by: caller.ctx.principalId,
        updated_at: new Date(caller.now()),
      };
      await tx
        .insertInto("school_mascot")
        .values({ org_id: caller.ctx.orgId, ...row })
        .onConflict((oc) => oc.column("org_id").doUpdateSet(row))
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: { action: "brand:mascot", resource: {}, outcome: "allowed", after: b.data },
      };
    });
  });

  app.secured("GET", "/v1/media/unsplash", async (caller, req, reply) => {
    if (!unsplash) return reply.code(404).send({ error: "unsplash_off" });
    const q = z
      .object({
        q: z.string().trim().min(1).max(80),
        page: z.coerce.number().int().min(1).max(20).default(1),
      })
      .safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "bad_request" });
    const me = await caller.tenant((tx) => whoAmI(tx, caller));
    if (!me.authors) return reply.code(403).send({ error: "not_author" });
    try {
      return await unsplash.search(q.data.q, q.data.page);
    } catch (e) {
      if (e instanceof UnsplashError && e.code === "rate_limited")
        return reply.code(429).send({ error: "unsplash_busy" });
      req.log.warn({ err: (e as Error).message }, "unsplash search failed");
      return reply.code(502).send({ error: "unsplash_unavailable" });
    }
  });
}
