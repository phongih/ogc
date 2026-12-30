/*
 * WF-2c (owner 30/12): hiring, after EduOS's Workforce › Hiring Pipeline (code only).
 *  - positions: by hand, from the chosen plan's hires (one position each), or from a gap of the
 *    chosen plan that no hire or position covers; urgency, hire-by date, reason, status;
 *  - candidates of a position: name, e-mail, phone, source, CV link (https), stage
 *    new → screening → interview → offer → hired (or rejected / withdrawn), interview time, a log
 *    of stage changes and notes;
 *  - personal data: only staff with workforce:manage; the audit keeps ids and counts, never a
 *    candidate's name or contact; candidates not hired are erased 12 months after the position is
 *    filled or closed (each write of this module erases what is due; reads never show it), or by
 *    hand at any time. OGC sends nothing to candidates.
 */
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  K12_HIRING_SOURCES,
  K12_HIRING_STAGES,
  type K12Candidate,
  type K12HiringStage,
  type K12HiringSuggestion,
  type K12HiringView,
  type K12Position,
  type K12PositionView,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { planOf, toScenario } from "./workforcePlan.js";
import { actorName } from "./workforceK12.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const r1 = (x: number) => Math.round(x * 10) / 10;
const KEEP_MONTHS = 12;
const ymd = (d: unknown): string | null => {
  if (d === null || d === undefined) return null;
  if (typeof d === "string") return d.slice(0, 10);
  const x = d as Date;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};
const may = (c: Caller) =>
  c.ctx.role === "staff" && authorize(c.ctx, "workforce:manage", { orgId: c.ctx.orgId }).allow;

/** erase candidates not hired whose position closed more than 12 months ago */
async function erase(tx: TenantTx, now: Date): Promise<number> {
  const r = await sql`
    delete from k12_wf_candidate c using k12_wf_position p
     where p.id = c.position_id and c.stage <> 'hired' and p.closed_at is not null
       and p.closed_at < ${now}::timestamptz - make_interval(months => ${KEEP_MONTHS})`.execute(tx);
  return Number(r.numAffectedRows ?? 0);
}
const due = (now: Date) => sql<boolean>`(p.closed_at is null or c.stage = 'hired'
  or p.closed_at >= ${now}::timestamptz - make_interval(months => ${KEEP_MONTHS}))`;

type PRow = {
  id: string;
  title: string;
  area: string | null;
  fte: string | number;
  urgency: string;
  hire_by: unknown;
  reason: string | null;
  status: string;
  scenario_id: string | null;
  hire_id: string | null;
  created_name: string;
  created_at: Date;
  closed_at: Date | null;
};

async function positions(tx: TenantTx, now: Date, id?: string): Promise<K12Position[]> {
  let q = tx.selectFrom("k12_wf_position").selectAll();
  if (id) q = q.where("id", "=", id);
  const rows: PRow[] = await q.orderBy("created_at", "desc").execute();
  if (!rows.length) return [];
  const counts = (
    await sql<{ position_id: string; stage: K12HiringStage; n: number; next: Date | null }>`
      select c.position_id, c.stage, count(*)::int as n,
             min(c.interview_at) filter (where c.interview_at >= ${now}) as next
        from k12_wf_candidate c join k12_wf_position p on p.id = c.position_id
       where c.position_id in (${sql.join(rows.map((r) => r.id))}) and ${due(now)}
       group by c.position_id, c.stage`.execute(tx)
  ).rows;
  const rank: Record<string, number> = { critical: 0, high: 1, normal: 2 };
  const live: Record<string, number> = { open: 0, on_hold: 1, filled: 2, closed: 3 };
  return rows
    .map((r) => {
      const stages = Object.fromEntries(K12_HIRING_STAGES.map((s) => [s, 0])) as Record<
        K12HiringStage,
        number
      >;
      let next: Date | null = null;
      for (const c of counts.filter((x) => x.position_id === r.id)) {
        stages[c.stage] = c.n;
        if (c.next && (!next || c.next < next)) next = c.next;
      }
      return {
        id: r.id,
        title: r.title,
        area: r.area,
        fte: Number(r.fte),
        urgency: r.urgency as K12Position["urgency"],
        hireBy: ymd(r.hire_by),
        reason: r.reason,
        status: r.status as K12Position["status"],
        scenarioId: r.scenario_id,
        hireId: r.hire_id,
        createdBy: r.created_name,
        createdAt: r.created_at.toISOString(),
        closedAt: r.closed_at ? r.closed_at.toISOString() : null,
        stages,
        nextInterview: next ? next.toISOString() : null,
      };
    })
    .sort(
      (a, b) =>
        live[a.status]! - live[b.status]! ||
        rank[a.urgency]! - rank[b.urgency]! ||
        (a.hireBy ?? "9999").localeCompare(b.hireBy ?? "9999"),
    );
}

export async function hiringView(tx: TenantTx, c: Caller): Promise<K12HiringView> {
  const now = new Date(c.now());
  const list = await positions(tx, now);
  const chosen = await tx
    .selectFrom("k12_wf_scenario")
    .selectAll()
    .where("chosen", "=", true)
    .executeTakeFirst();
  const suggestions: K12HiringSuggestion[] = [];
  let areas: string[] = [];
  if (chosen) {
    const plan = await planOf(tx, c, toScenario(chosen));
    areas = plan.areas.map((a) => a.key).sort();
    const byKey = new Map(plan.areas.map((a) => [a.key, a]));
    const linked = new Set(
      list.filter((p) => p.scenarioId === chosen.id && p.hireId).map((p) => p.hireId!),
    );
    for (const h of plan.scenario.hires) {
      if (linked.has(h.id)) continue;
      const a = byKey.get(h.area);
      suggestions.push({
        kind: "hire",
        area: h.area,
        programme: a?.programme ?? "",
        group: a?.group ?? h.area,
        label: h.label,
        fte: h.fte,
        scenarioId: chosen.id,
        hireId: h.id,
      });
    }
    // a gap the plan's hires leave, less positions by hand in the group that are not closed
    for (const a of plan.areas) {
      const covered = list
        .filter(
          (p) =>
            p.area === a.key && !(p.scenarioId === chosen.id && p.hireId) && p.status !== "closed",
        )
        .reduce((x, p) => x + p.fte, 0);
      const left = r1(a.fte - covered);
      if (left >= 0.5)
        suggestions.push({
          kind: "gap",
          area: a.key,
          programme: a.programme,
          group: a.group,
          label: "",
          fte: left,
          scenarioId: chosen.id,
          hireId: null,
        });
    }
  } else {
    areas = (
      await sql<{ key: string }>`
        select distinct p.area as key from k12_wf_position p where p.area is not null`.execute(tx)
    ).rows.map((r) => r.key);
  }
  const live = list.filter((p) => p.status === "open" || p.status === "on_hold");
  const sum = (s: K12HiringStage) => live.reduce((x, p) => x + p.stages[s], 0);
  return {
    positions: list,
    plan: chosen ? { id: chosen.id, name: chosen.name } : null,
    suggestions,
    areas,
    totals: {
      open: list.filter((p) => p.status === "open").length,
      candidates: live.reduce(
        (x, p) => x + p.stages.new + p.stages.screening + p.stages.interview + p.stages.offer,
        0,
      ),
      interviews: sum("interview"),
      offers: sum("offer"),
      hired: list.reduce((x, p) => x + p.stages.hired, 0),
    },
  };
}

async function positionView(tx: TenantTx, c: Caller, id: string): Promise<K12PositionView | null> {
  const now = new Date(c.now());
  const [p] = await positions(tx, now, id);
  if (!p) return null;
  const cs = (
    await sql<{
      id: string;
      name: string;
      email: string | null;
      phone: string | null;
      source: string;
      cv_url: string | null;
      stage: string;
      interview_at: Date | null;
      added_at: Date;
    }>`
      select c.* from k12_wf_candidate c join k12_wf_position p on p.id = c.position_id
       where c.position_id = ${id} and ${due(now)}
       order by c.added_at`.execute(tx)
  ).rows;
  const ev = cs.length
    ? await tx
        .selectFrom("k12_wf_candidate_event")
        .selectAll()
        .where(
          "candidate_id",
          "in",
          cs.map((x) => x.id),
        )
        .orderBy("at", "desc")
        .execute()
    : [];
  const candidates: K12Candidate[] = cs.map((x) => ({
    id: x.id,
    name: x.name,
    email: x.email,
    phone: x.phone,
    source: x.source as K12Candidate["source"],
    cvUrl: x.cv_url,
    stage: x.stage as K12HiringStage,
    interviewAt: x.interview_at ? x.interview_at.toISOString() : null,
    addedAt: x.added_at.toISOString(),
    events: ev
      .filter((e) => e.candidate_id === x.id)
      .map((e) => ({
        id: e.id,
        kind: e.kind as K12Candidate["events"][number]["kind"],
        stage: (e.stage as K12HiringStage | null) ?? null,
        text: e.text,
        atTime: e.at_time ? e.at_time.toISOString() : null,
        by: e.by_name,
        at: e.at.toISOString(),
      })),
  }));
  let eraseOn: string | null = null;
  if (p.closedAt) {
    const d = new Date(p.closedAt);
    d.setUTCMonth(d.getUTCMonth() + KEEP_MONTHS);
    eraseOn = d.toISOString().slice(0, 10);
  }
  return { position: p, candidates, eraseOn };
}

const PositionBody = z
  .object({
    title: z.string().trim().min(1).max(120),
    area: z.string().trim().max(160).nullable(),
    fte: z.number().gt(0).max(1),
    urgency: z.enum(["normal", "high", "critical"]),
    hireBy: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
    reason: z.string().trim().max(500).nullable(),
  })
  .strict();
const CandidateBody = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(200).nullable(),
    phone: z
      .string()
      .trim()
      .regex(/^[0-9+().\s-]{6,40}$/)
      .nullable(),
    source: z.enum(K12_HIRING_SOURCES),
    cvUrl: z.string().trim().url().max(500).startsWith("https://").nullable(),
  })
  .strict();

export function registerWorkforceHiring(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const gate = async (c: Caller) => (await isK12(c)) && may(c);

  app.secured("GET", "/v1/workforce/k12/hiring", async (caller, _req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ error: "not_found" });
    return caller.tenant((tx) => hiringView(tx, caller));
  });

  app.secured("GET", "/v1/workforce/k12/hiring/positions/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await gate(caller)) || !UUID.test(id))
      return reply.code(404).send({ error: "not_found" });
    const v = await caller.tenant((tx) => positionView(tx, caller, id));
    return v ?? reply.code(404).send({ error: "not_found" });
  });

  /** one write: access, the 12-month erasure, then the change */
  const write = (
    caller: Caller,
    route: string,
    body: unknown,
    resource: Record<string, unknown>,
    run: (tx: TenantTx) => Promise<string | { [k: string]: unknown }>,
  ) =>
    caller.write<unknown>(route, body, async (tx) => {
      if (!may(caller))
        return {
          status: 403,
          body: { ok: false, reason: "access_policy" },
          audit: {
            action: "workforce:manage",
            resource,
            outcome: "denied" as const,
            reason: "access_policy",
          },
        };
      const erased = await erase(tx, new Date(caller.now()));
      const out = await run(tx);
      if (typeof out === "string")
        return {
          status: out === "not_found" ? 404 : 422,
          body: { ok: false, reason: out },
          audit: {
            action: "workforce:manage",
            resource,
            outcome: "denied" as const,
            reason: out,
          },
        };
      return {
        status: 200,
        body: { ok: true, ...out },
        audit: {
          action: "workforce:manage",
          resource: { ...resource, ...(erased ? { erased } : {}) },
          outcome: "allowed" as const,
        },
      };
    });

  app.secured("POST", "/v1/workforce/k12/hiring/positions", async (caller, req, reply) => {
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = PositionBody.extend({
      scenarioId: z.string().regex(UUID).nullable().optional(),
      hireId: z.string().min(1).max(40).nullable().optional(),
    })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    const id = crypto.randomUUID();
    return write(
      caller,
      "POST /v1/workforce/k12/hiring/positions",
      b,
      { position: id },
      async (tx) => {
        if (b.hireId && !b.scenarioId) return "invalid";
        if (b.scenarioId) {
          const s = await tx
            .selectFrom("k12_wf_scenario")
            .selectAll()
            .where("id", "=", b.scenarioId)
            .executeTakeFirst();
          if (!s) return "not_found";
          if (b.hireId && !toScenario(s).hires.some((h) => h.id === b.hireId))
            return "unknown_hire";
          if (
            b.hireId &&
            (await tx
              .selectFrom("k12_wf_position")
              .select("id")
              .where("scenario_id", "=", b.scenarioId)
              .where("hire_id", "=", b.hireId)
              .executeTakeFirst())
          )
            return "exists";
        }
        const at = new Date(caller.now());
        await tx
          .insertInto("k12_wf_position")
          .values({
            org_id: caller.ctx.orgId,
            id,
            title: b.title,
            area: b.area || null,
            fte: String(Math.round(b.fte * 100) / 100),
            urgency: b.urgency,
            hire_by: b.hireBy,
            reason: b.reason || null,
            status: "open",
            scenario_id: b.scenarioId ?? null,
            hire_id: b.hireId ?? null,
            closed_at: null,
            created_by: caller.ctx.principalId,
            created_name: await actorName(tx, caller),
            created_at: at,
            updated_at: at,
          })
          .execute();
        return { id };
      },
    );
  });

  app.secured("PUT", "/v1/workforce/k12/hiring/positions/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller)) || !UUID.test(id))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = PositionBody.extend({ status: z.enum(["open", "on_hold", "filled", "closed"]) })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return write(
      caller,
      "PUT /v1/workforce/k12/hiring/positions/:id",
      { id, ...b },
      { position: id, status: b.status },
      async (tx) => {
        const p = await tx
          .selectFrom("k12_wf_position")
          .select(["status", "closed_at"])
          .where("id", "=", id)
          .executeTakeFirst();
        if (!p) return "not_found";
        const at = new Date(caller.now());
        const ends = b.status === "filled" || b.status === "closed";
        await tx
          .updateTable("k12_wf_position")
          .set({
            title: b.title,
            area: b.area || null,
            fte: String(Math.round(b.fte * 100) / 100),
            urgency: b.urgency,
            hire_by: b.hireBy,
            reason: b.reason || null,
            status: b.status,
            closed_at: ends ? (p.closed_at ?? at) : null,
            updated_at: at,
          })
          .where("id", "=", id)
          .execute();
        return {};
      },
    );
  });

  app.secured("DELETE", "/v1/workforce/k12/hiring/positions/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller)) || !UUID.test(id))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    return write(
      caller,
      "DELETE /v1/workforce/k12/hiring/positions/:id",
      { id },
      { position: id },
      async (tx) => {
        const n = await tx.deleteFrom("k12_wf_position").where("id", "=", id).executeTakeFirst();
        return Number(n.numDeletedRows) ? {} : "not_found";
      },
    );
  });

  app.secured(
    "POST",
    "/v1/workforce/k12/hiring/positions/:id/candidates",
    async (caller, req, reply) => {
      const pid = String((req.params as { id: string }).id);
      if (!(await isK12(caller)) || !UUID.test(pid))
        return reply.code(404).send({ ok: false, reason: "not_found" });
      const B = CandidateBody.extend({ note: z.string().trim().max(1000).nullable() })
        .strict()
        .safeParse(req.body);
      if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
      const b = B.data;
      const id = crypto.randomUUID();
      // the idempotency check keeps a hash of the body; the audit gets ids only
      return write(
        caller,
        "POST /v1/workforce/k12/hiring/positions/:id/candidates",
        { position: pid, ...b },
        { position: pid, candidate: id },
        async (tx) => {
          const p = await tx
            .selectFrom("k12_wf_position")
            .select("status")
            .where("id", "=", pid)
            .executeTakeFirst();
          if (!p) return "not_found";
          if (p.status === "filled" || p.status === "closed") return "position_closed";
          if (
            b.email &&
            (
              await sql`select 1 from k12_wf_candidate where position_id = ${pid}
                         and lower(email) = lower(${b.email})`.execute(tx)
            ).rows.length
          )
            return "duplicate";
          const at = new Date(caller.now());
          const who = await actorName(tx, caller);
          await tx
            .insertInto("k12_wf_candidate")
            .values({
              org_id: caller.ctx.orgId,
              id,
              position_id: pid,
              name: b.name,
              email: b.email || null,
              phone: b.phone || null,
              source: b.source,
              cv_url: b.cvUrl || null,
              stage: "new",
              interview_at: null,
              added_by: caller.ctx.principalId,
              added_at: at,
              updated_at: at,
            })
            .execute();
          await tx
            .insertInto("k12_wf_candidate_event")
            .values({
              org_id: caller.ctx.orgId,
              id: crypto.randomUUID(),
              candidate_id: id,
              kind: "added",
              stage: "new",
              text: b.note || null,
              at_time: null,
              by_name: who,
              at,
            })
            .execute();
          return { id };
        },
      );
    },
  );

  // a candidate's details
  app.secured("PUT", "/v1/workforce/k12/hiring/candidates/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller)) || !UUID.test(id))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = CandidateBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return write(
      caller,
      "PUT /v1/workforce/k12/hiring/candidates/:id",
      { candidate: id, ...b },
      { candidate: id },
      async (tx) => {
        const n = await tx
          .updateTable("k12_wf_candidate")
          .set({
            name: b.name,
            email: b.email || null,
            phone: b.phone || null,
            source: b.source,
            cv_url: b.cvUrl || null,
            updated_at: new Date(caller.now()),
          })
          .where("id", "=", id)
          .executeTakeFirst();
        return Number(n.numUpdatedRows) ? {} : "not_found";
      },
    );
  });

  // move a candidate, set or clear the interview, and / or add a note — one log line each
  app.secured(
    "POST",
    "/v1/workforce/k12/hiring/candidates/:id/events",
    async (caller, req, reply) => {
      const id = String((req.params as { id: string }).id);
      if (!(await isK12(caller)) || !UUID.test(id))
        return reply.code(404).send({ ok: false, reason: "not_found" });
      const B = z
        .object({
          stage: z.enum(K12_HIRING_STAGES).optional(),
          interviewAt: z.string().datetime({ offset: true }).nullable().optional(),
          text: z.string().trim().min(1).max(1000).optional(),
        })
        .strict()
        .refine((x) => x.stage || x.interviewAt !== undefined || x.text)
        .safeParse(req.body);
      if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
      const b = B.data;
      return write(
        caller,
        "POST /v1/workforce/k12/hiring/candidates/:id/events",
        { candidate: id, ...b },
        { candidate: id, ...(b.stage ? { stage: b.stage } : {}) },
        async (tx) => {
          const cand = await tx
            .selectFrom("k12_wf_candidate")
            .select(["stage"])
            .where("id", "=", id)
            .executeTakeFirst();
          if (!cand) return "not_found";
          const at = new Date(caller.now());
          const who = await actorName(tx, caller);
          const log = (kind: string, o: { stage?: string; text?: string; at_time?: Date | null }) =>
            tx
              .insertInto("k12_wf_candidate_event")
              .values({
                org_id: caller.ctx.orgId,
                id: crypto.randomUUID(),
                candidate_id: id,
                kind,
                stage: o.stage ?? null,
                text: o.text ?? null,
                at_time: o.at_time ?? null,
                by_name: who,
                at,
              })
              .execute();
          const set: { stage?: string; interview_at?: Date | null; updated_at: Date } = {
            updated_at: at,
          };
          if (b.stage && b.stage !== cand.stage) {
            set.stage = b.stage;
            await log("stage", { stage: b.stage, ...(b.text ? { text: b.text } : {}) });
          } else if (b.text) await log("note", { text: b.text });
          if (b.interviewAt !== undefined) {
            set.interview_at = b.interviewAt ? new Date(b.interviewAt) : null;
            await log("interview", { at_time: set.interview_at });
          }
          await tx.updateTable("k12_wf_candidate").set(set).where("id", "=", id).execute();
          return {};
        },
      );
    },
  );

  // erase a candidate now (with the log)
  app.secured("DELETE", "/v1/workforce/k12/hiring/candidates/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller)) || !UUID.test(id))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    return write(
      caller,
      "DELETE /v1/workforce/k12/hiring/candidates/:id",
      { candidate: id },
      { candidate: id },
      async (tx) => {
        const n = await tx.deleteFrom("k12_wf_candidate").where("id", "=", id).executeTakeFirst();
        return Number(n.numDeletedRows) ? {} : "not_found";
      },
    );
  });
}
