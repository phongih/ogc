/*
 * CH-2 (owner 02/01/2027; EduOS ADR-071 records / meetings read for reference): records made in a
 * staff conversation. Each is posted as a message of its own kind, whose body is a short plain
 * summary (the list's preview, search); the card always shows the record's current state.
 *  - /action: a title, an assignee who is a member of the conversation, a due date, a priority;
 *    status not started → in progress / blocked → done (or cancelled). The creator and the
 *    assignee change it. It may carry out a decision, or follow a meeting. "My actions" lists what
 *    the caller was given or gave.
 *  - /decision: proposed → agreed by its owner (a member); the creator or the owner withdraws a
 *    proposed one. The register: decisions of the caller's conversations.
 *  - /meeting: a time (Viet Nam), a room or an https link; members answer yes / no / maybe;
 *    minutes (the creator, the conversation's managers, anyone who answered yes); actions and
 *    decisions made from it; the creator or a manager cancels. Upcoming meetings show on the
 *    schedule pages (GET /v1/chat/meetings).
 *  - /poll: 2–10 options, one or several choices, anonymous or not, results shown after voting
 *    (or to all), a closing time; the creator or a manager closes it early.
 *  - Deleting a record's message cancels the action, withdraws a proposed decision (an agreed one
 *    stays: its message cannot be deleted), cancels the meeting, closes the poll.
 * The daily e-mail (chatDigest.ts) adds actions due and tomorrow's meetings. Audits keep ids.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  CHAT_ACTION_STATUSES,
  CHAT_PRIORITIES,
  type ChatActionCard,
  type ChatDecisionCard,
  type ChatDecisionList,
  type ChatMeetingCard,
  type ChatMeetingList,
  type ChatMyActions,
  type ChatPerson,
  type ChatPollCard,
  type ChatRecord,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import {
  badRequest,
  canManageIn,
  canPostIn,
  chatWrite,
  clean,
  people,
  seatOf,
  syncAudience,
  type Seat,
  type ThreadRow,
} from "./chat.js";

const TZ_MS = 7 * 3_600_000;
const vnToday = (ms: number) => new Date(ms + TZ_MS).toISOString().slice(0, 10);
const vnShort = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const vnTime = (d: Date) => {
  const x = new Date(d.getTime() + TZ_MS).toISOString();
  return `${x.slice(11, 16)} ${x.slice(8, 10)}/${x.slice(5, 7)}`;
};
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const Uuid = z.string().uuid();
const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)));
const Text = (max: number) => z.string().transform(clean).pipe(z.string().max(max));
const Title = (max: number) => z.string().transform(clean).pipe(z.string().min(1).max(max));
const Https = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((u) => u.startsWith("https://"));
const when = z.string().datetime({ offset: true });
const name = (everyone: Map<string, ChatPerson>, pid: string) => ({
  pid,
  name: everyone.get(pid)?.name ?? "—",
});

async function threadOf(tx: TenantTx, c: Caller, id: string) {
  if (!Uuid.safeParse(id).success) return null;
  const t = (await tx
    .selectFrom("chat_thread")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst()) as ThreadRow | undefined;
  if (!t) return null;
  const seat = await seatOf(tx, id, c.ctx.principalId);
  return seat ? { t, seat } : null;
}
const isMember = async (tx: TenantTx, threadId: string, pid: string) =>
  !!(await seatOf(tx, threadId, pid));

/** a record's message: the same steps as a plain post (audience, unread, the daily e-mail) */
async function postRecord(
  tx: TenantTx,
  c: Caller,
  f: { t: ThreadRow; seat: Seat },
  everyone: Map<string, ChatPerson>,
  kind: "action" | "decision" | "meeting" | "poll",
  body: string,
): Promise<string> {
  const now = new Date(c.now());
  const id = f.t.id;
  if (f.t.kind === "channel") await syncAudience(tx, c.ctx.orgId, f.t, everyone, now);
  if (f.t.kind === "direct")
    await tx
      .updateTable("chat_member")
      .set({ left_at: null })
      .where("thread_id", "=", id)
      .execute();
  const up = await tx
    .updateTable("chat_thread")
    .set({ last_seq: sql`last_seq + 1`, last_at: now })
    .where("id", "=", id)
    .returning("last_seq")
    .executeTakeFirstOrThrow();
  const seq = Number(up.last_seq);
  const mid = randomUUID();
  await tx
    .insertInto("chat_message")
    .values({
      org_id: c.ctx.orgId,
      id: mid,
      thread_id: id,
      seq,
      author_pid: c.ctx.principalId,
      author_name: (everyone.get(c.ctx.principalId)?.name ?? "—").slice(0, 120),
      kind,
      body: body.slice(0, 4000),
      blocks: null,
      confirm: false,
      created_at: now,
      edited_at: null,
      deleted_at: null,
      deleted_by: null,
    })
    .execute();
  await tx
    .updateTable("chat_member")
    .set({ last_read_seq: seq })
    .where("thread_id", "=", id)
    .where("principal_id", "=", c.ctx.principalId)
    .execute();
  await sql`
    insert into chat_digest (org_id, principal_id)
    select org_id, principal_id from chat_member where thread_id = ${id} and left_at is null
    on conflict do nothing`.execute(tx);
  return mid;
}

// ── the cards ─────────────────────────────────────────────────────────────────────────────
type ActionRow = {
  id: string;
  thread_id: string;
  message_id: string;
  title: string;
  detail: string | null;
  assignee_pid: string;
  creator_pid: string;
  due_on: string | null;
  priority: ChatActionCard["priority"];
  status: ChatActionCard["status"];
  blocked_reason: string | null;
  decision_id: string | null;
  decision_title: string | null;
  meeting_id: string | null;
  meeting_title: string | null;
};
const ACTION_SQL = sql`
  select a.id, a.thread_id, a.message_id, a.title, a.detail, a.assignee_pid, a.creator_pid,
         to_char(a.due_on, 'YYYY-MM-DD') as due_on, a.priority, a.status, a.blocked_reason,
         a.decision_id, d.title as decision_title, a.meeting_id, m.title as meeting_title
    from chat_action a
    left join chat_decision d on d.id = a.decision_id
    left join chat_meeting m on m.id = a.meeting_id`;
function actionCard(
  r: ActionRow,
  me: string,
  everyone: Map<string, ChatPerson>,
  now: number,
): ChatActionCard {
  return {
    kind: "action",
    id: r.id,
    title: r.title,
    detail: r.detail,
    assignee: name(everyone, r.assignee_pid),
    creator: name(everyone, r.creator_pid),
    dueOn: r.due_on,
    priority: r.priority,
    status: r.status,
    blockedReason: r.blocked_reason,
    overdue:
      !!r.due_on && r.due_on < vnToday(now) && r.status !== "done" && r.status !== "cancelled",
    canEdit: me === r.assignee_pid || me === r.creator_pid,
    decision: r.decision_id ? { id: r.decision_id, title: r.decision_title ?? "—" } : null,
    meeting: r.meeting_id ? { id: r.meeting_id, title: r.meeting_title ?? "—" } : null,
  };
}
type DecisionRow = {
  id: string;
  thread_id: string;
  message_id: string;
  title: string;
  decision: string | null;
  context: string | null;
  owner_pid: string;
  creator_pid: string;
  status: ChatDecisionCard["status"];
  agreed_at: Date | null;
  created_at: Date;
  meeting_id: string | null;
  meeting_title: string | null;
  total: number;
  done: number;
};
const DECISION_SQL = sql`
  select d.id, d.thread_id, d.message_id, d.title, d.decision, d.context, d.owner_pid, d.creator_pid,
         d.status, d.agreed_at, d.created_at, d.meeting_id, m.title as meeting_title,
         (select count(*)::int from chat_action a where a.decision_id = d.id and a.status <> 'cancelled') as total,
         (select count(*)::int from chat_action a where a.decision_id = d.id and a.status = 'done') as done
    from chat_decision d left join chat_meeting m on m.id = d.meeting_id`;
function decisionCard(
  r: DecisionRow,
  me: string,
  everyone: Map<string, ChatPerson>,
): ChatDecisionCard {
  return {
    kind: "decision",
    id: r.id,
    title: r.title,
    decision: r.decision,
    context: r.context,
    owner: name(everyone, r.owner_pid),
    creator: name(everyone, r.creator_pid),
    status: r.status,
    agreedAt: iso(r.agreed_at),
    canAgree: r.status === "proposed" && me === r.owner_pid,
    canWithdraw: r.status === "proposed" && (me === r.owner_pid || me === r.creator_pid),
    actions: { total: r.total, done: r.done },
    meeting: r.meeting_id ? { id: r.meeting_id, title: r.meeting_title ?? "—" } : null,
  };
}

/** the current card of each record message (none for other messages) */
export async function recordsFor(
  tx: TenantTx,
  c: Caller,
  manage: boolean,
  threadId: string,
  msgs: { id: string; kind: string; deleted_at: Date | null }[],
  everyone: Map<string, ChatPerson>,
): Promise<Map<string, ChatRecord>> {
  const out = new Map<string, ChatRecord>();
  const ids = (k: string) => msgs.filter((m) => m.kind === k && !m.deleted_at).map((m) => m.id);
  const me = c.ctx.principalId;
  const now = c.now();
  const a = ids("action");
  if (a.length)
    for (const r of (
      await sql<ActionRow>`${ACTION_SQL} where a.message_id = any(${a}::uuid[])`.execute(tx)
    ).rows)
      out.set(r.message_id, actionCard(r, me, everyone, now));
  const d = ids("decision");
  if (d.length)
    for (const r of (
      await sql<DecisionRow>`${DECISION_SQL} where d.message_id = any(${d}::uuid[])`.execute(tx)
    ).rows)
      out.set(r.message_id, decisionCard(r, me, everyone));
  const m = ids("meeting");
  if (m.length) {
    const members = (
      await sql<{ n: number }>`select count(*)::int as n from chat_member
         where thread_id = ${threadId} and left_at is null`.execute(tx)
    ).rows[0]!.n;
    const rows = await tx
      .selectFrom("chat_meeting")
      .selectAll()
      .where("message_id", "in", m)
      .execute();
    for (const r of rows) {
      const rsvp = await tx
        .selectFrom("chat_meeting_rsvp")
        .select(["principal_id", "answer"])
        .where("meeting_id", "=", r.id)
        .orderBy("at")
        .execute();
      const mine = rsvp.find((x) => x.principal_id === me)?.answer ?? null;
      const acts = (
        await sql<ActionRow>`${ACTION_SQL} where a.meeting_id = ${r.id} and a.status <> 'cancelled'
          order by a.created_at`.execute(tx)
      ).rows;
      const decs = await tx
        .selectFrom("chat_decision")
        .select(["id", "title", "status"])
        .where("meeting_id", "=", r.id)
        .where("status", "<>", "withdrawn")
        .orderBy("created_at")
        .execute();
      const card: ChatMeetingCard = {
        kind: "meeting",
        id: r.id,
        title: r.title,
        startsAt: iso(r.starts_at)!,
        endsAt: iso(r.ends_at)!,
        location: r.location,
        joinUrl: r.join_url,
        cancelled: !!r.cancelled_at,
        mine,
        counts: {
          yes: rsvp.filter((x) => x.answer === "yes").length,
          no: rsvp.filter((x) => x.answer === "no").length,
          maybe: rsvp.filter((x) => x.answer === "maybe").length,
          invited: members,
        },
        answers: rsvp.map((x) => ({ name: name(everyone, x.principal_id).name, answer: x.answer })),
        notes: r.notes,
        notesBy: r.notes_by ? name(everyone, r.notes_by).name : null,
        notesAt: iso(r.notes_at),
        canEdit: !r.cancelled_at && (me === r.creator_pid || manage || mine === "yes"),
        canCancel: !r.cancelled_at && (me === r.creator_pid || manage),
        actions: acts.map((x) => ({
          id: x.id,
          title: x.title,
          status: x.status,
          assignee: name(everyone, x.assignee_pid).name,
        })),
        decisions: decs,
      };
      out.set(r.message_id, card);
    }
  }
  const p = ids("poll");
  if (p.length) {
    const rows = await tx
      .selectFrom("chat_poll")
      .selectAll()
      .where("message_id", "in", p)
      .execute();
    for (const r of rows) {
      const votes = await tx
        .selectFrom("chat_poll_vote")
        .select(["principal_id", "choices"])
        .where("poll_id", "=", r.id)
        .orderBy("at")
        .execute();
      const options = r.options as string[];
      const mine = votes.find((v) => v.principal_id === me)?.choices ?? [];
      const closed = !!r.closed_at || (!!r.closes_at && r.closes_at.getTime() <= now);
      const creator = me === r.creator_pid;
      const show = !r.hide_results || mine.length > 0 || closed || creator;
      const card: ChatPollCard = {
        kind: "poll",
        id: r.id,
        question: r.question,
        options: options.map((text, i) => {
          const by = votes.filter((v) => v.choices.includes(i));
          return {
            text,
            votes: show ? by.length : null,
            voters:
              show && !r.anonymous ? by.map((v) => name(everyone, v.principal_id).name) : null,
          };
        }),
        multi: r.multi,
        anonymous: r.anonymous,
        hideResults: r.hide_results,
        closesAt: iso(r.closes_at),
        closed,
        mine,
        voted: votes.length,
        showResults: show,
        canClose: !closed && (creator || manage),
      };
      out.set(r.message_id, card);
    }
  }
  return out;
}

/** a record's message is deleted: what happens to the record ("agreed" stops the delete) */
export async function recordOnDelete(
  tx: TenantTx,
  messageId: string,
  kind: string,
  now: Date,
): Promise<string | null> {
  if (kind === "decision") {
    const d = await tx
      .selectFrom("chat_decision")
      .select(["id", "status"])
      .where("message_id", "=", messageId)
      .executeTakeFirst();
    if (d?.status === "agreed") return "agreed";
    if (d)
      await tx
        .updateTable("chat_decision")
        .set({ status: "withdrawn" })
        .where("id", "=", d.id)
        .execute();
  }
  if (kind === "action")
    await tx
      .updateTable("chat_action")
      .set({ status: "cancelled", updated_at: now })
      .where("message_id", "=", messageId)
      .where("status", "<>", "done")
      .execute();
  if (kind === "meeting")
    await tx
      .updateTable("chat_meeting")
      .set({ cancelled_at: now })
      .where("message_id", "=", messageId)
      .where("cancelled_at", "is", null)
      .execute();
  if (kind === "poll")
    await tx
      .updateTable("chat_poll")
      .set({ closed_at: now })
      .where("message_id", "=", messageId)
      .where("closed_at", "is", null)
      .execute();
  return null;
}

export function registerChatRecords(app: Api): void {
  const gate = (c: Caller) => c.ctx.role === "staff" || c.ctx.role === "teacher";
  const notFound = { ok: false, reason: "not_found" };
  const threadParam = (req: { params: unknown }) => String((req.params as { id: string }).id);

  // ── /action ────────────────────────────────────────────────────────────────────────────
  const ActionIn = z
    .object({
      title: Title(300),
      detail: Text(2000).optional(),
      assignee: z.string().min(1).max(128),
      dueOn: Day.nullable().optional(),
      priority: z.enum(CHAT_PRIORITIES).optional(),
      decisionId: Uuid.optional(),
      meetingId: Uuid.optional(),
    })
    .strict();
  app.secured("POST", "/v1/chat/threads/:id/actions", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = threadParam(req);
    const B = ActionIn.safeParse(req.body);
    if (!B.success) return badRequest(reply);
    const b = B.data;
    await chatWrite(
      caller,
      `POST /v1/chat/threads/${id}/actions`,
      b,
      { thread: id, do: "action" },
      async (tx, no, ok) => {
        const f = await threadOf(tx, caller, id);
        if (!f) return no("not_found", 404);
        if (!canPostIn(f.t, f.seat)) return no("not_allowed", 403);
        const everyone = await people(tx);
        if (!everyone.has(b.assignee) || !(await isMember(tx, id, b.assignee)))
          return no("not_a_member");
        if (b.decisionId) {
          const d = await tx
            .selectFrom("chat_decision")
            .select(["thread_id", "status"])
            .where("id", "=", b.decisionId)
            .executeTakeFirst();
          if (!d || d.thread_id !== id || d.status === "withdrawn") return no("bad_link");
        }
        if (b.meetingId) {
          const m = await tx
            .selectFrom("chat_meeting")
            .select("thread_id")
            .where("id", "=", b.meetingId)
            .executeTakeFirst();
          if (!m || m.thread_id !== id) return no("bad_link");
        }
        const who = everyone.get(b.assignee)!.name;
        const mid = await postRecord(
          tx,
          caller,
          f,
          everyone,
          "action",
          `✅ Việc: ${b.title} — ${who}${b.dueOn ? `, hạn ${vnShort(b.dueOn)}` : ""}`,
        );
        const aid = randomUUID();
        const now = new Date(caller.now());
        await tx
          .insertInto("chat_action")
          .values({
            org_id: caller.ctx.orgId,
            id: aid,
            thread_id: id,
            message_id: mid,
            title: b.title,
            detail: b.detail || null,
            assignee_pid: b.assignee,
            creator_pid: caller.ctx.principalId,
            due_on: b.dueOn ?? null,
            priority: b.priority ?? "medium",
            blocked_reason: null,
            decision_id: b.decisionId ?? null,
            meeting_id: b.meetingId ?? null,
            created_at: now,
            updated_at: now,
            done_at: null,
          })
          .execute();
        return ok({ id: aid, messageId: mid });
      },
    );
  });

  const ActionPatch = z
    .object({
      status: z.enum(CHAT_ACTION_STATUSES).optional(),
      dueOn: Day.nullable().optional(),
      priority: z.enum(CHAT_PRIORITIES).optional(),
      assignee: z.string().min(1).max(128).optional(),
      blockedReason: Text(500).optional(),
    })
    .strict()
    .refine((p) => Object.keys(p).length > 0);
  app.secured("POST", "/v1/chat/actions/:id", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = threadParam(req);
    const B = ActionPatch.safeParse(req.body);
    if (!B.success || !Uuid.safeParse(id).success) return badRequest(reply);
    const p = B.data;
    await chatWrite(
      caller,
      `POST /v1/chat/actions/${id}`,
      p,
      { action: id, do: "update" },
      async (tx, no, ok) => {
        const a = await tx
          .selectFrom("chat_action")
          .selectAll()
          .where("id", "=", id)
          .executeTakeFirst();
        if (!a || !(await isMember(tx, a.thread_id, caller.ctx.principalId)))
          return no("not_found", 404);
        const me = caller.ctx.principalId;
        if (me !== a.creator_pid && me !== a.assignee_pid) return no("not_allowed", 403);
        if (p.assignee && p.assignee !== a.assignee_pid) {
          const everyone = await people(tx);
          if (!everyone.has(p.assignee) || !(await isMember(tx, a.thread_id, p.assignee)))
            return no("not_a_member");
        }
        const now = new Date(caller.now());
        await tx
          .updateTable("chat_action")
          .set({
            ...(p.status ? { status: p.status, done_at: p.status === "done" ? now : null } : {}),
            ...(p.dueOn !== undefined ? { due_on: p.dueOn } : {}),
            ...(p.priority ? { priority: p.priority } : {}),
            ...(p.assignee ? { assignee_pid: p.assignee } : {}),
            ...(p.blockedReason !== undefined || (p.status && p.status !== "blocked")
              ? {
                  blocked_reason:
                    p.status && p.status !== "blocked" ? null : p.blockedReason || null,
                }
              : {}),
            updated_at: now,
          })
          .where("id", "=", id)
          .execute();
        return ok();
      },
    );
  });

  app.secured("GET", "/v1/chat/actions", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const all = (req.query as { all?: string }).all === "1";
    return caller.tenant(async (tx): Promise<ChatMyActions> => {
      const everyone = await people(tx);
      const me = caller.ctx.principalId;
      const since = new Date(caller.now() - 90 * 86_400_000);
      const rows = (
        await sql<
          ActionRow & { thread_title: string | null; thread_kind: string; other: string | null }
        >`
          select x.*, t.title as thread_title, t.kind as thread_kind,
                 (select o.principal_id from chat_member o where o.thread_id = t.id and t.kind = 'direct'
                    and o.principal_id <> ${me} limit 1) as other
            from (${ACTION_SQL}
                   where (a.assignee_pid = ${me} or a.creator_pid = ${me})
                     and (${all} or a.status not in ('done', 'cancelled'))
                     and (a.status not in ('done', 'cancelled') or a.updated_at > ${since})) x
            join chat_thread t on t.id = x.thread_id
            join chat_message g on g.id = x.message_id and g.deleted_at is null
           order by (x.status in ('done', 'cancelled')), x.due_on nulls last, x.title
           limit 300`.execute(tx)
      ).rows;
      return {
        items: rows.map((r) => ({
          ...actionCard(r, me, everyone, caller.now()),
          threadId: r.thread_id,
          threadTitle:
            r.thread_kind === "direct"
              ? name(everyone, r.other ?? "").name
              : (r.thread_title ?? "—"),
          messageId: r.message_id,
        })),
      };
    });
  });

  // ── /decision ──────────────────────────────────────────────────────────────────────────
  const DecisionIn = z
    .object({
      title: Title(250),
      decision: Text(4000).optional(),
      context: Text(2000).optional(),
      owner: z.string().min(1).max(128),
      meetingId: Uuid.optional(),
    })
    .strict();
  app.secured("POST", "/v1/chat/threads/:id/decisions", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = threadParam(req);
    const B = DecisionIn.safeParse(req.body);
    if (!B.success) return badRequest(reply);
    const b = B.data;
    await chatWrite(
      caller,
      `POST /v1/chat/threads/${id}/decisions`,
      b,
      { thread: id, do: "decision" },
      async (tx, no, ok) => {
        const f = await threadOf(tx, caller, id);
        if (!f) return no("not_found", 404);
        if (!canPostIn(f.t, f.seat)) return no("not_allowed", 403);
        const everyone = await people(tx);
        if (!everyone.has(b.owner) || !(await isMember(tx, id, b.owner))) return no("not_a_member");
        if (b.meetingId) {
          const m = await tx
            .selectFrom("chat_meeting")
            .select("thread_id")
            .where("id", "=", b.meetingId)
            .executeTakeFirst();
          if (!m || m.thread_id !== id) return no("bad_link");
        }
        const mid = await postRecord(
          tx,
          caller,
          f,
          everyone,
          "decision",
          `📌 Quyết định (đề xuất): ${b.title} — ${everyone.get(b.owner)!.name}`,
        );
        const did = randomUUID();
        await tx
          .insertInto("chat_decision")
          .values({
            org_id: caller.ctx.orgId,
            id: did,
            thread_id: id,
            message_id: mid,
            title: b.title,
            decision: b.decision || null,
            context: b.context || null,
            owner_pid: b.owner,
            creator_pid: caller.ctx.principalId,
            agreed_at: null,
            meeting_id: b.meetingId ?? null,
            created_at: new Date(caller.now()),
          })
          .execute();
        return ok({ id: did, messageId: mid });
      },
    );
  });

  app.secured("POST", "/v1/chat/decisions/:id", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = threadParam(req);
    const B = z
      .object({ action: z.enum(["agree", "withdraw"]) })
      .strict()
      .safeParse(req.body);
    if (!B.success || !Uuid.safeParse(id).success) return badRequest(reply);
    const act = B.data.action;
    await chatWrite(
      caller,
      `POST /v1/chat/decisions/${id}`,
      B.data,
      { decision: id, do: act },
      async (tx, no, ok) => {
        const d = await tx
          .selectFrom("chat_decision")
          .selectAll()
          .where("id", "=", id)
          .executeTakeFirst();
        if (!d || !(await isMember(tx, d.thread_id, caller.ctx.principalId)))
          return no("not_found", 404);
        if (d.status !== "proposed") return no("not_proposed");
        const me = caller.ctx.principalId;
        if (act === "agree" ? me !== d.owner_pid : me !== d.owner_pid && me !== d.creator_pid)
          return no("not_allowed", 403);
        const now = new Date(caller.now());
        await tx
          .updateTable("chat_decision")
          .set(act === "agree" ? { status: "agreed", agreed_at: now } : { status: "withdrawn" })
          .where("id", "=", id)
          .execute();
        if (act === "agree")
          await tx
            .updateTable("chat_message")
            .set({ body: sql`replace(body, '(đề xuất)', '(đã chốt)')` })
            .where("id", "=", d.message_id)
            .execute();
        return ok();
      },
    );
  });

  // the register: decisions of the caller's conversations (agreed first)
  app.secured("GET", "/v1/chat/decisions", async (caller, _req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    return caller.tenant(async (tx): Promise<ChatDecisionList> => {
      const everyone = await people(tx);
      const me = caller.ctx.principalId;
      const rows = (
        await sql<
          DecisionRow & { thread_title: string | null; thread_kind: string; other: string | null }
        >`
          select x.*, t.title as thread_title, t.kind as thread_kind,
                 (select o.principal_id from chat_member o where o.thread_id = t.id and t.kind = 'direct'
                    and o.principal_id <> ${me} limit 1) as other
            from (${DECISION_SQL} where d.status <> 'withdrawn') x
            join chat_thread t on t.id = x.thread_id
            join chat_member m on m.thread_id = t.id and m.principal_id = ${me} and m.left_at is null
           order by (x.status = 'agreed') desc, coalesce(x.agreed_at, x.created_at) desc
           limit 300`.execute(tx)
      ).rows;
      return {
        items: rows.map((r) => ({
          ...decisionCard(r, me, everyone),
          threadId: r.thread_id,
          threadTitle:
            r.thread_kind === "direct"
              ? name(everyone, r.other ?? "").name
              : (r.thread_title ?? "—"),
          messageId: r.message_id,
          at: iso(r.agreed_at ?? r.created_at)!,
        })),
      };
    });
  });

  // ── /meeting ───────────────────────────────────────────────────────────────────────────
  const MeetingIn = z
    .object({
      title: Title(200),
      startsAt: when,
      endsAt: when,
      location: Text(200).optional(),
      joinUrl: Https.optional(),
    })
    .strict()
    .refine((m) => Date.parse(m.endsAt) > Date.parse(m.startsAt))
    .refine((m) => Date.parse(m.endsAt) - Date.parse(m.startsAt) <= 24 * 3_600_000);
  app.secured("POST", "/v1/chat/threads/:id/meetings", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = threadParam(req);
    const B = MeetingIn.safeParse(req.body);
    if (!B.success) return badRequest(reply);
    const b = B.data;
    await chatWrite(
      caller,
      `POST /v1/chat/threads/${id}/meetings`,
      b,
      { thread: id, do: "meeting" },
      async (tx, no, ok) => {
        const f = await threadOf(tx, caller, id);
        if (!f) return no("not_found", 404);
        if (!canPostIn(f.t, f.seat)) return no("not_allowed", 403);
        if (Date.parse(b.endsAt) < caller.now()) return no("in_the_past");
        const everyone = await people(tx);
        const starts = new Date(b.startsAt);
        const mid = await postRecord(
          tx,
          caller,
          f,
          everyone,
          "meeting",
          `📅 Họp: ${b.title} — ${vnTime(starts)}${b.location ? `, ${b.location}` : ""}`,
        );
        const mtg = randomUUID();
        await tx
          .insertInto("chat_meeting")
          .values({
            org_id: caller.ctx.orgId,
            id: mtg,
            thread_id: id,
            message_id: mid,
            title: b.title,
            starts_at: starts,
            ends_at: new Date(b.endsAt),
            location: b.location || null,
            join_url: b.joinUrl ?? null,
            notes: null,
            notes_by: null,
            notes_at: null,
            creator_pid: caller.ctx.principalId,
            created_at: new Date(caller.now()),
            cancelled_at: null,
          })
          .execute();
        // the creator comes
        await tx
          .insertInto("chat_meeting_rsvp")
          .values({
            org_id: caller.ctx.orgId,
            meeting_id: mtg,
            principal_id: caller.ctx.principalId,
            answer: "yes",
            at: new Date(caller.now()),
          })
          .execute();
        return ok({ id: mtg, messageId: mid });
      },
    );
  });

  const MeetingAct = z.discriminatedUnion("action", [
    z.object({ action: z.literal("rsvp"), answer: z.enum(["yes", "no", "maybe"]) }).strict(),
    z.object({ action: z.literal("notes"), notes: Text(10000) }).strict(),
    z.object({ action: z.literal("cancel") }).strict(),
  ]);
  app.secured("POST", "/v1/chat/meetings/:id", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = threadParam(req);
    const B = MeetingAct.safeParse(req.body);
    if (!B.success || !Uuid.safeParse(id).success) return badRequest(reply);
    const b = B.data;
    await chatWrite(
      caller,
      `POST /v1/chat/meetings/${id}`,
      b,
      { meeting: id, do: b.action },
      async (tx, no, ok) => {
        const m = await tx
          .selectFrom("chat_meeting")
          .selectAll()
          .where("id", "=", id)
          .executeTakeFirst();
        if (!m) return no("not_found", 404);
        const f = await threadOf(tx, caller, m.thread_id);
        if (!f) return no("not_found", 404);
        if (m.cancelled_at) return no("cancelled");
        const me = caller.ctx.principalId;
        const now = new Date(caller.now());
        if (b.action === "rsvp") {
          if (m.ends_at.getTime() < now.getTime()) return no("over");
          await tx
            .insertInto("chat_meeting_rsvp")
            .values({
              org_id: caller.ctx.orgId,
              meeting_id: id,
              principal_id: me,
              answer: b.answer,
              at: now,
            })
            .onConflict((oc) =>
              oc
                .columns(["org_id", "meeting_id", "principal_id"])
                .doUpdateSet({ answer: b.answer, at: now }),
            )
            .execute();
          return ok();
        }
        const manage = canManageIn(f.t, f.seat, caller);
        if (b.action === "cancel") {
          if (me !== m.creator_pid && !manage) return no("not_allowed", 403);
          await tx
            .updateTable("chat_meeting")
            .set({ cancelled_at: now })
            .where("id", "=", id)
            .execute();
          return ok();
        }
        const yes = await tx
          .selectFrom("chat_meeting_rsvp")
          .select("answer")
          .where("meeting_id", "=", id)
          .where("principal_id", "=", me)
          .executeTakeFirst();
        if (me !== m.creator_pid && !manage && yes?.answer !== "yes") return no("not_allowed", 403);
        await tx
          .updateTable("chat_meeting")
          .set({ notes: b.notes || null, notes_by: me, notes_at: now })
          .where("id", "=", id)
          .execute();
        return ok();
      },
    );
  });

  // upcoming meetings of the caller's conversations (not declined), for the schedule pages
  app.secured("GET", "/v1/chat/meetings", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const days = Math.min(60, Math.max(1, Number((req.query as { days?: string }).days) || 14));
    return caller.tenant(async (tx): Promise<ChatMeetingList> => {
      const everyone = await people(tx);
      const me = caller.ctx.principalId;
      const now = caller.now();
      const rows = (
        await sql<{
          id: string;
          title: string;
          starts_at: Date;
          ends_at: Date;
          location: string | null;
          join_url: string | null;
          thread_id: string;
          message_id: string;
          thread_title: string | null;
          thread_kind: string;
          other: string | null;
          mine: "yes" | "no" | "maybe" | null;
          yes: number;
          no: number;
          maybe: number;
          invited: number;
        }>`
          select g.id, g.title, g.starts_at, g.ends_at, g.location, g.join_url, g.thread_id, g.message_id,
                 t.title as thread_title, t.kind as thread_kind,
                 (select o.principal_id from chat_member o where o.thread_id = t.id and t.kind = 'direct'
                    and o.principal_id <> ${me} limit 1) as other,
                 (select r.answer from chat_meeting_rsvp r where r.meeting_id = g.id and r.principal_id = ${me}) as mine,
                 (select count(*)::int from chat_meeting_rsvp r where r.meeting_id = g.id and r.answer = 'yes') as yes,
                 (select count(*)::int from chat_meeting_rsvp r where r.meeting_id = g.id and r.answer = 'no') as no,
                 (select count(*)::int from chat_meeting_rsvp r where r.meeting_id = g.id and r.answer = 'maybe') as maybe,
                 (select count(*)::int from chat_member x where x.thread_id = t.id and x.left_at is null) as invited
            from chat_meeting g
            join chat_thread t on t.id = g.thread_id
            join chat_member m on m.thread_id = t.id and m.principal_id = ${me} and m.left_at is null
            join chat_message s on s.id = g.message_id and s.deleted_at is null
           where g.cancelled_at is null and g.ends_at >= ${new Date(now)}
             and g.starts_at < ${new Date(now + days * 86_400_000)}
           order by g.starts_at limit 100`.execute(tx)
      ).rows;
      return {
        items: rows
          .filter((r) => r.mine !== "no")
          .map((r) => ({
            id: r.id,
            title: r.title,
            startsAt: iso(r.starts_at)!,
            endsAt: iso(r.ends_at)!,
            location: r.location,
            joinUrl: r.join_url,
            mine: r.mine,
            counts: { yes: r.yes, no: r.no, maybe: r.maybe, invited: r.invited },
            threadId: r.thread_id,
            threadTitle:
              r.thread_kind === "direct"
                ? name(everyone, r.other ?? "").name
                : (r.thread_title ?? "—"),
            messageId: r.message_id,
          })),
      };
    });
  });

  // ── /poll ──────────────────────────────────────────────────────────────────────────────
  const PollIn = z
    .object({
      question: Title(300),
      options: z.array(Title(200)).min(2).max(10),
      multi: z.boolean(),
      anonymous: z.boolean(),
      hideResults: z.boolean(),
      closesAt: when.optional(),
    })
    .strict()
    .refine((p) => new Set(p.options.map((o) => o.toLowerCase())).size === p.options.length);
  app.secured("POST", "/v1/chat/threads/:id/polls", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = threadParam(req);
    const B = PollIn.safeParse(req.body);
    if (!B.success) return badRequest(reply);
    const b = B.data;
    await chatWrite(
      caller,
      `POST /v1/chat/threads/${id}/polls`,
      b,
      { thread: id, do: "poll" },
      async (tx, no, ok) => {
        const f = await threadOf(tx, caller, id);
        if (!f) return no("not_found", 404);
        if (!canPostIn(f.t, f.seat)) return no("not_allowed", 403);
        if (b.closesAt && Date.parse(b.closesAt) <= caller.now()) return no("in_the_past");
        const everyone = await people(tx);
        const mid = await postRecord(
          tx,
          caller,
          f,
          everyone,
          "poll",
          `📊 Bình chọn: ${b.question}`,
        );
        const pid = randomUUID();
        await tx
          .insertInto("chat_poll")
          .values({
            org_id: caller.ctx.orgId,
            id: pid,
            thread_id: id,
            message_id: mid,
            question: b.question,
            options: JSON.stringify(b.options),
            multi: b.multi,
            anonymous: b.anonymous,
            hide_results: b.hideResults,
            closes_at: b.closesAt ? new Date(b.closesAt) : null,
            closed_at: null,
            creator_pid: caller.ctx.principalId,
            created_at: new Date(caller.now()),
          })
          .execute();
        return ok({ id: pid, messageId: mid });
      },
    );
  });

  const PollAct = z.discriminatedUnion("action", [
    z
      .object({
        action: z.literal("vote"),
        choices: z.array(z.number().int().min(0).max(9)).min(1).max(10),
      })
      .strict(),
    z.object({ action: z.literal("close") }).strict(),
  ]);
  app.secured("POST", "/v1/chat/polls/:id", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = threadParam(req);
    const B = PollAct.safeParse(req.body);
    if (!B.success || !Uuid.safeParse(id).success) return badRequest(reply);
    const b = B.data;
    // the vote itself is never in the audit (an anonymous poll stays anonymous)
    await chatWrite(
      caller,
      `POST /v1/chat/polls/${id}`,
      { action: b.action },
      { poll: id, do: b.action },
      async (tx, no, ok) => {
        const p = await tx
          .selectFrom("chat_poll")
          .selectAll()
          .where("id", "=", id)
          .executeTakeFirst();
        if (!p) return no("not_found", 404);
        const f = await threadOf(tx, caller, p.thread_id);
        if (!f) return no("not_found", 404);
        const now = new Date(caller.now());
        const closed = !!p.closed_at || (!!p.closes_at && p.closes_at.getTime() <= now.getTime());
        if (closed) return no("closed");
        if (b.action === "close") {
          if (caller.ctx.principalId !== p.creator_pid && !canManageIn(f.t, f.seat, caller))
            return no("not_allowed", 403);
          await tx.updateTable("chat_poll").set({ closed_at: now }).where("id", "=", id).execute();
          return ok();
        }
        const n = (p.options as string[]).length;
        const choices = [...new Set(b.choices)].sort((x, y) => x - y);
        if (choices.some((c) => c >= n) || (!p.multi && choices.length !== 1))
          return no("invalid", 400);
        await tx
          .insertInto("chat_poll_vote")
          .values({
            org_id: caller.ctx.orgId,
            poll_id: id,
            principal_id: caller.ctx.principalId,
            choices,
            at: now,
          })
          .onConflict((oc) =>
            oc.columns(["org_id", "poll_id", "principal_id"]).doUpdateSet({ choices, at: now }),
          )
          .execute();
        return ok();
      },
    );
  });
}
