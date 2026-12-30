/*
 * WF-2b (owner 30/12): next year's plan, after EduOS's Workforce › Forecast & Simulation (code
 * only). A scenario stores only what the school changes; the plan is worked out on each read from
 * this year's classes, timetable (periods a week, as WF-1) and enrolment:
 *  - students next year in a grade = this year's students of the grade below × retention + new
 *    students; the grade below may be the last grade of the programme before it (PYP → MYP → DP,
 *    GDPT Tiểu học → THCS → THPT); a first grade has new students only;
 *  - classes of a grade × subject: OGC suggests this year's classes × next year's students / this
 *    year's (at least 1 while the grade has students); the school sets its own number;
 *  - periods a week of a subject group = Σ classes × periods a class;
 *  - teachers who stay, at next year's FTE, give the group their standard in the share of their
 *    periods that is in the group (as WF-2a); planned hires add a standard × FTE;
 *  - gap = periods needed − teachers − hires; in FTE = gap / the school's standard.
 * Who leaves is personnel planning: only staff with workforce:manage. Suggest only.
 */
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  type K12PlanArea,
  type K12PlanGrade,
  type K12PlanLine,
  type K12PlanView,
  type K12Scenario,
  type K12ScenarioInput,
  type K12ScenarioSummary,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { actorName, areaOf, shortOf, workforceBase } from "./workforceK12.js";

const r1 = (x: number) => Math.round(x * 10) / 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FAMILY = (preset: string) =>
  preset.startsWith("ib_") ? "ib" : preset.startsWith("gdpt_") ? "gdpt" : `own:${preset}`;

export const ScenarioBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    note: z.string().trim().max(1000).nullable(),
    retention: z.number().min(0).max(100),
    intake: z.record(z.string().regex(UUID), z.number().int().min(0).max(2000)),
    lines: z
      .array(
        z
          .object({
            gradeId: z.string().regex(UUID).nullable(),
            subjectId: z.string().regex(UUID),
            classes: z.number().int().min(0).max(60),
            periods: z.number().min(0).max(40),
          })
          .strict(),
      )
      .max(2000),
    staff: z
      .array(
        z
          .object({
            teacherId: z.string().min(1).max(64),
            leaving: z.boolean(),
            fte: z.number().min(0.05).max(1).nullable(),
          })
          .strict(),
      )
      .max(2000),
    hires: z
      .array(
        z
          .object({
            id: z.string().min(1).max(40),
            area: z.string().min(1).max(160),
            label: z.string().trim().max(80),
            fte: z.number().min(0.05).max(1),
          })
          .strict(),
      )
      .max(300),
    chosen: z.boolean(),
  })
  .strict();

const may = (c: Caller) =>
  c.ctx.role === "staff" && authorize(c.ctx, "workforce:manage", { orgId: c.ctx.orgId }).allow;

type Row = {
  id: string;
  name: string;
  note: string | null;
  retention: string | number;
  intake: unknown;
  lines: unknown;
  staff: unknown;
  hires: unknown;
  chosen: boolean;
  updated_name: string;
  updated_at: Date;
};
export const toScenario = (r: Row): K12Scenario => ({
  id: r.id,
  name: r.name,
  note: r.note,
  retention: Number(r.retention),
  intake: (r.intake ?? {}) as K12Scenario["intake"],
  lines: (r.lines ?? []) as K12Scenario["lines"],
  staff: (r.staff ?? []) as K12Scenario["staff"],
  hires: (r.hires ?? []) as K12Scenario["hires"],
  chosen: r.chosen,
  updatedBy: r.updated_name,
  updatedAt: r.updated_at.toISOString(),
});

/** the plan of a scenario */
export async function planOf(tx: TenantTx, c: Caller, s: K12Scenario): Promise<K12PlanView> {
  const { view, classes, perClass } = await workforceBase(tx, c);
  const standard = view.settings.standard;
  // grades of the current years, with this year's students
  const grades = (
    await sql<{
      id: string;
      number: number;
      label: string;
      programme_id: string;
      programme: string;
      preset: string;
      now: number;
    }>`
      select g.id, g.number, g.label, p.id as programme_id, p.name as programme, p.preset,
             (select count(*) from k12_enrolment e
               where e.year_id = y.id and e.grade_id = g.id
                 and not exists (select 1 from k12_student st
                                  where st.learner_id = e.learner_id and st.status <> 'active'))::int as now
        from k12_grade g
        join k12_programme p on p.id = g.programme_id
        join k12_year y on y.programme_id = p.id and y.is_current
       order by g.number, p.name`.execute(tx)
  ).rows;
  const byProg = new Map<string, typeof grades>();
  for (const g of grades) byProg.set(g.programme_id, [...(byProg.get(g.programme_id) ?? []), g]);
  const lastOf = (pid: string) => byProg.get(pid)!.at(-1)!;
  const ret = s.retention / 100;
  const planGrades: K12PlanGrade[] = grades.map((g) => {
    const mine = byProg.get(g.programme_id)!;
    const i = mine.indexOf(g);
    let feeder: (typeof grades)[number] | undefined = i > 0 ? mine[i - 1] : undefined;
    if (!feeder) {
      // the last grade of a programme of the same family, one grade below
      feeder = [...byProg.keys()]
        .filter((pid) => pid !== g.programme_id)
        .map(lastOf)
        .find((l) => FAMILY(l.preset) === FAMILY(g.preset) && l.number === g.number - 1);
    }
    // an entry grade takes this year's number of new students unless the school sets it; a grade
    // whose feeder has no enrolment this year (data not there) keeps its own number
    const set = s.intake[g.id];
    const estimated = (!feeder && set === undefined) || (!!feeder && feeder.now === 0 && g.now > 0);
    const intake = set ?? (!feeder ? g.now : 0);
    const carried = !feeder ? 0 : feeder.now === 0 && g.now > 0 ? g.now * ret : feeder.now * ret;
    return {
      programme: shortOf(g.preset, g.programme),
      gradeId: g.id,
      label: g.label,
      number: g.number,
      now: g.now,
      next: Math.round(carried + intake),
      intake,
      estimated,
      entry: !feeder,
      last: lastOf(g.programme_id).id === g.id,
    };
  });
  const gradeById = new Map(planGrades.map((g) => [g.gradeId, g]));
  // lines: grade × subject of this year's classes
  const set = new Map(s.lines.map((l) => [`${l.gradeId ?? ""}|${l.subjectId}`, l]));
  const lineMap = new Map<string, { area: ReturnType<typeof areaOf>; line: K12PlanLine }>();
  for (const k of classes) {
    const key = `${k.grade_id ?? ""}|${k.subject_id}`;
    const x = lineMap.get(key) ?? {
      area: areaOf(k),
      line: {
        gradeId: k.grade_id,
        grade: k.grade_id ? (gradeById.get(k.grade_id)?.label ?? "—") : "—",
        subjectId: k.subject_id,
        subject: k.subject,
        classesNow: 0,
        periodsNow: 0,
        suggested: 0,
        classes: 0,
        periods: 0,
        set: false,
      },
    };
    x.line.classesNow++;
    x.line.periodsNow += perClass.get(k.class_id)?.periods ?? 0;
    lineMap.set(key, x);
  }
  for (const [key, { line }] of lineMap) {
    const g = line.gradeId ? gradeById.get(line.gradeId) : undefined;
    const per = line.classesNow ? line.periodsNow / line.classesNow : 0;
    line.suggested =
      g && g.now > 0
        ? g.next > 0
          ? Math.max(1, Math.round((line.classesNow * g.next) / g.now))
          : 0
        : line.classesNow;
    const own = set.get(key);
    line.classes = own ? own.classes : line.suggested;
    line.periods = r1(own ? own.periods : per);
    line.periodsNow = r1(per);
    line.set = !!own;
  }
  // teachers: next year's standard, periods by group
  const staff = new Map(s.staff.map((x) => [x.teacherId, x]));
  const tPer = new Map<string, Map<string, number>>();
  for (const k of classes) {
    if (!k.teacher_id) continue;
    const m = tPer.get(k.teacher_id) ?? new Map<string, number>();
    const a = areaOf(k).key;
    m.set(a, (m.get(a) ?? 0) + (perClass.get(k.class_id)?.periods ?? 0));
    tPer.set(k.teacher_id, m);
  }
  const teachers = view.teachers.map((t) => {
    const m = tPer.get(t.teacherId) ?? new Map<string, number>();
    const own = staff.get(t.teacherId);
    return {
      teacherId: t.teacherId,
      name: t.name,
      fte: t.fte,
      periods: t.periods,
      areas: [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k),
      leaving: own?.leaving ?? false,
      nextFte: own?.fte ?? null,
      m,
    };
  });
  const areaKeys = new Map<string, { programme: string; group: string }>();
  for (const { area } of lineMap.values()) areaKeys.set(area.key, area);
  let supplyNow = 0;
  const areas: K12PlanArea[] = [...areaKeys.entries()].map(([key, a]) => {
    const lines = [...lineMap.values()]
      .filter((x) => x.area.key === key)
      .map((x) => x.line)
      .sort(
        (p, q) =>
          (gradeById.get(p.gradeId ?? "")?.number ?? 99) -
            (gradeById.get(q.gradeId ?? "")?.number ?? 99) || p.subject.localeCompare(q.subject),
      );
    const demandNow = r1(lines.reduce((x, l) => x + l.periodsNow * l.classesNow, 0));
    const demand = r1(lines.reduce((x, l) => x + l.periods * l.classes, 0));
    let supply = 0;
    const ts: K12PlanArea["teachers"] = [];
    for (const t of teachers) {
      const p = t.m.get(key);
      if (!p) continue;
      const share = p / [...t.m.values()].reduce((x, y) => x + y, 0);
      supplyNow += standard * t.fte * share;
      ts.push({ teacherId: t.teacherId, name: t.name, periods: r1(p), leaving: t.leaving });
      if (t.leaving) continue;
      const all = [...t.m.values()].reduce((x, y) => x + y, 0);
      supply += all > 0 ? (standard * (t.nextFte ?? t.fte) * p) / all : 0;
    }
    const hired = s.hires.filter((h) => h.area === key).reduce((x, h) => x + standard * h.fte, 0);
    const gap = demand - supply - hired;
    return {
      key,
      programme: a.programme,
      group: a.group,
      demandNow,
      demand,
      supply: r1(supply),
      hired: r1(hired),
      gap: r1(gap),
      fte: standard > 0 ? r1(gap / standard) : 0,
      lines,
      teachers: ts.sort((p, q) => q.periods - p.periods || p.name.localeCompare(q.name)),
    };
  });
  const sum = (f: (a: K12PlanArea) => number) => r1(areas.reduce((x, a) => x + f(a), 0));
  const fteNow = standard > 0 ? r1((sum((a) => a.demandNow) - supplyNow) / standard) : 0;
  areas.sort((p, q) => q.gap - p.gap || p.key.localeCompare(q.key));
  const gap = sum((a) => a.gap);
  return {
    scenario: s,
    standard,
    grades: planGrades,
    // a group with nothing to teach and nobody in it says nothing
    areas: areas.filter((a) => a.demand > 0 || a.demandNow > 0 || a.supply > 0 || a.hired > 0),
    teachers: teachers.map(({ m: _m, ...t }) => t),
    totals: {
      studentsNow: planGrades.reduce((x, g) => x + g.now, 0),
      students: planGrades.reduce((x, g) => x + g.next, 0),
      demandNow: sum((a) => a.demandNow),
      demand: sum((a) => a.demand),
      supply: sum((a) => a.supply),
      hired: sum((a) => a.hired),
      gap,
      fte: standard > 0 ? r1(gap / standard) : 0,
      fteNow,
      leaving: teachers.filter((t) => t.leaving).length,
      hireFte: r1(s.hires.reduce((x, h) => x + h.fte, 0)),
      short: areas.filter((a) => a.fte >= 0.5).length,
    },
  };
}

export function registerWorkforcePlan(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const gate = async (c: Caller) => (await isK12(c)) && may(c);

  app.secured("GET", "/v1/workforce/k12/scenarios", async (caller, _req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ error: "not_found" });
    return caller.tenant(async (tx) => {
      const rows = await tx
        .selectFrom("k12_wf_scenario")
        .selectAll()
        .orderBy("chosen", "desc")
        .orderBy("updated_at", "desc")
        .execute();
      const out: K12ScenarioSummary[] = [];
      for (const r of rows) {
        const p = await planOf(tx, caller, toScenario(r));
        out.push({
          id: r.id,
          name: r.name,
          chosen: r.chosen,
          updatedBy: r.updated_name,
          updatedAt: r.updated_at.toISOString(),
          fte: p.totals.fte,
        });
        if (out.length >= 12) break;
      }
      return { scenarios: out, total: rows.length };
    });
  });

  app.secured("GET", "/v1/workforce/k12/scenarios/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await gate(caller)) || !UUID.test(id))
      return reply.code(404).send({ error: "not_found" });
    const v = await caller.tenant(async (tx) => {
      const r = await tx
        .selectFrom("k12_wf_scenario")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return r ? planOf(tx, caller, toScenario(r)) : null;
    });
    return v ?? reply.code(404).send({ error: "not_found" });
  });

  const denied = (resource: Record<string, unknown>) => ({
    status: 403,
    body: { ok: false, reason: "access_policy" },
    audit: {
      action: "workforce:manage",
      resource,
      outcome: "denied" as const,
      reason: "access_policy",
    },
  });

  // a new scenario: empty (this year carried over), or a copy of another
  app.secured("POST", "/v1/workforce/k12/scenarios", async (caller, req, reply) => {
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = z
      .object({
        name: z.string().trim().min(1).max(80),
        copyOf: z.string().regex(UUID).optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return caller.write<unknown>("POST /v1/workforce/k12/scenarios", b, async (tx) => {
      if (!may(caller)) return denied({ scenario: "new" });
      if (
        Number(
          (
            await tx
              .selectFrom("k12_wf_scenario")
              .select((e) => e.fn.countAll().as("n"))
              .executeTakeFirst()
          )?.n ?? 0,
        ) >= 30
      )
        return {
          status: 422,
          body: { ok: false, reason: "too_many" },
          audit: {
            action: "workforce:manage",
            resource: { scenario: "new" },
            outcome: "denied" as const,
            reason: "too_many",
          },
        };
      const from = b.copyOf
        ? await tx
            .selectFrom("k12_wf_scenario")
            .selectAll()
            .where("id", "=", b.copyOf)
            .executeTakeFirst()
        : undefined;
      if (b.copyOf && !from)
        return {
          status: 404,
          body: { ok: false, reason: "not_found" },
          audit: {
            action: "workforce:manage",
            resource: { scenario: b.copyOf },
            outcome: "denied" as const,
            reason: "not_found",
          },
        };
      const id = crypto.randomUUID();
      const at = new Date(caller.now());
      const who = await actorName(tx, caller);
      await tx
        .insertInto("k12_wf_scenario")
        .values({
          org_id: caller.ctx.orgId,
          id,
          name: b.name,
          note: from?.note ?? null,
          retention: from ? String(from.retention) : "95",
          intake: JSON.stringify(from?.intake ?? {}),
          lines: JSON.stringify(from?.lines ?? []),
          staff: JSON.stringify(from?.staff ?? []),
          hires: JSON.stringify(from?.hires ?? []),
          chosen: false,
          created_by: caller.ctx.principalId,
          created_at: at,
          updated_by: caller.ctx.principalId,
          updated_name: who,
          updated_at: at,
        })
        .execute();
      return {
        status: 200,
        body: { ok: true, id },
        audit: {
          action: "workforce:manage",
          resource: { scenario: id },
          outcome: "allowed" as const,
          after: b,
        },
      };
    });
  });

  app.secured("PUT", "/v1/workforce/k12/scenarios/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller)) || !UUID.test(id))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = ScenarioBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b: K12ScenarioInput = B.data;
    return caller.write<unknown>(
      "PUT /v1/workforce/k12/scenarios/:id",
      { id, ...b },
      async (tx) => {
        const resource = { scenario: id };
        if (!may(caller)) return denied(resource);
        const no = (reason: string, status = 422) => ({
          status,
          body: { ok: false, reason },
          audit: { action: "workforce:manage", resource, outcome: "denied" as const, reason },
        });
        if (
          !(await tx
            .selectFrom("k12_wf_scenario")
            .select("id")
            .where("id", "=", id)
            .executeTakeFirst())
        )
          return no("not_found", 404);
        // what the scenario names must be this school's
        const grades = new Set(
          (await tx.selectFrom("k12_grade").select("id").execute()).map((g) => g.id),
        );
        const subjects = new Set(
          (await tx.selectFrom("k12_subject").select("id").execute()).map((g) => g.id),
        );
        const teachers = new Set(
          (await tx.selectFrom("teacher").select("id").execute()).map((g) => g.id),
        );
        if (
          Object.keys(b.intake).some((g) => !grades.has(g)) ||
          b.lines.some(
            (l) => (l.gradeId && !grades.has(l.gradeId)) || !subjects.has(l.subjectId),
          ) ||
          b.staff.some((x) => !teachers.has(x.teacherId))
        )
          return no("unknown");
        if (new Set(b.hires.map((h) => h.id)).size !== b.hires.length) return no("duplicate");
        if (b.chosen)
          await tx
            .updateTable("k12_wf_scenario")
            .set({ chosen: false })
            .where("chosen", "=", true)
            .where("id", "<>", id)
            .execute();
        await tx
          .updateTable("k12_wf_scenario")
          .set({
            name: b.name,
            note: b.note || null,
            retention: String(b.retention),
            // only what is not as now is kept
            intake: JSON.stringify(
              Object.fromEntries(Object.entries(b.intake).filter(([, n]) => n > 0)),
            ),
            lines: JSON.stringify(b.lines),
            staff: JSON.stringify(b.staff.filter((x) => x.leaving || x.fte !== null)),
            hires: JSON.stringify(b.hires),
            chosen: b.chosen,
            updated_by: caller.ctx.principalId,
            updated_name: await actorName(tx, caller),
            updated_at: new Date(caller.now()),
          })
          .where("id", "=", id)
          .execute();
        return {
          status: 200,
          body: { ok: true },
          audit: {
            action: "workforce:manage",
            resource,
            outcome: "allowed" as const,
            after: {
              name: b.name,
              lines: b.lines.length,
              staff: b.staff.length,
              hires: b.hires.length,
            },
          },
        };
      },
    );
  });

  app.secured("DELETE", "/v1/workforce/k12/scenarios/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller)) || !UUID.test(id))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    return caller.write<unknown>("DELETE /v1/workforce/k12/scenarios/:id", { id }, async (tx) => {
      const resource = { scenario: id };
      if (!may(caller)) return denied(resource);
      const gone = await tx.deleteFrom("k12_wf_scenario").where("id", "=", id).executeTakeFirst();
      if (!Number(gone.numDeletedRows))
        return {
          status: 404,
          body: { ok: false, reason: "not_found" },
          audit: {
            action: "workforce:manage",
            resource,
            outcome: "denied" as const,
            reason: "not_found",
          },
        };
      return {
        status: 200,
        body: { ok: true },
        audit: { action: "workforce:manage", resource, outcome: "allowed" as const },
      };
    });
  });
}
