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
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authorize, normalizeLesson } from "@ogc/contracts";
import type {
  CourseContent,
  CourseLesson,
  LivePulse,
  LiveState,
  LiveView,
  TeachClass,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";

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
};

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

export function registerLive(app: Api): void {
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

  const pulseOf = async (tx: TenantTx, caller: Caller, id: string): Promise<LivePulse | null> => {
    const m = await mine(tx, caller, id);
    if (!m) return null;
    return {
      version: m.row.version,
      state: { ...EMPTY, ...(m.row.state as Partial<LiveState>) },
      stars: await starsOf(tx, id),
      ended: !!m.row.ended_at,
    };
  };

  // the projector's long poll: answers at once when the state moved past `after`, otherwise waits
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
          const version = m.row.version + 1;
          await tx
            .updateTable("live_class")
            .set({ state: JSON.stringify(next), version })
            .where("id", "=", id)
            .execute();
          setImmediate(() => wake(id));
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
            version: m.row.version + 1,
          })
          .where("id", "=", id)
          .execute();
        setImmediate(() => wake(id));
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
  });
}
