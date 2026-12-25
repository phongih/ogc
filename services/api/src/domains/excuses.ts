/*
 * EX-1 (owner 23/12, OGC-ADR-075): requests to be excused from a session.
 *  - A parent (for a linked child) or a learner (for themselves) asks before the session starts,
 *    with a short reason; one live request per learner and session. They may withdraw it before
 *    the session starts.
 *  - Staff of the class's center or its teacher (or the session's substitute) accept or decline,
 *    once. An accepted request puts the unit in the make-up queue at once (see makeup.ts isMissed)
 *    and is shown as "excused": it does not lower the attendance rate nor count in absences in a
 *    row. The teacher still marks the session; a learner who comes after all is marked present.
 * Every write is audited and idempotent.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AbsenceExcuse, ExcuseResult } from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { canMarkAs, markerOf } from "./attendance.js";
import { coversClass } from "./academicScope.js";

type Row = {
  id: string;
  session_id: string;
  learner_id: string;
  reason: string;
  submitted_by: string;
  submitted_role: "guardian" | "learner";
  submitted_at: Date;
  state: AbsenceExcuse["state"];
  decided_by: string | null;
  decided_at: Date | null;
  decided_note: string | null;
  at: Date;
  title: string;
  class_name: string;
  learner_name: string;
};

export function excusesQuery(tx: TenantTx) {
  return tx
    .selectFrom("absence_excuse as x")
    .innerJoin("session as s", "s.id", "x.session_id")
    .innerJoin("class as k", "k.id", "s.class_id")
    .innerJoin("learner as l", "l.id", "x.learner_id")
    .select([
      "x.id as id",
      "x.session_id as session_id",
      "x.learner_id as learner_id",
      "x.reason as reason",
      "x.submitted_by as submitted_by",
      "x.submitted_role as submitted_role",
      "x.submitted_at as submitted_at",
      "x.state as state",
      "x.decided_by as decided_by",
      "x.decided_at as decided_at",
      "x.decided_note as decided_note",
      "s.at as at",
      "s.title as title",
      "k.name as class_name",
      "l.display_name as learner_name",
    ]);
}

/** Names for principals (staff, teachers, parents) where OGC knows them. */
async function namesOf(tx: TenantTx, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  for (const r of await tx.selectFrom("staff_member").select(["principal_id", "display_name"]).where("principal_id", "in", ids).execute())
    out.set(r.principal_id, r.display_name);
  for (const r of await tx.selectFrom("teacher").select(["principal_id", "name"]).where("principal_id", "in", ids).execute())
    if (r.principal_id) out.set(r.principal_id, r.name);
  for (const r of await tx
    .selectFrom("guardian_link")
    .select(["guardian_principal_id", "guardian_name"])
    .where("guardian_principal_id", "in", ids)
    .execute())
    if (r.guardian_name && !out.has(r.guardian_principal_id)) out.set(r.guardian_principal_id, r.guardian_name);
  for (const r of await tx.selectFrom("learner").select(["principal_id", "display_name"]).where("principal_id", "in", ids).execute())
    if (r.principal_id && !out.has(r.principal_id)) out.set(r.principal_id, r.display_name);
  return out;
}

export async function viewOf(tx: TenantTx, rows: Row[]): Promise<AbsenceExcuse[]> {
  const names = await namesOf(tx, [
    ...new Set(rows.flatMap((r) => [r.submitted_by, r.decided_by].filter((x): x is string => !!x))),
  ]);
  return rows.map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    sessionAt: new Date(r.at).toISOString(),
    sessionTitle: r.title,
    className: r.class_name,
    learnerId: r.learner_id,
    learnerName: r.learner_name,
    reason: r.reason,
    submittedBy:
      names.get(r.submitted_by) ?? (r.submitted_role === "learner" ? r.learner_name : "Parent"),
    submittedRole: r.submitted_role,
    submittedAt: new Date(r.submitted_at).toISOString(),
    state: r.state,
    decidedBy: r.decided_by ? (names.get(r.decided_by) ?? "Staff") : null,
    decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
    decidedNote: r.decided_note,
  }));
}

/** The learners the caller asks for: themselves (a learner) or their linked children (a parent). */
export async function familyLearners(tx: TenantTx, caller: Caller): Promise<string[]> {
  if (caller.ctx.role === "learner")
    return (
      await tx.selectFrom("learner").select("id").where("principal_id", "=", caller.ctx.principalId).execute()
    ).map((r) => r.id);
  if (caller.ctx.role === "guardian")
    return (
      await tx
        .selectFrom("guardian_link")
        .select("learner_id")
        .where("guardian_principal_id", "=", caller.ctx.principalId)
        .execute()
    ).map((r) => r.learner_id);
  return [];
}

/** May the caller decide requests for this session (staff of its center, its teacher, its substitute)? */
export async function mayDecide(tx: TenantTx, caller: Caller, sessionId: string): Promise<boolean> {
  const s = await tx
    .selectFrom("session as s")
    .innerJoin("class as k", "k.id", "s.class_id")
    .select(["s.held_by as held_by", "s.substitute_id as substitute_id", "k.teacher_id as teacher_id", "k.center_id as center_id", "s.class_id as class_id"])
    .where("s.id", "=", sessionId)
    .executeTakeFirst();
  if (!s) return false;
  // K12-R-2: or a coordinator of the class's programme (and the academic manager)
  return canMarkAs(caller, await markerOf(tx, caller), s, s) || (await coversClass(tx, caller, s.class_id));
}

/** The pending requests the caller may decide, soonest session first. */
export async function pendingFor(tx: TenantTx, caller: Caller): Promise<AbsenceExcuse[]> {
  if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher") return [];
  const rows = (await excusesQuery(tx).where("x.state", "=", "pending").orderBy("s.at").execute()) as Row[];
  const mine: Row[] = [];
  for (const r of rows) if (await mayDecide(tx, caller, r.session_id)) mine.push(r);
  return viewOf(tx, mine);
}

const Ask = z
  .object({
    sessionId: z.string().min(1).max(64),
    learnerId: z.string().min(1).max(64),
    reason: z.string().trim().min(1).max(300),
  })
  .strict();
const Decide = z.object({ accept: z.boolean(), note: z.string().trim().max(300).optional() }).strict();

export function registerExcuses(app: Api): void {
  const fail = (
    reason: Extract<ExcuseResult, { ok: false }>["reason"],
    status: number,
    resource: Record<string, unknown>,
  ) => ({
    status,
    body: { ok: false as const, reason },
    audit: { action: "attendance:excuse", resource, outcome: "denied" as const, reason },
  });

  app.secured("POST", "/v1/me/excuses", async (caller, req) => {
    const b = Ask.safeParse(req.body ?? null);
    await caller.write<ExcuseResult>("POST /v1/me/excuses", { body: req.body ?? null }, async (tx) => {
      if (!b.success) return fail("invalid", 422, {});
      const { sessionId, learnerId, reason } = b.data;
      const res = { sessionId, learnerId };
      if (!(await familyLearners(tx, caller)).includes(learnerId)) return fail("not_allowed", 403, res);
      const s = await tx.selectFrom("session").selectAll().where("id", "=", sessionId).executeTakeFirst();
      if (!s) return fail("not_found", 404, res);
      if (s.kind !== "regular") return fail("not_regular", 409, res);
      if (s.state === "cancelled" || new Date(s.at).getTime() <= caller.now()) return fail("started", 409, res);
      const on = await tx
        .selectFrom("roster")
        .select("learner_id")
        .where("class_id", "=", s.class_id)
        .where("learner_id", "=", learnerId)
        .executeTakeFirst();
      if (!on) return fail("not_on_roster", 409, res);
      const live = await tx
        .selectFrom("absence_excuse")
        .select("id")
        .where("session_id", "=", sessionId)
        .where("learner_id", "=", learnerId)
        .where("state", "in", ["pending", "accepted"])
        .executeTakeFirst();
      if (live) return fail("already_requested", 409, res);
      const id = randomUUID();
      await tx
        .insertInto("absence_excuse")
        .values({
          org_id: caller.ctx.orgId,
          id,
          session_id: sessionId,
          learner_id: learnerId,
          reason,
          submitted_by: caller.ctx.principalId,
          submitted_role: caller.ctx.role as "guardian" | "learner",
          submitted_at: new Date(caller.now()),
        })
        .execute();
      const [excuse] = await viewOf(tx, (await excusesQuery(tx).where("x.id", "=", id).execute()) as Row[]);
      return {
        status: 200,
        body: { ok: true as const, excuse: excuse! },
        audit: { action: "attendance:excuse", resource: { ...res, id }, outcome: "allowed" as const },
      };
    });
  });

  app.secured("POST", "/v1/me/excuses/:id/withdraw", async (caller, req) => {
    const id = String((req.params as { id?: string }).id ?? "");
    await caller.write<ExcuseResult>("POST /v1/me/excuses/:id/withdraw", { id }, async (tx) => {
      const row = (await excusesQuery(tx).where("x.id", "=", id).executeTakeFirst()) as Row | undefined;
      if (!row || !(await familyLearners(tx, caller)).includes(row.learner_id))
        return fail("not_found", 404, { id });
      if (row.state !== "pending" && row.state !== "accepted") return fail("decided", 409, { id });
      if (new Date(row.at).getTime() <= caller.now()) return fail("started", 409, { id });
      await tx.updateTable("absence_excuse").set({ state: "withdrawn" }).where("id", "=", id).execute();
      const [excuse] = await viewOf(tx, (await excusesQuery(tx).where("x.id", "=", id).execute()) as Row[]);
      return {
        status: 200,
        body: { ok: true as const, excuse: excuse! },
        audit: { action: "attendance:excuse.withdraw", resource: { id }, outcome: "allowed" as const },
      };
    });
  });

  app.secured("POST", "/v1/excuses/:id/decide", async (caller, req) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const b = Decide.safeParse(req.body ?? null);
    await caller.write<ExcuseResult>("POST /v1/excuses/:id/decide", { id, body: req.body ?? null }, async (tx) => {
      if (!b.success) return fail("invalid", 422, { id });
      const row = (await excusesQuery(tx).where("x.id", "=", id).executeTakeFirst()) as Row | undefined;
      if (!row || !(await mayDecide(tx, caller, row.session_id))) return fail("not_found", 404, { id });
      if (row.state !== "pending") return fail("decided", 409, { id });
      const state = b.data.accept ? "accepted" : "declined";
      await tx
        .updateTable("absence_excuse")
        .set({
          state,
          decided_by: caller.ctx.principalId,
          decided_at: new Date(caller.now()),
          decided_note: b.data.note || null,
        })
        .where("id", "=", id)
        .execute();
      const [excuse] = await viewOf(tx, (await excusesQuery(tx).where("x.id", "=", id).execute()) as Row[]);
      return {
        status: 200,
        body: { ok: true as const, excuse: excuse! },
        audit: {
          action: "attendance:excuse.decide",
          resource: { id, sessionId: row.session_id, learnerId: row.learner_id },
          outcome: "allowed" as const,
          after: { state },
        },
      };
    });
  });

  app.secured("GET", "/v1/excuses", async (caller, _req, reply) => {
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_allowed" });
    return caller.tenant((tx) => pendingFor(tx, caller));
  });
}

export type ExcuseRow = Row;
