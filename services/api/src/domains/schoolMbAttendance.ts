/*
 * SP-2a (owner 29/12): homeroom attendance from ManageBac, read only — from the start of the
 * school year (or the days asked) up to today. Learned from EduOS's mirror (code only, no data):
 *
 *   GET /v2p3/year-groups/{id}/homeroom/attendance/date/{yyyy-mm-dd}
 *     → students[].attendance = { status (label), note, category: { status } }
 *
 *  - The year group is the OGC homeroom it was imported as (k12_ext kind "homeroom"), of a
 *    current year; the days are the year's weekdays without its holidays, up to today.
 *  - ManageBac's categories: 1 present, 2 late, 0 absent, 13 excused, 10 health issue and 15 RAL
 *    counted as excused; -1 (or none) is "not taken": never stored, and a mark ManageBac took
 *    back is removed. A category OGC has no equivalent for is skipped (counted).
 *  - A mark entered in OGC (source "ogc") is never overwritten; ManageBac's own marks are made
 *    equal to ManageBac for each homeroom and day.
 *  - In steps that stay under the proxy's time; the page (and the night sync) goes on from `next`.
 */
import { sql } from "kysely";
import { z } from "zod";
import type { AttendanceRead } from "@ogc/contracts";
import { MbError, type MbClient } from "../managebac.js";
import type { Api, Caller } from "../server.js";

const BUDGET_MS = 6_000;
const DEADLINE_MS = 9_000;
const ACTOR = "svc-managebac";
const CATEGORY: Record<number, "present" | "late" | "absent" | "excused"> = {
  0: "absent",
  1: "present",
  2: "late",
  13: "excused",
  10: "excused",
  15: "excused",
};

export interface MbAttendanceDeps {
  isK12: (c: Caller) => Promise<boolean>;
  canImport: (c: Caller) => boolean;
  client: (c: Caller, deadline: number) => Promise<MbClient | null>;
}

type Day = { homeroomId: string; ext: string; date: string };

function weekdays(from: string, to: string, off: { from: string; to: string }[]): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  for (let i = 0; d <= end && i < 400; d.setUTCDate(d.getUTCDate() + 1), i++) {
    const dow = d.getUTCDay();
    const k = d.toISOString().slice(0, 10);
    if (dow !== 0 && dow !== 6 && !off.some((h) => h.from <= k && h.to >= k)) out.push(k);
  }
  return out;
}

export function registerMbAttendance(app: Api, deps: MbAttendanceDeps): void {
  app.secured("POST", "/v1/school/managebac/attendance", async (caller, req, reply) => {
    if (caller.ctx.role !== "staff")
      return reply.code(403).send({ ok: false, reason: "not_staff" });
    if (!(await deps.isK12(caller)))
      return reply.code(404).send({ ok: false, reason: "no_k12_package" });
    if (!deps.canImport(caller))
      return reply.code(403).send({ ok: false, reason: "access_policy" });
    const D = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
    const B = z
      .object({
        offset: z.number().int().min(0).max(1_000_000),
        /** the first day to read (default: each year's first day) */
        from: D.optional(),
        /** the last day (default and at most: today) */
        to: D.optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const started = Date.now();
    const c = await deps.client(caller, started + DEADLINE_MS);
    if (!c) return reply.code(409).send({ ok: false, reason: "not_connected" });
    const today = new Date(caller.now() + 7 * 3600_000).toISOString().slice(0, 10);
    const to = B.data.to && B.data.to < today ? B.data.to : today;
    // every homeroom × school day, in a fixed order (the offset walks it)
    const days: Day[] = await caller.tenant(async (tx) => {
      const hs = (
        await sql<{ id: string; ext: string; year_id: string; from: string; to: string }>`
          select h.id, e.ext_id as ext, y.id as year_id,
                 to_char(y.starts_on, 'YYYY-MM-DD') as "from", to_char(y.ends_on, 'YYYY-MM-DD') as "to"
            from k12_ext e join k12_homeroom h on h.id::text = e.ogc_id
            join k12_year y on y.id = h.year_id and y.is_current
           where e.source = 'managebac' and e.kind = 'homeroom'
           order by e.ext_id`.execute(tx)
      ).rows;
      const holidays = (
        await sql<{ year_id: string; from: string; to: string }>`
          select year_id, to_char(starts_on, 'YYYY-MM-DD') as "from", to_char(ends_on, 'YYYY-MM-DD') as "to"
            from k12_holiday`.execute(tx)
      ).rows;
      return hs.flatMap((h) => {
        const from = B.data.from && B.data.from > h.from ? B.data.from : h.from;
        const last = h.to < to ? h.to : to;
        if (!/^[0-9]{1,12}$/.test(h.ext) || from > last) return [];
        return weekdays(
          from,
          last,
          holidays.filter((x) => x.year_id === h.year_id),
        ).map((date) => ({ homeroomId: h.id, ext: h.ext, date }));
      });
    });
    type Got = { day: Day; marks: { student: string; mark: string | null; note: string | null }[] };
    const got: Got[] = [];
    let i = B.data.offset;
    let unread = 0;
    for (; i < days.length; i++) {
      if (got.length + unread && Date.now() - started > BUDGET_MS) break;
      const day = days[i]!;
      try {
        const d = await c.get(`/v2p3/year-groups/${day.ext}/homeroom/attendance/date/${day.date}`);
        const marks: Got["marks"] = [];
        for (const s of (d?.students ?? []) as unknown[]) {
          const x = s as {
            id?: unknown;
            attendance?: { note?: unknown; category?: { status?: unknown } };
          };
          const student = String(x.id ?? "");
          const cat = x.attendance?.category?.status;
          if (!/^[0-9]{1,12}$/.test(student) || cat === undefined || cat === null || cat === -1)
            continue;
          marks.push({
            student,
            mark: CATEGORY[Number(cat)] ?? null,
            note:
              typeof x.attendance?.note === "string"
                ? x.attendance.note.trim().slice(0, 200) || null
                : null,
          });
        }
        got.push({ day, marks });
      } catch (e) {
        const st = e instanceof MbError ? e.status : 0;
        if (st === 401 || st === 403)
          return reply.code(502).send({ ok: false, reason: "token_refused" });
        unread++;
        if (st === 0) {
          i++;
          break;
        }
      }
    }
    return caller.write<unknown>(
      "POST /v1/school/managebac/attendance",
      { offset: B.data.offset, from: B.data.from ?? null, to, n: got.length },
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
        let skipped = 0;
        for (const g of got) {
          const rows = g.marks.flatMap((m) => {
            const learner = learners.get(m.student);
            if (!learner || !m.mark) {
              skipped++;
              return [];
            }
            return [
              { learner, mark: m.mark as "present" | "late" | "absent" | "excused", note: m.note },
            ];
          });
          const have = await tx
            .selectFrom("k12_homeroom_attendance")
            .select(["learner_id", "mark", "note", "source"])
            .where("homeroom_id", "=", g.day.homeroomId)
            .where("on_date", "=", g.day.date)
            .execute();
          const keep = new Set(rows.map((r) => r.learner));
          const gone = have.filter((h) => h.source === "managebac" && !keep.has(h.learner_id));
          if (gone.length) {
            await tx
              .deleteFrom("k12_homeroom_attendance")
              .where("homeroom_id", "=", g.day.homeroomId)
              .where("on_date", "=", g.day.date)
              .where("source", "=", "managebac")
              .where(
                "learner_id",
                "in",
                gone.map((x) => x.learner_id),
              )
              .execute();
            removed += gone.length;
          }
          for (const r of rows) {
            const h = have.find((x) => x.learner_id === r.learner);
            if (h && (h.source === "ogc" || (h.mark === r.mark && h.note === r.note))) continue;
            await tx
              .insertInto("k12_homeroom_attendance")
              .values({
                org_id: caller.ctx.orgId,
                homeroom_id: g.day.homeroomId,
                on_date: g.day.date,
                learner_id: r.learner,
                mark: r.mark,
                note: r.note,
                marked_by: ACTOR,
                marked_at: at,
                source: "managebac",
              })
              .onConflict((oc) =>
                oc
                  .columns(["org_id", "homeroom_id", "on_date", "learner_id"])
                  .doUpdateSet({ mark: r.mark, note: r.note, marked_by: ACTOR, marked_at: at })
                  .where("k12_homeroom_attendance.source", "=", "managebac"),
              )
              .execute();
            marks++;
          }
        }
        const out: AttendanceRead = {
          done: i,
          total: days.length,
          next: i < days.length ? i : null,
          marks,
          removed,
          unread,
          skipped,
        };
        return {
          status: 200,
          body: { ok: true, attendance: out },
          audit: {
            action: "school:manage",
            resource: { step: "managebac-attendance" },
            outcome: "allowed" as const,
            after: { offset: B.data.offset, days: got.length, marks, removed, unread, skipped },
          },
        };
      },
    );
  });
}
