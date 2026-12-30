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
 *
 * WF-2a (owner 30/12), after EduOS: B = other duties in periods a week at the school's rates —
 * read from OGC (homerooms, academic roles, the IB Manager's advisors, co-teaching) or entered by
 * hand. B shows beside A and never moves the band: the school decides case by case, and its
 * exception (periods added, or one B duty moved in) is what counts in A. Subject areas: the
 * periods each subject group needs against its teachers, and subjects with one teacher only.
 */
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  K12_WORKFORCE_DEFAULTS,
  K12_DUTY_DEFAULTS,
  type K12DutyLine,
  type K12DutyRate,
  type K12LoadBand,
  type K12SubjectArea,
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
export const shortOf = (preset: string, name: string) =>
  SHORT[preset] ?? (/\bAP\b/.test(name) ? "AP" : name);
const POSITION: Record<string, string> = {
  academic_manager: "Academic Manager",
  coordinator: "Coordinator",
  qa: "QA",
  subject_lead: "Subject Lead",
};

const ADVISOR_ROLES = ["cas", "ee", "tok", "ce", "pp", "cp", "exhibition", "advisor"] as const;
const CODE = /^[a-z_]{2,30}$/;

export async function ratesOf(tx: TenantTx): Promise<K12DutyRate[]> {
  const rows = await tx.selectFrom("k12_duty_rate").selectAll().orderBy("code").execute();
  const by = new Map(rows.map((r) => [r.code, r]));
  const one = (d: K12DutyRate): K12DutyRate => {
    const r = by.get(d.code);
    return r
      ? {
          ...d,
          label: r.label,
          unit: r.unit as K12DutyRate["unit"],
          periods: Number(r.periods),
          active: r.active,
        }
      : d;
  };
  const known = new Set(K12_DUTY_DEFAULTS.map((d) => d.code));
  return [
    ...K12_DUTY_DEFAULTS.map(one),
    ...rows
      .filter((r) => !known.has(r.code))
      .map((r) => ({
        code: r.code,
        label: r.label,
        unit: r.unit as K12DutyRate["unit"],
        periods: Number(r.periods),
        active: r.active,
        auto: false,
      })),
  ];
}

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

export type BaseClass = {
  class_id: string;
  name: string;
  teacher_id: string | null;
  preset: string;
  programme: string;
  programme_id: string;
  year_id: string;
  grade_id: string | null;
  students: number;
  subject_id: string;
  subject: string;
  group_name: string;
};

export async function k12Workforce(tx: TenantTx, c: Caller): Promise<K12WorkforceView> {
  return (await workforceBase(tx, c)).view;
}

/** the view, with the classes and their periods a week (WF-2b plans from these) */
export async function workforceBase(
  tx: TenantTx,
  c: Caller,
): Promise<{
  view: K12WorkforceView;
  classes: BaseClass[];
  perClass: Map<string, { periods: number }>;
}> {
  const st = await settingsOf(tx);
  const today = new Date(c.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const classes = (
    await sql<BaseClass>`
      select k.class_id, c.name, c.teacher_id, g.preset, g.name as programme, g.id as programme_id,
             y.id as year_id, k.grade_id,
             (select count(*) from roster r where r.class_id = k.class_id)::int as students,
             s.id as subject_id, s.name as subject, s.group_name
        from k12_class k join class c on c.id = k.class_id
        join k12_subject s on s.id = k.subject_id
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
  const rates = await ratesOf(tx);
  const rate = new Map(rates.filter((r) => r.active).map((r) => [r.code, r]));
  const advisors = (
    await sql<{ teacher_id: string; role: string; n: number }>`
      select a.teacher_id, a.role, count(*)::int as n
        from k12_advisor a join k12_year y on y.id = a.year_id and y.is_current
       where a.role <> 'homeroom'
       group by a.teacher_id, a.role`.execute(tx)
  ).rows;
  const items = await tx.selectFrom("k12_duty_item").selectAll().orderBy("set_at").execute();
  const exceptions = new Map(
    (await tx.selectFrom("k12_load_exception").selectAll().execute()).map((e) => [e.teacher_id, e]),
  );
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
    // B: other duties at the school's rates
    const ex = exceptions.get(t.id);
    const lines: K12DutyLine[] = [];
    const auto = (code: string, count: number, detail: string | null) => {
      const r = rate.get(code);
      if (!r || count <= 0) return;
      const quantity = count;
      lines.push({
        key: `auto:${code}`,
        code,
        label: r.label,
        source: "auto",
        quantity: r1(quantity),
        unit: r.unit,
        rate: r.periods,
        periods: r1(quantity * r.periods),
        detail,
        note: null,
        inA: false,
      });
    };
    auto("homeroom", hr.length, hr.join(", ") || null);
    for (const k of ["academic_manager", "coordinator", "subject_lead", "qa"]) {
      const mineP = positions.filter((p) => p.principal_id === pid && p.kind === k);
      auto(
        k,
        mineP.length,
        mineP
          .map((p) => [p.moet ? "MOET" : p.programme, p.subject_group].filter(Boolean).join(" · "))
          .filter(Boolean)
          .join(", ") || null,
      );
    }
    for (const role of ADVISOR_ROLES) {
      const a = advisors.find((x) => x.teacher_id === t.id && x.role === role);
      if (!a) continue;
      const r = rate.get(role);
      if (!r) continue;
      const q = r.unit === "student" ? a.n : 1;
      lines.push({
        key: `auto:${role}`,
        code: role,
        label: r.label,
        source: "auto",
        quantity: q,
        unit: r.unit,
        rate: r.periods,
        periods: r1(q * r.periods),
        detail: `${a.n}`,
        note: null,
        inA: false,
      });
    }
    const coRows = rows.filter((r) => r.role === "co_teacher");
    const coRate = rate.get("co_teaching");
    if (coRate && coRows.length) {
      const q =
        coRate.unit === "period" ? coRows.reduce((a, r) => a + r.periods, 0) : coRows.length;
      lines.push({
        key: "auto:co_teaching",
        code: "co_teaching",
        label: coRate.label,
        source: "auto",
        quantity: r1(q),
        unit: coRate.unit,
        rate: coRate.periods,
        periods: r1(q * coRate.periods),
        detail: coRows.map((r) => r.name).join(", "),
        note: null,
        inA: false,
      });
    }
    for (const it of items.filter((i) => i.teacher_id === t.id)) {
      const r = rates.find((x) => x.code === it.code);
      const per = r?.periods ?? 0;
      const q = Number(it.quantity);
      lines.push({
        key: `item:${it.id}`,
        code: it.code,
        label: it.label || r?.label || it.code,
        source: "manual",
        quantity: q,
        unit: r?.unit ?? "each",
        rate: per,
        periods: r1(q * per),
        detail: null,
        note: it.note,
        inA: false,
      });
    }
    for (const l of lines) if (ex?.source && ex.source === l.key) l.inA = true;
    const bPeriods = r1(lines.filter((l) => !l.inA).reduce((a, l) => a + l.periods, 0));
    const aPeriods = r1(periods + (ex ? Number(ex.periods) : 0));
    return {
      teacherId: t.id,
      name: t.name,
      fte: f,
      standard,
      minimum,
      shortage,
      periods,
      aPeriods,
      exception: ex
        ? {
            periods: Number(ex.periods),
            source: ex.source,
            note: ex.note,
            by: ex.set_name,
            at: ex.set_at.toISOString(),
          }
        : null,
      dutyLines: lines,
      bPeriods,
      periodsYear: year,
      pct: standard > 0 && aPeriods > 0 ? Math.round((aPeriods / standard) * 100) : null,
      band: bandOf(aPeriods, standard, minimum, shortage),
      programmes: [...new Set(rows.map((r) => r.programme))].sort(),
      homeroom: hr.length ? hr.join(", ") : null,
      duties,
      students: rows.filter((r) => r.role === "teacher").reduce((a, r) => a + r.students, 0),
      classes: rows,
    };
  });
  out.sort((a, b) => b.aPeriods - a.aPeriods || a.name.localeCompare(b.name));
  const teaching = out.filter((x) => x.band !== "none");
  const totalPeriods = r1(teaching.reduce((a, x) => a + x.aPeriods, 0));
  const totalStandard = r1(teaching.reduce((a, x) => a + x.standard, 0));
  const bands = { over: 0, meet: 0, under: 0, shortage: 0, none: 0 } as Record<K12LoadBand, number>;
  for (const x of out) bands[x.band]++;
  const view: K12WorkforceView = {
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
    rates,
    totalB: r1(out.reduce((a, x) => a + x.bPeriods, 0)),
    areas: subjectAreas(classes, perClass, out),
  };
  return { view, classes, perClass };
}

/** the name of who acts: staff name, else teacher name, else the principal id */
export async function actorName(tx: TenantTx, c: Caller): Promise<string> {
  const staff = await tx
    .selectFrom("staff_member")
    .select("display_name")
    .where("principal_id", "=", c.ctx.principalId)
    .executeTakeFirst();
  const teacher = staff
    ? null
    : await tx
        .selectFrom("teacher")
        .select("name")
        .where((w) =>
          w.or([w("id", "=", c.ctx.principalId), w("principal_id", "=", c.ctx.principalId)]),
        )
        .executeTakeFirst();
  return (staff?.display_name ?? teacher?.name ?? c.ctx.principalId).slice(0, 120);
}

/** the subject group of a class; ManageBac's container "Subject groups" (MYP) is no group */
export function areaOf(k: {
  preset: string;
  programme: string;
  group_name: string;
  subject: string;
}): { key: string; programme: string; group: string } {
  const g = k.group_name.trim();
  const group = !g || /^subject groups?$/i.test(g) ? k.subject : g;
  const programme = shortOf(k.preset, k.programme);
  return { key: `${programme} · ${group}`, programme, group };
}

/** WF-2a: the periods each subject group needs against its teachers; subjects with one teacher */
export function subjectAreas(
  classes: {
    class_id: string;
    teacher_id: string | null;
    preset: string;
    programme: string;
    subject_id: string;
    subject: string;
    group_name: string;
  }[],
  perClass: Map<string, { periods: number }>,
  teachers: K12TeacherLoad[],
): K12WorkforceView["areas"] {
  const tById = new Map(teachers.map((x) => [x.teacherId, x]));
  // a teacher's periods over all their classes (the share in a group is taken from this)
  const sumOf = new Map<string, number>();
  for (const k of classes)
    if (k.teacher_id)
      sumOf.set(
        k.teacher_id,
        (sumOf.get(k.teacher_id) ?? 0) + (perClass.get(k.class_id)?.periods ?? 0),
      );
  const groups = new Map<string, typeof classes>();
  for (const k of classes) {
    const key = areaOf(k).key;
    groups.set(key, [...(groups.get(key) ?? []), k]);
  }
  const areas: K12SubjectArea[] = [...groups.entries()].map(([key, ks]) => {
    const first = ks[0]!;
    const per = new Map<string, number>();
    for (const k of ks)
      if (k.teacher_id && tById.has(k.teacher_id))
        per.set(
          k.teacher_id,
          (per.get(k.teacher_id) ?? 0) + (perClass.get(k.class_id)?.periods ?? 0),
        );
    let capacity = 0;
    for (const [id, p] of per) {
      const all = sumOf.get(id) ?? 0;
      capacity += all > 0 ? (tById.get(id)!.standard * p) / all : 0;
    }
    const staffedPeriods = [...per.values()].reduce((a, b) => a + b, 0);
    const subjects = new Map<string, typeof classes>();
    for (const k of ks) subjects.set(k.subject_id, [...(subjects.get(k.subject_id) ?? []), k]);
    return {
      key,
      programme: areaOf(first).programme,
      group: areaOf(first).group,
      classes: ks.length,
      unstaffed: ks.filter((k) => !k.teacher_id || !tById.has(k.teacher_id)).length,
      periods: r1(ks.reduce((a, k) => a + (perClass.get(k.class_id)?.periods ?? 0), 0)),
      capacity: r1(capacity),
      utilizationPct: capacity > 0 ? Math.round((staffedPeriods / capacity) * 100) : null,
      teachers: [...per.entries()]
        .map(([id, p]) => ({
          teacherId: id,
          name: tById.get(id)!.name,
          periods: r1(p),
          band: tById.get(id)!.band,
        }))
        .sort((a, b) => b.periods - a.periods || a.name.localeCompare(b.name)),
      subjects: [...subjects.values()]
        .map((sk) => {
          const ids = [
            ...new Set(sk.map((k) => k.teacher_id).filter((x): x is string => !!x && tById.has(x))),
          ];
          return {
            subjectId: sk[0]!.subject_id,
            name: sk[0]!.subject,
            classes: sk.length,
            periods: r1(sk.reduce((a, k) => a + (perClass.get(k.class_id)?.periods ?? 0), 0)),
            teachers: ids.length,
            sole: ids.length === 1 ? tById.get(ids[0]!)!.name : null,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
  areas.sort((a, b) => a.programme.localeCompare(b.programme) || a.group.localeCompare(b.group));
  return {
    areas,
    sole: areas.reduce((a, x) => a + x.subjects.filter((s) => s.sole).length, 0),
    unstaffed: areas.reduce((a, x) => a + x.unstaffed, 0),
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

  // WF-2a: the school's rates for other duties (the whole list; defaults stay when left out)
  app.secured("PUT", "/v1/workforce/k12/rates", async (caller, req, reply) => {
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = z
      .object({
        rates: z
          .array(
            z
              .object({
                code: z.string().regex(CODE),
                label: z.string().trim().min(1).max(80),
                unit: z.enum(["each", "student", "period"]),
                periods: z.number().min(0).max(20),
                active: z.boolean(),
              })
              .strict(),
          )
          .max(60),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const list = B.data.rates;
    if (new Set(list.map((r) => r.code)).size !== list.length)
      return reply.code(422).send({ ok: false, reason: "duplicate" });
    return write(
      caller,
      "PUT /v1/workforce/k12/rates",
      B.data,
      { rates: list.length },
      async (tx) => {
        const at = new Date(caller.now());
        for (const r of list) {
          const v = {
            label: r.label,
            unit: r.unit,
            periods: String(Math.round(r.periods * 100) / 100),
            active: r.active,
            updated_by: caller.ctx.principalId,
            updated_at: at,
          };
          await tx
            .insertInto("k12_duty_rate")
            .values({ org_id: caller.ctx.orgId, code: r.code, ...v })
            .onConflict((oc) => oc.columns(["org_id", "code"]).doUpdateSet(v))
            .execute();
        }
        return null;
      },
    );
  });

  // WF-2a: a duty entered by hand for a teacher
  app.secured("POST", "/v1/workforce/k12/teachers/:id/duties", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = z
      .object({
        code: z.string().regex(CODE),
        label: z.string().trim().max(80).optional(),
        quantity: z.number().gt(0).max(200),
        note: z.string().trim().max(200).optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    return write(
      caller,
      "POST /v1/workforce/k12/teachers/:id/duties",
      { id, ...b },
      { teacher: id, duty: b.code },
      async (tx) => {
        if (!(await tx.selectFrom("teacher").select("id").where("id", "=", id).executeTakeFirst()))
          return "not_found";
        const r = (await ratesOf(tx)).find((x) => x.code === b.code);
        if (!r || r.auto) return "unknown_duty";
        await tx
          .insertInto("k12_duty_item")
          .values({
            org_id: caller.ctx.orgId,
            id: crypto.randomUUID(),
            teacher_id: id,
            code: b.code,
            label: b.label || null,
            quantity: String(Math.round(b.quantity * 100) / 100),
            note: b.note || null,
            set_by: caller.ctx.principalId,
            set_at: new Date(caller.now()),
          })
          .execute();
        return null;
      },
    );
  });

  app.secured("DELETE", "/v1/workforce/k12/duties/:id", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    if (!/^[0-9a-f-]{36}$/.test(id))
      return reply.code(404).send({ ok: false, reason: "not_found" });
    return write(
      caller,
      "DELETE /v1/workforce/k12/duties/:id",
      { id },
      { duty: id },
      async (tx) => {
        const gone = await tx
          .deleteFrom("k12_duty_item")
          .where("id", "=", id)
          .returning("teacher_id")
          .executeTakeFirst();
        if (!gone) return "not_found";
        // an exception that moved this duty into A goes with it
        await tx
          .deleteFrom("k12_load_exception")
          .where("teacher_id", "=", gone.teacher_id)
          .where("source", "=", `item:${id}`)
          .execute();
        return null;
      },
    );
  });

  // WF-2a: the school's exception — periods counted in A (added, or a B duty moved in); null clears
  app.secured("PUT", "/v1/workforce/k12/teachers/:id/exception", async (caller, req, reply) => {
    const id = String((req.params as { id: string }).id);
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = z
      .object({
        exception: z
          .object({
            periods: z.number().gt(0).max(40),
            source: z.string().max(80).nullable(),
            note: z.string().trim().min(3).max(300),
          })
          .strict()
          .nullable(),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const e = B.data.exception;
    return write(
      caller,
      "PUT /v1/workforce/k12/teachers/:id/exception",
      { id, ...B.data },
      { teacher: id },
      async (tx) => {
        if (!(await tx.selectFrom("teacher").select("id").where("id", "=", id).executeTakeFirst()))
          return "not_found";
        if (!e) {
          await tx.deleteFrom("k12_load_exception").where("teacher_id", "=", id).execute();
          return null;
        }
        if (e.source) {
          // the source must be one of this teacher's B duties now
          const view = await k12Workforce(tx, caller);
          const me = view.teachers.find((x) => x.teacherId === id);
          if (!me?.dutyLines.some((l) => l.key === e.source)) return "unknown_duty";
        }
        const v = {
          periods: String(Math.round(e.periods * 10) / 10),
          source: e.source,
          note: e.note,
          set_by: caller.ctx.principalId,
          set_name: await actorName(tx, caller),
          set_at: new Date(caller.now()),
        };
        await tx
          .insertInto("k12_load_exception")
          .values({ org_id: caller.ctx.orgId, teacher_id: id, ...v })
          .onConflict((oc) => oc.columns(["org_id", "teacher_id"]).doUpdateSet(v))
          .execute();
        return null;
      },
    );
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
