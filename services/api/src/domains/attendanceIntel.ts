/*
 * AI-1 (owner 29/12): Attendance Intelligence for K-12 schools (the rules: @ogc/contracts
 * attendanceIntel.ts). Read from homeroom days of the current school years: ManageBac's mirror
 * (SP-2a) or OGC's own marks.
 *  - Who: staff, the academic manager, QA and the school's administrators read every programme;
 *    a coordinator their programmes; a homeroom teacher their homerooms. The rules: the school's
 *    administrator or the academic manager.
 *  - Warnings are for people to review; OGC never acts on them by itself.
 */
import { sql } from "kysely";
import { z } from "zod";
import {
  DEFAULT_ATTENDANCE_RULES,
  INTEL_STEPS,
  type AttendanceIntel,
  type AttendanceRules,
  type ClassesPeriodAttendance,
  type IntelCode,
  type IntelLevel,
  type IntelStudent,
  type IntelWarning,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope, scopeClasses } from "./academicScope.js";
import { whoAmI } from "./contactBook.js";

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
const VN = 7 * 3600_000;

export async function rulesOf(tx: TenantTx) {
  const r = await tx.selectFrom("k12_attendance_rules").selectAll().executeTakeFirst();
  const rules: AttendanceRules = r
    ? {
        tardyWindow: r.tardy_window,
        tardyStage2: r.tardy_stage2,
        tardyStage3: r.tardy_stage3,
        unexcusedIntervention: r.unexcused_intervention,
        absenceMonitor: r.absence_monitor,
        rateConcern: Number(r.rate_concern),
      }
    : { ...DEFAULT_ATTENDANCE_RULES };
  return {
    rules,
    updatedBy: r?.updated_by_name ?? null,
    updatedAt: r ? new Date(r.updated_at).toISOString() : null,
  };
}

/** one learner's warnings, by the rules (human review only) */
export function warningsOf(
  m: {
    recorded: number;
    rate: number | null;
    unexcused: number;
    excused: number;
    lateWindow: number;
  },
  rules: AttendanceRules,
): { level: IntelLevel; warnings: IntelWarning[] } {
  const w: IntelWarning[] = [];
  if (m.lateWindow >= rules.tardyStage3)
    w.push({ code: "TARDY_STAGE3", value: m.lateWindow, threshold: rules.tardyStage3 });
  else if (m.lateWindow >= rules.tardyStage2)
    w.push({ code: "TARDY_STAGE2", value: m.lateWindow, threshold: rules.tardyStage2 });
  if (m.unexcused >= rules.unexcusedIntervention)
    w.push({
      code: "UNEXCUSED_ABSENCE",
      value: m.unexcused,
      threshold: rules.unexcusedIntervention,
    });
  if (m.unexcused + m.excused >= rules.absenceMonitor)
    w.push({
      code: "FREQUENT_ABSENCE",
      value: m.unexcused + m.excused,
      threshold: rules.absenceMonitor,
    });
  if (m.rate !== null && m.recorded >= 10 && m.rate < rules.rateConcern)
    w.push({ code: "LOW_ATTENDANCE", value: m.rate, threshold: rules.rateConcern });
  const level: IntelLevel = w.some((x) => INTEL_STEPS[x.code].level === "intervention")
    ? "intervention"
    : w.length
      ? "monitor"
      : "normal";
  return { level, warnings: w };
}

/**
 * The homeroom-day attendance of these learners in the current school years, with the school's
 * rules applied (cards of the Students page). Learners with no homeroom mark are left out.
 */
export interface HomeroomSummary {
  recorded: number;
  present: number;
  late: number;
  unexcused: number;
  excused: number;
  rate: number | null;
  recent: ("present" | "late" | "absent" | "excused")[];
  level: IntelLevel;
  warnings: IntelWarning[];
}
export async function homeroomSummaries(tx: TenantTx, learnerIds: string[], today: string) {
  const out = new Map<string, HomeroomSummary>();
  if (!learnerIds.length) return out;
  const rows = (
    await sql<{
      learner_id: string;
      d: string;
      mark: "present" | "late" | "absent" | "excused";
      term_from: string | null;
      year_from: string;
    }>`
      select a.learner_id, to_char(a.on_date, 'YYYY-MM-DD') as d, a.mark,
             (select to_char(t.starts_on, 'YYYY-MM-DD') from k12_term t
               where t.year_id = y.id and ${today}::date between t.starts_on and t.ends_on
               order by t.ends_on - t.starts_on desc limit 1) as term_from,
             to_char(y.starts_on, 'YYYY-MM-DD') as year_from
        from k12_homeroom_attendance a join k12_homeroom h on h.id = a.homeroom_id
        join k12_year y on y.id = h.year_id and y.is_current
       where a.learner_id = any(${learnerIds}::text[])
         and a.on_date between y.starts_on and ${today}::date
       order by a.on_date`.execute(tx)
  ).rows;
  if (!rows.length) return out;
  const { rules } = await rulesOf(tx);
  const by = new Map<string, typeof rows>();
  for (const r of rows)
    (by.get(r.learner_id) ?? by.set(r.learner_id, []).get(r.learner_id)!).push(r);
  for (const [id, rs] of by) {
    const n = (m: string) => rs.filter((r) => r.mark === m).length;
    const rate = pct(n("present") + n("late"), rs.length);
    const from =
      rules.tardyWindow === "ytd"
        ? rs[0]!.year_from
        : rules.tardyWindow === "30d"
          ? new Date(Date.parse(today) - 29 * 86_400_000).toISOString().slice(0, 10)
          : (rs[0]!.term_from ?? rs[0]!.year_from);
    const lateWindow = rs.filter((r) => r.mark === "late" && r.d >= from).length;
    const w = warningsOf(
      { recorded: rs.length, rate, unexcused: n("absent"), excused: n("excused"), lateWindow },
      rules,
    );
    out.set(id, {
      recorded: rs.length,
      present: n("present"),
      late: n("late"),
      unexcused: n("absent"),
      excused: n("excused"),
      rate,
      recent: rs.slice(-6).map((r) => r.mark),
      ...w,
    });
  }
  return out;
}

function schoolDays(from: string, to: string, off: { from: string; to: string }[]): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  for (let i = 0; d <= end && i < 420; d.setUTCDate(d.getUTCDate() + 1), i++) {
    const k = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6 && !off.some((h) => h.from <= k && h.to >= k)) out.push(k);
  }
  return out;
}

export function registerAttendanceIntel(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  app.secured("GET", "/v1/attendance/intel", async (caller, req, reply) => {
    if (!(await isK12(caller))) return reply.code(404).send({ error: "not_found" });
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_allowed" });
    const q = (req.query ?? {}) as { programme?: string; grade?: string; asOf?: string };
    const today = new Date(caller.now() + VN).toISOString().slice(0, 10);
    const asOf = q.asOf && /^\d{4}-\d{2}-\d{2}$/.test(q.asOf) && q.asOf < today ? q.asOf : today;
    const out = await caller.tenant(async (tx): Promise<AttendanceIntel | null> => {
      const sc = await academicScope(tx, caller);
      const me = await whoAmI(tx, caller);
      const everything = caller.ctx.role === "staff" || sc.all || sc.manager || sc.qa;
      const years = (
        await sql<{
          id: string;
          programme_id: string;
          programme: string;
          from: string;
          to: string;
        }>`
          select y.id, y.programme_id, g.name as programme,
                 to_char(y.starts_on, 'YYYY-MM-DD') as "from", to_char(y.ends_on, 'YYYY-MM-DD') as "to"
            from k12_year y join k12_programme g on g.id = y.programme_id
           where y.is_current
           order by g.sort, g.name`.execute(tx)
      ).rows;
      const homerooms = (
        await sql<{
          id: string;
          year_id: string;
          name: string;
          grade_id: string | null;
          grade: string | null;
          number: number | null;
          teacher_id: string | null;
          members: number;
        }>`
          select h.id, h.year_id, h.name, h.grade_id, gr.label as grade, gr.number, h.teacher_id,
                 (select count(*)::int from k12_homeroom_member m where m.homeroom_id = h.id) as members
            from k12_homeroom h join k12_year y on y.id = h.year_id and y.is_current
            left join k12_grade gr on gr.id = h.grade_id`.execute(tx)
      ).rows;
      const mine = homerooms.filter(
        (h) =>
          everything ||
          sc.programmes.has(years.find((y) => y.id === h.year_id)?.programme_id ?? "") ||
          (!!me?.teacherId && h.teacher_id === me.teacherId),
      );
      if (!everything && !mine.length) return null;
      const inScope = mine.filter((h) => {
        const y = years.find((x) => x.id === h.year_id)!;
        return (
          (!q.programme || y.programme_id === q.programme) && (!q.grade || h.grade_id === q.grade)
        );
      });
      const ids = inScope.map((h) => h.id);
      const rows = ids.length
        ? (
            await sql<{ learner_id: string; homeroom_id: string; d: string; mark: string }>`
              select a.learner_id, a.homeroom_id, to_char(a.on_date, 'YYYY-MM-DD') as d, a.mark
                from k12_homeroom_attendance a join k12_homeroom h on h.id = a.homeroom_id
                join k12_year y on y.id = h.year_id
               where a.homeroom_id = any(${ids}::uuid[]) and a.on_date between y.starts_on and ${asOf}::date`.execute(
              tx,
            )
          ).rows
        : [];
      const last = (
        await sql<{ at: Date | null }>`
          select max(marked_at) as at from k12_homeroom_attendance where homeroom_id = any(${ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]}::uuid[])`.execute(
          tx,
        )
      ).rows[0]?.at;
      const holidays = (
        await sql<{ year_id: string; from: string; to: string }>`
          select year_id, to_char(starts_on, 'YYYY-MM-DD') as "from", to_char(ends_on, 'YYYY-MM-DD') as "to"
            from k12_holiday`.execute(tx)
      ).rows;
      const terms = (
        await sql<{ year_id: string; label: string; from: string; to: string }>`
          select year_id, label, to_char(starts_on, 'YYYY-MM-DD') as "from", to_char(ends_on, 'YYYY-MM-DD') as "to"
            from k12_term where ${asOf}::date between starts_on and ends_on
           order by ends_on - starts_on desc`.execute(tx)
      ).rows;
      const names = new Map(
        (
          await tx
            .selectFrom("learner")
            .select(["id", "display_name"])
            .where("id", "in", [...new Set(rows.map((r) => r.learner_id)), "-"])
            .execute()
        ).map((l) => [l.id, l.display_name]),
      );
      const { rules, updatedBy, updatedAt } = await rulesOf(tx);
      // SP-2b: class periods missed, this school year (ManageBac's class attendance)
      const learnerIds = [...new Set(rows.map((r) => r.learner_id))];
      const periods = new Map(
        (learnerIds.length
          ? (
              await sql<{ learner_id: string; absent: number; excused: number }>`
                select a.learner_id,
                       count(*) filter (where a.mark = 'absent')::int as absent,
                       count(*) filter (where a.mark = 'excused')::int as excused
                  from k12_mb_class_attendance a
                  join k12_class k on k.class_id = a.class_id
                  join k12_year y on y.id = k.year_id and y.is_current
                 where a.learner_id = any(${learnerIds}::text[]) and a.on_date <= ${asOf}::date
                 group by a.learner_id`.execute(tx)
            ).rows
          : []
        ).map((p) => [p.learner_id, p]),
      );
      const hrOf = new Map(homerooms.map((h) => [h.id, h]));
      const yearOf = new Map(years.map((y) => [y.id, y]));
      // per learner
      type M = {
        learnerId: string;
        homeroomId: string;
        recorded: number;
        present: number;
        late: number;
        unexcused: number;
        excused: number;
        lates: string[];
      };
      const per = new Map<string, M>();
      const months = new Map<
        string,
        {
          programmeId: string;
          month: string;
          recorded: number;
          attended: number;
          late: number;
          unexcused: number;
          excused: number;
        }
      >();
      const marked = new Map<string, Set<string>>(); // year|day → homerooms marked
      for (const r of rows) {
        const h = hrOf.get(r.homeroom_id)!;
        const y = yearOf.get(h.year_id)!;
        const m =
          per.get(r.learner_id) ??
          per
            .set(r.learner_id, {
              learnerId: r.learner_id,
              homeroomId: h.id,
              recorded: 0,
              present: 0,
              late: 0,
              unexcused: 0,
              excused: 0,
              lates: [],
            })
            .get(r.learner_id)!;
        m.recorded++;
        if (r.mark === "present") m.present++;
        else if (r.mark === "late") {
          m.late++;
          m.lates.push(r.d);
        } else if (r.mark === "absent") m.unexcused++;
        else m.excused++;
        const mk = `${y.programme_id}|${r.d.slice(0, 7)}`;
        const t =
          months.get(mk) ??
          months
            .set(mk, {
              programmeId: y.programme_id,
              month: r.d.slice(0, 7),
              recorded: 0,
              attended: 0,
              late: 0,
              unexcused: 0,
              excused: 0,
            })
            .get(mk)!;
        t.recorded++;
        if (r.mark === "present" || r.mark === "late") t.attended++;
        if (r.mark === "late") t.late++;
        if (r.mark === "absent") t.unexcused++;
        if (r.mark === "excused") t.excused++;
        const dk = `${y.id}|${r.d}`;
        (marked.get(dk) ?? marked.set(dk, new Set()).get(dk)!).add(h.id);
      }
      const windowFrom = (yearId: string) => {
        const y = yearOf.get(yearId)!;
        if (rules.tardyWindow === "ytd") return y.from;
        if (rules.tardyWindow === "30d")
          return new Date(Date.parse(asOf) - 29 * 86_400_000).toISOString().slice(0, 10);
        return terms.find((x) => x.year_id === yearId)?.from ?? y.from;
      };
      const students: IntelStudent[] = [...per.values()].map((m) => {
        const h = hrOf.get(m.homeroomId)!;
        const y = yearOf.get(h.year_id)!;
        const from = windowFrom(y.id);
        const lateWindow = m.lates.filter((d) => d >= from).length;
        const rate = pct(m.present + m.late, m.recorded);
        const w = warningsOf(
          { recorded: m.recorded, rate, unexcused: m.unexcused, excused: m.excused, lateWindow },
          rules,
        );
        return {
          learnerId: m.learnerId,
          name: names.get(m.learnerId) ?? m.learnerId,
          programme: y.programme,
          grade: h.grade,
          homeroom: h.name,
          rate,
          recorded: m.recorded,
          present: m.present,
          late: m.late,
          lateWindow,
          unexcused: m.unexcused,
          excused: m.excused,
          periodsAbsent: periods.get(m.learnerId)?.absent ?? 0,
          periodsExcused: periods.get(m.learnerId)?.excused ?? 0,
          level: w.level,
          warnings: w.warnings,
        };
      });
      const rank = { intervention: 0, monitor: 1, normal: 2 } as const;
      students.sort(
        (a, b) =>
          rank[a.level] - rank[b.level] ||
          (a.rate ?? 101) - (b.rate ?? 101) ||
          a.name.localeCompare(b.name),
      );
      const sum = (arr: IntelStudent[]) => {
        const rec = arr.reduce((s, x) => s + x.recorded, 0);
        const att = arr.reduce((s, x) => s + x.present + x.late, 0);
        return {
          students: arr.length,
          rate: pct(att, rec),
          intervention: arr.filter((x) => x.level === "intervention").length,
          monitor: arr.filter((x) => x.level === "monitor").length,
        };
      };
      const studentHr = new Map(
        [...per.values()].map((m) => [m.learnerId, hrOf.get(m.homeroomId)!]),
      );
      const programmes = years
        .filter((y) => inScope.some((h) => h.year_id === y.id))
        .map((y) => {
          const arr = students.filter((s) => studentHr.get(s.learnerId)?.year_id === y.id);
          const off = holidays.filter((x) => x.year_id === y.id);
          const all = schoolDays(y.from, y.to, off);
          const upTo = all.filter((d) => d <= asOf);
          const hrs = inScope.filter((h) => h.year_id === y.id && h.members > 0).length;
          let notTaken = 0;
          let partly = 0;
          for (const d of upTo) {
            const n = marked.get(`${y.id}|${d}`)?.size ?? 0;
            if (!n) notTaken++;
            else if (n < hrs) partly++;
          }
          return {
            id: y.programme_id,
            name: y.programme,
            term: terms.find((t) => t.year_id === y.id)?.label ?? null,
            ...sum(arr),
            dayOf: upTo.length,
            schoolDays: all.length,
            notTaken,
            partlyTaken: partly,
          };
        });
      const gradeIds = [...new Set(inScope.map((h) => h.grade_id ?? `hr:${h.id}`))];
      const grades = gradeIds
        .map((g) => {
          const hs = inScope.filter((h) => (h.grade_id ?? `hr:${h.id}`) === g);
          const arr = students.filter((s) =>
            hs.some((h) => h.id === studentHr.get(s.learnerId)?.id),
          );
          const h0 = hs[0]!;
          return {
            id: g,
            label: h0.grade ?? h0.name,
            programmeId: yearOf.get(h0.year_id)!.programme_id,
            number: h0.number ?? 99,
            ...sum(arr),
          };
        })
        .filter((g) => g.students)
        .sort((a, b) => a.number - b.number || a.label.localeCompare(b.label))
        .map(({ number: _n, ...g }) => g);
      const centre = (Object.keys(INTEL_STEPS) as IntelCode[]).map((code) => ({
        code,
        students: students.filter((s) => s.warnings.some((w) => w.code === code)).length,
      }));
      const tot = sum(students);
      return {
        asOf,
        lastMark: last ? new Date(last).toISOString() : null,
        programmes,
        grades,
        totals: {
          ...tot,
          recorded: students.reduce((s, x) => s + x.recorded, 0),
          present: students.reduce((s, x) => s + x.present, 0),
          late: students.reduce((s, x) => s + x.late, 0),
          unexcused: students.reduce((s, x) => s + x.unexcused, 0),
          excused: students.reduce((s, x) => s + x.excused, 0),
          periodsAbsent: students.reduce((s, x) => s + x.periodsAbsent, 0),
          periodsExcused: students.reduce((s, x) => s + x.periodsExcused, 0),
        },
        months: [...months.values()]
          .sort((a, b) => a.month.localeCompare(b.month))
          .map((t) => ({
            programmeId: t.programmeId,
            month: t.month,
            rate: pct(t.attended, t.recorded),
            recorded: t.recorded,
            unexcused: t.unexcused,
            excused: t.excused,
            late: t.late,
          })),
        centre,
        students,
        rules: {
          ...rules,
          canEdit: caller.ctx.role === "staff" ? caller.ctx.orgAdmin || sc.manager : sc.manager,
          updatedBy,
          updatedAt,
        },
      };
    });
    return out ?? reply.code(403).send({ error: "not_allowed" });
  });

  // ── SP-2d: every class's period attendance (ManageBac), the last 30 days or the year ────────
  app.secured("GET", "/v1/attendance/classes", async (caller, req, reply) => {
    if (!(await isK12(caller))) return reply.code(404).send({ error: "not_found" });
    if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
      return reply.code(403).send({ error: "not_allowed" });
    const q = (req.query ?? {}) as { range?: string };
    const to = new Date(caller.now() + VN).toISOString().slice(0, 10);
    return caller.tenant(async (tx): Promise<ClassesPeriodAttendance> => {
      const sc = await academicScope(tx, caller);
      const me = await whoAmI(tx, caller);
      const everything = caller.ctx.role === "staff" || sc.all || sc.manager || sc.qa;
      const coord = everything ? null : await scopeClasses(tx, caller);
      const from =
        q.range === "year"
          ? ((
              await sql<{ d: string | null }>`
                select to_char(min(starts_on), 'YYYY-MM-DD') as d from k12_year where is_current`.execute(
                tx,
              )
            ).rows[0]?.d ?? to)
          : new Date(Date.parse(to) - 29 * 86_400_000).toISOString().slice(0, 10);
      const rows = (
        await sql<{
          class_id: string;
          name: string;
          subject: string | null;
          programme: string | null;
          grade: string | null;
          teacher: string | null;
          teacher_id: string | null;
          co: string[] | null;
          recorded: number;
          present: number;
          late: number;
          absent: number;
          excused: number;
          last: string | null;
        }>`
          select c.id as class_id, c.name, s.name as subject, g.name as programme, gr.label as grade,
                 t.name as teacher, c.teacher_id,
                 array(select x.teacher_id from k12_class_teacher x where x.class_id = c.id) as co,
                 count(a.*)::int as recorded,
                 count(a.*) filter (where a.mark = 'present')::int as present,
                 count(a.*) filter (where a.mark = 'late')::int as late,
                 count(a.*) filter (where a.mark = 'absent')::int as absent,
                 count(a.*) filter (where a.mark = 'excused')::int as excused,
                 to_char(max(a.on_date), 'YYYY-MM-DD') as last
            from k12_class k join class c on c.id = k.class_id
            join k12_year y on y.id = k.year_id and y.is_current
            join k12_programme g on g.id = y.programme_id
            left join k12_subject s on s.id = k.subject_id
            left join k12_grade gr on gr.id = k.grade_id
            left join teacher t on t.id = c.teacher_id
            left join k12_mb_class_attendance a on a.class_id = c.id and a.on_date between ${from}::date and ${to}::date
           where exists (select 1 from k12_mb_class_day d where d.class_id = c.id)
           group by c.id, c.name, s.name, g.name, g.sort, gr.label, gr.number, t.name, c.teacher_id
           order by g.sort, gr.number nulls last, s.name nulls last, c.name`.execute(tx)
      ).rows.filter(
        (r) =>
          everything ||
          coord!.has(r.class_id) ||
          (!!me?.teacherId &&
            (r.teacher_id === me.teacherId || (r.co ?? []).includes(me.teacherId))),
      );
      const daysRead = Number(
        (await sql<{ n: number }>`select count(*)::int as n from k12_mb_class_day`.execute(tx))
          .rows[0]?.n ?? 0,
      );
      const total = (k: "recorded" | "present" | "late" | "absent" | "excused") =>
        rows.reduce((s, r) => s + r[k], 0);
      return {
        from,
        to,
        daysRead,
        totals: {
          recorded: total("recorded"),
          present: total("present"),
          late: total("late"),
          absent: total("absent"),
          excused: total("excused"),
          rate: pct(total("present") + total("late"), total("recorded")),
          classes: rows.length,
        },
        classes: rows.map((r) => ({
          classId: r.class_id,
          name: r.name,
          subject: r.subject,
          programme: r.programme,
          grade: r.grade,
          teacher: r.teacher,
          recorded: r.recorded,
          present: r.present,
          late: r.late,
          absent: r.absent,
          excused: r.excused,
          rate: pct(r.present + r.late, r.recorded),
          lastDate: r.last,
        })),
      };
    });
  });

  const Rules = z
    .object({
      tardyWindow: z.enum(["term", "ytd", "30d"]),
      tardyStage2: z.number().int().min(1).max(50),
      tardyStage3: z.number().int().min(1).max(50),
      unexcusedIntervention: z.number().int().min(1).max(100),
      absenceMonitor: z.number().int().min(1).max(100),
      rateConcern: z.number().min(50).max(100),
    })
    .strict()
    .refine((r) => r.tardyStage3 > r.tardyStage2);
  app.secured("POST", "/v1/attendance/intel/rules", async (caller, req, reply) => {
    if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = Rules.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>("POST /v1/attendance/intel/rules", B.data, async (tx) => {
      const sc = await academicScope(tx, caller);
      const may = (caller.ctx.role === "staff" && caller.ctx.orgAdmin) || sc.manager;
      if (!may)
        return {
          status: 403,
          body: { ok: false, reason: "not_allowed" },
          audit: {
            action: "school:manage",
            resource: { step: "attendance-rules" },
            outcome: "denied" as const,
            reason: "not_allowed",
          },
        };
      const before = (await rulesOf(tx)).rules;
      const me = await whoAmI(tx, caller);
      const r = B.data;
      const v = {
        tardy_window: r.tardyWindow,
        tardy_stage2: r.tardyStage2,
        tardy_stage3: r.tardyStage3,
        unexcused_intervention: r.unexcusedIntervention,
        absence_monitor: r.absenceMonitor,
        rate_concern: Math.round(r.rateConcern * 10) / 10,
        updated_by: caller.ctx.principalId,
        updated_by_name: me?.name ?? caller.ctx.principalId,
        updated_at: new Date(caller.now()),
      };
      await tx
        .insertInto("k12_attendance_rules")
        .values({ org_id: caller.ctx.orgId, ...v })
        .onConflict((oc) => oc.column("org_id").doUpdateSet(v))
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: "school:manage",
          resource: { step: "attendance-rules" },
          outcome: "allowed" as const,
          before,
          after: r,
        },
      };
    });
  });
}
