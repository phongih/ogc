/*
 * User management (OGC-ADR-049). The Org Admin sees members and classes and queues changes; the
 * directory worker on the VM applies them. Guardian verification is a staff action decided by the
 * kernel (D-14). OGC reads its own reference tables under RLS and asks IIOS for sign-in state,
 * guardian claims and the request log; it never writes the directory itself.
 */
import { BASIC_POLICY } from "@ogc/contracts";
import { maskPhone } from "./schoolMbPhotos.js";
import { audit } from "../audit.js";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { IiosClient } from "../iios.js";
import type { Api, Caller } from "../server.js";

const grantOf = (req: FastifyRequest) => (req.headers.authorization ?? "").slice(7).trim();

/** "0912 345 678", "+84 912-345-678" → "0912345678" / "+84912345678"; null when not a number */
export function normalPhone(raw: string): string | null {
  const t = raw.trim();
  if (!/^\+?[0-9 .()-]+$/.test(t)) return null;
  const n = (t.startsWith("+") ? "+" : "") + t.replace(/[^0-9]/g, "");
  return /^\+?[0-9]{8,15}$/.test(n) ? n : null;
}

/** a number the school typed (org admin), for a parent just added (audited with the id only) */
async function savePhone(caller: Caller, requestId: string, guardian: string, phone: string) {
  await caller.tenant(async (tx) => {
    await tx
      .insertInto("k12_guardian_phone")
      .values({
        org_id: caller.ctx.orgId,
        guardian,
        phone,
        source: "manual",
        updated_at: new Date(caller.now()),
        updated_by: caller.ctx.principalId,
      })
      .onConflict((oc) =>
        oc
          .columns(["org_id", "guardian"])
          .doUpdateSet({
            phone,
            source: "manual",
            updated_at: new Date(caller.now()),
            updated_by: caller.ctx.principalId,
          }),
      )
      .execute();
    await audit(tx, caller.ctx, requestId, {
      action: "phone:set",
      resource: { guardian },
      outcome: "allowed",
    });
  });
}

const Label = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const Name = z.string().trim().min(1).max(120);
const Email = z.string().trim().toLowerCase().email().max(254);

const Change = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("add_person"),
    payload: z.object({
      role: z.enum(["admin", "staff", "teacher", "learner", "guardian"]),
      name: Name,
      email: Email.optional(),
      center: Label.optional(),
      samePersonAs: Label.optional(),
      learners: z.array(Label).max(15).optional(),
      // a parent's mobile: kept in OGC (k12_guardian_phone), never sent to IIOS
      phone: z.string().max(40).optional(),
    }),
  }),
  // GU-1: an existing parent claims more children
  z.object({
    kind: z.literal("claim_guardian"),
    payload: z.object({ guardian: Label, learners: z.array(Label).min(1).max(15) }),
  }),
  z.object({
    kind: z.literal("add_class"),
    payload: z.object({ name: Name, center: Label, teacher: Label.optional() }),
  }),
  z.object({
    kind: z.literal("set_class_teacher"),
    payload: z.object({ class: Label, teacher: Label }),
  }),
  z.object({
    kind: z.literal("add_to_class"),
    payload: z.object({ class: Label, learner: Label }),
  }),
  z.object({
    kind: z.literal("remove_from_class"),
    payload: z.object({ class: Label, learner: Label }),
  }),
  z.object({ kind: z.literal("deactivate_person"), payload: z.object({ id: Label }) }),
  // owner 30/12: "Restore access" — classes and grants back, the e-mail invited again
  z.object({
    kind: z.literal("reactivate_person"),
    payload: z.object({ id: Label, email: Email.optional() }),
  }),
]);
const Verify = z.object({
  guardian: Label,
  learner: Label,
  evidence: z.string().trim().min(3).max(200),
});
const RecordConsent = z.object({
  learner: Label,
  method: z.enum(["paper", "zalo", "in_person", "phone", "other"]),
  guardianName: Name,
  note: z.string().trim().max(200).optional(),
});

export function registerMembers(app: Api, iios: IiosClient): void {
  const d = iios.directory;
  if (!d) return;

  app.secured("GET", "/v1/admin/members", async (caller, req, reply) => {
    if (!caller.ctx.orgAdmin) return reply.code(403).send({ error: "not_admin" });
    const ref = await caller.tenant(async (tx) => ({
      centers: await tx.selectFrom("center").select(["id", "name"]).orderBy("name").execute(),
      staff: await tx
        .selectFrom("staff_member")
        .select(["principal_id", "display_name", "role"])
        .execute(),
      teachers: await tx.selectFrom("teacher").select(["id", "principal_id", "name"]).execute(),
      learners: await tx
        .selectFrom("learner")
        .select(["id", "principal_id", "display_name"])
        .execute(),
      classes: await tx
        .selectFrom("class")
        .select(["id", "name", "center_id", "teacher_id"])
        .orderBy("name")
        .execute(),
      roster: await tx.selectFrom("roster").select(["class_id", "learner_id"]).execute(),
      links: await tx
        .selectFrom("guardian_link")
        .select(["guardian_principal_id", "learner_id", "guardian_name"])
        .execute(),
      removed: (await tx.selectFrom("member_removed").select("principal_id").execute()).map(
        (r) => r.principal_id,
      ),
      // K12-MB-3c: parents' numbers from the school's records, shown masked
      phones: await tx.selectFrom("k12_guardian_phone").select(["guardian", "phone"]).execute(),
      photos: await tx
        .selectFrom("k12_student")
        .select(["learner_id", "photo_off"])
        .where("mb_photo", "is not", null)
        .execute(),
    }));
    const s = await d.state(
      grantOf(req),
      caller.ctx.orgId,
      ref.learners.map((l) => l.id),
    );
    if (s === "denied") return reply.code(403).send({ error: "not_admin" });
    if (!s) return reply.code(503).send({ error: "iios_unavailable" });
    const consentOf = new Map(
      (s.consents ?? []).map((c) => [c.learner, { parent: c.parent, center: c.center }]),
    );
    const signIn = new Map<string, { email: string; state: "linked" | "invited" }>();
    for (const x of s.signIn)
      if (!signIn.has(x.principal) || x.state === "linked") signIn.set(x.principal, x);
    const zalo = new Map<string, "linked" | "code">();
    for (const x of s.zalo ?? [])
      if (!zalo.has(x.principal) || x.state === "linked") zalo.set(x.principal, x.state);
    const who = (id: string) => ({
      email: signIn.get(id)?.email ?? null,
      signIn: signIn.get(id)?.state ?? "none",
      ...(zalo.has(id) ? { zalo: zalo.get(id)! } : {}),
    });
    const learnerName = new Map(ref.learners.map((l) => [l.id, l.display_name]));
    const classesOf = (pred: (c: (typeof ref.classes)[number]) => boolean) =>
      ref.classes.filter(pred).map((c) => c.id);

    const guardians = new Map<
      string,
      { name: string; children: { learner: string; name: string; verified: boolean }[] }
    >();
    for (const c of s.claims) {
      const g = guardians.get(c.guardian) ?? { name: "", children: [] };
      // the name given when the parent was added (the queue's recent requests no longer hold it)
      if (!g.name && c.guardianName) g.name = c.guardianName;
      g.children.push({
        learner: c.learner,
        name: learnerName.get(c.learner) ?? c.learner,
        verified: c.verifiedAt !== null,
      });
      guardians.set(c.guardian, g);
    }
    for (const l of ref.links) {
      const g = guardians.get(l.guardian_principal_id) ?? {
        name: l.guardian_name ?? "",
        children: [],
      };
      if (!g.name && l.guardian_name) g.name = l.guardian_name;
      if (!g.children.some((x) => x.learner === l.learner_id))
        g.children.push({
          learner: l.learner_id,
          name: learnerName.get(l.learner_id) ?? l.learner_id,
          verified: true,
        });
      guardians.set(l.guardian_principal_id, g);
    }
    // a claim carries the guardian's name in IIOS; prefer it when OGC has none
    const claimName = new Map<string, string>();
    for (const r of s.requests)
      if (
        r.kind === "add_person" &&
        typeof r.payload.id === "string" &&
        typeof r.payload.name === "string"
      )
        claimName.set(r.payload.id, r.payload.name);

    const phoneOf = new Map(ref.phones.map((p) => [p.guardian, p.phone]));
    // K12-MB-3c: learners with a ManageBac photo, and whether it is turned off
    const photoOf = new Map(ref.photos.map((p) => [p.learner_id, p.photo_off]));
    const members = [
      ...ref.staff.map((m) => ({
        id: m.principal_id,
        name: m.display_name,
        role: m.role,
        classes: [] as string[],
        ...who(m.principal_id),
      })),
      ...ref.teachers.map((t) => ({
        id: t.id,
        name: t.name,
        role: "teacher",
        classes: classesOf((c) => c.teacher_id === t.id),
        ...who(t.principal_id ?? t.id),
      })),
      ...ref.learners.map((l) => ({
        id: l.id,
        name: l.display_name,
        role: "learner",
        classes: ref.roster.filter((r) => r.learner_id === l.id).map((r) => r.class_id),
        consent: consentOf.get(l.id) ?? null,
        ...(photoOf.has(l.id) ? { photoOff: photoOf.get(l.id)! } : {}),
        ...who(l.principal_id ?? l.id),
      })),
      ...[...guardians].map(([id, g]) => {
        const ph = phoneOf.get(id);
        return {
          id,
          name: g.name || claimName.get(id) || id,
          role: "guardian",
          classes: [] as string[],
          children: g.children,
          ...who(id),
          ...(ph ? { phoneMasked: maskPhone(ph) } : {}),
        };
      }),
    ];
    // people whose access was removed stay in OGC's tables (classes, history) but not on this page
    const gone = new Set(ref.removed);
    const pidOf = new Map([
      ...ref.teachers.map((t) => [t.id, t.principal_id ?? t.id] as const),
      ...ref.learners.map((l) => [l.id, l.principal_id ?? l.id] as const),
    ]);
    const shown = members.filter((m) => !gone.has(m.id) && !gone.has(pidOf.get(m.id) ?? m.id));
    // owner 30/12: whose access was removed, to restore (the e-mail IIOS kept for the new invitation)
    const byPid = new Map(members.map((m) => [pidOf.get(m.id) ?? m.id, m] as const));
    const removed = (s.removed ?? []).map((r) => {
      const m = members.find((x) => x.id === r.principal) ?? byPid.get(r.principal);
      return {
        // the id the removal was made with: what IIOS restores
        id: r.principal,
        name: m?.name ?? claimName.get(r.principal) ?? r.principal,
        role: m?.role ?? null,
        email: r.email,
        at: r.at,
      };
    });
    return {
      centers: ref.centers,
      members: shown,
      removed,
      classes: ref.classes.map((c) => ({
        id: c.id,
        name: c.name,
        center: c.center_id,
        teacher: c.teacher_id,
        learners: ref.roster.filter((r) => r.class_id === c.id).map((r) => r.learner_id),
      })),
      requests: s.requests.map((r) => ({
        id: r.id,
        kind: r.kind,
        state: r.state,
        error: r.error,
        createdAt: r.createdAt,
        doneAt: r.doneAt,
        payload: r.payload,
      })),
    };
  });

  app.secured("POST", "/v1/admin/directory", async (caller, req, reply) => {
    if (!caller.ctx.orgAdmin) return reply.code(403).send({ error: "not_admin" });
    const b = Change.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    // AR-2 (owner 27/12): a new staff member starts with "Basic" until the administrator gives roles
    const newStaff = b.data.kind === "add_person" && b.data.payload.role === "staff";
    let phone: string | null = null;
    let sent: Record<string, unknown> = b.data.payload;
    if (b.data.kind === "add_person") {
      const { phone: raw, ...rest } = b.data.payload;
      sent = rest;
      if (raw?.trim()) {
        if (b.data.payload.role !== "guardian")
          return reply.code(400).send({ error: "bad_request" });
        phone = normalPhone(raw);
        if (!phone) return reply.code(400).send({ error: "bad_phone" });
      }
    }
    const payload = newStaff ? { ...sent, policy: BASIC_POLICY } : sent;
    const r = await d.request(grantOf(req), caller.ctx.orgId, b.data.kind, payload);
    if (!r) return reply.code(503).send({ error: "iios_unavailable" });
    const id = (r.body as { id?: unknown } | null)?.id;
    if (phone && r.status === 200 && typeof id === "string")
      await savePhone(caller, req.id, id, phone);
    if (newStaff && r.status === 200 && typeof id === "string")
      await caller.tenant((tx) =>
        tx
          .insertInto("staff_access")
          .values({
            org_id: caller.ctx.orgId,
            principal_id: id,
            roles: [],
            centers: [],
            policy_ref: null,
            updated_by: caller.ctx.principalId,
            updated_at: new Date(),
          })
          .onConflict((oc) => oc.columns(["org_id", "principal_id"]).doNothing())
          .execute(),
      );
    return reply.code(r.status === 200 ? 202 : r.status).send(r.body);
  });

  // A parent's mobile typed by the school (org admin): set or remove; the number is never in the
  // audit, only the parent's id.
  app.secured("PUT", "/v1/admin/guardians/:id/phone", async (caller, req, reply) => {
    if (!caller.ctx.orgAdmin) return reply.code(403).send({ error: "not_admin" });
    const id = String((req.params as { id?: string }).id ?? "");
    const b = z
      .object({ phone: z.string().max(40).nullable() })
      .strict()
      .safeParse(req.body);
    if (!b.success || !Label.safeParse(id).success)
      return reply.code(400).send({ error: "bad_request" });
    const phone = b.data.phone?.trim() ? normalPhone(b.data.phone) : null;
    if (b.data.phone?.trim() && !phone) return reply.code(400).send({ error: "bad_phone" });
    await caller.write<unknown>(
      `PUT /v1/admin/guardians/${id}/phone`,
      { set: !!phone },
      async (tx) => {
        if (phone)
          await tx
            .insertInto("k12_guardian_phone")
            .values({
              org_id: caller.ctx.orgId,
              guardian: id,
              phone,
              source: "manual",
              updated_at: new Date(caller.now()),
              updated_by: caller.ctx.principalId,
            })
            .onConflict((oc) =>
              oc
                .columns(["org_id", "guardian"])
                .doUpdateSet({
                  phone,
                  source: "manual",
                  updated_at: new Date(caller.now()),
                  updated_by: caller.ctx.principalId,
                }),
            )
            .execute();
        else await tx.deleteFrom("k12_guardian_phone").where("guardian", "=", id).execute();
        return {
          status: 200,
          body: { ok: true, phoneMasked: phone ? maskPhone(phone) : null },
          audit: {
            action: "phone:set",
            resource: { guardian: id, removed: !phone },
            outcome: "allowed" as const,
          },
        };
      },
    );
  });

  // The center records a parent's consent obtained on paper, by Zalo, in person or by phone, so the
  // parent needs no account (ADR-050). Staff only; IIOS checks the caller and the learner again.
  app.secured("POST", "/v1/admin/consents", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff") return reply.code(403).send({ error: "not_staff" });
    if (!d.recordConsent) return reply.code(501).send({ error: "not_configured" });
    const b = RecordConsent.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    const r = await d.recordConsent(grantOf(req), caller.ctx.orgId, b.data);
    if (!r) return reply.code(503).send({ error: "iios_unavailable" });
    return reply.code(r.status).send(r.body);
  });

  app.secured("POST", "/v1/admin/consents/revoke", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff") return reply.code(403).send({ error: "not_staff" });
    if (!d.revokeConsent) return reply.code(501).send({ error: "not_configured" });
    const b = z.object({ learner: Label }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    const r = await d.revokeConsent(grantOf(req), caller.ctx.orgId, b.data.learner);
    if (!r) return reply.code(503).send({ error: "iios_unavailable" });
    return reply.code(r.status).send(r.body);
  });

  app.secured("POST", "/v1/admin/guardians/verify", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff") return reply.code(403).send({ error: "not_staff" });
    const b = Verify.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    const r = await d.verifyGuardian(
      grantOf(req),
      caller.ctx.orgId,
      b.data.guardian,
      b.data.learner,
      b.data.evidence,
    );
    if (!r) return reply.code(503).send({ error: "iios_unavailable" });
    return reply.code(r.status).send(r.body);
  });
}
