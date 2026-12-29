/*
 * SP-2b (owner 29/12): class (per-period) attendance from ManageBac, read only. Learned from
 * EduOS's class_attendance job (code only, no data):
 *
 *   GET /v2p3/classes/{id}/attendance/date/{yyyy-mm-dd}
 *     → students[].attendance["<period key>"] = { status, note, category: { status } },
 *       timetable.period_offset (MYP / DP count from 0: key 1 is "period 0")
 *
 *  - The class-days read are the days a class of the current year has a period: its sessions in
 *    OGC, and its timetable's weekdays before the sessions were generated (owner 29/12: sessions
 *    start the day they were generated, so the year's start had none) — without holidays, up to
 *    today. A class that does not meet that day costs no call.
 *  - category -1 (or none) is "not taken": never stored; 0 absent, 1 present, 2 late, 13 excused,
 *    10 health issue and 15 RAL excused; any other category is skipped.
 *  - For each class-day read, the mirror is made equal to ManageBac; k12_mb_class_day records it.
 *  - Two modes: "recent" reads the last 7 days again (each run once: `since`); "backfill" reads
 *    the days never read, newest first. In steps under the proxy's time; the night sync runs both.
 */
import { sql } from "kysely";
import { z } from "zod";
import type { ClassAttendanceRead } from "@ogc/contracts";
import { MbError, type MbClient } from "../managebac.js";
import type { Api, Caller } from "../server.js";
import type { TenantTx } from "../db.js";

const BUDGET_MS = 6_000;
const DEADLINE_MS = 9_000;
const RECENT_DAYS = 7;
const CATEGORY: Record<number, "present" | "late" | "absent" | "excused"> = {
  0: "absent",
  1: "present",
  2: "late",
  13: "excused",
  10: "excused",
  15: "excused",
};

export interface MbClassAttendanceDeps {
  isK12: (c: Caller) => Promise<boolean>;
  canImport: (c: Caller) => boolean;
  client: (c: Caller, deadline: number) => Promise<MbClient | null>;
}

type ClassDay = { ext: string; class_id: string; date: string };

async function candidates(
  tx: TenantTx,
  mode: "recent" | "backfill",
  today: string,
  since: Date,
  limit: number,
): Promise<{ list: ClassDay[]; left: number }> {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - (RECENT_DAYS - 1) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const q = (count: boolean) => sql<ClassDay & { n: number }>`
    with cls as (
      select e.ext_id as ext, k.class_id, y.id as year_id, y.starts_on
        from k12_ext e join k12_class k on k.class_id = e.ogc_id
        join k12_year y on y.id = k.year_id and y.is_current
       where e.source = 'managebac' and e.kind = 'class' and e.ext_id ~ '^[0-9]{1,12}$'
    ), days as (
      -- the days the class has a session in OGC …
      select c.ext, c.class_id, (s.at at time zone 'Asia/Ho_Chi_Minh')::date as d
        from cls c join session s on s.class_id = c.class_id and s.state = 'scheduled'
       where (s.at at time zone 'Asia/Ho_Chi_Minh')::date between c.starts_on and ${today}::date
      union
      -- … and the days its timetable gives it a period, before the sessions were generated
      -- (a weekly timetable: the slot's weekday; a rotation: every teaching weekday), without holidays
      select c.ext, c.class_id, g::date as d
        from cls c join k12_slot sl on sl.class_id = c.class_id
        join k12_timetable tt on tt.id = sl.timetable_id
        cross join lateral generate_series(greatest(tt.starts_on, c.starts_on), least(tt.ends_on, ${today}::date), interval '1 day') g
       where extract(isodow from g)::int = any(tt.weekdays)
         and (tt.cycle = 'rotation' or extract(isodow from g)::int = sl.day)
         and not exists (
           select 1 from k12_holiday h
            where h.year_id = c.year_id and g::date between h.starts_on and h.ends_on)
    )
    select ${count ? sql`count(*)::int as n` : sql`d.ext, d.class_id, to_char(d.d, 'YYYY-MM-DD') as date`}
      from days d
      left join k12_mb_class_day r on r.class_id = d.class_id and r.on_date = d.d
     where ${
       mode === "recent"
         ? sql`d.d >= ${from}::date and (r.read_at is null or r.read_at < ${since})`
         : sql`r.class_id is null`
     }
     ${count ? sql`` : sql`order by d.d desc, d.ext limit ${limit}`}`;
  const list = (await q(false).execute(tx)).rows.map(({ ext, class_id, date }) => ({
    ext,
    class_id,
    date,
  }));
  const left = (await q(true).execute(tx)).rows[0]?.n ?? 0;
  return { list, left };
}

export function registerMbClassAttendance(app: Api, deps: MbClassAttendanceDeps): void {
  app.secured("POST", "/v1/school/managebac/class-attendance", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff")
      return reply.code(403).send({ ok: false, reason: "not_staff" });
    if (!(await deps.isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    if (!deps.canImport(caller))
      return reply.code(403).send({ ok: false, reason: "access_policy" });
    const B = z
      .object({
        mode: z.enum(["recent", "backfill"]),
        /** "recent": the run's start — a class-day read since then is not read again */
        since: z.string().datetime().optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const started = Date.now();
    const c = await deps.client(caller, started + DEADLINE_MS);
    if (!c) return reply.code(409).send({ ok: false, reason: "not_connected" });
    const today = new Date(caller.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const since = B.data.since ? new Date(B.data.since) : new Date(caller.now());
    const { list } = await caller.tenant((tx) => candidates(tx, B.data.mode, today, since, 60));
    type Got = {
      day: ClassDay;
      rows: {
        student: string;
        period: number;
        label: string;
        mark: string | null;
        note: string | null;
      }[];
    };
    const got: Got[] = [];
    let unread = 0;
    for (const day of list) {
      if (got.length + unread && Date.now() - started > BUDGET_MS) break;
      try {
        const d = await c.get(`/v2p3/classes/${day.ext}/attendance/date/${day.date}`);
        const off = Number(d?.timetable?.period_offset ?? 0) || 0;
        const rows: Got["rows"] = [];
        for (const s of (d?.students ?? []) as unknown[]) {
          const x = s as {
            id?: unknown;
            attendance?: Record<string, { note?: unknown; category?: { status?: unknown } }>;
          };
          const student = String(x.id ?? "");
          if (!/^[0-9]{1,12}$/.test(student)) continue;
          for (const [k, rec] of Object.entries(x.attendance ?? {})) {
            const cat = rec?.category?.status;
            const n = Number(k);
            if (!Number.isInteger(n) || n < 0 || n > 30) continue;
            if (cat === undefined || cat === null || cat === -1) continue;
            rows.push({
              student,
              period: n,
              label: `P${n + off}`,
              mark: CATEGORY[Number(cat)] ?? null,
              note: typeof rec?.note === "string" ? rec.note.trim().slice(0, 200) || null : null,
            });
          }
        }
        got.push({ day, rows });
      } catch (e) {
        const st = e instanceof MbError ? e.status : 0;
        if (st === 401 || st === 403)
          return reply.code(502).send({ ok: false, reason: "token_refused" });
        unread++;
        if (st === 0) break;
      }
    }
    return caller.write<unknown>(
      "POST /v1/school/managebac/class-attendance",
      { mode: B.data.mode, n: got.length },
      async (tx) => {
        const learners = new Map(
          (
            await tx
              .selectFrom("k12_ext")
              .select(["ext_id", "ogc_id"])
              .where("source", "=", "managebac")
              .where("kind", "=", "student")
              .execute()
          ).map((r) => [r.ext_id, r.ogc_id]),
        );
        const at = new Date(caller.now());
        let marks = 0;
        let removed = 0;
        for (const g of got) {
          const rows = g.rows.flatMap((r) => {
            const learner = learners.get(r.student);
            return learner && r.mark
              ? [{ ...r, learner, mark: r.mark as "present" | "late" | "absent" | "excused" }]
              : [];
          });
          const keep = new Set(rows.map((r) => `${r.learner}:${r.period}`));
          const have = await tx
            .selectFrom("k12_mb_class_attendance")
            .select(["learner_id", "period", "mark", "note", "label"])
            .where("class_id", "=", g.day.class_id)
            .where("on_date", "=", g.day.date)
            .execute();
          for (const h of have)
            if (!keep.has(`${h.learner_id}:${h.period}`)) {
              await tx
                .deleteFrom("k12_mb_class_attendance")
                .where("class_id", "=", g.day.class_id)
                .where("on_date", "=", g.day.date)
                .where("period", "=", h.period)
                .where("learner_id", "=", h.learner_id)
                .execute();
              removed++;
            }
          for (const r of rows) {
            const h = have.find((x) => x.learner_id === r.learner && x.period === r.period);
            if (h && h.mark === r.mark && h.note === r.note && h.label === r.label) continue;
            const v = { label: r.label, mark: r.mark, note: r.note };
            await tx
              .insertInto("k12_mb_class_attendance")
              .values({
                org_id: caller.ctx.orgId,
                class_id: g.day.class_id,
                on_date: g.day.date,
                period: r.period,
                learner_id: r.learner,
                ...v,
              })
              .onConflict((oc) =>
                oc
                  .columns(["org_id", "class_id", "on_date", "period", "learner_id"])
                  .doUpdateSet(v),
              )
              .execute();
            marks++;
          }
          await tx
            .insertInto("k12_mb_class_day")
            .values({
              org_id: caller.ctx.orgId,
              class_id: g.day.class_id,
              on_date: g.day.date,
              read_at: at,
              marks: rows.length,
            })
            .onConflict((oc) =>
              oc
                .columns(["org_id", "class_id", "on_date"])
                .doUpdateSet({ read_at: at, marks: rows.length }),
            )
            .execute();
        }
        const left = (await candidates(tx, B.data.mode, today, since, 1)).left;
        const out: ClassAttendanceRead = {
          mode: B.data.mode,
          read: got.length,
          left,
          marks,
          removed,
          unread,
        };
        return {
          status: 200,
          body: { ok: true, classAttendance: out },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-class-attendance" },
            outcome: "allowed" as const,
            after: { mode: B.data.mode, read: got.length, marks, removed, unread, left },
          },
        };
      },
    );
  });
}
