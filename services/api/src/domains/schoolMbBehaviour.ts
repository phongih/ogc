/*
 * SP-4a (owner 30/12): ManageBac's behaviour notes, read only, for the Student Profile's Behaviour
 * tab. Learned from EduOS's behaviour sync (code only, no data):
 *
 *   GET /v2p3/behavior/notes?per_page=100&page=N[&modified_since=…] → behavior_notes[]
 *
 *  - A note belongs to the learner OGC has for its ManageBac student (k12_ext), else for the
 *    student whose e-mail it carries (the staged ManageBac students). Others are skipped.
 *  - Upsert by ManageBac's id; OGC never writes to ManageBac and never edits these notes.
 *  - Read page by page under the proxy's time: the caller passes the page, the answer the next.
 *    The night sync reads what changed since the newest note it has (less a day); a note removed
 *    in ManageBac stays until a full read ("full": true) replaces the mirror page by page.
 */
import { z } from "zod";
import type { BehaviourRead } from "@ogc/contracts";
import { behaviourPage, MbError, type MbClient } from "../managebac.js";
import type { Api, Caller } from "../server.js";

const DEADLINE_MS = 9_000;
const BUDGET_MS = 6_000;

export interface MbBehaviourDeps {
  isK12: (c: Caller) => Promise<boolean>;
  canImport: (c: Caller) => boolean;
  client: (c: Caller, deadline: number) => Promise<MbClient | null>;
}

export function registerMbBehaviour(app: Api, deps: MbBehaviourDeps): void {
  app.secured("POST", "/v1/school/managebac/behaviour", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff")
      return reply.code(403).send({ ok: false, reason: "not_staff" });
    if (!(await deps.isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    if (!deps.canImport(caller))
      return reply.code(403).send({ ok: false, reason: "access_policy" });
    const B = z
      .object({
        page: z.number().int().min(1).max(5000),
        /** read only what changed since then (ISO time); none = every note */
        since: z.string().datetime().optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const started = Date.now();
    const c = await deps.client(caller, started + DEADLINE_MS);
    if (!c) return reply.code(409).send({ ok: false, reason: "not_connected" });
    const got: Awaited<ReturnType<typeof behaviourPage>>["notes"] = [];
    let page = B.data.page;
    let pages = page;
    try {
      do {
        const r = await behaviourPage(c, page, B.data.since);
        got.push(...r.notes);
        pages = r.pages;
        page++;
      } while (page <= pages && Date.now() - started < BUDGET_MS);
    } catch (e) {
      const st = e instanceof MbError ? e.status : 0;
      if (st === 401 || st === 403)
        return reply.code(502).send({ ok: false, reason: "token_refused" });
      if (!got.length) return reply.code(502).send({ ok: false, reason: "managebac_unreachable" });
    }
    return caller.write<unknown>(
      "POST /v1/school/managebac/behaviour",
      { page: B.data.page, n: got.length },
      async (tx) => {
        const byId = new Map(
          (
            await tx
              .selectFrom("k12_ext")
              .select(["ext_id", "ogc_id"])
              .where("source", "=", "managebac")
              .where("kind", "=", "student")
              .execute()
          ).map((r) => [r.ext_id, r.ogc_id]),
        );
        const byEmail = new Map<string, string>();
        if (got.some((n) => !n.student || !byId.has(n.student)))
          for (const s of await tx
            .selectFrom("k12_mb_stage")
            .select(["ext_id", "data"])
            .where("kind", "=", "student")
            .execute()) {
            const e = String((s.data as { email?: unknown })?.email ?? "").toLowerCase();
            const l = byId.get(s.ext_id);
            if (e && l) byEmail.set(e, l);
          }
        const now = new Date(caller.now());
        let notes = 0;
        let skipped = 0;
        for (const n of got) {
          const learner =
            (n.student ? byId.get(n.student) : undefined) ??
            (n.email ? byEmail.get(n.email) : undefined);
          if (!learner) {
            skipped++;
            continue;
          }
          const v = {
            learner_id: learner,
            type_label: n.type,
            incident_at: new Date(n.incidentAt),
            details: n.details,
            next_step: n.nextStep,
            next_step_on: n.nextStepOn,
            to_parents: n.toParents,
            to_student: n.toStudent,
            mb_updated_at: n.updatedAt ? new Date(n.updatedAt) : null,
            fetched_at: now,
          };
          await tx
            .insertInto("k12_mb_behaviour")
            .values({ org_id: caller.ctx.orgId, ext_id: n.id, ...v })
            .onConflict((oc) => oc.columns(["org_id", "ext_id"]).doUpdateSet(v))
            .execute();
          notes++;
        }
        const out: BehaviourRead = {
          page: B.data.page,
          pages,
          next: page <= pages ? page : null,
          notes,
          skipped,
        };
        return {
          status: 200,
          body: { ok: true, behaviour: out },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-behaviour" },
            outcome: "allowed" as const,
            after: { page: B.data.page, notes, skipped },
          },
        };
      },
    );
  });
}
