/*
 * Appearance (owner 20/12): background and light/dark theme.
 *
 * - The organization's default (an org admin sets it) applies to everyone; a member's own choice
 *   wins over it. Stored per account, so it follows the member to any device.
 * - A background is a preset of the web catalog (an id) or an uploaded image of this organization.
 * - Images: JPEG / PNG / WebP, at most 1.5 MB, checked by their bytes; at most 6 per member and 12
 *   for the organization. A member sees the organization's images and their own, nobody else's.
 *   They are served from the API with a strict CSP and nosniff.
 * Nothing here touches learning data; RLS keeps every row in the caller's organization.
 */
import { createHash, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import type { Api, Caller } from "../server.js";
import type { TenantTx } from "../db.js";

const ORG = ""; // principal_id / owner_principal_id of the organization's rows
const MAX_BYTES = 1_572_864;
const MAX_MINE = 6;
const MAX_ORG = 12;
const MAX_VIDEO_BYTES = 15_728_640;
const MAX_POSTER_BYTES = 524_288;
const MAX_VIDEOS_MINE = 2;
const MAX_VIDEOS_ORG = 4;

const Background = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("preset"), id: z.string().regex(/^[a-z0-9-]{1,40}$/) }),
    z.object({ kind: z.literal("image"), imageId: z.string().uuid() }),
    z.object({ kind: z.literal("video"), videoId: z.string().uuid() }),
  ])
  .nullable();
type Background = z.infer<typeof Background>;
const Theme = z.enum(["system", "light", "dark"]);
const Motion = z.enum(["auto", "off"]);

const PutMine = z
  .object({ background: Background.optional(), theme: Theme.optional(), motion: Motion.optional() })
  .refine((b) => b.background !== undefined || b.theme !== undefined || b.motion !== undefined);
const Scope = z.enum(["mine", "org"]);
const PutOrg = z.object({ background: Background });
const Upload = z.object({
  scope: z.enum(["mine", "org"]),
  dataUrl: z.string().max(2_200_000),
});

/** The image type from its first bytes; null if it is not JPEG, PNG or WebP. */
export function sniffImage(b: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return "image/png";
  if (b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP")
    return "image/webp";
  return null;
}

/** The video type from its first bytes; null if it is not MP4 or WebM. */
export function sniffVideo(b: Buffer): "video/mp4" | "video/webm" | null {
  if (b.length >= 12 && b.toString("latin1", 4, 8) === "ftyp") return "video/mp4";
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm";
  return null;
}

const asBackground = (v: unknown): Background => {
  const p = Background.safeParse(v ?? null);
  return p.success ? p.data : null;
};

async function readSetting(tx: TenantTx, principal: string) {
  return tx
    .selectFrom("appearance_setting")
    .select(["background", "theme", "motion"])
    .where("principal_id", "=", principal)
    .executeTakeFirst();
}

/** May this caller use (see) the image? Organization images: everyone; own images: the owner. */
async function visibleImage(tx: TenantTx, caller: Caller, id: string, orgOnly = false) {
  const q = tx
    .selectFrom("appearance_image")
    .select(["id", "owner_principal_id"])
    .where("id", "=", id)
    .where("owner_principal_id", "in", orgOnly ? [ORG] : [ORG, caller.ctx.principalId]);
  return q.executeTakeFirst();
}

async function upsert(
  tx: TenantTx,
  orgId: string,
  principal: string,
  by: string,
  set: { background?: Background; theme?: string; motion?: string },
) {
  const prev = await readSetting(tx, principal);
  const background = set.background !== undefined ? set.background : asBackground(prev?.background);
  const theme = (set.theme ?? prev?.theme ?? "system") as "system" | "light" | "dark";
  const motion = (set.motion ?? prev?.motion ?? "auto") as "auto" | "off";
  const json = background === null ? null : JSON.stringify(background);
  await tx
    .insertInto("appearance_setting")
    .values({ org_id: orgId, principal_id: principal, background: json, theme, motion, updated_by: by })
    .onConflict((oc) =>
      oc.columns(["org_id", "principal_id"]).doUpdateSet({ background: json, theme, motion, updated_by: by, updated_at: new Date() }),
    )
    .execute();
  return {
    before: prev ? { background: asBackground(prev.background), theme: prev.theme, motion: prev.motion } : null,
    after: { background, theme, motion },
  };
}

/** May this caller use the video? Organization videos: everyone; own videos: the owner. */
async function visibleVideo(tx: TenantTx, caller: Caller, id: string, orgOnly = false) {
  return tx
    .selectFrom("appearance_video")
    .select(["id", "owner_principal_id"])
    .where("id", "=", id)
    .where("owner_principal_id", "in", orgOnly ? [ORG] : [ORG, caller.ctx.principalId])
    .executeTakeFirst();
}

/** Is a background usable by this caller (and, for the org default, by everyone)? */
async function usable(tx: TenantTx, caller: Caller, bg: Background, orgOnly: boolean): Promise<boolean> {
  if (!bg || bg.kind === "preset") return true;
  if (bg.kind === "image") return !!(await visibleImage(tx, caller, bg.imageId, orgOnly));
  return !!(await visibleVideo(tx, caller, bg.videoId, orgOnly));
}

export function registerAppearance(app: Api): void {
  // Videos and posters are sent as raw bytes (not JSON): up to 15 MB.
  app.addContentTypeParser(["video/mp4", "video/webm", "image/jpeg"], { parseAs: "buffer", bodyLimit: MAX_VIDEO_BYTES + 1024 }, (_req, body, done) =>
    done(null, body),
  );

  app.secured("GET", "/v1/appearance", async (caller) =>
    caller.tenant(async (tx) => {
      const org = await readSetting(tx, ORG);
      const mine = await readSetting(tx, caller.ctx.principalId);
      const images = await tx
        .selectFrom("appearance_image")
        .select(["id", "owner_principal_id", "content_type", "created_at"])
        .where("owner_principal_id", "in", [ORG, caller.ctx.principalId])
        .orderBy("created_at")
        .execute();
      const videos = await tx
        .selectFrom("appearance_video")
        .select(["id", "owner_principal_id", "content_type", "created_at", sql<boolean>`poster is not null`.as("has_poster")])
        .where("owner_principal_id", "in", [ORG, caller.ctx.principalId])
        .orderBy("created_at")
        .execute();
      return {
        org: { background: asBackground(org?.background) },
        mine: { background: asBackground(mine?.background), theme: mine?.theme ?? "system", motion: mine?.motion ?? "auto" },
        videos: videos.map((v) => ({
          id: v.id,
          scope: v.owner_principal_id === ORG ? "org" : "mine",
          contentType: v.content_type,
          hasPoster: v.has_poster,
          createdAt: new Date(v.created_at).toISOString(),
        })),
        images: images.map((i) => ({
          id: i.id,
          scope: i.owner_principal_id === ORG ? "org" : "mine",
          contentType: i.content_type,
          createdAt: new Date(i.created_at).toISOString(),
        })),
        canEditOrg: caller.ctx.orgAdmin === true,
      };
    }),
  );

  app.secured("PUT", "/v1/appearance/mine", async (caller, req, reply) => {
    const b = PutMine.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>("PUT /v1/appearance/mine", b.data, async (tx) => {
      const bg = b.data.background;
      if (bg && !(await usable(tx, caller, bg, false)))
        return { status: 404, body: { error: "unknown_media" }, audit: { action: "appearance:mine", resource: {}, outcome: "denied", reason: "unknown_media" } };
      const r = await upsert(tx, caller.ctx.orgId, caller.ctx.principalId, caller.ctx.principalId, b.data);
      return { status: 200, body: { ok: true, ...r.after }, audit: { action: "appearance:mine", resource: {}, outcome: "allowed", before: r.before, after: r.after } };
    });
  });

  app.secured("PUT", "/v1/appearance/org", async (caller, req, reply) => {
    if (!caller.ctx.orgAdmin) return reply.code(403).send({ error: "not_admin" });
    const b = PutOrg.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>("PUT /v1/appearance/org", b.data, async (tx) => {
      const bg = b.data.background;
      // the organization's background may only use organization media (everyone must see it)
      if (bg && !(await usable(tx, caller, bg, true)))
        return { status: 404, body: { error: "unknown_media" }, audit: { action: "appearance:org", resource: {}, outcome: "denied", reason: "unknown_media" } };
      const r = await upsert(tx, caller.ctx.orgId, ORG, caller.ctx.principalId, { background: bg });
      return { status: 200, body: { ok: true, background: r.after.background }, audit: { action: "appearance:org", resource: {}, outcome: "allowed", before: r.before, after: r.after } };
    });
  });

  app.secured(
    "POST",
    "/v1/appearance/images",
    async (caller, req, reply) => {
      const b = Upload.safeParse(req.body);
      if (!b.success) return reply.code(400).send({ error: "bad_request" });
      if (b.data.scope === "org" && !caller.ctx.orgAdmin) return reply.code(403).send({ error: "not_admin" });
      const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(b.data.dataUrl);
      if (!m) return reply.code(400).send({ error: "bad_image" });
      const bytes = Buffer.from(m[2]!, "base64");
      if (bytes.length === 0 || bytes.length > MAX_BYTES) return reply.code(413).send({ error: "image_too_large" });
      const type = sniffImage(bytes);
      if (!type) return reply.code(400).send({ error: "bad_image" });
      const owner = b.data.scope === "org" ? ORG : caller.ctx.principalId;
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      await caller.write<unknown>("POST /v1/appearance/images", { scope: b.data.scope, sha256 }, async (tx) => {
        const n = await tx
          .selectFrom("appearance_image")
          .select((e) => e.fn.countAll<string>().as("n"))
          .where("owner_principal_id", "=", owner)
          .executeTakeFirstOrThrow();
        if (Number(n.n) >= (owner === ORG ? MAX_ORG : MAX_MINE))
          return { status: 409, body: { error: "too_many_images" }, audit: { action: "appearance:image", resource: { scope: b.data.scope }, outcome: "denied", reason: "too_many_images" } };
        const id = randomUUID();
        await tx
          .insertInto("appearance_image")
          .values({ org_id: caller.ctx.orgId, id, owner_principal_id: owner, content_type: type, bytes, sha256, uploaded_by: caller.ctx.principalId })
          .execute();
        return { status: 201, body: { id, scope: b.data.scope, contentType: type }, audit: { action: "appearance:image", resource: { id, scope: b.data.scope }, outcome: "allowed", after: { bytes: bytes.length, type } } };
      });
    },
    { bodyLimit: 2_300_000 },
  );

  app.secured("DELETE", "/v1/appearance/images/:id", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`DELETE /v1/appearance/images/${id}`, {}, async (tx) => {
      const img = await visibleImage(tx, caller, id);
      if (!img) return { status: 404, body: { error: "unknown_image" }, audit: { action: "appearance:image-delete", resource: { id }, outcome: "denied", reason: "unknown_image" } };
      if (img.owner_principal_id === ORG && !caller.ctx.orgAdmin)
        return { status: 403, body: { error: "not_admin" }, audit: { action: "appearance:image-delete", resource: { id }, outcome: "denied", reason: "not_admin" } };
      // any background that used it falls back to inherit
      await tx
        .updateTable("appearance_setting")
        .set({ background: null, updated_at: new Date() })
        .where(sql<string>`background->>'imageId'`, "=", id)
        .execute();
      await tx.deleteFrom("appearance_image").where("id", "=", id).execute();
      return { status: 200, body: { ok: true }, audit: { action: "appearance:image-delete", resource: { id }, outcome: "allowed" } };
    });
  });

  app.secured("GET", "/v1/appearance/images/:id", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: "bad_request" });
    const img = await caller.tenant((tx) =>
      tx
        .selectFrom("appearance_image")
        .select(["content_type", "bytes"])
        .where("id", "=", id)
        .where("owner_principal_id", "in", [ORG, caller.ctx.principalId])
        .executeTakeFirst(),
    );
    if (!img) return reply.code(404).send({ error: "unknown_image" });
    reply
      .header("content-type", img.content_type)
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'")
      .header("content-disposition", "inline");
    return reply.send(img.bytes);
  });

  // ── videos (owner 20/12) ───────────────────────────────────────────────────────────────────
  app.secured(
    "POST",
    "/v1/appearance/videos",
    async (caller, req, reply) => {
      const scope = Scope.safeParse((req.query as { scope?: string }).scope);
      if (!scope.success) return reply.code(400).send({ error: "bad_request" });
      if (scope.data === "org" && !caller.ctx.orgAdmin) return reply.code(403).send({ error: "not_admin" });
      const bytes = req.body;
      if (!Buffer.isBuffer(bytes) || bytes.length === 0) return reply.code(400).send({ error: "bad_video" });
      if (bytes.length > MAX_VIDEO_BYTES) return reply.code(413).send({ error: "video_too_large" });
      const type = sniffVideo(bytes);
      if (!type) return reply.code(400).send({ error: "bad_video" });
      const owner = scope.data === "org" ? ORG : caller.ctx.principalId;
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      await caller.write<unknown>("POST /v1/appearance/videos", { scope: scope.data, sha256 }, async (tx) => {
        const n = await tx
          .selectFrom("appearance_video")
          .select((e) => e.fn.countAll<string>().as("n"))
          .where("owner_principal_id", "=", owner)
          .executeTakeFirstOrThrow();
        if (Number(n.n) >= (owner === ORG ? MAX_VIDEOS_ORG : MAX_VIDEOS_MINE))
          return { status: 409, body: { error: "too_many_videos" }, audit: { action: "appearance:video", resource: { scope: scope.data }, outcome: "denied", reason: "too_many_videos" } };
        const id = randomUUID();
        await tx
          .insertInto("appearance_video")
          .values({ org_id: caller.ctx.orgId, id, owner_principal_id: owner, content_type: type, bytes, sha256, uploaded_by: caller.ctx.principalId })
          .execute();
        return { status: 201, body: { id, scope: scope.data, contentType: type }, audit: { action: "appearance:video", resource: { id, scope: scope.data }, outcome: "allowed", after: { bytes: bytes.length, type } } };
      });
    },
    { bodyLimit: MAX_VIDEO_BYTES + 1024 },
  );

  // The poster (a JPEG of one frame, made in the browser) — by whoever may delete the video.
  app.secured(
    "PUT",
    "/v1/appearance/videos/:id/poster",
    async (caller, req, reply) => {
      const id = String((req.params as { id?: string }).id ?? "");
      if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: "bad_request" });
      const bytes = req.body;
      if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_POSTER_BYTES || sniffImage(bytes) !== "image/jpeg")
        return reply.code(400).send({ error: "bad_poster" });
      await caller.write<unknown>(`PUT /v1/appearance/videos/${id}/poster`, { sha256: createHash("sha256").update(bytes).digest("hex") }, async (tx) => {
        const v = await visibleVideo(tx, caller, id);
        if (!v) return { status: 404, body: { error: "unknown_video" }, audit: { action: "appearance:poster", resource: { id }, outcome: "denied", reason: "unknown_video" } };
        if (v.owner_principal_id === ORG && !caller.ctx.orgAdmin)
          return { status: 403, body: { error: "not_admin" }, audit: { action: "appearance:poster", resource: { id }, outcome: "denied", reason: "not_admin" } };
        await tx.updateTable("appearance_video").set({ poster: bytes }).where("id", "=", id).execute();
        return { status: 200, body: { ok: true }, audit: { action: "appearance:poster", resource: { id }, outcome: "allowed" } };
      });
    },
    { bodyLimit: MAX_POSTER_BYTES + 1024 },
  );

  const serveVideo = (part: "bytes" | "poster") => async (caller: Caller, req: { params: unknown }, reply: import("fastify").FastifyReply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: "bad_request" });
    const v = await caller.tenant((tx) =>
      tx
        .selectFrom("appearance_video")
        .select(["content_type", "bytes", "poster"])
        .where("id", "=", id)
        .where("owner_principal_id", "in", [ORG, caller.ctx.principalId])
        .executeTakeFirst(),
    );
    const body = v ? (part === "bytes" ? v.bytes : v.poster) : null;
    if (!v || !body) return reply.code(404).send({ error: "unknown_video" });
    reply
      .header("content-type", part === "bytes" ? v.content_type : "image/jpeg")
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'")
      .header("content-disposition", "inline");
    return reply.send(body);
  };
  app.secured("GET", "/v1/appearance/videos/:id", serveVideo("bytes"));
  app.secured("GET", "/v1/appearance/videos/:id/poster", serveVideo("poster"));

  app.secured("DELETE", "/v1/appearance/videos/:id", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`DELETE /v1/appearance/videos/${id}`, {}, async (tx) => {
      const v = await visibleVideo(tx, caller, id);
      if (!v) return { status: 404, body: { error: "unknown_video" }, audit: { action: "appearance:video-delete", resource: { id }, outcome: "denied", reason: "unknown_video" } };
      if (v.owner_principal_id === ORG && !caller.ctx.orgAdmin)
        return { status: 403, body: { error: "not_admin" }, audit: { action: "appearance:video-delete", resource: { id }, outcome: "denied", reason: "not_admin" } };
      await tx
        .updateTable("appearance_setting")
        .set({ background: null, updated_at: new Date() })
        .where(sql<string>`background->>'videoId'`, "=", id)
        .execute();
      await tx.deleteFrom("appearance_video").where("id", "=", id).execute();
      return { status: 200, body: { ok: true }, audit: { action: "appearance:video-delete", resource: { id }, outcome: "allowed" } };
    });
  });
}
