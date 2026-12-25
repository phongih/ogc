/*
 * K12-2a (owner 24/12, OGC-ADR-088): the timetable of a K-12 school, by period.
 *  - Bell schedule per programme (periods and breaks, Viet Nam time).
 *  - Holidays per school year; one holiday may be added to several years at once.
 *  - Timetables per year: a week, or a rotation of N days that skips holidays (IB style), with
 *    dates; slots place the year's subject classes in (day, period) with an optional room.
 *  - Clashes: a teacher (main or co-teacher), a room or a student in two classes of the same
 *    (day, period) — refused when placing unless the placer insists, and always listed.
 *  - Import: rows pasted from Excel replace a timetable's slots, all or nothing.
 *  - Generate: every school day of the timetable, from today on, becomes OGC sessions — one per
 *    slot — so attendance by period, Teaching Mode, excuses, make-ups and the family schedule work
 *    unchanged. Regenerating removes the future generated sessions nobody used and recreates them.
 * Staff with school:manage change it; staff and teachers read; every change is audited.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  type EduPackage,
  type GenerateResult,
  type SchoolHoliday,
  type SchoolPeriod,
  type SchoolTimetable,
  type TimetableClash,
  type TimetableClass,
  type TimetableSlot,
  type TimetableView,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope, programmeOf } from "./academicScope.js";

const UUID = z.string().uuid();
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const DAY = 86_400_000;
const VN = 7 * 3_600_000;
const MAX_SESSIONS = 40_000;

const vnToday = (now: number) => new Date(now + VN).toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const isoWeekday = (ymd: string) => ((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** a Viet Nam wall time on a date, as an instant */
const vnAt = (ymd: string, hhmm: string) =>
  new Date(Date.parse(`${ymd}T${hhmm.slice(0, 5)}:00Z`) - VN);

type Refusal = { ok: false; reason: string; [k: string]: unknown };

/** The school days of a timetable: [date, day of the cycle] — holidays skipped, rotation paused. */
export function schoolDays(
  tt: {
    cycle: "weekly" | "rotation";
    weekdays: number[];
    cycle_days: number;
    starts_on: string;
    ends_on: string;
  },
  holidays: { starts_on: string; ends_on: string }[],
): [string, number][] {
  const out: [string, number][] = [];
  let n = 0;
  for (let d = tt.starts_on; d <= tt.ends_on; d = addDays(d, 1)) {
    const wd = isoWeekday(d);
    if (!tt.weekdays.includes(wd)) continue;
    if (holidays.some((h) => h.starts_on <= d && d <= h.ends_on)) continue;
    out.push([d, tt.cycle === "weekly" ? wd : (n % tt.cycle_days) + 1]);
    n++;
  }
  return out;
}

export function registerSchoolTimetable(
  app: Api,
  packagesOf: (orgId: string, requestId: string) => Promise<EduPackage[]>,
): void {
  const isK12 = async (c: Caller) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12");
  const reads = (c: Caller) => c.ctx.role === "staff" || c.ctx.role === "teacher";

  // ── reading ─────────────────────────────────────────────────────────────────────────────────
  const periodsOf = (tx: TenantTx, programmeId: string) =>
    sql<{
      id: string;
      label: string;
      starts_at: string;
      ends_at: string;
      kind: "lesson" | "break";
    }>`
      select id, label, to_char(starts_at, 'HH24:MI') as starts_at, to_char(ends_at, 'HH24:MI') as ends_at, kind
        from k12_period where programme_id = ${programmeId} order by starts_at, label`
      .execute(tx)
      .then((r) => r.rows);
  const holidaysOf = (tx: TenantTx, yearId: string) =>
    sql<{ id: string; year_id: string; label: string; starts_on: string; ends_on: string }>`
      select id, year_id, label, starts_on::text, ends_on::text from k12_holiday
       where year_id = ${yearId} order by starts_on, label`
      .execute(tx)
      .then((r) => r.rows);
  type TtRow = {
    id: string;
    year_id: string;
    label: string;
    cycle: "weekly" | "rotation";
    weekdays: number[];
    cycle_days: number;
    starts_on: string;
    ends_on: string;
    generated_at: Date | null;
    sessions: number;
    slots: number;
  };
  const timetablesOf = (tx: TenantTx, where: { yearId?: string; id?: string }) =>
    sql<TtRow>`
      select t.id, t.year_id, t.label, t.cycle, t.weekdays, t.cycle_days, t.starts_on::text, t.ends_on::text,
             t.generated_at, t.sessions, (select count(*)::int from k12_slot s where s.timetable_id = t.id) as slots
        from k12_timetable t
       where ${where.id ? sql`t.id = ${where.id}` : sql`t.year_id = ${where.yearId ?? null}`}
       order by t.starts_on, t.label`
      .execute(tx)
      .then((r) => r.rows);
  const ttOut = (t: TtRow): SchoolTimetable => ({
    id: t.id,
    yearId: t.year_id,
    label: t.label,
    cycle: t.cycle,
    weekdays: t.weekdays,
    cycleDays: t.cycle_days,
    startsOn: t.starts_on,
    endsOn: t.ends_on,
    generatedAt: t.generated_at ? new Date(t.generated_at).toISOString() : null,
    sessions: t.sessions,
    slots: t.slots,
  });
  const yearOf = (tx: TenantTx, id: string) =>
    sql<{ id: string; programme_id: string; label: string; starts_on: string; ends_on: string }>`
      select id, programme_id, label, starts_on::text, ends_on::text from k12_year where id = ${id}`
      .execute(tx)
      .then((r) => r.rows[0]);

  /** the subject classes of a year, with who teaches and who learns */
  const classesOf = async (tx: TenantTx, yearId: string) => {
    const rows = (
      await sql<{
        class_id: string;
        name: string;
        subject: string;
        grade: string | null;
        teacher_id: string | null;
        room: string | null;
      }>`
        select k.class_id, c.name, s.name as subject, g.label as grade, c.teacher_id, c.room
          from k12_class k join class c on c.id = k.class_id join k12_subject s on s.id = k.subject_id
          left join k12_grade g on g.id = k.grade_id
         where k.year_id = ${yearId} order by c.name`.execute(tx)
    ).rows;
    const ids = rows.map((r) => r.class_id);
    const [co, roster] = ids.length
      ? await Promise.all([
          tx
            .selectFrom("k12_class_teacher")
            .select(["class_id", "teacher_id"])
            .where("class_id", "in", ids)
            .where("role", "=", "co_teacher")
            .execute(),
          tx
            .selectFrom("roster")
            .select(["class_id", "learner_id"])
            .where("class_id", "in", ids)
            .execute(),
        ])
      : [[], []];
    const learners = new Map<string, Set<string>>();
    for (const r of roster) {
      if (!learners.has(r.class_id)) learners.set(r.class_id, new Set());
      learners.get(r.class_id)!.add(r.learner_id);
    }
    const classes: TimetableClass[] = rows.map((r) => ({
      classId: r.class_id,
      name: r.name,
      subject: r.subject,
      grade: r.grade,
      teacherIds: [
        ...(r.teacher_id ? [r.teacher_id] : []),
        ...co
          .filter((x) => x.class_id === r.class_id && x.teacher_id !== r.teacher_id)
          .map((x) => x.teacher_id),
      ],
      room: r.room,
      learners: learners.get(r.class_id)?.size ?? 0,
    }));
    return { classes, learners };
  };

  /** every clash of a timetable's slots */
  const clashesOf = (
    slots: TimetableSlot[],
    classes: TimetableClass[],
    learners: Map<string, Set<string>>,
    teacherName: (id: string) => string,
  ): TimetableClash[] => {
    const byCell = new Map<string, TimetableSlot[]>();
    for (const s of slots) {
      const k = `${s.day}|${s.periodId}`;
      byCell.set(k, [...(byCell.get(k) ?? []), s]);
    }
    const cls = new Map(classes.map((c) => [c.classId, c]));
    const out: TimetableClash[] = [];
    for (const cell of byCell.values()) {
      if (cell.length < 2) continue;
      const { day, periodId } = cell[0]!;
      const teachers = new Map<string, string[]>();
      const rooms = new Map<string, string[]>();
      for (const s of cell) {
        const c = cls.get(s.classId);
        for (const t of c?.teacherIds ?? [])
          teachers.set(t, [...(teachers.get(t) ?? []), s.classId]);
        const room = s.room ?? c?.room;
        if (room) rooms.set(room, [...(rooms.get(room) ?? []), s.classId]);
      }
      for (const [t, ids] of teachers)
        if (ids.length > 1)
          out.push({ day, periodId, kind: "teacher", what: teacherName(t), classIds: ids });
      for (const [r, ids] of rooms)
        if (ids.length > 1) out.push({ day, periodId, kind: "room", what: r, classIds: ids });
      for (let i = 0; i < cell.length; i++)
        for (let j = i + 1; j < cell.length; j++) {
          const a = learners.get(cell[i]!.classId);
          const b = learners.get(cell[j]!.classId);
          const shared = a && b ? [...a].filter((x) => b.has(x)).length : 0;
          if (shared)
            out.push({
              day,
              periodId,
              kind: "student",
              what: String(shared),
              classIds: [cell[i]!.classId, cell[j]!.classId],
            });
        }
    }
    return out;
  };

  const slotsOf = (tx: TenantTx, timetableId: string) =>
    tx
      .selectFrom("k12_slot")
      .select(["day", "period_id", "class_id", "room"])
      .where("timetable_id", "=", timetableId)
      .orderBy("day")
      .execute()
      .then((r) =>
        r.map((s): TimetableSlot => ({
          day: s.day,
          periodId: s.period_id,
          classId: s.class_id,
          room: s.room,
        })),
      );
  const teachersOf = (tx: TenantTx) =>
    tx.selectFrom("teacher").select(["id", "name"]).orderBy("name").execute();

  app.secured("GET", "/v1/school/timetable", async (caller, req, reply) => {
    if (!reads(caller)) return reply.code(403).send({ error: "not_staff" });
    if (!(await isK12(caller))) return reply.code(404).send({ error: "no_k12_package" });
    const q = req.query as { programme?: string; year?: string; timetable?: string };
    const out = await caller.tenant(async (tx): Promise<TimetableView | null> => {
      const programmes = await tx
        .selectFrom("k12_programme")
        .select(["id", "name"])
        .orderBy("sort")
        .orderBy("name")
        .execute();
      const p = programmes.find((x) => x.id === q.programme) ?? programmes[0];
      if (!p) return null;
      const years = (
        await sql<{
          id: string;
          label: string;
          is_current: boolean;
          starts_on: string;
          ends_on: string;
        }>`
          select id, label, is_current, starts_on::text, ends_on::text from k12_year
           where programme_id = ${p.id} order by starts_on desc`.execute(tx)
      ).rows;
      const year =
        years.find((y) => y.id === q.year) ?? years.find((y) => y.is_current) ?? years[0];
      const [periods, holidays, timetables, teachers] = await Promise.all([
        periodsOf(tx, p.id),
        year ? holidaysOf(tx, year.id) : [],
        year ? timetablesOf(tx, { yearId: year.id }) : [],
        teachersOf(tx),
      ]);
      const tt = timetables.find((t) => t.id === q.timetable) ?? timetables.at(-1) ?? null;
      const { classes, learners } = year
        ? await classesOf(tx, year.id)
        : { classes: [], learners: new Map() };
      const slots = tt ? await slotsOf(tx, tt.id) : [];
      const name = new Map(teachers.map((t) => [t.id, t.name]));
      return {
        programme: { id: p.id, name: p.name },
        years: years.map((y) => ({
          id: y.id,
          label: y.label,
          current: y.is_current,
          startsOn: y.starts_on,
          endsOn: y.ends_on,
        })),
        yearId: year?.id ?? null,
        periods: periods.map((x): SchoolPeriod => ({
          id: x.id,
          label: x.label,
          startsAt: x.starts_at,
          endsAt: x.ends_at,
          kind: x.kind,
        })),
        holidays: holidays.map((h): SchoolHoliday => ({
          id: h.id,
          yearId: h.year_id,
          label: h.label,
          startsOn: h.starts_on,
          endsOn: h.ends_on,
        })),
        timetables: timetables.map(ttOut),
        timetable: tt ? ttOut(tt) : null,
        slots,
        classes,
        teachers,
        clashes: clashesOf(slots, classes, learners, (id) => name.get(id) ?? id),
        schoolDays: tt ? schoolDays(tt, holidays).length : 0,
        canManage: await (async () => {
          const sc = await academicScope(tx, caller);
          return sc.all || sc.programmes.has(p.id);
        })(),
      };
    });
    if (!out) return reply.code(404).send({ error: "no_programme" });
    return out;
  });

  // ── writing ─────────────────────────────────────────────────────────────────────────────────
  /** a school:manage write — refusals and changes audited under one step name */
  const write = <B extends z.ZodTypeAny>(
    route: string,
    step: string,
    schema: B,
    run: (tx: TenantTx, b: z.infer<B>, caller: Caller) => Promise<object | Refusal>,
  ) =>
    app.secured("POST", route, async (caller, req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      await caller.write<object>(`POST ${route}`, body, async (tx) => {
        const refuse = (reason: string, status: number, extra: object = {}) => ({
          status,
          body: { ok: false as const, reason, ...extra },
          audit: {
            action: "school:manage",
            resource: { step },
            outcome: "denied" as const,
            reason,
          },
        });
        if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
          return refuse("not_staff", 403);
        if (!(await isK12(caller))) return refuse("no_k12_package", 404);
        // K12-R-1: the school's administrators and the academic manager, or a coordinator of the
        // programme the change touches (holidays are school-wide: years and terms)
        const sc = await academicScope(tx, caller);
        if (!sc.all && !sc.programmes.size)
          return refuse(caller.ctx.role === "staff" ? "access_policy" : "not_staff", 403);
        const B = schema.safeParse(body);
        if (!B.success) return refuse("invalid", 422);
        if (!sc.all) {
          const b = B.data as Record<string, unknown>;
          const str = (v: unknown) => (typeof v === "string" ? v : "");
          const ps =
            step === "holiday"
              ? [null]
              : step === "periods"
                ? [str(b.programme)]
                : step === "timetable"
                  ? [
                      ...(b.id ? [await programmeOf.timetable(tx, str(b.id))] : []),
                      ...(b.year ? [await programmeOf.year(tx, str(b.year))] : []),
                    ]
                  : [await programmeOf.timetable(tx, str(b.timetable))];
          if (!ps.length || ps.some((x) => !x || !sc.programmes.has(x)))
            return refuse("not_your_programme", 403);
        }
        await sql`select pg_advisory_xact_lock(hashtext('schedule:' || ${caller.ctx.orgId}))`.execute(
          tx,
        );
        const r = await run(tx, B.data, caller);
        if ("ok" in r && r.ok === false) {
          const { reason, ...rest } = r as Refusal;
          const extra: Record<string, unknown> = { ...rest };
          delete extra.ok;
          const status =
            reason === "not_found" ? 404 : reason === "clash" || reason === "in_use" ? 409 : 422;
          return refuse(reason, status, extra);
        }
        return {
          status: 200,
          body: { ok: true, ...r },
          audit: {
            action: "school:manage",
            resource: { step },
            outcome: "allowed" as const,
            after: { ...body, rows: Array.isArray(body.rows) ? body.rows.length : undefined },
          },
        };
      });
    });

  // bell schedule: the whole list of a programme's periods, replaced at once
  write(
    "/v1/school/periods",
    "periods",
    z
      .object({
        programme: UUID,
        periods: z
          .array(
            z
              .object({
                id: UUID.optional(),
                label: z.string().trim().min(1).max(30),
                startsAt: TIME,
                endsAt: TIME,
                kind: z.enum(["lesson", "break"]),
              })
              .strict(),
          )
          .max(20),
      })
      .strict(),
    async (tx, b, caller) => {
      if (
        !(await tx
          .selectFrom("k12_programme")
          .select("id")
          .where("id", "=", b.programme)
          .executeTakeFirst())
      )
        return { ok: false, reason: "not_found" };
      const list = [...b.periods].sort((x, y) => x.startsAt.localeCompare(y.startsAt));
      for (const [i, x] of list.entries()) {
        if (minutes(x.endsAt) <= minutes(x.startsAt)) return { ok: false, reason: "times" };
        const next = list[i + 1];
        if (next && minutes(next.startsAt) < minutes(x.endsAt))
          return { ok: false, reason: "times" };
      }
      if (new Set(list.map((x) => x.label.toLowerCase())).size !== list.length)
        return { ok: false, reason: "label_taken" };
      const old = await tx
        .selectFrom("k12_period")
        .select("id")
        .where("programme_id", "=", b.programme)
        .execute();
      const keep = new Set(list.map((x) => x.id).filter(Boolean));
      const gone = old.map((x) => x.id).filter((id) => !keep.has(id));
      if (gone.length) {
        const used = await sql<{ n: number }>`
          select (select count(*) from k12_slot where period_id in (${sql.join(gone)}))
               + (select count(*) from k12_session where period_id in (${sql.join(gone)})) as n`.execute(
          tx,
        );
        if (Number(used.rows[0]?.n ?? 0) > 0) return { ok: false, reason: "in_use" };
        await tx.deleteFrom("k12_period").where("id", "in", gone).execute();
      }
      // labels may swap between periods: clear them first
      for (const x of list.filter((p) => p.id && old.some((o) => o.id === p.id)))
        await tx
          .updateTable("k12_period")
          .set({ label: `~${x.id!.slice(0, 20)}` })
          .where("id", "=", x.id!)
          .execute();
      for (const x of list) {
        const v = { label: x.label, starts_at: x.startsAt, ends_at: x.endsAt, kind: x.kind };
        if (x.id && old.some((o) => o.id === x.id))
          await tx.updateTable("k12_period").set(v).where("id", "=", x.id).execute();
        else
          await tx
            .insertInto("k12_period")
            .values({ org_id: caller.ctx.orgId, id: randomUUID(), programme_id: b.programme, ...v })
            .execute();
      }
      return {};
    },
  );

  write(
    "/v1/school/holidays",
    "holiday",
    z
      .object({
        years: z.array(UUID).min(1).max(20),
        label: z.string().trim().min(1).max(60),
        from: DATE,
        to: DATE,
      })
      .strict(),
    async (tx, b, caller) => {
      if (b.to < b.from) return { ok: false, reason: "dates" };
      const years = await tx
        .selectFrom("k12_year")
        .select("id")
        .where("id", "in", b.years)
        .execute();
      if (years.length !== new Set(b.years).size) return { ok: false, reason: "not_found" };
      for (const y of years)
        await tx
          .insertInto("k12_holiday")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            year_id: y.id,
            label: b.label,
            starts_on: b.from,
            ends_on: b.to,
            added_by: caller.ctx.principalId,
          })
          .execute();
      return { added: years.length };
    },
  );
  write("/v1/school/holidays/remove", "holiday", z.object({ id: UUID }).strict(), async (tx, b) => {
    const r = await tx.deleteFrom("k12_holiday").where("id", "=", b.id).executeTakeFirst();
    return Number(r.numDeletedRows) ? {} : { ok: false, reason: "not_found" };
  });

  const TT = z
    .object({
      year: UUID,
      label: z.string().trim().min(1).max(40),
      cycle: z.enum(["weekly", "rotation"]),
      weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
      cycleDays: z.number().int().min(2).max(20),
      from: DATE,
      to: DATE,
    })
    .strict();
  const ttChecks = async (tx: TenantTx, b: z.infer<typeof TT>, self?: string) => {
    const y = await yearOf(tx, b.year);
    if (!y) return "not_found";
    if (b.to <= b.from || b.from < y.starts_on || b.to > y.ends_on) return "dates";
    const others = (await timetablesOf(tx, { yearId: b.year })).filter((t) => t.id !== self);
    if (others.some((t) => t.label.toLowerCase() === b.label.toLowerCase())) return "label_taken";
    if (others.some((t) => t.starts_on <= b.to && b.from <= t.ends_on)) return "overlap";
    return null;
  };
  write("/v1/school/timetables", "timetable", TT, async (tx, b, caller) => {
    const no = await ttChecks(tx, b);
    if (no) return { ok: false, reason: no };
    const id = randomUUID();
    await tx
      .insertInto("k12_timetable")
      .values({
        org_id: caller.ctx.orgId,
        id,
        year_id: b.year,
        label: b.label,
        cycle: b.cycle,
        weekdays: [...new Set(b.weekdays)].sort(),
        cycle_days: b.cycleDays,
        starts_on: b.from,
        ends_on: b.to,
        generated_at: null,
        generated_by: null,
        created_by: caller.ctx.principalId,
        created_at: new Date(),
      })
      .execute();
    return { id };
  });
  write("/v1/school/timetables/update", "timetable", TT.extend({ id: UUID }), async (tx, b) => {
    const t = (await timetablesOf(tx, { id: b.id }))[0];
    if (!t || t.year_id !== b.year) return { ok: false, reason: "not_found" };
    const no = await ttChecks(tx, b, b.id);
    if (no) return { ok: false, reason: no };
    // a new cycle makes the placed days meaningless: only before any slot
    if (
      (t.cycle !== b.cycle || (b.cycle === "rotation" && t.cycle_days !== b.cycleDays)) &&
      t.slots
    )
      return { ok: false, reason: "has_slots" };
    await tx
      .updateTable("k12_timetable")
      .set({
        label: b.label,
        cycle: b.cycle,
        weekdays: [...new Set(b.weekdays)].sort(),
        cycle_days: b.cycleDays,
        starts_on: b.from,
        ends_on: b.to,
      })
      .where("id", "=", b.id)
      .execute();
    return {};
  });
  write(
    "/v1/school/timetables/remove",
    "timetable",
    z.object({ id: UUID }).strict(),
    async (tx, b) => {
      const t = (await timetablesOf(tx, { id: b.id }))[0];
      if (!t) return { ok: false, reason: "not_found" };
      if (t.sessions > 0 || t.generated_at) return { ok: false, reason: "generated" };
      await tx.deleteFrom("k12_timetable").where("id", "=", b.id).execute();
      return {};
    },
  );

  /** checks a slot fits its timetable: the day, a lesson period of the programme, a class of the year */
  const fits = async (tx: TenantTx, t: TtRow, day: number, periodId: string, classId: string) => {
    const y = await yearOf(tx, t.year_id);
    const p = await tx
      .selectFrom("k12_period")
      .select(["programme_id", "kind"])
      .where("id", "=", periodId)
      .executeTakeFirst();
    const k = await tx
      .selectFrom("k12_class")
      .select("year_id")
      .where("class_id", "=", classId)
      .executeTakeFirst();
    if (!p || !k) return "not_found";
    if (p.programme_id !== y?.programme_id || k.year_id !== t.year_id) return "other_programme";
    if (p.kind !== "lesson") return "break";
    const okDay = t.cycle === "weekly" ? t.weekdays.includes(day) : day >= 1 && day <= t.cycle_days;
    return okDay ? null : "day";
  };

  write(
    "/v1/school/timetable/slot",
    "timetable-slot",
    z
      .object({
        timetable: UUID,
        day: z.number().int().min(1).max(20),
        period: UUID,
        class: z.string().min(1).max(64),
        room: z.string().trim().min(1).max(40).nullable().optional(),
        remove: z.literal(true).optional(),
        force: z.literal(true).optional(),
      })
      .strict(),
    async (tx, b, caller) => {
      const t = (await timetablesOf(tx, { id: b.timetable }))[0];
      if (!t) return { ok: false, reason: "not_found" };
      const key = { timetable_id: t.id, day: b.day, period_id: b.period, class_id: b.class };
      if (b.remove) {
        const r = await tx
          .deleteFrom("k12_slot")
          .where("timetable_id", "=", key.timetable_id)
          .where("day", "=", key.day)
          .where("period_id", "=", key.period_id)
          .where("class_id", "=", key.class_id)
          .executeTakeFirst();
        return Number(r.numDeletedRows) ? {} : { ok: false, reason: "not_found" };
      }
      const no = await fits(tx, t, b.day, b.period, b.class);
      if (no) return { ok: false, reason: no };
      const slot: TimetableSlot = {
        day: b.day,
        periodId: b.period,
        classId: b.class,
        room: b.room ?? null,
      };
      const others = (await slotsOf(tx, t.id)).filter(
        (s) => !(s.day === b.day && s.periodId === b.period && s.classId === b.class),
      );
      if (!b.force) {
        const { classes, learners } = await classesOf(tx, t.year_id);
        const names = new Map((await teachersOf(tx)).map((x) => [x.id, x.name]));
        const c = clashesOf(
          [...others.filter((s) => s.day === b.day && s.periodId === b.period), slot],
          classes,
          learners,
          (id) => names.get(id) ?? id,
        );
        if (c.length) return { ok: false, reason: "clash", clashes: c };
      }
      await tx
        .insertInto("k12_slot")
        .values({ org_id: caller.ctx.orgId, ...key, room: slot.room })
        .onConflict((oc) =>
          oc
            .columns(["org_id", "timetable_id", "day", "period_id", "class_id"])
            .doUpdateSet({ room: slot.room }),
        )
        .execute();
      return {};
    },
  );

  // import: rows pasted from Excel replace the slots, all or nothing
  write(
    "/v1/school/timetable/import",
    "timetable-import",
    z
      .object({
        timetable: UUID,
        rows: z
          .array(
            z
              .object({
                class: z.string().trim().min(1).max(120),
                day: z.number().int().min(1).max(20),
                period: z.string().trim().min(1).max(30),
                room: z.string().trim().max(40).nullable().optional(),
              })
              .strict(),
          )
          .min(1)
          .max(3000),
      })
      .strict(),
    async (tx, b, caller) => {
      const t = (await timetablesOf(tx, { id: b.timetable }))[0];
      if (!t) return { ok: false, reason: "not_found" };
      const y = await yearOf(tx, t.year_id);
      const periods = y ? await periodsOf(tx, y.programme_id) : [];
      const { classes } = await classesOf(tx, t.year_id);
      const byName = new Map(classes.map((c) => [c.name.trim().toLowerCase(), c.classId]));
      const byPeriod = new Map(periods.map((p) => [p.label.trim().toLowerCase(), p]));
      const errors: { row: number; problem: string }[] = [];
      const slots = new Map<string, TimetableSlot>();
      b.rows.forEach((r, i) => {
        const classId = byName.get(r.class.toLowerCase());
        const p = byPeriod.get(r.period.toLowerCase());
        const okDay = t.cycle === "weekly" ? t.weekdays.includes(r.day) : r.day <= t.cycle_days;
        const problem = !classId
          ? "class"
          : !p
            ? "period"
            : p.kind !== "lesson"
              ? "break"
              : !okDay
                ? "day"
                : null;
        if (problem) errors.push({ row: i + 1, problem });
        else
          slots.set(`${r.day}|${p!.id}|${classId}`, {
            day: r.day,
            periodId: p!.id,
            classId: classId!,
            room: r.room || null,
          });
      });
      if (errors.length)
        return { ok: false, reason: "rows", errors: errors.slice(0, 50), count: errors.length };
      await tx.deleteFrom("k12_slot").where("timetable_id", "=", t.id).execute();
      const vals = [...slots.values()].map((s) => ({
        org_id: caller.ctx.orgId,
        timetable_id: t.id,
        day: s.day,
        period_id: s.periodId,
        class_id: s.classId,
        room: s.room,
      }));
      for (let i = 0; i < vals.length; i += 500)
        await tx
          .insertInto("k12_slot")
          .values(vals.slice(i, i + 500))
          .execute();
      return { placed: vals.length };
    },
  );

  // generate: the timetable's school days, from now on, become OGC sessions
  app.secured("POST", "/v1/school/timetable/generate", async (caller, req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    await caller.write<object>("POST /v1/school/timetable/generate", body, async (tx) => {
      const refuse = (reason: string, status: number) => ({
        status,
        body: { ok: false as const, reason },
        audit: {
          action: "school:manage",
          resource: { step: "timetable-generate" },
          outcome: "denied" as const,
          reason,
        },
      });
      if (caller.ctx.role !== "staff" && caller.ctx.role !== "teacher")
        return refuse("not_staff", 403);
      if (!(await isK12(caller))) return refuse("no_k12_package", 404);
      const sc = await academicScope(tx, caller);
      if (!sc.all && !sc.programmes.size)
        return refuse(caller.ctx.role === "staff" ? "access_policy" : "not_staff", 403);
      const B = z
        .object({ timetable: UUID, preview: z.boolean().optional() })
        .strict()
        .safeParse(body);
      if (!B.success) return refuse("invalid", 422);
      if (!sc.all) {
        const p = await programmeOf.timetable(tx, B.data.timetable);
        if (!p || !sc.programmes.has(p)) return refuse("not_your_programme", 403);
      }
      await sql`select pg_advisory_xact_lock(hashtext('schedule:' || ${caller.ctx.orgId}))`.execute(
        tx,
      );
      const t = (await timetablesOf(tx, { id: B.data.timetable }))[0];
      if (!t) return refuse("not_found", 404);
      const now = caller.now();
      const y = (await yearOf(tx, t.year_id))!;
      const [periods, holidays, slots, subjects] = await Promise.all([
        periodsOf(tx, y.programme_id),
        holidaysOf(tx, t.year_id),
        slotsOf(tx, t.id),
        sql<{ class_id: string; subject: string }>`
          select k.class_id, s.name as subject from k12_class k join k12_subject s on s.id = k.subject_id
           where k.year_id = ${t.year_id}`
          .execute(tx)
          .then((r) => new Map(r.rows.map((x) => [x.class_id, x.subject]))),
      ]);
      if (!slots.length) return refuse("no_slots", 422);
      const period = new Map(periods.map((p) => [p.id, p]));
      const today = vnToday(now);
      const days = schoolDays(t, holidays).filter(([d]) => d >= today);
      // future generated sessions of this timetable: those used stay, the others are recreated
      const future = (
        await sql<{
          session_id: string;
          on_date: string;
          period_id: string;
          class_id: string;
          used: boolean;
        }>`
          select k.session_id, k.on_date::text, k.period_id, s.class_id,
                 (exists (select 1 from attendance a where a.session_id = s.id)
                  or exists (select 1 from absence_excuse e where e.session_id = s.id)
                  or exists (select 1 from makeup_booking m where m.session_id = s.id or m.missed_session_id = s.id)
                  or exists (select 1 from makeup_selfstudy m where m.missed_session_id = s.id)
                  or exists (select 1 from live_class l where l.session_id = s.id)
                  or s.replaced_by is not null or s.replaces is not null) as used
            from k12_session k join session s on s.id = k.session_id
           where k.timetable_id = ${t.id} and s.at > ${new Date(now)}`.execute(tx)
      ).rows;
      const kept = future.filter((f) => f.used);
      const keptKey = new Set(kept.map((f) => `${f.on_date}|${f.period_id}|${f.class_id}`));
      const create: { on: string; day: number; slot: TimetableSlot; at: Date }[] = [];
      for (const [on, day] of days)
        for (const s of slots) {
          if (s.day !== day) continue;
          const p = period.get(s.periodId);
          // a period that became a break (pasted bell schedule) has no lesson
          if (!p || p.kind === "break") continue;
          const at = vnAt(on, p.starts_at);
          if (at.getTime() <= now || keptKey.has(`${on}|${s.periodId}|${s.classId}`)) continue;
          create.push({ on, day, slot: s, at });
        }
      if (create.length > MAX_SESSIONS) return refuse("too_many", 422);
      const result: GenerateResult = {
        days: days.length,
        created: create.length,
        removed: future.length - kept.length,
        kept: kept.length,
        preview: B.data.preview === true,
      };
      if (!result.preview) {
        const drop = future.filter((f) => !f.used).map((f) => f.session_id);
        for (let i = 0; i < drop.length; i += 1000)
          await tx
            .deleteFrom("session")
            .where("id", "in", drop.slice(i, i + 1000))
            .execute();
        const org = caller.ctx.orgId;
        for (let i = 0; i < create.length; i += 400) {
          const part = create.slice(i, i + 400).map((c) => ({ ...c, id: `k12_${randomUUID()}` }));
          await tx
            .insertInto("session")
            .values(
              part.map((c) => {
                const p = period.get(c.slot.periodId)!;
                return {
                  org_id: org,
                  id: c.id,
                  class_id: c.slot.classId,
                  title: `${subjects.get(c.slot.classId) ?? "Lesson"} · ${p.label}`.slice(0, 120),
                  at: c.at,
                  substitute_id: null,
                  held_by: null,
                  replaced_by: null,
                  replaces: null,
                  duration_min: minutes(p.ends_at) - minutes(p.starts_at),
                  room_override: c.slot.room,
                };
              }),
            )
            .execute();
          await tx
            .insertInto("k12_session")
            .values(
              part.map((c) => ({
                org_id: org,
                session_id: c.id,
                timetable_id: t.id,
                on_date: c.on,
                day: c.day,
                period_id: c.slot.periodId,
              })),
            )
            .execute();
        }
        const n = await tx
          .selectFrom("k12_session")
          .select(sql<number>`count(*)::int`.as("n"))
          .where("timetable_id", "=", t.id)
          .executeTakeFirst();
        await tx
          .updateTable("k12_timetable")
          .set({
            generated_at: new Date(now),
            generated_by: caller.ctx.principalId,
            sessions: n?.n ?? 0,
          })
          .where("id", "=", t.id)
          .execute();
      }
      return {
        status: 200,
        body: { ok: true, ...result },
        audit: {
          action: "school:manage",
          resource: { step: "timetable-generate" },
          outcome: "allowed" as const,
          after: { timetable: t.id, ...result },
        },
      };
    });
  });
}
