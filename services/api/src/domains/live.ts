/*
 * TM-1 (owner 23/12, OGC-ADR-077): Teaching Mode.
 *  - The class teacher (or today's substitute) — or staff of the class's center — starts a live
 *    lesson for a class: one open per class. It uses the latest published version of the course
 *    linked to the class; a lesson with no course can still run the class tools.
 *  - Two screens of the same signed-in teacher follow one state: the projector reads it with a
 *    long poll (GET …/pulse?after=n waits up to 25 s), the phone changes it (POST …/state).
 *    Waiters are held in this process (one API process on VM2).
 *  - Stars given in class are evidence for the "Class star" reward (XP); nothing else is scored.
 *  - Ending saves where the lesson stopped and the teacher's notes; the next start resumes there.
 * Content goes only to people allowed to run the class (the teacher sees answers).
 */
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import { authorize, normalizeLesson } from "@ogc/contracts";
import type {
  CourseContent,
  ClassReport,
  CourseLesson,
  DisplayPulse,
  DisplayRole,
  DisplayView,
  LiveAsk,
  LiveDisplay,
  LiveMine,
  LivePulse,
  LiveSeat,
  LiveState,
  LiveTally,
  LiveView,
  MyLiveClass,
  TeachClass,
} from "@ogc/contracts";
import { withTenant, type Db, type TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { notifyLearner } from "../notify.js";
import { familyLearners } from "./excuses.js";

const VN = 7 * 3_600_000;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const vnStart = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) - VN);
const DAY = 86_400_000;
const EMPTY: LiveState = {
  lesson: 0,
  slide: 0,
  reveal: false,
  blank: false,
  timer: null,
  pick: null,
  cheer: null,
  ask: null,
};

// ── LQ-1: answers ──────────────────────────────────────────────────────────────────────────
/** How a typed answer is compared: case, spaces, quotes and end punctuation do not count. */
export function normAnswer(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[.,!?;:"“”()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function scoreOf(ask: LiveAsk, choice: number | null, text: string | null): boolean | null {
  if (ask.kind === "choice") return ask.correct === null ? null : choice === ask.correct;
  if (!ask.answers.length || text === null) return null;
  const t = normAnswer(text);
  return ask.answers.some((a) => normAnswer(a) === t);
}
type Roster = { id: string; name: string }[];
async function rosterOf(tx: TenantTx, classId: string): Promise<Roster> {
  return tx
    .selectFrom("roster")
    .innerJoin("learner", "learner.id", "roster.learner_id")
    .select(["learner.id as id", "learner.display_name as name"])
    .where("roster.class_id", "=", classId)
    .orderBy("learner.display_name")
    .execute();
}
async function tallyOf(tx: TenantTx, liveId: string, ask: LiveAsk, roster: Roster): Promise<LiveTally> {
  const rows = await tx
    .selectFrom("live_answer")
    .select(["learner_id", "choice", "text", "correct", "ms"])
    .where("live_id", "=", liveId)
    .where("ask_id", "=", ask.id)
    .orderBy("ms")
    .execute();
  const name = new Map(roster.map((r) => [r.id, r.name]));
  const counts = ask.options.map((_, i) => rows.filter((r) => r.choice === i).length);
  const groups = new Map<string, { text: string; count: number; correct: boolean | null }>();
  for (const r of rows)
    if (r.text !== null) {
      const k = normAnswer(r.text);
      const g = groups.get(k);
      if (g) g.count++;
      else groups.set(k, { text: r.text.trim(), count: 1, correct: r.correct });
    }
  return {
    askId: ask.id,
    total: roster.length,
    answered: rows.length,
    counts,
    texts: [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 12),
    correctCount: rows.filter((r) => r.correct === true).length,
    fastest: rows
      .filter((r) => r.correct === true)
      .slice(0, 5)
      .map((r) => ({
        learnerId: r.learner_id,
        name: name.get(r.learner_id) ?? "",
        seconds: Math.round(r.ms / 100) / 10,
      })),
    done: rows.map((r) => r.learner_id),
  };
}
/** What a learner's device may see of the state: no answer key before the results. */
function forLearner(st: LiveState): LiveState {
  const a = st.ask;
  return {
    ...st,
    ask: a ? { ...a, correct: a.show ? a.correct : null, answers: a.show ? a.answers : [] } : null,
  };
}

// ── waiters (long poll) ────────────────────────────────────────────────────────────────────
const waiters = new Map<string, Set<() => void>>();
function wake(id: string) {
  const w = waiters.get(id);
  if (!w) return;
  waiters.delete(id);
  for (const f of w) f();
}
function waitFor(id: string, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const set = waiters.get(id) ?? new Set();
    waiters.set(id, set);
    const done = () => {
      clearTimeout(timer);
      set.delete(done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    set.add(done);
  });
}

// ── who may run a class ────────────────────────────────────────────────────────────────────
type Cls = {
  id: string;
  name: string;
  teacher_id: string | null;
  center_id: string;
  center: string;
};
async function classesOf(tx: TenantTx, caller: Caller, now: number): Promise<Cls[] | null> {
  const all = (await tx
    .selectFrom("class as k")
    .innerJoin("center as c", "c.id", "k.center_id")
    .select([
      "k.id as id",
      "k.name as name",
      "k.teacher_id as teacher_id",
      "k.center_id as center_id",
      "c.name as center",
    ])
    .orderBy("k.name")
    .execute()) as Cls[];
  if (caller.ctx.role === "staff")
    return all.filter(
      (k) =>
        authorize(caller.ctx, "schedule:manage", { orgId: caller.ctx.orgId, centerId: k.center_id })
          .allow,
    );
  if (caller.ctx.role !== "teacher") return null;
  const me = (
    await tx
      .selectFrom("teacher")
      .select("id")
      .where("principal_id", "=", caller.ctx.principalId)
      .executeTakeFirst()
  )?.id;
  if (!me) return [];
  const today = vnDay(now);
  const subs = new Set(
    (
      await tx
        .selectFrom("session")
        .select("class_id")
        .where("substitute_id", "=", me)
        .where("at", ">=", vnStart(today))
        .where(
          "at",
          "<",
          vnStart(new Date(Date.parse(`${today}T00:00:00Z`) + DAY).toISOString().slice(0, 10)),
        )
        .execute()
    ).map((r) => r.class_id),
  );
  return all.filter((k) => k.teacher_id === me || subs.has(k.id));
}

async function courseOf(
  tx: TenantTx,
  classId: string,
): Promise<{ ref: string; version: number; content: CourseContent } | null> {
  const link = await tx
    .selectFrom("class_course_link")
    .select("course_ref")
    .where("class_id", "=", classId)
    .where("status", "=", "linked")
    .executeTakeFirst();
  if (!link) return null;
  const v = await tx
    .selectFrom("course_version")
    .select(["version", "content"])
    .where("course_ref", "=", link.course_ref)
    .orderBy("version", "desc")
    .executeTakeFirst();
  if (!v) return null;
  return { ref: link.course_ref, version: v.version, content: v.content as CourseContent };
}

async function contentAt(
  tx: TenantTx,
  ref: string,
  version: number,
): Promise<CourseContent | null> {
  const v = await tx
    .selectFrom("course_version")
    .select("content")
    .where("course_ref", "=", ref)
    .where("version", "=", version)
    .executeTakeFirst();
  return (v?.content as CourseContent | undefined) ?? null;
}

async function todaySession(tx: TenantTx, classId: string, now: number) {
  const today = vnDay(now);
  return tx
    .selectFrom("session")
    .select(["id", "at", "title"])
    .where("class_id", "=", classId)
    .where("state", "=", "scheduled")
    .where("at", ">=", vnStart(today))
    .where("at", "<", new Date(vnStart(today).getTime() + DAY))
    .orderBy("at")
    .executeTakeFirst();
}

async function starsOf(tx: TenantTx, liveId: string): Promise<Record<string, number>> {
  const rows = await tx
    .selectFrom("live_star")
    .select(["learner_id", "points"])
    .where("live_id", "=", liveId)
    .execute();
  const out: Record<string, number> = {};
  for (const r of rows) out[r.learner_id] = (out[r.learner_id] ?? 0) + r.points;
  return out;
}

const State = z
  .object({
    lesson: z.number().int().min(0).max(200),
    slide: z.number().int().min(0).max(2000),
    reveal: z.boolean(),
    blank: z.boolean(),
    join: z.boolean(),
    timer: z
      .object({
        endsAt: z.string().datetime().nullable(),
        pausedLeft: z.number().int().min(0).max(7200).nullable(),
        seconds: z.number().int().min(5).max(7200),
      })
      .strict()
      .nullable(),
    pick: z
      .object({
        learnerId: z.string().max(64),
        name: z.string().max(120),
        at: z.string().datetime(),
      })
      .strict()
      .nullable(),
    cheer: z
      .object({
        names: z.array(z.string().max(120)).max(30),
        points: z.number().int().min(1).max(5),
        at: z.string().datetime(),
      })
      .strict()
      .nullable(),
  })
  .partial()
  .strict();

/** TR-1: the reports of the last `limit` ended live lessons of each learner's classes. */
export async function classReports(
  tx: TenantTx,
  learnerIds: string[],
  limit = 12,
): Promise<ClassReport[]> {
  if (!learnerIds.length) return [];
  const rows = await tx
    .selectFrom("live_class as v")
    .innerJoin("roster as r", "r.class_id", "v.class_id")
    .innerJoin("learner as l", "l.id", "r.learner_id")
    .innerJoin("class as k", "k.id", "v.class_id")
    .select([
      "v.id as liveId",
      "v.session_id as sessionId",
      "v.ended_at as endedAt",
      "v.reached as reached",
      "l.id as learnerId",
      "l.display_name as learnerName",
      "k.name as className",
    ])
    .where("r.learner_id", "in", learnerIds)
    .where("v.ended_at", "is not", null)
    .orderBy("v.ended_at", "desc")
    .limit(limit * learnerIds.length)
    .execute();
  if (!rows.length) return [];
  const liveIds = [...new Set(rows.map((r) => r.liveId))];
  const [stars, answers, marks] = await Promise.all([
    tx
      .selectFrom("live_star")
      .select(["live_id", "learner_id", "points"])
      .where("live_id", "in", liveIds)
      .where("learner_id", "in", learnerIds)
      .execute(),
    tx
      .selectFrom("live_answer")
      .select(["live_id", "learner_id", "correct"])
      .where("live_id", "in", liveIds)
      .where("learner_id", "in", learnerIds)
      .execute(),
    tx
      .selectFrom("attendance")
      .select(["session_id", "learner_id", "mark"])
      .where("learner_id", "in", learnerIds)
      .where(
        "session_id",
        "in",
        [...new Set(rows.map((r) => r.sessionId).filter((x): x is string => !!x))].concat(["-"]),
      )
      .execute(),
  ]);
  return rows.map((r) => {
    const mine = answers.filter((a) => a.live_id === r.liveId && a.learner_id === r.learnerId);
    const scored = mine.filter((a) => a.correct !== null);
    const mark = marks.find((m) => m.session_id === r.sessionId && m.learner_id === r.learnerId);
    return {
      liveId: r.liveId,
      learnerId: r.learnerId,
      learnerName: r.learnerName,
      className: r.className,
      at: new Date(r.endedAt!).toISOString(),
      lessonTitle: ((r.reached ?? {}) as { lessonTitle?: string }).lessonTitle ?? "",
      attendance: (mark?.mark as ClassReport["attendance"]) ?? null,
      stars: stars
        .filter((x) => x.live_id === r.liveId && x.learner_id === r.learnerId)
        .reduce((t, x) => t + x.points, 0),
      answered: mine.length,
      scored: scored.length,
      right: scored.filter((a) => a.correct === true).length,
    };
  });
}

export function registerLive(app: Api, db?: Db, clock: () => number = Date.now): void {
  app.secured("GET", "/v1/live/classes", async (caller, _req, reply) => {
    const out = await caller.tenant(async (tx): Promise<TeachClass[] | null> => {
      const now = caller.now();
      const cls = await classesOf(tx, caller, now);
      if (!cls) return null;
      const roster = await tx.selectFrom("roster").select("class_id").execute();
      const res: TeachClass[] = [];
      for (const k of cls) {
        const c = await courseOf(tx, k.id);
        const s = await todaySession(tx, k.id, now);
        const open = await tx
          .selectFrom("live_class")
          .select("id")
          .where("class_id", "=", k.id)
          .where("ended_at", "is", null)
          .executeTakeFirst();
        const last = await tx
          .selectFrom("live_class")
          .select(["reached", "notes", "ended_at", "course_ref", "course_version"])
          .where("class_id", "=", k.id)
          .where("ended_at", "is not", null)
          .orderBy("ended_at", "desc")
          .executeTakeFirst();
        const r = (last?.reached ?? null) as {
          lesson: number;
          slide: number;
          lessonTitle: string;
        } | null;
        res.push({
          classId: k.id,
          className: k.name,
          centerName: k.center,
          learners: roster.filter((x) => x.class_id === k.id).length,
          course: c
            ? {
                ref: c.ref,
                title: c.content.title,
                lessons: c.content.lessons.map((l) => ({
                  id: l.id,
                  title: l.title,
                  blocks: l.blocks.length,
                })),
              }
            : null,
          session: s ? { id: s.id, at: new Date(s.at).toISOString(), title: s.title } : null,
          open: open?.id ?? null,
          last:
            last && r
              ? { ...r, notes: last.notes, endedAt: new Date(last.ended_at!).toISOString() }
              : null,
        });
      }
      return res;
    });
    return out ?? reply.code(403).send({ error: "not_allowed" });
  });

  /** May the caller run this live lesson? (the class is theirs) */
  async function mine(tx: TenantTx, caller: Caller, id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) return null;
    const row = await tx
      .selectFrom("live_class")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
    if (!row) return null;
    const cls = await classesOf(tx, caller, caller.now());
    const k = cls?.find((x) => x.id === row.class_id);
    return k ? { row, k } : null;
  }

  app.secured("POST", "/v1/live", async (caller, req) => {
    const b = z
      .object({
        classId: z.string().min(1).max(64),
        lesson: z.number().int().min(0).max(200).optional(),
      })
      .strict()
      .safeParse(req.body ?? null);
    await caller.write<{ ok: true; id: string } | { ok: false; reason: string }>(
      "POST /v1/live",
      { body: req.body ?? null },
      async (tx) => {
        if (!b.success)
          return {
            status: 422,
            body: { ok: false, reason: "invalid" },
            audit: { action: "live:start", resource: {}, outcome: "denied", reason: "invalid" },
          };
        const now = caller.now();
        const k = (await classesOf(tx, caller, now))?.find((x) => x.id === b.data.classId);
        if (!k)
          return {
            status: 404,
            body: { ok: false, reason: "not_found" },
            audit: {
              action: "live:start",
              resource: { classId: b.data.classId },
              outcome: "denied",
              reason: "not_found",
            },
          };
        const open = await tx
          .selectFrom("live_class")
          .select("id")
          .where("class_id", "=", k.id)
          .where("ended_at", "is", null)
          .executeTakeFirst();
        if (open)
          return {
            status: 200,
            body: { ok: true, id: open.id },
            audit: {
              action: "live:start",
              resource: { classId: k.id, id: open.id },
              outcome: "allowed",
            },
          };
        const c = await courseOf(tx, k.id);
        const last = await tx
          .selectFrom("live_class")
          .select(["reached", "course_ref"])
          .where("class_id", "=", k.id)
          .where("ended_at", "is not", null)
          .orderBy("ended_at", "desc")
          .executeTakeFirst();
        const r =
          last?.course_ref === c?.ref
            ? ((last?.reached ?? null) as { lesson: number; slide: number } | null)
            : null;
        const lessons = c?.content.lessons.length ?? 0;
        const lesson = Math.min(b.data.lesson ?? r?.lesson ?? 0, Math.max(0, lessons - 1));
        const slide =
          b.data.lesson === undefined || b.data.lesson === r?.lesson ? (r?.slide ?? 0) : 0;
        const id = randomUUID();
        const s = await todaySession(tx, k.id, now);
        await tx
          .insertInto("live_class")
          .values({
            org_id: caller.ctx.orgId,
            id,
            class_id: k.id,
            session_id: s?.id ?? null,
            teacher_principal: caller.ctx.principalId,
            course_ref: c?.ref ?? null,
            course_version: c?.version ?? null,
            state: JSON.stringify({ ...EMPTY, lesson, slide }),
            started_at: new Date(now),
          })
          .execute();
        return {
          status: 200,
          body: { ok: true, id },
          audit: { action: "live:start", resource: { classId: k.id, id }, outcome: "allowed" },
        };
      },
    );
  });

  app.secured("GET", "/v1/live/:id", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const out = await caller.tenant(async (tx): Promise<LiveView | null> => {
      const m = await mine(tx, caller, id);
      if (!m) return null;
      const { row, k } = m;
      const content =
        row.course_ref && row.course_version
          ? await contentAt(tx, row.course_ref, row.course_version)
          : null;
      const roster = await tx
        .selectFrom("roster")
        .innerJoin("learner", "learner.id", "roster.learner_id")
        .select(["learner.id as id", "learner.display_name as name"])
        .where("roster.class_id", "=", k.id)
        .orderBy("learner.display_name")
        .execute();
      return {
        id: row.id,
        classId: k.id,
        className: k.name,
        centerName: k.center,
        sessionId: row.session_id,
        startedAt: new Date(row.started_at).toISOString(),
        endedAt: row.ended_at ? new Date(row.ended_at).toISOString() : null,
        course:
          content && row.course_ref
            ? { ref: row.course_ref, title: content.title, version: row.course_version! }
            : null,
        lessons: (content?.lessons ?? []).map((l) => normalizeLesson(l as CourseLesson)),
        roster,
        state: { ...EMPTY, ...(row.state as Partial<LiveState>) },
        version: row.version,
        stars: await starsOf(tx, row.id),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  /** A learner of the class, on their own device. */
  async function seatOf(tx: TenantTx, caller: Caller, id: string) {
    if (caller.ctx.role !== "learner" || !/^[0-9a-f-]{36}$/.test(id)) return null;
    const row = await tx
      .selectFrom("live_class")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
    if (!row) return null;
    const me = await tx
      .selectFrom("learner")
      .innerJoin("roster", "roster.learner_id", "learner.id")
      .select(["learner.id as id", "learner.display_name as name"])
      .where("learner.principal_id", "=", caller.ctx.principalId)
      .where("roster.class_id", "=", row.class_id)
      .executeTakeFirst();
    return me ? { row, me } : null;
  }

  const pulseOf = async (tx: TenantTx, caller: Caller, id: string): Promise<LivePulse | null> => {
    const m = await mine(tx, caller, id);
    if (m) {
      const state = { ...EMPTY, ...(m.row.state as Partial<LiveState>) };
      return {
        version: m.row.version,
        state,
        stars: await starsOf(tx, id),
        ended: !!m.row.ended_at,
        tally: state.ask ? await tallyOf(tx, id, state.ask, await rosterOf(tx, m.k.id)) : null,
      };
    }
    const seat = await seatOf(tx, caller, id);
    if (!seat) return null;
    const state = forLearner({ ...EMPTY, ...(seat.row.state as Partial<LiveState>) });
    const stars = await starsOf(tx, id);
    let mineAns: LiveMine | null = null;
    if (state.ask) {
      const a = await tx
        .selectFrom("live_answer")
        .select(["choice", "text", "correct"])
        .where("live_id", "=", id)
        .where("ask_id", "=", state.ask.id)
        .where("learner_id", "=", seat.me.id)
        .executeTakeFirst();
      if (a)
        mineAns = {
          askId: state.ask.id,
          choice: a.choice,
          text: a.text,
          correct: state.ask.show ? a.correct : null,
        };
    }
    return {
      version: seat.row.version,
      state,
      stars: { [seat.me.id]: stars[seat.me.id] ?? 0 },
      ended: !!seat.row.ended_at,
      mine: mineAns,
    };
  };

  // the long poll of every screen: answers at once when the state moved past `after`, else waits
  app.secured("GET", "/v1/live/:id/pulse", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const after = Number((req.query as { after?: string }).after ?? -1);
    let p = await caller.tenant((tx) => pulseOf(tx, caller, id));
    if (!p) return reply.code(404).send({ error: "not_found" });
    if (p.version <= after && !p.ended) {
      await waitFor(id, 25_000);
      p = await caller.tenant((tx) => pulseOf(tx, caller, id));
      if (!p) return reply.code(404).send({ error: "not_found" });
    }
    reply.header("cache-control", "no-store");
    return p;
  });

  const change = (
    route: string,
    run: (
      tx: TenantTx,
      caller: Caller,
      row: { id: string; state: unknown; class_id: string; ended_at: Date | null },
      body: unknown,
    ) => Promise<{ patch?: Partial<LiveState>; audit?: Record<string, unknown>; error?: string }>,
  ) =>
    app.secured("POST", route, async (caller, req) => {
      const id = String((req.params as { id?: string }).id ?? "");
      await caller.write<{ ok: true; version: number } | { ok: false; reason: string }>(
        route,
        { id, body: req.body ?? null },
        async (tx) => {
          const m = await mine(tx, caller, id);
          if (!m)
            return {
              status: 404,
              body: { ok: false, reason: "not_found" },
              audit: {
                action: "live:change",
                resource: { id },
                outcome: "denied",
                reason: "not_found",
              },
            };
          if (m.row.ended_at)
            return {
              status: 409,
              body: { ok: false, reason: "ended" },
              audit: {
                action: "live:change",
                resource: { id },
                outcome: "denied",
                reason: "ended",
              },
            };
          const r = await run(tx, caller, m.row, req.body ?? null);
          if (r.error)
            return {
              status: 422,
              body: { ok: false, reason: r.error },
              audit: {
                action: "live:change",
                resource: { id },
                outcome: "denied",
                reason: r.error,
              },
            };
          const next = { ...EMPTY, ...(m.row.state as Partial<LiveState>), ...(r.patch ?? {}) };
          const { version } = await tx
            .updateTable("live_class")
            .set({ state: JSON.stringify(next), version: sql<number>`version + 1` })
            .where("id", "=", id)
            .returning("version")
            .executeTakeFirstOrThrow();
          return {
            status: 200,
            body: { ok: true, version },
            audit: {
              action: "live:change",
              resource: { id, ...(r.audit ?? {}) },
              outcome: "allowed",
            },
          };
        },
      );
      // wake the screens only once the change is committed
      wake(id);
    });

  change("/v1/live/:id/state", async (_tx, _caller, _row, body) => {
    const b = State.safeParse(body);
    if (!b.success) return { error: "invalid" };
    return { patch: b.data as Partial<LiveState> };
  });

  change("/v1/live/:id/stars", async (tx, caller, row, body) => {
    const b = z
      .object({
        learnerIds: z.array(z.string().min(1).max(64)).min(1).max(30),
        points: z.number().int().min(1).max(5),
      })
      .strict()
      .safeParse(body);
    if (!b.success) return { error: "invalid" };
    const roster = await tx
      .selectFrom("roster")
      .innerJoin("learner", "learner.id", "roster.learner_id")
      .select(["learner.id as id", "learner.display_name as name"])
      .where("roster.class_id", "=", row.class_id)
      .execute();
    const names: string[] = [];
    for (const l of b.data.learnerIds) {
      const who = roster.find((x) => x.id === l);
      if (!who) return { error: "not_on_roster" };
      names.push(who.name);
    }
    const at = new Date(caller.now());
    for (const l of b.data.learnerIds)
      await tx
        .insertInto("live_star")
        .values({
          org_id: caller.ctx.orgId,
          id: randomUUID(),
          live_id: row.id,
          learner_id: l,
          points: b.data.points,
          given_by: caller.ctx.principalId,
          at,
        })
        .execute();
    return {
      patch: { cheer: { names, points: b.data.points, at: at.toISOString() } },
      audit: { stars: b.data.learnerIds.length, points: b.data.points },
    };
  });

  // ── LQ-1: the class answers on their devices ─────────────────────────────────────────────
  const Ask = z.discriminatedUnion("action", [
    z
      .object({
        action: z.literal("open"),
        kind: z.enum(["choice", "text"]),
        prompt: z.string().trim().max(300),
        options: z.array(z.string().trim().min(1).max(120)).max(6),
        correct: z.number().int().min(0).max(5).nullable(),
        answers: z.array(z.string().trim().min(1).max(80)).max(10),
        image: z.string().url().max(500).nullable(),
      })
      .strict(),
    z.object({ action: z.literal("close") }).strict(),
    z.object({ action: z.literal("reopen") }).strict(),
    z.object({ action: z.literal("show"), show: z.boolean() }).strict(),
    z.object({ action: z.literal("clear") }).strict(),
  ]);
  change("/v1/live/:id/ask", async (_tx, caller, row, body) => {
    const b = Ask.safeParse(body);
    if (!b.success) return { error: "invalid" };
    const cur = ((row.state as Partial<LiveState>).ask ?? null) as LiveAsk | null;
    const d = b.data;
    if (d.action === "open") {
      if (d.kind === "choice" && (d.options.length < 2 || (d.correct !== null && d.correct >= d.options.length)))
        return { error: "invalid" };
      if (d.kind === "text" && (d.options.length || d.correct !== null)) return { error: "invalid" };
      const ask: LiveAsk = {
        id: randomUUID(),
        kind: d.kind,
        prompt: d.prompt,
        options: d.options,
        correct: d.correct,
        answers: d.kind === "text" ? d.answers : [],
        image: d.image,
        open: true,
        show: false,
        at: new Date(caller.now()).toISOString(),
      };
      return { patch: { ask, pick: null }, audit: { ask: ask.id, kind: ask.kind } };
    }
    if (d.action === "clear") return { patch: { ask: null } };
    if (!cur) return { error: "no_question" };
    if (d.action === "close") return { patch: { ask: { ...cur, open: false } } };
    if (d.action === "reopen") return { patch: { ask: { ...cur, open: true, show: false } } };
    return { patch: { ask: { ...cur, show: d.show, open: d.show ? false : cur.open } } };
  });

  app.secured("POST", "/v1/live/:id/answer", async (caller, req) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const b = z
      .object({
        askId: z.string().min(1).max(64),
        learnerId: z.string().min(1).max(64).optional(),
        choice: z.number().int().min(0).max(9).optional(),
        text: z.string().trim().min(1).max(200).optional(),
      })
      .strict()
      .safeParse(req.body ?? null);
    type Res = { ok: true } | { ok: false; reason: string };
    await caller.write<Res>("POST /v1/live/:id/answer", { id, body: req.body ?? null }, async (tx) => {
      const deny = (status: number, reason: string) => ({
        status,
        body: { ok: false as const, reason },
        audit: { action: "live:answer", resource: { id }, outcome: "denied" as const, reason },
      });
      if (!b.success) return deny(422, "invalid");
      // the learner on their device, or the teacher's class device answering for a learner
      let row: { id: string; state: unknown; ended_at: Date | null; class_id: string } | null = null;
      let learnerId: string | null = null;
      const seat = await seatOf(tx, caller, id);
      if (seat) {
        row = seat.row;
        learnerId = seat.me.id;
        if (b.data.learnerId && b.data.learnerId !== learnerId) return deny(403, "not_allowed");
      } else {
        const m = await mine(tx, caller, id);
        if (!m) return deny(404, "not_found");
        row = m.row;
        if (!b.data.learnerId) return deny(422, "invalid");
        if (!(await rosterOf(tx, m.k.id)).some((r) => r.id === b.data.learnerId))
          return deny(422, "not_on_roster");
        learnerId = b.data.learnerId;
      }
      if (row.ended_at) return deny(409, "ended");
      const ask = ((row.state as Partial<LiveState>).ask ?? null) as LiveAsk | null;
      if (!ask || ask.id !== b.data.askId || !ask.open) return deny(409, "closed");
      const choice = ask.kind === "choice" ? (b.data.choice ?? null) : null;
      const text = ask.kind === "text" ? (b.data.text ?? null) : null;
      if (ask.kind === "choice" && (choice === null || choice >= ask.options.length))
        return deny(422, "invalid");
      if (ask.kind === "text" && text === null) return deny(422, "invalid");
      const done = await tx
        .selectFrom("live_answer")
        .select("id")
        .where("live_id", "=", id)
        .where("ask_id", "=", ask.id)
        .where("learner_id", "=", learnerId)
        .executeTakeFirst();
      if (done) return deny(409, "already");
      const now = caller.now();
      const correct = scoreOf(ask, choice, text);
      await tx
        .insertInto("live_answer")
        .values({
          org_id: caller.ctx.orgId,
          id: randomUUID(),
          live_id: id,
          ask_id: ask.id,
          learner_id: learnerId,
          choice,
          text,
          correct,
          ms: Math.max(0, now - Date.parse(ask.at)),
          sent_by: caller.ctx.principalId,
          at: new Date(now),
        })
        .execute();
      // a right answer is one "Class star" (XP)
      if (correct === true)
        await tx
          .insertInto("live_star")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            live_id: id,
            learner_id: learnerId,
            points: 1,
            given_by: caller.ctx.principalId,
            at: new Date(now),
          })
          .execute();
      await tx
        .updateTable("live_class")
        .set({ version: sql<number>`version + 1` })
        .where("id", "=", id)
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: {
          action: "live:answer",
          resource: { id, ask: ask.id, learnerId },
          outcome: "allowed",
        },
      };
    });
    // wake the screens only once the answer is committed
    wake(id);
  });

  app.secured("GET", "/v1/live/:id/seat", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const out = await caller.tenant(async (tx): Promise<LiveSeat | null> => {
      const seat = await seatOf(tx, caller, id);
      if (!seat) return null;
      const k = await tx
        .selectFrom("class")
        .select("name")
        .where("id", "=", seat.row.class_id)
        .executeTakeFirst();
      return { id, className: k?.name ?? "", learner: seat.me };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.secured("GET", "/v1/me/live", async (caller) =>
    caller.tenant(async (tx): Promise<MyLiveClass[]> => {
      if (caller.ctx.role !== "learner") return [];
      return tx
        .selectFrom("live_class as v")
        .innerJoin("class as k", "k.id", "v.class_id")
        .innerJoin("roster as r", "r.class_id", "v.class_id")
        .innerJoin("learner as l", "l.id", "r.learner_id")
        .select(["v.id as id", "k.name as className"])
        .where("l.principal_id", "=", caller.ctx.principalId)
        .where("v.ended_at", "is", null)
        .execute();
    }),
  );

  app.secured("POST", "/v1/live/:id/end", async (caller, req) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const b = z
      .object({ notes: z.string().trim().max(2000).optional() })
      .strict()
      .safeParse(req.body ?? {});
    await caller.write<{ ok: true } | { ok: false; reason: string }>(
      "POST /v1/live/:id/end",
      { id, body: req.body ?? null },
      async (tx) => {
        const m = await mine(tx, caller, id);
        if (!m || !b.success)
          return {
            status: 404,
            body: { ok: false, reason: "not_found" },
            audit: { action: "live:end", resource: { id }, outcome: "denied", reason: "not_found" },
          };
        if (m.row.ended_at)
          return {
            status: 200,
            body: { ok: true },
            audit: { action: "live:end", resource: { id }, outcome: "allowed" },
          };
        const st = { ...EMPTY, ...(m.row.state as Partial<LiveState>) };
        const content =
          m.row.course_ref && m.row.course_version
            ? await contentAt(tx, m.row.course_ref, m.row.course_version)
            : null;
        const reached = {
          lesson: st.lesson,
          slide: st.slide,
          lessonTitle: content?.lessons[st.lesson]?.title ?? "",
        };
        await tx
          .updateTable("live_class")
          .set({
            ended_at: new Date(caller.now()),
            notes: b.data.notes || null,
            reached: JSON.stringify(reached),
            version: sql<number>`version + 1`,
          })
          .where("id", "=", id)
          .execute();
        // TR-1: each learner's report goes to the family (Zalo, for those who chose it)
        const roster = (await rosterOf(tx, m.k.id)).map((r) => r.id);
        const now = new Date(caller.now());
        for (const r of (await classReports(tx, roster, 1)).filter((x) => x.liveId === id)) {
          if (r.attendance === "absent") continue; // an absence has its own path (excuses, make-ups)
          await notifyLearner(tx, now, r.learnerId, "class_report", `report:${id}:${r.learnerId}`, (name, school) => ({
            learner_name: name,
            class_name: m.k.name,
            attendance: r.attendance === "late" ? "Đi muộn" : r.attendance === "present" ? "Có mặt" : "Đã học",
            stars: `${r.stars} sao`,
            answers: r.scored ? `${r.right}/${r.scored} câu đúng` : `${r.answered} câu trả lời`,
            school,
          }));
        }
        return {
          status: 200,
          body: { ok: true },
          audit: {
            action: "live:end",
            resource: { id, classId: m.k.id },
            outcome: "allowed",
            after: reached,
          },
        };
      },
    );
    // wake the screens only once the change is committed
    wake(id);
  });

  // ── TM-3: more screens (paired with a 6-digit code) ──────────────────────────────────────
  // A code waits in this process for 15 minutes; once the teacher pairs it, the screen collects
  // a durable key "<org>.<display id>.<secret>" (only its SHA-256 is stored).
  const pending = new Map<string, { secret: string; expires: number; key?: string; role?: DisplayRole }>();
  const codeOf = (secret: string) => [...pending].find(([, v]) => v.secret === secret);
  const sweep = () => {
    const t = clock();
    for (const [c, v] of pending) if (v.expires < t) pending.delete(c);
  };
  const hits = new Map<string, { start: number; n: number }>();
  const allowIp = (ip: string, n: number) => {
    const t = clock();
    const h = hits.get(ip);
    if (!h || t - h.start > 600_000) {
      if (hits.size > 5000) hits.clear();
      hits.set(ip, { start: t, n: 1 });
      return true;
    }
    return ++h.n <= n;
  };
  const sha = (x: string) => createHash("sha256").update(`ogc-display:${x}`).digest("hex");

  app.post("/v1/public/displays", { config: { public: true } }, async (req, reply) => {
    if (!allowIp(`new|${req.ip}`, 30)) return reply.code(429).send({ error: "too_many_requests" });
    sweep();
    if (pending.size > 2000) return reply.code(503).send({ error: "busy" });
    let code = "";
    do code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    while (pending.has(code));
    const secret = randomBytes(18).toString("base64url");
    pending.set(code, { secret, expires: clock() + 15 * 60_000 });
    reply.header("cache-control", "no-store");
    return { code, token: secret };
  });

  app.get("/v1/public/displays/claim", { config: { public: true } }, async (req, reply) => {
    reply.header("cache-control", "no-store");
    sweep();
    const token = String((req.query as { token?: string }).token ?? "");
    const hit = token.length >= 20 ? codeOf(token) : undefined;
    if (!hit) return reply.code(404).send({ error: "expired" });
    const [code, v] = hit;
    if (!v.key) return { paired: false };
    pending.delete(code); // the key is handed over once
    return { paired: true, key: v.key, role: v.role };
  });

  app.secured("GET", "/v1/live/:id/displays", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const out = await caller.tenant(async (tx): Promise<LiveDisplay[] | null> => {
      if (!(await mine(tx, caller, id))) return null;
      const rows = await tx
        .selectFrom("live_display")
        .select(["id", "role", "label", "created_at"])
        .where("live_id", "=", id)
        .where("revoked_at", "is", null)
        .orderBy("created_at")
        .execute();
      return rows.map((r) => ({ id: r.id, role: r.role, label: r.label, createdAt: new Date(r.created_at).toISOString() }));
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.secured("POST", "/v1/live/:id/displays", async (caller, req) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const b = z
      .object({
        code: z.string().regex(/^\d{6}$/),
        role: z.enum(["slides", "board", "answers"]),
        label: z.string().trim().max(40).optional(),
      })
      .strict()
      .safeParse(req.body ?? null);
    type R = { ok: true; id: string } | { ok: false; reason: string };
    await caller.write<R>("POST /v1/live/:id/displays", { id, body: req.body ?? null }, async (tx) => {
      const deny = (status: number, reason: string) => ({
        status,
        body: { ok: false as const, reason },
        audit: { action: "live:display", resource: { id }, outcome: "denied" as const, reason },
      });
      if (!b.success) return deny(422, "invalid");
      const m = await mine(tx, caller, id);
      if (!m) return deny(404, "not_found");
      if (m.row.ended_at) return deny(409, "ended");
      sweep();
      const p = pending.get(b.data.code);
      if (!p || p.key) return deny(404, "wrong_code");
      const did = randomUUID();
      const key = `${caller.ctx.orgId}.${did}.${randomBytes(24).toString("base64url")}`;
      await tx
        .insertInto("live_display")
        .values({
          org_id: caller.ctx.orgId,
          id: did,
          live_id: id,
          key_hash: sha(key),
          role: b.data.role,
          label: b.data.label ?? "",
          created_by: caller.ctx.principalId,
          created_at: new Date(caller.now()),
        })
        .execute();
      p.key = key;
      p.role = b.data.role;
      return {
        status: 200,
        body: { ok: true as const, id: did },
        audit: { action: "live:display", resource: { id, display: did, role: b.data.role }, outcome: "allowed" as const },
      };
    });
  });

  app.secured("POST", "/v1/live/:id/displays/:did/remove", async (caller, req) => {
    const { id = "", did = "" } = req.params as { id?: string; did?: string };
    await caller.write<{ ok: boolean; reason?: string }>(
      "POST /v1/live/:id/displays/:did/remove",
      { id, did },
      async (tx) => {
        const m = await mine(tx, caller, id);
        if (!m || !/^[0-9a-f-]{36}$/.test(did))
          return {
            status: 404,
            body: { ok: false, reason: "not_found" },
            audit: { action: "live:display", resource: { id }, outcome: "denied" as const, reason: "not_found" },
          };
        await tx
          .updateTable("live_display")
          .set({ revoked_at: new Date(caller.now()) })
          .where("id", "=", did)
          .where("live_id", "=", id)
          .where("revoked_at", "is", null)
          .execute();
        return {
          status: 200,
          body: { ok: true },
          audit: { action: "live:display", resource: { id, display: did, step: "remove" }, outcome: "allowed" as const },
        };
      },
    );
    wake(id);
  });

  /** A paired screen's key → its organization, display and live lesson (or null). */
  const screenOf = async (raw: unknown, requestId: string) => {
    if (!db || typeof raw !== "string") return null;
    const m = /^([0-9a-f-]{36})\.([0-9a-f-]{36})\.[A-Za-z0-9_-]{20,64}$/.exec(raw);
    if (!m) return null;
    const [, org, did] = m as unknown as [string, string, string];
    return withTenant(db, { orgId: org, principalId: "display", requestId }, async (tx) => {
      const d = await tx
        .selectFrom("live_display")
        .selectAll()
        .where("id", "=", did)
        .where("key_hash", "=", sha(raw))
        .executeTakeFirst();
      return d ? { org, d } : null;
    });
  };

  const displayPulse = async (tx: TenantTx, liveId: string, role: DisplayRole, removed: boolean): Promise<DisplayPulse | null> => {
    const row = await tx.selectFrom("live_class").selectAll().where("id", "=", liveId).executeTakeFirst();
    if (!row) return null;
    const state = forLearner({ ...EMPTY, ...(row.state as Partial<LiveState>) });
    return {
      version: row.version,
      state,
      stars: await starsOf(tx, liveId),
      ended: !!row.ended_at,
      role,
      removed,
      tally: state.ask ? await tallyOf(tx, liveId, state.ask, await rosterOf(tx, row.class_id)) : null,
    };
  };

  app.get("/v1/public/displays/view", { config: { public: true } }, async (req, reply) => {
    reply.header("cache-control", "no-store");
    const sc = await screenOf(req.headers["x-display-key"], req.id);
    if (!sc || sc.d.revoked_at) return reply.code(404).send({ error: "not_found" });
    const out = await withTenant(db!, { orgId: sc.org, principalId: "display", requestId: req.id }, async (tx): Promise<DisplayView | null> => {
      const row = await tx.selectFrom("live_class").selectAll().where("id", "=", sc.d.live_id).executeTakeFirst();
      if (!row) return null;
      const k = await tx.selectFrom("class").select("name").where("id", "=", row.class_id).executeTakeFirst();
      const content = row.course_ref && row.course_version ? await contentAt(tx, row.course_ref, row.course_version) : null;
      const p = await displayPulse(tx, row.id, sc.d.role, false);
      return {
        id: row.id,
        classId: row.class_id,
        className: k?.name ?? "",
        startedAt: new Date(row.started_at).toISOString(),
        endedAt: row.ended_at ? new Date(row.ended_at).toISOString() : null,
        lessons: (content?.lessons ?? []).map((l) => normalizeLesson(l as CourseLesson)),
        roster: await rosterOf(tx, row.class_id),
        state: p!.state,
        version: row.version,
        stars: p!.stars,
        role: sc.d.role,
        tally: p!.tally ?? null,
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  app.get("/v1/public/displays/pulse", { config: { public: true } }, async (req, reply) => {
    reply.header("cache-control", "no-store");
    const after = Number((req.query as { after?: string }).after ?? -1);
    const sc = await screenOf(req.headers["x-display-key"], req.id);
    if (!sc) return reply.code(404).send({ error: "not_found" });
    const read = () =>
      withTenant(db!, { orgId: sc.org, principalId: "display", requestId: req.id }, async (tx) => {
        const d = await tx.selectFrom("live_display").select(["role", "revoked_at"]).where("id", "=", sc.d.id).executeTakeFirst();
        return displayPulse(tx, sc.d.live_id, d?.role ?? sc.d.role, !d || !!d.revoked_at);
      });
    let p = await read();
    if (!p) return reply.code(404).send({ error: "not_found" });
    if (p.version <= after && !p.ended && !p.removed) {
      await waitFor(sc.d.live_id, 25_000);
      p = await read();
      if (!p) return reply.code(404).send({ error: "not_found" });
    }
    return p;
  });

  // ── TR-1: lesson reports ─────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/me/class-reports", async (caller) =>
    caller.tenant(async (tx) => classReports(tx, await familyLearners(tx, caller))),
  );
  app.secured("GET", "/v1/learners/:id/class-reports", async (caller, req, reply) => {
    const id = String((req.params as { id?: string }).id ?? "");
    const out = await caller.tenant(async (tx) => {
      const cls = await classesOf(tx, caller, caller.now());
      if (!cls || !/^[\w.:-]{1,64}$/.test(id)) return null;
      const inMine = await tx
        .selectFrom("roster")
        .select("class_id")
        .where("learner_id", "=", id)
        .where("class_id", "in", cls.map((k) => k.id).concat(["-"]))
        .executeTakeFirst();
      return inMine ? classReports(tx, [id], 20) : null;
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });
}
