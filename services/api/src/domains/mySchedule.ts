/*
 * MS-1 (owner 23/12): "My schedule" for learners and parents — a week of the learner's sessions
 * (their classes' regular sessions and the make-ups they are booked into), with the teacher, room
 * and center, the mark once taken, and any request to be excused. Read-only. Viet Nam weeks.
 */
import { sql } from "kysely";
import type { MyChild, MySchedule, MyScheduleSession } from "@ogc/contracts";
import type { Api } from "../server.js";
import type { TenantTx } from "../db.js";
import { familyLearners } from "./excuses.js";

const VN = 7 * 3_600_000;
const DAY = 86_400_000;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const vnStart = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) - VN);
const mondayOf = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday 0
  return new Date(d.getTime() - dow * DAY).toISOString().slice(0, 10);
};

async function sessionsOf(
  tx: TenantTx,
  learnerIds: string[],
  from: Date,
  to: Date | null,
  now: number,
): Promise<MyScheduleSession[]> {
  if (!learnerIds.length) return [];
  const roster = await tx
    .selectFrom("roster")
    .select(["class_id", "learner_id"])
    .where("learner_id", "in", learnerIds)
    .execute();
  const bookings = await tx
    .selectFrom("makeup_booking")
    .select(["session_id", "learner_id", "missed_session_id"])
    .where("learner_id", "in", learnerIds)
    .execute();
  let q = tx
    .selectFrom("session as s")
    .innerJoin("class as k", "k.id", "s.class_id")
    .innerJoin("center as c", "c.id", "k.center_id")
    .leftJoin("teacher as t", "t.id", "k.teacher_id")
    .leftJoin("teacher as sub", "sub.id", "s.substitute_id")
    .select([
      "s.id as id",
      "s.class_id as class_id",
      "s.title as title",
      "s.at as at",
      "s.state as state",
      "s.kind as kind",
      "k.name as class_name",
      sql<string | null>`coalesce(s.room_override, k.room)`.as("room"),
      sql<number>`coalesce(s.duration_min, k.duration_min)`.as("duration"),
      "c.name as center",
      "c.address as address",
      "t.name as teacher",
      "sub.name as sub",
    ])
    .where("s.at", ">=", from)
    .where((eb) =>
      eb.or([
        eb("s.class_id", "in", [...new Set(roster.map((r) => r.class_id)), "-"]),
        eb("s.id", "in", [...bookings.map((b) => b.session_id), "-"]),
      ]),
    );
  if (to) q = q.where("s.at", "<", to);
  const rows = await q.orderBy("s.at").execute();
  const missedClass = new Map<string, string>();
  if (bookings.length) {
    const missed = await tx
      .selectFrom("session as s")
      .innerJoin("class as k", "k.id", "s.class_id")
      .select(["s.id as id", "k.name as name"])
      .where(
        "s.id",
        "in",
        bookings.map((b) => b.missed_session_id),
      )
      .execute();
    for (const m of missed) missedClass.set(m.id, m.name);
  }
  const ids = rows.map((r) => r.id);
  const marks = ids.length
    ? await tx
        .selectFrom("attendance")
        .select(["session_id", "learner_id", "mark"])
        .where("session_id", "in", ids)
        .where("learner_id", "in", learnerIds)
        .execute()
    : [];
  const excuses = ids.length
    ? await tx
        .selectFrom("absence_excuse")
        .select(["session_id", "learner_id", "state", "submitted_at"])
        .where("session_id", "in", ids)
        .where("learner_id", "in", learnerIds)
        .orderBy("submitted_at")
        .execute()
    : [];
  const out: MyScheduleSession[] = [];
  for (const r of rows)
    for (const l of learnerIds) {
      const regular =
        r.kind === "regular" && roster.some((x) => x.class_id === r.class_id && x.learner_id === l);
      const booking = bookings.find((b) => b.session_id === r.id && b.learner_id === l);
      if (!regular && !booking) continue;
      const at = new Date(r.at).getTime();
      const mark = marks.find((m) => m.session_id === r.id && m.learner_id === l)?.mark ?? null;
      const ex = excuses.filter((x) => x.session_id === r.id && x.learner_id === l).pop();
      out.push({
        sessionId: r.id,
        learnerId: l,
        at: new Date(at).toISOString(),
        endAt: new Date(at + (r.duration ?? 90) * 60_000).toISOString(),
        className: r.class_name,
        title: r.title,
        teacherName: r.sub ?? r.teacher ?? null,
        substitute: !!r.sub,
        room: r.room,
        centerName: r.center,
        centerAddress: r.address,
        kind: regular ? "regular" : "makeup",
        makeupFor: regular ? null : (missedClass.get(booking!.missed_session_id) ?? null),
        status:
          r.state === "cancelled"
            ? "cancelled"
            : at + (r.duration ?? 90) * 60_000 <= now
              ? "past"
              : "upcoming",
        mark: (mark as MyScheduleSession["mark"]) ?? null,
        excuse: (ex?.state as MyScheduleSession["excuse"]) ?? null,
      });
    }
  return out;
}

export function registerMySchedule(app: Api): void {
  // GU-2: the parent's child switcher (a learner gets themselves)
  app.secured("GET", "/v1/me/children", async (caller, _req, reply) => {
    const role = caller.ctx.role;
    if (role !== "learner" && role !== "guardian")
      return reply.code(403).send({ error: "not_family" });
    return caller.tenant(async (tx): Promise<MyChild[]> => {
      const ids = await familyLearners(tx, caller);
      if (!ids.length) return [];
      const [names, rows] = await Promise.all([
        tx
          .selectFrom("learner")
          .select(["id", "display_name"])
          .where("id", "in", ids)
          .orderBy("display_name")
          .execute(),
        tx
          .selectFrom("roster as r")
          .innerJoin("class as k", "k.id", "r.class_id")
          .innerJoin("center as c", "c.id", "k.center_id")
          .select(["r.learner_id as learner", "k.name as cls", "c.name as center"])
          .where("r.learner_id", "in", ids)
          .orderBy("k.name")
          .execute(),
      ]);
      return names.map((n) => ({
        id: n.id,
        name: n.display_name,
        classes: rows.filter((r) => r.learner === n.id).map((r) => r.cls),
        centers: [...new Set(rows.filter((r) => r.learner === n.id).map((r) => r.center))],
      }));
    });
  });

  app.secured("GET", "/v1/me/schedule", async (caller, req, reply) => {
    const role = caller.ctx.role;
    if (role !== "learner" && role !== "guardian")
      return reply.code(403).send({ error: "not_family" });
    const q = (req.query ?? {}) as { week?: string };
    return caller.tenant(async (tx): Promise<MySchedule> => {
      const now = caller.now();
      const ids = await familyLearners(tx, caller);
      const names = ids.length
        ? await tx
            .selectFrom("learner")
            .select(["id", "display_name"])
            .where("id", "in", ids)
            .orderBy("display_name")
            .execute()
        : [];
      const weekStart = mondayOf(
        q.week && /^\d{4}-\d{2}-\d{2}$/.test(q.week) ? q.week : vnDay(now),
      );
      const from = vnStart(weekStart);
      const to = new Date(from.getTime() + 7 * DAY);
      const sessions = await sessionsOf(tx, ids, from, to, now);
      const ahead = (
        await sessionsOf(tx, ids, new Date(now - 3 * 3_600_000), new Date(now + 60 * DAY), now)
      ).filter((s) => s.status === "upcoming" && s.excuse !== "accepted");
      const next = ids
        .map((l) => ahead.find((s) => s.learnerId === l))
        .filter((s): s is MyScheduleSession => !!s);
      return {
        learners: names.map((n) => ({ id: n.id, name: n.display_name })),
        weekStart,
        sessions,
        next,
      };
    });
  });
}
