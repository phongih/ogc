/*
 * W-1 (owner 21/12): "Words I know" — the words of the vocabulary cards in lessons a learner
 * completed, reviewed with spaced repetition. Leitner boxes: remembered → the next box (again in
 * 1, 2, 4, 8, 16 days); forgotten → box 1, again tomorrow. A word in box 4 or 5 is "known".
 * A day with enough reviews earns the words_reviewed reward (gamification derives it from the
 * review events). Learners review their own; a guardian sees each linked child's, read-only.
 */
import { sql } from "kysely";
import type { LearnedWord, MyWords } from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { centerToday, learnedVocab } from "./classCourses.js";

const AGAIN_IN = [0, 1, 2, 4, 8, 16]; // days, by box
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function wordsOf(tx: TenantTx, learnerId: string, name: string, now: number, canReview: boolean): Promise<MyWords> {
  const today = centerToday(now);
  const [vocab, rows, todayCount] = await Promise.all([
    learnedVocab(tx, learnerId),
    tx
      .selectFrom("word_review")
      .select(["word_key", "box", sql<string>`to_char(due_on, 'YYYY-MM-DD')`.as("due")])
      .where("learner_id", "=", learnerId)
      .execute(),
    tx
      .selectFrom("word_review_event")
      .select(sql<number>`count(distinct word_key)`.as("n"))
      .where("learner_id", "=", learnerId)
      .where(sql<string>`to_char(at + interval '7 hours', 'YYYY-MM-DD')`, "=", today)
      .executeTakeFirstOrThrow(),
  ]);
  const state = new Map(rows.map((r) => [r.word_key, r]));
  const words: LearnedWord[] = vocab.map((w) => {
    const s = state.get(w.key);
    return { ...w, box: s?.box ?? 0, dueOn: s?.due ?? null, known: (s?.box ?? 0) >= 4 };
  });
  return {
    learnerId,
    name,
    words,
    due: words.filter((w) => !w.dueOn || w.dueOn <= today).length,
    reviewedToday: Number(todayCount.n),
    today,
    canReview,
  };
}

export function registerWords(app: Api): void {
  const learnerOf = async (tx: TenantTx, c: Caller) =>
    c.ctx.role === "learner"
      ? ((await tx.selectFrom("learner").select(["id", "display_name"]).where("principal_id", "=", c.ctx.principalId).executeTakeFirst()) ?? null)
      : null;

  app.secured("GET", "/v1/me/words", async (caller, _req, reply) =>
    caller.tenant(async (tx) => {
      if (caller.ctx.role === "learner") {
        const me = await learnerOf(tx, caller);
        return me ? [await wordsOf(tx, me.id, me.display_name, caller.now(), true)] : [];
      }
      if (caller.ctx.role === "guardian") {
        const kids = await tx
          .selectFrom("guardian_link as g")
          .innerJoin("learner as l", "l.id", "g.learner_id")
          .select(["l.id", "l.display_name"])
          .where("g.guardian_principal_id", "=", caller.ctx.principalId)
          .orderBy("l.display_name")
          .execute();
        return Promise.all(kids.map((k) => wordsOf(tx, k.id, k.display_name, caller.now(), false)));
      }
      return reply.code(403).send({ error: "not_learner" });
    }),
  );

  type Out = { ok: true; box: number; dueOn: string } | { ok: false; reason: "not_allowed" | "not_found" | "invalid" };
  app.secured("POST", "/v1/me/words/review", async (caller, req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    await caller.write<Out>("POST /v1/me/words/review", body, async (tx) => {
      const r = await (async (): Promise<Out> => {
        const me = await learnerOf(tx, caller);
        if (!me) return { ok: false, reason: "not_allowed" };
        if (typeof body.remembered !== "boolean" || typeof body.key !== "string") return { ok: false, reason: "invalid" };
        const key = body.key.trim().toLowerCase();
        if (!(await learnedVocab(tx, me.id)).some((w) => w.key === key)) return { ok: false, reason: "not_found" };
        const now = new Date(caller.now());
        const today = centerToday(now.getTime());
        const prev = await tx.selectFrom("word_review").select(["box"]).where("learner_id", "=", me.id).where("word_key", "=", key).executeTakeFirst();
        const box = body.remembered ? Math.min(5, (prev?.box ?? 0) + 1) : 1;
        const dueOn = addDays(today, AGAIN_IN[box]!);
        if (prev)
          await tx
            .updateTable("word_review")
            .set({
              box,
              due_on: dueOn,
              reviews: sql`reviews + 1`,
              remembered: body.remembered ? sql`remembered + 1` : sql`remembered`,
              last_at: now,
            } as never)
            .where("learner_id", "=", me.id)
            .where("word_key", "=", key)
            .execute();
        else
          await tx
            .insertInto("word_review")
            .values({ org_id: sql`ogc_current_org()`, learner_id: me.id, word_key: key, box, due_on: dueOn, reviews: 1, remembered: body.remembered ? 1 : 0, last_at: now } as never)
            .execute();
        await tx
          .insertInto("word_review_event")
          .values({ org_id: sql`ogc_current_org()`, learner_id: me.id, word_key: key, remembered: body.remembered, at: now } as never)
          .execute();
        return { ok: true, box, dueOn };
      })();
      const code = r.ok ? 200 : r.reason === "invalid" ? 422 : r.reason === "not_found" ? 404 : 403;
      return { status: code, body: r, audit: { action: "words:review", resource: {}, outcome: r.ok ? ("allowed" as const) : ("denied" as const), ...(r.ok ? {} : { reason: r.reason }) } };
    });
  });
}
