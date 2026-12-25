/*
 * K12-MB-3c (owner 25/12): students' photos and parents' phone numbers from ManageBac.
 *
 * Photos: never stored. The school's administrator records the basis once — the photo consent
 * parents sign in the enrolment agreement — and from then a staff member sees a student's photo,
 * fetched from ManageBac (like EduOS: only api.managebac.com/v2/avatars/<n>, kept in memory an
 * hour at most). Teachers, students and parents never get one. A staff member turns one student's
 * photo off when a parent withdraws.
 *
 * Phones: masked for everyone; full to the parent themself, and to staff or the homeroom teacher
 * of one of their children who presses "Show the number" (each time audited).
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Api, Caller } from "../server.js";
import { mbPhoto } from "../managebac.js";

export interface MbPhotoDeps {
  isK12: (c: Caller) => Promise<boolean>;
  canConnect: (c: Caller) => boolean;
  canImport: (c: Caller) => boolean;
  /** the school's ManageBac token, opened (null: not connected) */
  token: (c: Caller) => Promise<string | null>;
  fetchFn?: typeof fetch;
}

/** "+84 384 601 670" → "•••• 670" */
export const maskPhone = (p: string) => `•••• ${p.replace(/[^0-9]/g, "").slice(-3)}`;

export function registerMbPhotos(app: Api, deps: MbPhotoDeps): void {
  const basisOf = (c: Caller) =>
    c.tenant((tx) =>
      tx
        .selectFrom("k12_photo_basis")
        .select(["source", "recorded_at"])
        .orderBy("recorded_at", "desc")
        .executeTakeFirst(),
    );

  // the basis: the photo consent in the school's enrolment agreement
  app.secured("POST", "/v1/school/managebac/photo-basis", async (caller, req, reply) => {
    if (!deps.canConnect(caller))
      return reply.code(403).send({ ok: false, reason: "not_org_admin" });
    if (!(await deps.isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    const B = z
      .object({ source: z.string().trim().min(1).max(200) })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const dpa = await caller.tenant((tx) =>
      tx.selectFrom("k12_dpa").select("id").executeTakeFirst(),
    );
    if (!dpa) return reply.code(409).send({ ok: false, reason: "no_dpa" });
    await caller.write<unknown>("POST /v1/school/managebac/photo-basis", B.data, async (tx) => {
      await tx
        .insertInto("k12_photo_basis")
        .values({
          org_id: caller.ctx.orgId,
          id: randomUUID(),
          source: B.data.source,
          recorded_by: caller.ctx.principalId,
          recorded_at: new Date(caller.now()),
        })
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: "school:manage",
          resource: { step: "photo-basis" },
          outcome: "allowed" as const,
          after: { source: B.data.source },
        },
      };
    });
  });

  // a student's photo, for staff only
  app.secured("GET", "/v1/school/students/:id/photo", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const none = () => reply.code(404).send({ error: "no_photo" });
    if (caller.ctx.role !== "staff" || !/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(id)) return none();
    if (!(await deps.isK12(caller)) || !(await basisOf(caller))) return none();
    const s = await caller.tenant((tx) =>
      tx
        .selectFrom("k12_student")
        .select(["mb_photo", "photo_off", "status"])
        .where("learner_id", "=", id)
        .executeTakeFirst(),
    );
    if (!s || s.status !== "active" || s.photo_off || !s.mb_photo) return none();
    const token = await deps.token(caller);
    if (!token) return none();
    const p = await mbPhoto(token, caller.ctx.orgId, s.mb_photo, deps.fetchFn).catch(() => null);
    if (!p) return none();
    reply.header("cache-control", "private, no-store");
    reply.header("content-type", p.type);
    return reply.send(p.data);
  });

  // a staff member turns one student's photo off (a parent withdrew) or on again
  app.secured("PUT", "/v1/school/students/:id/photo", async (caller, req, reply) => {
    if (!deps.canImport(caller))
      return reply.code(403).send({ ok: false, reason: "access_policy" });
    const id = String((req.params as { id?: string }).id ?? "");
    const B = z.object({ off: z.boolean() }).strict().safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>(`PUT /v1/school/students/${id}/photo`, B.data, async (tx) => {
      const r = await tx
        .updateTable("k12_student")
        .set({
          photo_off: B.data.off,
          updated_by: caller.ctx.principalId,
          updated_at: new Date(caller.now()),
        })
        .where("learner_id", "=", id)
        .executeTakeFirst();
      const found = Number(r.numUpdatedRows) > 0;
      return {
        status: found ? 200 : 404,
        body: found ? { ok: true } : { ok: false, reason: "not_found" },
        audit: {
          action: "school:manage",
          resource: { learner: id, step: "photo" },
          outcome: found ? ("allowed" as const) : ("denied" as const),
          ...(found ? { after: { off: B.data.off } } : { reason: "not_found" }),
        },
      };
    });
  });

  // a parent's phone number in full: staff, or the homeroom teacher of one of their children
  app.secured("POST", "/v1/school/guardians/:id/phone", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const ok = await caller.tenant(async (tx) => {
      const phone = await tx
        .selectFrom("k12_guardian_phone")
        .select("phone")
        .where("guardian", "=", id)
        .executeTakeFirst();
      if (!phone) return { phone: null, allowed: false };
      if (caller.ctx.role === "staff") return { phone: phone.phone, allowed: true };
      if (caller.ctx.role !== "teacher") return { phone: phone.phone, allowed: false };
      const t = await tx
        .selectFrom("teacher")
        .select("id")
        .where((eb) =>
          eb.or([
            eb("principal_id", "=", caller.ctx.principalId),
            eb("id", "=", caller.ctx.principalId),
          ]),
        )
        .executeTakeFirst();
      if (!t) return { phone: phone.phone, allowed: false };
      const hr = await tx
        .selectFrom("guardian_link as g")
        .innerJoin("k12_homeroom_member as m", "m.learner_id", "g.learner_id")
        .innerJoin("k12_homeroom as h", (j) => j.onRef("h.id", "=", "m.homeroom_id"))
        .innerJoin("k12_year as y", (j) => j.onRef("y.id", "=", "h.year_id"))
        .select("h.id")
        .where("g.guardian_principal_id", "=", id)
        .where("h.teacher_id", "=", t.id)
        .where("y.is_current", "=", true)
        .executeTakeFirst();
      return { phone: phone.phone, allowed: !!hr };
    });
    if (!ok.phone) return reply.code(404).send({ ok: false, reason: "no_phone" });
    if (!ok.allowed) return reply.code(403).send({ ok: false, reason: "not_allowed" });
    await caller.write<unknown>(`POST /v1/school/guardians/${id}/phone`, {}, async () => ({
      status: 200,
      body: { ok: true, phone: ok.phone },
      audit: {
        action: "phone:reveal",
        resource: { guardian: id },
        outcome: "allowed" as const,
      },
    }));
  });

  // the parent's own number, as the school has it
  app.secured("GET", "/v1/me/school-phone", async (caller) => {
    if (caller.ctx.role !== "guardian") return { phone: null };
    const r = await caller.tenant((tx) =>
      tx
        .selectFrom("k12_guardian_phone")
        .select("phone")
        .where("guardian", "=", caller.ctx.principalId)
        .executeTakeFirst(),
    );
    return { phone: r?.phone ?? null };
  });
}
