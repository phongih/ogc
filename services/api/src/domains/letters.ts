/*
 * L-1 (owner 21/12): letters of encouragement to a learner ("My letters", as in EduOS).
 *  - One way: learners read letters, they never reply — no messaging with children.
 *  - Senders and whom they may write to: the teacher → learners of their own classes; a guardian →
 *    their linked children; center staff → any learner of the organization.
 *  - Readers: the learner (not hidden ones); a guardian also reads every letter to their child;
 *    staff read every letter and may hide one; a sender may withdraw their own.
 *  - At most 30 letters a day per sender. Text only (≤ 500), an optional sticker from a closed set.
 */
import { sql } from "kysely";
import { LETTER_STICKERS } from "@ogc/contracts";
import type { Letter, LetterRecipient, LettersView } from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { letterNotice } from "../notify.js";

const STICKERS = LETTER_STICKERS;
const PER_DAY = 30;

type Me =
  | { role: "teacher"; pid: string; name: string; teacherId: string }
  | { role: "guardian"; pid: string; name: string }
  | { role: "staff"; pid: string; name: string }
  | { role: "learner"; pid: string; name: string; learnerId: string }
  | null;

async function whoAmI(tx: TenantTx, c: Caller): Promise<Me> {
  const pid = c.ctx.principalId;
  if (c.ctx.role === "teacher") {
    const t = await tx
      .selectFrom("teacher")
      .select(["id", "name"])
      .where("principal_id", "=", pid)
      .executeTakeFirst();
    return t ? { role: "teacher", pid, name: t.name, teacherId: t.id } : null;
  }
  if (c.ctx.role === "staff") {
    const s = await tx
      .selectFrom("staff_member")
      .select("display_name")
      .where("principal_id", "=", pid)
      .executeTakeFirst();
    return { role: "staff", pid, name: s?.display_name ?? "Center staff" };
  }
  if (c.ctx.role === "guardian") {
    const g = await tx
      .selectFrom("guardian_link")
      .select("guardian_name")
      .where("guardian_principal_id", "=", pid)
      .executeTakeFirst();
    return { role: "guardian", pid, name: g?.guardian_name ?? "Parent" };
  }
  if (c.ctx.role === "learner") {
    const l = await tx
      .selectFrom("learner")
      .select(["id", "display_name"])
      .where("principal_id", "=", pid)
      .executeTakeFirst();
    return l ? { role: "learner", pid, name: l.display_name, learnerId: l.id } : null;
  }
  return null;
}

/** The learners `me` may write to. */
async function recipientsOf(tx: TenantTx, me: NonNullable<Me>): Promise<LetterRecipient[]> {
  if (me.role === "learner") return [];
  const rows = await sql<{
    id: string;
    name: string;
    class_name: string | null;
    teacher_id: string | null;
  }>`
    select l.id, l.display_name as name, k.name as class_name, k.teacher_id
      from learner l
      left join roster r on r.learner_id = l.id and r.org_id = l.org_id
      left join class k on k.id = r.class_id and k.org_id = r.org_id
     order by l.display_name`.execute(tx);
  const kids =
    me.role === "guardian"
      ? new Set(
          (
            await tx
              .selectFrom("guardian_link")
              .select("learner_id")
              .where("guardian_principal_id", "=", me.pid)
              .execute()
          ).map((r) => r.learner_id),
        )
      : null;
  const out = new Map<string, LetterRecipient>();
  for (const r of rows.rows) {
    const ok =
      me.role === "staff" ||
      (me.role === "teacher" && r.teacher_id === me.teacherId) ||
      (me.role === "guardian" && kids!.has(r.id));
    if (!ok) continue;
    const x = out.get(r.id) ?? { learnerId: r.id, name: r.name, classes: [] };
    if (
      r.class_name &&
      !x.classes.includes(r.class_name) &&
      (me.role !== "teacher" || r.teacher_id === me.teacherId)
    )
      x.classes.push(r.class_name);
    out.set(r.id, x);
  }
  return [...out.values()];
}

const view = (
  r: {
    id: string;
    learner_id: string;
    learner_name: string;
    from_name: string;
    from_role: Letter["fromRole"];
    from_pid: string;
    body: string;
    sticker: string | null;
    at: Date;
    read_at: Date | null;
    hidden_at: Date | null;
  },
  pid: string,
): Letter => ({
  id: r.id,
  learnerId: r.learner_id,
  learnerName: r.learner_name,
  fromName: r.from_name,
  fromRole: r.from_role,
  fromId: r.from_pid,
  body: r.body,
  sticker: r.sticker,
  at: r.at.toISOString(),
  read: !!r.read_at,
  hidden: !!r.hidden_at,
  mine: r.from_pid === pid,
});

export function registerLetters(app: Api): void {
  const base = (tx: TenantTx) =>
    tx
      .selectFrom("learner_letter as t")
      .innerJoin("learner as l", "l.id", "t.learner_id")
      .select([
        "t.id",
        "t.learner_id",
        "l.display_name as learner_name",
        "t.from_name",
        "t.from_role",
        "t.from_pid",
        "t.body",
        "t.sticker",
        "t.at",
        "t.read_at",
        "t.hidden_at",
      ])
      .orderBy("t.at", "desc")
      .orderBy(sql`(substring(t.id from 4))::int`, "desc")
      .limit(300);

  // A learner: their letters (not hidden).
  app.secured("GET", "/v1/me/letters", async (caller, _req, reply) =>
    caller.tenant(async (tx) => {
      const me = await whoAmI(tx, caller);
      if (me?.role !== "learner") return reply.code(403).send({ error: "not_learner" });
      const rows = await base(tx)
        .where("t.learner_id", "=", me.learnerId)
        .where("t.hidden_at", "is", null)
        .execute();
      return rows.map((r) => view(r, me.pid));
    }),
  );

  // Senders: whom they may write to, and the letters they may see.
  app.secured("GET", "/v1/letters", async (caller, _req, reply) =>
    caller.tenant(async (tx) => {
      const me = await whoAmI(tx, caller);
      if (!me || me.role === "learner") return reply.code(403).send({ error: "not_allowed" });
      const recipients = await recipientsOf(tx, me);
      let q = base(tx);
      if (me.role === "teacher") q = q.where("t.from_pid", "=", me.pid);
      if (me.role === "guardian") {
        const ids = recipients.map((r) => r.learnerId);
        q = ids.length
          ? q.where((e) => e.or([e("t.from_pid", "=", me.pid), e("t.learner_id", "in", ids)]))
          : q.where("t.from_pid", "=", me.pid);
      }
      const rows = await q.execute();
      const out: LettersView = {
        myName: me.name,
        canSend: recipients.length > 0,
        canHide: me.role === "staff",
        recipients,
        // a guardian sees others' letters to their child unless hidden
        letters: rows
          .filter((r) => !(me.role === "guardian" && r.hidden_at && r.from_pid !== me.pid))
          .map((r) => view(r, me.pid)),
      };
      return out;
    }),
  );

  type Out =
    | { ok: true; sent?: number }
    | { ok: false; reason: "not_allowed" | "not_found" | "invalid"; detail?: string };
  const write = (
    url: string,
    run: (
      tx: TenantTx,
      c: Caller,
      body: Record<string, unknown>,
      params: Record<string, string>,
      now: Date,
    ) => Promise<Out>,
  ) =>
    app.secured("POST", url, async (caller, req) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const params = req.params as Record<string, string>;
      await caller.write<Out>(
        `POST ${url}`,
        { params, body: { ...body, body: undefined } },
        async (tx) => {
          await sql`select pg_advisory_xact_lock(hashtext('letters:' || ${caller.ctx.orgId}))`.execute(
            tx,
          );
          const r = await run(tx, caller, body, params, new Date(caller.now()));
          const status = r.ok
            ? 200
            : r.reason === "invalid"
              ? 422
              : r.reason === "not_found"
                ? 404
                : 403;
          return {
            status,
            body: r,
            audit: {
              action: "letters",
              resource: { url, ...params },
              outcome: r.ok ? ("allowed" as const) : ("denied" as const),
              ...(r.ok ? {} : { reason: r.reason }),
            },
          };
        },
      );
    });

  write("/v1/letters", async (tx, c, b, _p, now) => {
    const me = await whoAmI(tx, c);
    if (!me || me.role === "learner")
      return { ok: false, reason: "not_allowed", detail: "learners read letters" };
    const text = typeof b.body === "string" ? b.body.trim() : "";
    if (!text || text.length > 500)
      return { ok: false, reason: "invalid", detail: "write 1–500 characters" };
    const sticker =
      b.sticker === null || b.sticker === undefined || b.sticker === "" ? null : String(b.sticker);
    if (sticker !== null && !(STICKERS as readonly string[]).includes(sticker))
      return { ok: false, reason: "invalid", detail: "unknown sticker" };
    // the sender may sign as they like ("Mẹ", "Cô Linh"); otherwise the name on record
    const sign = typeof b.fromName === "string" ? b.fromName.trim() : "";
    if (sign.length > 40)
      return { ok: false, reason: "invalid", detail: "a signature of at most 40 characters" };
    const ids = b.learnerIds;
    if (
      !Array.isArray(ids) ||
      ids.length === 0 ||
      ids.length > 50 ||
      ids.some((x) => typeof x !== "string")
    )
      return { ok: false, reason: "invalid", detail: "choose 1–50 learners" };
    const allowed = new Set((await recipientsOf(tx, me)).map((r) => r.learnerId));
    if ((ids as string[]).some((id) => !allowed.has(id)))
      return { ok: false, reason: "not_allowed", detail: "a learner you may not write to" };
    const today = await tx
      .selectFrom("learner_letter")
      .select(sql<number>`count(*)::int`.as("n"))
      .where("from_pid", "=", me.pid)
      .where("at", ">", new Date(now.getTime() - 86_400_000))
      .executeTakeFirstOrThrow();
    const unique = [...new Set(ids as string[])];
    if (Number(today.n) + unique.length > PER_DAY)
      return { ok: false, reason: "invalid", detail: `at most ${PER_DAY} letters a day` };
    let n = Number(
      (
        await tx
          .selectFrom("learner_letter")
          .select(sql<number>`coalesce(max((substring(id from 4))::int), 0)`.as("n"))
          .executeTakeFirstOrThrow()
      ).n,
    );
    for (const learnerId of unique) {
      await tx
        .insertInto("learner_letter")
        .values({
          org_id: sql`ogc_current_org()`,
          id: `LT-${++n}`,
          learner_id: learnerId,
          from_pid: me.pid,
          from_name: sign || me.name,
          from_role: me.role,
          body: text,
          sticker,
          at: now,
        } as never)
        .execute();
      await letterNotice(tx, now, learnerId, me.role, me.pid);
    }
    return { ok: true, sent: unique.length };
  });

  write("/v1/me/letters/:id/read", async (tx, c, _b, p, now) => {
    const me = await whoAmI(tx, c);
    if (me?.role !== "learner") return { ok: false, reason: "not_allowed" };
    const r = await tx
      .updateTable("learner_letter")
      .set({ read_at: now })
      .where("id", "=", p.id ?? "")
      .where("learner_id", "=", me.learnerId)
      .where("read_at", "is", null)
      .executeTakeFirst();
    return Number(r.numUpdatedRows) ||
      (await tx
        .selectFrom("learner_letter")
        .select("id")
        .where("id", "=", p.id ?? "")
        .where("learner_id", "=", me.learnerId)
        .executeTakeFirst())
      ? { ok: true }
      : { ok: false, reason: "not_found" };
  });

  // Staff hide any letter; a sender withdraws their own.
  write("/v1/letters/:id/hide", async (tx, c, _b, p, now) => {
    const me = await whoAmI(tx, c);
    if (!me || me.role === "learner") return { ok: false, reason: "not_allowed" };
    const t = await tx
      .selectFrom("learner_letter")
      .select(["id", "from_pid", "hidden_at"])
      .where("id", "=", p.id ?? "")
      .executeTakeFirst();
    if (!t || (me.role !== "staff" && t.from_pid !== me.pid))
      return { ok: false, reason: "not_found" };
    if (!t.hidden_at)
      await tx
        .updateTable("learner_letter")
        .set({ hidden_at: now, hidden_by: me.pid })
        .where("id", "=", t.id)
        .execute();
    return { ok: true };
  });
}
