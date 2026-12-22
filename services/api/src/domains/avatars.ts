/*
 * AV-1 (owner 22/12): each member sets their own avatar.
 *  - Adults (staff, teachers, parents): a small square photo (≤ 64 KB, checked by its bytes) or a
 *    drawn character. Learners (children): a drawn character only — no photos of children are kept.
 *  - Everyone in the organization sees the characters. Photos of staff and teachers are seen by
 *    every member; a parent's photo only by staff, teachers, the parent and their own children.
 * RLS keeps every row in the caller's organization.
 */
import { z } from "zod";
import { AVATAR_PRESETS, type AvatarRef, type AvatarsView } from "@ogc/contracts";
import type { Api } from "../server.js";
import type { TenantTx } from "../db.js";
import { sniffImage } from "./appearance.js";

const MAX_BYTES = 65_536;
const Put = z.union([
  z.object({ preset: z.enum(AVATAR_PRESETS) }).strict(),
  z.object({ dataUrl: z.string().max(90_000) }).strict(),
]);
type Ctx = { principalId: string; role: string };
const PERSON_ROLES = ["staff", "teacher", "guardian", "learner"] as const;
type PersonRole = (typeof PERSON_ROLES)[number];
const version = (d: Date) => new Date(d).getTime().toString(36);

/** Whose parent photos the caller may see (null: everyone's — staff and teachers). */
async function parentPhotosFor(tx: TenantTx, ctx: Ctx): Promise<Set<string> | null> {
  if (ctx.role === "staff" || ctx.role === "teacher") return null;
  const mine = new Set<string>([ctx.principalId]);
  if (ctx.role === "learner") {
    const links = await tx
      .selectFrom("guardian_link")
      .innerJoin("learner", "learner.id", "guardian_link.learner_id")
      .select("guardian_link.guardian_principal_id as g")
      .where("learner.principal_id", "=", ctx.principalId)
      .execute();
    for (const l of links) mine.add(l.g);
  }
  return mine;
}
const photoVisible = (row: { role: string; principal_id: string }, parents: Set<string> | null) =>
  row.role === "staff" ||
  row.role === "teacher" ||
  parents === null ||
  parents.has(row.principal_id);

export function registerAvatars(app: Api): void {
  app.secured("GET", "/v1/avatars", async (caller) =>
    caller.tenant(async (tx): Promise<AvatarsView> => {
      const ctx = caller.ctx;
      const rows = await tx
        .selectFrom("member_avatar")
        .select(["principal_id", "role", "preset", "updated_at", (e) => e("bytes", "is not", null).as("has_photo")])
        .execute();
      const parents = await parentPhotosFor(tx, ctx);
      const ids = rows.map((r) => r.principal_id);
      const [teachers, learners] = ids.length
        ? await Promise.all([
            tx.selectFrom("teacher").select(["id", "principal_id"]).where("principal_id", "in", ids).execute(),
            tx.selectFrom("learner").select(["id", "principal_id"]).where("principal_id", "in", ids).execute(),
          ])
        : [[], []];
      const avatars: Record<string, AvatarRef> = {};
      let me: AvatarsView["me"] = { photoAllowed: ctx.role !== "learner" };
      for (const r of rows) {
        const ref: AvatarRef = { principal: r.principal_id };
        if (r.preset) ref.preset = r.preset as AvatarRef["preset"];
        else if (r.has_photo && photoVisible(r, parents)) ref.photo = version(r.updated_at);
        if (!ref.preset && !ref.photo) continue;
        avatars[r.principal_id] = ref;
        if (r.principal_id === ctx.principalId) me = { ...me, preset: ref.preset, photo: ref.photo };
      }
      for (const t of [...teachers, ...learners])
        if (t.principal_id && avatars[t.principal_id]) avatars[t.id] = avatars[t.principal_id]!;
      return { avatars, me };
    }),
  );

  app.secured("GET", "/v1/avatars/:principal/photo", async (caller, req, reply) => {
    const principal = String((req.params as { principal?: string }).principal ?? "");
    if (!/^[\w.:@-]{1,200}$/.test(principal)) return reply.code(400).send({ error: "bad_request" });
    const img = await caller.tenant(async (tx) => {
      const row = await tx
        .selectFrom("member_avatar")
        .select(["principal_id", "role", "content_type", "bytes"])
        .where("principal_id", "=", principal)
        .executeTakeFirst();
      if (!row?.bytes || !row.content_type) return null;
      return photoVisible(row, await parentPhotosFor(tx, caller.ctx)) ? row : null;
    });
    if (!img) return reply.code(404).send({ error: "no_photo" });
    reply
      .header("content-type", img.content_type!)
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'")
      .header("content-disposition", "inline")
      .header("cache-control", "private, max-age=86400");
    return reply.send(img.bytes);
  });

  app.secured("PUT", "/v1/me/avatar", async (caller, req, reply) => {
    const role = caller.ctx.role as PersonRole;
    if (!PERSON_ROLES.includes(role)) return reply.code(403).send({ error: "not_a_member" });
    const b = Put.safeParse(req.body ?? null);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    let photo: { bytes: Buffer; type: "image/jpeg" | "image/png" | "image/webp" } | null = null;
    if ("dataUrl" in b.data) {
      if (role === "learner") return reply.code(403).send({ error: "photo_not_allowed" });
      const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(b.data.dataUrl);
      if (!m) return reply.code(400).send({ error: "bad_image" });
      const bytes = Buffer.from(m[2]!, "base64");
      if (!bytes.length || bytes.length > MAX_BYTES) return reply.code(413).send({ error: "image_too_large" });
      const type = sniffImage(bytes);
      if (!type) return reply.code(400).send({ error: "bad_image" });
      photo = { bytes, type };
    }
    const preset = "preset" in b.data ? b.data.preset : null;
    return caller.write<unknown>(
      "PUT /v1/me/avatar",
      { preset, photo: photo ? photo.bytes.length : null },
      async (tx) => {
        const row = {
          org_id: caller.ctx.orgId,
          principal_id: caller.ctx.principalId,
          role,
          preset,
          content_type: photo?.type ?? null,
          bytes: photo?.bytes ?? null,
          updated_at: new Date(),
        };
        await tx
          .insertInto("member_avatar")
          .values(row)
          .onConflict((oc) =>
            oc.columns(["org_id", "principal_id"]).doUpdateSet({
              role: row.role,
              preset: row.preset,
              content_type: row.content_type,
              bytes: row.bytes,
              updated_at: row.updated_at,
            }),
          )
          .execute();
        return {
          status: 200,
          body: { ok: true },
          audit: {
            action: "member:avatar",
            resource: {},
            outcome: "allowed",
            after: preset ? { preset } : { photo: photo!.bytes.length },
          },
        };
      },
    );
  }, { bodyLimit: 100_000 });

  app.secured("DELETE", "/v1/me/avatar", async (caller) =>
    caller.write<unknown>("DELETE /v1/me/avatar", {}, async (tx) => {
      await tx.deleteFrom("member_avatar").where("principal_id", "=", caller.ctx.principalId).execute();
      return {
        status: 200,
        body: { ok: true },
        audit: { action: "member:avatar", resource: {}, outcome: "allowed", after: null },
      };
    }),
  );
}
