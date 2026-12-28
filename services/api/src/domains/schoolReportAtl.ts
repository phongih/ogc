/*
 * RC-3a (owner 28/12): a class's ATL for a report period. The class's teachers (the programme's
 * coordinator, the subject lead) pick 1–2 of IB's ATL skill clusters for the period and record
 * each learner's level, novice … expert; the report card shows them, and the checks before
 * release (§5.6) ask for at least one level per subject.
 */
import { sql } from "kysely";
import { z } from "zod";
import {
  ATL_CLUSTERS,
  ATL_LEVELS,
  type AtlLevel,
  type AtlSkill,
  type ClassAtl,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api } from "../server.js";
import { ownsClass } from "./attendance.js";
import { mayLinkTasks, taskPlanOf } from "./classTaskLinks.js";

const VN = 7 * 3600_000;
const SKILL = z.enum(ATL_CLUSTERS.map((c) => c.code) as [AtlSkill, ...AtlSkill[]]);

async function yearOfClass(tx: TenantTx, classId: string) {
  return (
    await sql<{
      year_id: string;
    }>`select year_id from k12_class where class_id = ${classId}`.execute(tx)
  ).rows[0]?.year_id;
}
async function periodsOf(tx: TenantTx, yearId: string) {
  return (
    await sql<{ id: string; label: string; term: string; closes_on: string | null }>`
      select p.id, p.label, t.label as term, to_char(p.closes_on, 'YYYY-MM-DD') as closes_on
        from k12_report_period p join k12_term t on t.id = p.term_id
       where p.year_id = ${yearId}
       order by p.seq, p.label`.execute(tx)
  ).rows;
}

export function registerSchoolReportAtl(app: Api): void {
  app.secured("GET", "/v1/classes/:id/report-atl", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const want = String((req.query as { period?: string }).period ?? "");
    const out = await caller.tenant(async (tx): Promise<ClassAtl | "denied" | null> => {
      if (!(await ownsClass(tx, caller, id))) return null;
      const yearId = await yearOfClass(tx, id);
      if (!yearId) return null;
      if (!(await mayLinkTasks(tx, caller, id, await taskPlanOf(tx, id)))) return "denied";
      const periods = await periodsOf(tx, yearId);
      const today = new Date(caller.now() + VN).toISOString().slice(0, 10);
      // the asked period, else the next to close, else the last
      const p =
        periods.find((x) => x.id === want) ??
        periods.find((x) => !x.closes_on || x.closes_on >= today) ??
        periods.at(-1);
      const learners = (
        await sql<{ id: string; name: string }>`
          select l.id, l.display_name as name from roster r join learner l on l.id = r.learner_id
           where r.class_id = ${id} order by l.display_name`.execute(tx)
      ).rows;
      let skills: AtlSkill[] = [];
      const levels = new Map<string, Partial<Record<AtlSkill, AtlLevel>>>();
      let released = false;
      if (p) {
        skills = ((
          await tx
            .selectFrom("k12_report_atl_skill")
            .select("skills")
            .where("period_id", "=", p.id)
            .where("class_id", "=", id)
            .executeTakeFirst()
        )?.skills ?? []) as AtlSkill[];
        for (const r of await tx
          .selectFrom("k12_report_atl")
          .select(["learner_id", "skill", "level"])
          .where("period_id", "=", p.id)
          .where("class_id", "=", id)
          .execute())
          levels.set(r.learner_id, {
            ...levels.get(r.learner_id),
            [r.skill as AtlSkill]: r.level as AtlLevel,
          });
        released = !!(
          await sql<{ n: number }>`
            select 1 as n from k12_report_release x join roster r on r.learner_id = x.learner_id
             where x.period_id = ${p.id} and r.class_id = ${id} limit 1`.execute(tx)
        ).rows.length;
      }
      return {
        periods: periods.map((x) => ({ id: x.id, label: x.label, termLabel: x.term })),
        periodId: p?.id ?? null,
        released,
        skills,
        learners: learners.map((l) => ({ id: l.id, name: l.name, levels: levels.get(l.id) ?? {} })),
      };
    });
    if (out === "denied") return reply.code(403).send({ error: "not_allowed" });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  const Body = z
    .object({
      periodId: z.string().uuid(),
      skills: z.array(SKILL).max(2),
      levels: z
        .array(
          z
            .object({
              learnerId: z.string().min(1).max(64),
              skill: SKILL,
              level: z.enum(ATL_LEVELS).nullable(),
            })
            .strict(),
        )
        .max(2000),
    })
    .strict();
  app.secured("POST", "/v1/classes/:id/report-atl", async (caller, req, reply) => {
    const id = (req.params as { id: string }).id;
    const B = Body.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    if (new Set(b.skills).size !== b.skills.length)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>(`POST /v1/classes/${id}/report-atl`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "report-atl", class: id, period: b.periodId },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      if (!(await ownsClass(tx, caller, id))) return no("not_found", 404);
      const yearId = await yearOfClass(tx, id);
      if (!yearId) return no("not_found", 404);
      if (!(await mayLinkTasks(tx, caller, id, await taskPlanOf(tx, id))))
        return no("not_allowed", 403);
      if (!(await periodsOf(tx, yearId)).some((p) => p.id === b.periodId))
        return no("not_found", 404);
      const roster = new Set(
        (
          await sql<{
            learner_id: string;
          }>`select learner_id from roster where class_id = ${id}`.execute(tx)
        ).rows.map((r) => r.learner_id),
      );
      for (const l of b.levels) {
        if (!roster.has(l.learnerId)) return no("not_in_class");
        if (!b.skills.includes(l.skill)) return no("skill_not_chosen");
      }
      const now = new Date(caller.now());
      const by = caller.ctx.principalId;
      await tx
        .insertInto("k12_report_atl_skill")
        .values({
          org_id: caller.ctx.orgId,
          period_id: b.periodId,
          class_id: id,
          skills: b.skills,
          set_by: by,
          set_at: now,
        })
        .onConflict((oc) =>
          oc
            .columns(["org_id", "period_id", "class_id"])
            .doUpdateSet({ skills: b.skills, set_by: by, set_at: now }),
        )
        .execute();
      // a skill no longer chosen takes its levels with it
      let q = tx
        .deleteFrom("k12_report_atl")
        .where("period_id", "=", b.periodId)
        .where("class_id", "=", id);
      if (b.skills.length) q = q.where("skill", "not in", b.skills);
      await q.execute();
      let set = 0;
      for (const l of b.levels) {
        const key = (w: typeof tx) =>
          w
            .deleteFrom("k12_report_atl")
            .where("period_id", "=", b.periodId)
            .where("class_id", "=", id)
            .where("learner_id", "=", l.learnerId)
            .where("skill", "=", l.skill);
        if (l.level === null) {
          await key(tx).execute();
          continue;
        }
        await tx
          .insertInto("k12_report_atl")
          .values({
            org_id: caller.ctx.orgId,
            period_id: b.periodId,
            class_id: id,
            learner_id: l.learnerId,
            skill: l.skill,
            level: l.level,
            set_by: by,
            set_at: now,
          })
          .onConflict((oc) =>
            oc
              .columns(["org_id", "period_id", "class_id", "learner_id", "skill"])
              .doUpdateSet({ level: l.level!, set_by: by, set_at: now }),
          )
          .execute();
        set++;
      }
      return {
        status: 200,
        body: { ok: true, set },
        audit: audit("allowed", { after: { skills: b.skills, set } }),
      };
    });
  });
}
