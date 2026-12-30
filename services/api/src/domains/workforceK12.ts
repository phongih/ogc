/*
 * WF-1 (owner 30/12): teacher load of a K-12 school, after EduOS's Workforce › Teacher Load (code
 * only). Load = periods a week in the timetable, read on demand, never stored:
 *  - each current year's timetable in force today (else the latest begun, else the first);
 *  - a class's periods = its slots; a rotation of N days counted as an average week
 *    (slots × teaching weekdays / N);
 *  - a teacher's periods = the distinct (timetable, day, period) of the classes they are the class
 *    teacher of (a SL / HL pair taught together counts once), as EduOS counts;
 *  - periods / year = periods a week × teaching weeks (the school's number, or the year's
 *    weekdays without holidays / 5);
 *  - each teacher's standard = school standard × FTE (EduOS: 32; part-time 0.5 → 16); bands:
 *    over > standard, meet ≥ minimum, under ≥ shortage line, shortage below; no period = none.
 * Co-teachers, homerooms and academic roles show beside the load and do not add to it. SUGGEST
 * ONLY: nothing is assigned here.
 */
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  K12_WORKFORCE_DEFAULTS,
  type K12LoadBand,
  type K12TeacherLoad,
  type K12WorkforceSettings,
  type K12WorkforceView,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";

const r1 = (x: number) => Math.round(x * 10) / 10;
const SHORT: Record<string, string> = {
  ib_pyp: "PYP",
  ib_myp: "MYP",
  ib_dp: "DP",
  gdpt_primary: "MOET",
  gdpt_lower: "MOET",
  gdpt_upper: "MOET",
  cambridge: "Cambridge",
};
const shortOf = (preset: string, name: string) =>
  SHORT[preset] ?? (/\bAP\b/.test(name) ? "AP" : name);
const POSITION: Record<string, string> = {
  academic_manager: "Academic Manager",
  coordinator: "Coordinator",
  qa: "QA",
  subject_lead: "Subject Lead",
};

async function settingsOf(tx: TenantTx): Promise<K12WorkforceSettings> {
  const s = await tx.selectFrom("k12_workforce_setting").selectAll().executeTakeFirst();
  return s
    ? { standard: s.standard, minimum: s.minimum, shortage: s.shortage, weeks: s.weeks }
    : { ...K12_WORKFORCE_DEFAULTS };
}

export function bandOf(
  periods: number,
  standard: number,
  minimum: number,
  shortage: number,
): K12LoadBand {
  if (periods <= 0) return "none";
  if (periods > standard) return "over";
  if (periods >= minimum) return "meet";
  if (periods >= shortage) return "under";
  return "shortage";
}

export async function k12Workforce(tx: TenantTx, c: Caller): Promise<K12WorkforceView> {
  const st = await settingsOf(tx);
  const today = new Date(c.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const classes = (
    await sql<{
      class_id: string;
      name: string;
      teacher_id: string | null;
      preset: string;
      programme: string;
      year_id: string;
      students: number;
    }>`
      select k.class_id, c.name, c.teacher_id, g.preset, g.name as programme, y.id as year_id,
             (select count(*) from roster r where r.class_id = k.class_id)::int as students
        from k12_class k join class c on c.id = k.class_id
        join k12_year y on y.id = k.year_id and y.is_current
        join k12_programme g on g.id = y.programme_id`.execute(tx)
  ).rows;
  // one timetable per current year: in force today, else the latest begun, else the first
  const tts = (
    await sql<{
      id: string;
      year_id: string;
      cycle: string;
      weekdays: number[];
      cycle_days: number;
    }>`
      select distinct on (t.year_id) t.id, t.year_id, t.cycle, t.weekdays, t.cycle_days
        from k12_timetable t join k12_year y on y.id = t.year_id and y.is_current
       order by t.year_id,
                (${today}::date between t.starts_on and t.ends_on) desc,
                (t.starts_on <= ${today}::date) desc,
                case when t.starts_on <= ${today}::date then t.starts_on end desc nulls last,
                t.starts_on`.execute(tx)
  ).rows;
  const factor = new Map(
    tts.map((t) => [
      t.id,
      t.cycle === "rotation" && t.cycle_days > 0 ? (t.weekdays?.length || 5) / t.cycle_days : 1,
    ]),
  );
  const slots = tts.length
    ? (
        await sql<{ timetable_id: string; day: number; period_id: string; class_id: string }>`
          select timetable_id, day, period_id, class_id from k12_slot
           where timetable_id in (${sql.join(tts.map((t) => t.id))})`.execute(tx)
      ).rows
    : [];
  // teaching weeks per year: the school's number, or the year's weekdays without holidays / 5
  const weeksOf = new Map<string, number>();
  if (st.weeks === null) {
    for (const w of (
      await sql<{ year_id: string; days: number }>`
        select y.id as year_id,
               (select count(*) from generate_series(y.starts_on, y.ends_on, interval '1 day') d
                 where extract(isodow from d) < 6
                   and not exists (select 1 from k12_holiday h
                                    where h.year_id = y.id and d::date between h.starts_on and h.ends_on))::int as days
          from k12_year y where y.is_current`.execute(tx)
    ).rows)
      weeksOf.set(w.year_id, w.days / 5);
  }
  const weeks = (yearId: string) => st.weeks ?? weeksOf.get(yearId) ?? 35;
  const perClass = new Map<string, { periods: number; keys: string[]; year: string }>();
  const ttYear = new Map(tts.map((t) => [t.id, t.year_id]));
  for (const s of slots) {
    const x = perClass.get(s.class_id) ?? {
      periods: 0,
      keys: [],
      year: ttYear.get(s.timetable_id)!,
    };
    x.periods += factor.get(s.timetable_id) ?? 1;
    x.keys.push(`${s.timetable_id}|${s.day}|${s.period_id}`);
    perClass.set(s.class_id, x);
  }
  const teachers = (
    await sql<{ id: string; name: string; principal_id: string | null }>`
      select t.id, t.name, t.principal_id from teacher t
       where not exists (select 1 from member_removed r where r.principal_id in (t.id, coalesce(t.principal_id, t.id)))
       order by t.name`.execute(tx)
  ).rows;
  const co = (
    await sql<{
      class_id: string;
      teacher_id: string;
      role: "co_teacher" | "observer" | "student_teacher";
    }>`
      select x.class_id, x.teacher_id, x.role from k12_class_teacher x
        join k12_class k on k.class_id = x.class_id
        join k12_year y on y.id = k.year_id and y.is_current`.execute(tx)
  ).rows;
  const fte = new Map(
    (await tx.selectFrom("k12_teacher_contract").select(["teacher_id", "fte"]).execute()).map(
      (r) => [r.teacher_id, Number(r.fte)],
    ),
  );
  const homerooms = (
    await sql<{ teacher_id: string; name: string }>`
      select h.teacher_id, h.name from k12_homeroom h join k12_year y on y.id = h.year_id and y.is_current
       where h.teacher_id is not null order by h.name`.execute(tx)
  ).rows;
  const positions = (
    await sql<{
      principal_id: string;
      kind: string;
      programme: string | null;
      subject_group: string | null;
      moet: boolean;
    }>`
      select p.principal_id, p.kind, g.name as programme, p.subject_group, p.moet
        from k12_position p left join k12_programme g on g.id = p.programme_id
       where p.ended_at is null`.execute(tx)
  ).rows;
  const classById = new Map(classes.map((k) => [k.class_id, k]));
  const out: K12TeacherLoad[] = teachers.map((t) => {
    const f = fte.get(t.id) ?? 1;
    const standard = r1(st.standard * f);
    const minimum = r1(st.minimum * f);
    const shortage = r1(st.shortage * f);
    const mine = classes.filter((k) => k.teacher_id === t.id);
    const keys = new Map<string, number>();
    let year = 0;
    for (const k of mine) {
      const p = perClass.get(k.class_id);
      if (!p) continue;
      for (const key of p.keys) keys.set(key, factor.get(key.split("|")[0]!) ?? 1);
    }
    const periods = r1([...keys.values()].reduce((a, b) => a + b, 0));
    const rows: K12TeacherLoad["classes"] = [
      ...mine.map((k) => ({ k, role: "teacher" as const })),
      ...co
        .filter((x) => x.teacher_id === t.id && classById.has(x.class_id))
        .map((x) => ({ k: classById.get(x.class_id)!, role: x.role })),
    ].map(({ k, role }) => {
      const p = perClass.get(k.class_id)?.periods ?? 0;
      const py = Math.round(p * weeks(k.year_id));
      if (role === "teacher") year += py;
      return {
        classId: k.class_id,
        name: k.name,
        programme: shortOf(k.preset, k.programme),
        role,
        periods: r1(p),
        periodsYear: py,
        students: k.students,
      };
    });
    rows.sort(
      (a, b) =>
        (a.role === "teacher" ? 0 : 1) - (b.role === "teacher" ? 0 : 1) || b.periods - a.periods,
    );
    const hr = homerooms.filter((h) => h.teacher_id === t.id).map((h) => h.name);
    const pid = t.principal_id ?? t.id;
    const duties = positions
      .filter((p) => p.principal_id === pid)
      .map((p) =>
        [POSITION[p.kind] ?? p.kind, p.moet ? "MOET" : p.programme, p.subject_group]
          .filter(Boolean)
          .join(" · "),
      );
    return {
      teacherId: t.id,
      name: t.name,
      fte: f,
      standard,
      minimum,
      shortage,
      periods,
      periodsYear: year,
      pct: standard > 0 && periods > 0 ? Math.round((periods / standard) * 100) : null,
      band: bandOf(periods, standard, minimum, shortage),
      programmes: [...new Set(rows.map((r) => r.programme))].sort(),
      homeroom: hr.length ? hr.join(", ") : null,
      duties,
      students: rows.filter((r) => r.role === "teacher").reduce((a, r) => a + r.students, 0),
      classes: rows,
    };
  });
  out.sort((a, b) => b.periods - a.periods || a.name.localeCompare(b.name));
  const teaching = out.filter((x) => x.band !== "none");
  const totalPeriods = r1(teaching.reduce((a, x) => a + x.periods, 0));
  const totalStandard = r1(teaching.reduce((a, x) => a + x.standard, 0));
  const bands = { over: 0, meet: 0, under: 0, shortage: 0, none: 0 } as Record<K12LoadBand, number>;
  for (const x of out) bands[x.band]++;
  return {
    settings: st,
    canManage:
      c.ctx.role === "staff" && authorize(c.ctx, "workforce:manage", { orgId: c.ctx.orgId }).allow,
    totalPeriods,
    totalStandard,
    utilizationPct:
      totalStandard > 0 ? Math.round((totalPeriods / totalStandard) * 1000) / 10 : null,
    bands,
    teachers: out,
    unscheduled: classes.filter((k) => !perClass.has(k.class_id)).length,
  };
}

export function registerK12Workforce(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  app.secured("GET", "/v1/workforce/k12", async (caller, _req, reply) => {
    if (caller.ctx.role !== "staff" || !(await isK12(caller)))
      return reply.code(404).send({ error: "not_found" });
    return caller.tenant((tx) => k12Workforce(tx, caller));
  });

  const write = async (
    caller: Caller,
    route: string,
    body: unknown,
    resource: Record<string, unknown>,
    run: (tx: TenantTx) => Promise<string | null>,
  ) =>
    caller.write<unknown>(route, body, async (tx) => {
      const may =
        caller.ctx.role === "staff" &&
        authorize(caller.ctx, "workforce:manage", { orgId: caller.ctx.orgId }).allow;
      if (!may)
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
      const bad = await run(tx);
      if (bad)
        return {
          status: bad === "not_found" ? 404 : 422,
          body: { ok: false, reason: bad },
          audit: { action: "workforce:manage", resource, outcome: "denied" as const, reason: bad },
        };
      return {
        status: 200,
        body: { ok: true },
        audit: { action: "workforce:manage", resource, outcome: "allowed" as const, after: body },
      };
    });

  app.secured("PUT", "/v1/workforce/k12/settings", async (caller, req, reply) => {
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = z
      .object({
        standard: z.number().int().min(5).max(60),
        minimum: z.number().int().min(1).max(60),
        shortage: z.number().int().min(0).max(60),
        weeks: z.number().int().min(20).max(52).nullable(),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    if (!(b.shortage < b.minimum && b.minimum <= b.standard))
      return reply.code(422).send({ ok: false, reason: "order" });
    return write(caller, "PUT /v1/workforce/k12/settings", b, { settings: "k12" }, async (tx) => {
      const v = { ...b, updated_by: caller.ctx.principalId, updated_at: new Date(caller.now()) };
      await tx
        .insertInto("k12_workforce_setting")
        .values({ org_id: caller.ctx.orgId, ...v })
        .onConflict((oc) => oc.column("org_id").doUpdateSet(v))
        .execute();
      return null;
    });
  });

  app.secured("PUT", "/v1/workforce/k12/teachers/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = z
      .object({ fte: z.number().min(0.05).max(1), note: z.string().trim().max(200).optional() })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return write(
      caller,
      "PUT /v1/workforce/k12/teachers/:id",
      { id, ...b },
      { teacher: id },
      async (tx) => {
        if (!(await tx.selectFrom("teacher").select("id").where("id", "=", id).executeTakeFirst()))
          return "not_found";
        const v = {
          fte: Math.round(b.fte * 100) / 100,
          note: b.note || null,
          updated_by: caller.ctx.principalId,
          updated_at: new Date(caller.now()),
        };
        await tx
          .insertInto("k12_teacher_contract")
          .values({ org_id: caller.ctx.orgId, teacher_id: id, ...v })
          .onConflict((oc) => oc.columns(["org_id", "teacher_id"]).doUpdateSet(v))
          .execute();
        return null;
      },
    );
  });
}
