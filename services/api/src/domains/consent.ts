/*
 * Guardian consent (A2b-3, OGC-ADR-047 §6). A guardian sees the exact consent text and, per child,
 * whether they have consented; consenting goes to IIOS, which records it in the kernel bound as
 * that guardian. OGC stores nothing about consent: it only knows which learners the guardian is
 * linked to (guardian_link, under RLS) so it can ask about them.
 */
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { IiosClient } from "../iios.js";
import type { Api, Caller } from "../server.js";

const grantOf = (req: FastifyRequest) => (req.headers.authorization ?? "").slice(7).trim();

async function myLearners(caller: Caller): Promise<{ id: string; name: string }[]> {
  return caller.tenant(async (tx) =>
    (
      await tx
        .selectFrom("guardian_link")
        .innerJoin("learner", "learner.id", "guardian_link.learner_id")
        .select(["learner.id as id", "learner.display_name as name"])
        .where("guardian_link.guardian_principal_id", "=", caller.ctx.principalId)
        .orderBy("learner.display_name")
        .execute()
    ).map((r) => ({ id: r.id, name: r.name })),
  );
}

const Give = z.object({
  learnerId: z.string().min(1).max(64),
  version: z.string().min(1).max(40),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export function registerConsent(app: Api, iios: IiosClient): void {
  const c = iios.consent;
  if (!c) return;

  app.secured("GET", "/v1/consent", async (caller, req, reply) => {
    if (caller.ctx.role !== "guardian") return reply.code(403).send({ error: "not_a_guardian" });
    const learners = await myLearners(caller);
    const s = await c.status(grantOf(req), caller.ctx.orgId, learners.map((l) => l.id));
    if (s === "denied") return reply.code(403).send({ error: "not_a_guardian" });
    if (!s) return reply.code(503).send({ error: "iios_unavailable" });
    const consented = new Map(s.learners.map((x) => [x.learner, x.consented]));
    return {
      text: s.text,
      learners: learners.map((l) => ({ ...l, consented: consented.get(l.id) === true })),
    };
  });

  app.secured("POST", "/v1/consent", async (caller, req, reply) => {
    if (caller.ctx.role !== "guardian") return reply.code(403).send({ error: "not_a_guardian" });
    const b = Give.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    // Only for a child this guardian is linked to in OGC (IIOS and the kernel check again).
    if (!(await myLearners(caller)).some((l) => l.id === b.data.learnerId))
      return reply.code(404).send({ ok: false, reason: "not_your_learner" });
    const r = await c.record(grantOf(req), caller.ctx.orgId, b.data.learnerId, b.data.version, b.data.sha256);
    if (!r) return reply.code(503).send({ error: "iios_unavailable" });
    if (!r.ok) return reply.code(r.reason === "text_changed" ? 409 : 403).send(r);
    return r;
  });
}
