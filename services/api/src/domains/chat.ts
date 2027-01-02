/*
 * CH-1 (owner 02/01/2027, design claude/OGC_Chat_thiet_ke.md; EduOS chat ADR-070 read for
 * reference): staff chat.
 *  - Who: staff (staff_member) and teachers (teacher with a principal), less removed people.
 *    Learners and parents have no chat.
 *  - One-to-one (one per pair), groups (the creator chooses, up to 50; the owner adds and
 *    removes), channels (the school's administrators): readers by audience — the whole school,
 *    programmes' teachers (classes, homerooms, coordinators this year), department roles (AR-2) —
 *    and chosen people; who posts: everyone or the chosen posters (up to 10). An audience is
 *    synced when the channel is saved, before each post and when someone opens their list.
 *  - Messages: plain text (links become links in the browser; no HTML), edited within 24 h by the
 *    author, deleted (soft) by the author or a channel's manager; announcements of checked blocks
 *    with "I have read this".
 *  - Long poll: GET /v1/chat/pulse?after=n waits up to 25 s for the organization's counter.
 *  - Only members read a conversation (administrators do not read others' chats); search is in the
 *    caller's conversations. Audits keep ids, never words.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  CHAT_LIMITS,
  chatBlocksText,
  STAFF_ROLES,
  type ChatAudience,
  type ChatBlock,
  type ChatConfirmList,
  type ChatList,
  type ChatMessage,
  type ChatPerson,
  type ChatSearchHit,
  type ChatThreadSummary,
  type ChatThreadView,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";

// ── the pulse: an organization's change counter, for the long poll ─────────────────────────
const pulses = new Map<string, number>();
const waiters = new Map<string, Set<() => void>>();
const BASE = Date.now() % 1_000_000_000;
const pulseOf = (org: string) => pulses.get(org) ?? BASE;
export function bump(org: string): void {
  pulses.set(org, pulseOf(org) + 1);
  const w = waiters.get(org);
  waiters.delete(org);
  for (const f of w ?? []) f();
}
function waitFor(org: string, ms: number): Promise<void> {
  return new Promise((done) => {
    const set = waiters.get(org) ?? new Set();
    waiters.set(org, set);
    const t = setTimeout(() => {
      set.delete(f);
      done();
    }, ms);
    const f = () => {
      clearTimeout(t);
      done();
    };
    set.add(f);
  });
}

const iso = (d: Date) => d.toISOString();
const num = (v: string | number) => Number(v);
const Pid = z.string().min(1).max(128);
const Uuid = z.string().uuid();

const isAdmin = (c: Caller) =>
  c.ctx.orgAdmin ||
  (c.ctx.role === "staff" && authorize(c.ctx, "school:manage", { orgId: c.ctx.orgId }).allow);

/** the staff and teachers of the school (less removed people) */
async function people(tx: TenantTx): Promise<Map<string, ChatPerson>> {
  const rows = (
    await sql<{ pid: string; name: string; role: "staff" | "teacher" }>`
      select pid, name, role from (
        select distinct on (pid) pid, name, role from (
          select s.principal_id as pid, s.display_name as name, 'staff' as role, 0 as pri from staff_member s
          union all
          select t.principal_id, t.name, 'teacher', 1 from teacher t where t.principal_id is not null
        ) x order by pid, pri
      ) y
      where not exists (select 1 from member_removed r where r.principal_id = y.pid)
      order by name`.execute(tx)
  ).rows;
  return new Map(rows.map((r) => [r.pid, r]));
}

/** the principals a channel's audience reads it (staff and teachers only) */
async function audienceOf(
  tx: TenantTx,
  a: ChatAudience,
  everyone: Map<string, ChatPerson>,
): Promise<Set<string>> {
  if (a.all) return new Set(everyone.keys());
  const out = new Set<string>();
  if (a.programmes.length) {
    const rows = (
      await sql<{ pid: string }>`
        select t.principal_id as pid from k12_class k
          join k12_year y on y.id = k.year_id and y.is_current and y.programme_id = any(${a.programmes}::uuid[])
          join class c on c.id = k.class_id join teacher t on t.id = c.teacher_id
        union
        select t.principal_id from k12_class k
          join k12_year y on y.id = k.year_id and y.is_current and y.programme_id = any(${a.programmes}::uuid[])
          join k12_class_teacher x on x.class_id = k.class_id join teacher t on t.id = x.teacher_id
        union
        select t.principal_id from k12_homeroom h
          join k12_year y on y.id = h.year_id and y.is_current and y.programme_id = any(${a.programmes}::uuid[])
          join teacher t on t.id = h.teacher_id
        union
        select p.principal_id from k12_position p
         where p.ended_at is null and p.kind = 'coordinator' and p.programme_id = any(${a.programmes}::uuid[])`.execute(
        tx,
      )
    ).rows;
    for (const r of rows) if (r.pid) out.add(r.pid);
  }
  if (a.roles.length) {
    const rows = await tx
      .selectFrom("staff_access")
      .select("principal_id")
      .where(sql<boolean>`roles && ${a.roles}::text[]`)
      .execute();
    for (const r of rows) out.add(r.principal_id);
  }
  for (const p of [...out]) if (!everyone.has(p)) out.delete(p);
  return out;
}

const AudienceZ = z
  .object({
    all: z.boolean(),
    programmes: z.array(Uuid).max(20),
    roles: z
      .array(z.string())
      .max(20)
      .refine((xs) => xs.every((r) => STAFF_ROLES.some((s) => s.key === r)), "role"),
  })
  .strict();
const audienceOfRow = (v: unknown): ChatAudience | null => {
  if (!v) return null;
  const o = (typeof v === "string" ? JSON.parse(v) : v) as ChatAudience;
  return { all: !!o.all, programmes: o.programmes ?? [], roles: o.roles ?? [] };
};
const hasAudience = (a: ChatAudience | null) =>
  !!a && (a.all || a.programmes.length > 0 || a.roles.length > 0);

type ThreadRow = {
  id: string;
  kind: "direct" | "group" | "channel";
  title: string | null;
  about: string | null;
  audience: unknown;
  post_policy: "all" | "posters";
  last_seq: string | number;
  last_at: Date | null;
  archived_at: Date | null;
};

/** bring a channel's audience members in line with its audience */
async function syncAudience(
  tx: TenantTx,
  orgId: string,
  t: ThreadRow,
  everyone: Map<string, ChatPerson>,
  now: Date,
): Promise<void> {
  const a = audienceOfRow(t.audience);
  const want = hasAudience(a) ? await audienceOf(tx, a!, everyone) : new Set<string>();
  const rows = await tx
    .selectFrom("chat_member")
    .select(["principal_id", "source", "role", "left_at"])
    .where("thread_id", "=", t.id)
    .execute();
  const have = new Map(rows.map((r) => [r.principal_id, r]));
  const add = [...want].filter((p) => !have.has(p));
  if (add.length)
    await tx
      .insertInto("chat_member")
      .values(
        add.map((p) => ({
          org_id: orgId,
          thread_id: t.id,
          principal_id: p,
          role: "member" as const,
          source: "audience" as const,
          last_read_seq: 0,
          joined_at: now,
          left_at: null,
        })),
      )
      .onConflict((oc) => oc.doNothing())
      .execute();
  const back = rows.filter((r) => r.source === "audience" && r.left_at && want.has(r.principal_id));
  if (back.length)
    await tx
      .updateTable("chat_member")
      .set({ left_at: null, joined_at: now })
      .where("thread_id", "=", t.id)
      .where(
        "principal_id",
        "in",
        back.map((r) => r.principal_id),
      )
      .execute();
  const gone = rows.filter(
    (r) =>
      r.source === "audience" && r.role === "member" && !r.left_at && !want.has(r.principal_id),
  );
  if (gone.length)
    await tx
      .updateTable("chat_member")
      .set({ left_at: now })
      .where("thread_id", "=", t.id)
      .where(
        "principal_id",
        "in",
        gone.map((r) => r.principal_id),
      )
      .execute();
}

/** channels with an audience: join the caller where they belong (at most every 10 minutes) */
const joined = new Map<string, number>();
async function joinMine(tx: TenantTx, c: Caller, everyone: Map<string, ChatPerson>) {
  const key = `${c.ctx.orgId}:${c.ctx.principalId}`;
  const now = c.now();
  if ((joined.get(key) ?? 0) > now - 600_000) return;
  joined.set(key, now);
  const chans = (await tx
    .selectFrom("chat_thread")
    .selectAll()
    .where("kind", "=", "channel")
    .where("archived_at", "is", null)
    .where("audience", "is not", null)
    .execute()) as unknown as ThreadRow[];
  for (const t of chans) await syncAudience(tx, c.ctx.orgId, t, everyone, new Date(now));
}

type Seat = { role: "owner" | "poster" | "member"; last_read_seq: number };
async function seatOf(tx: TenantTx, threadId: string, pid: string): Promise<Seat | null> {
  const m = await tx
    .selectFrom("chat_member")
    .select(["role", "last_read_seq"])
    .where("thread_id", "=", threadId)
    .where("principal_id", "=", pid)
    .where("left_at", "is", null)
    .executeTakeFirst();
  return m ? { role: m.role, last_read_seq: num(m.last_read_seq) } : null;
}
const canPostIn = (t: ThreadRow, s: Seat | null) =>
  !!s &&
  !t.archived_at &&
  (t.kind !== "channel" || t.post_policy === "all" || s.role === "owner" || s.role === "poster");
const canManageIn = (t: ThreadRow, s: Seat | null, c: Caller) =>
  t.kind === "channel" ? isAdmin(c) : t.kind === "group" ? s?.role === "owner" : false;

async function summaries(
  tx: TenantTx,
  c: Caller,
  ids: string[] | null,
  everyone: Map<string, ChatPerson>,
): Promise<ChatThreadSummary[]> {
  const rows = (
    await sql<
      ThreadRow & {
        role: "owner" | "poster" | "member";
        last_read_seq: string;
        readers: number;
        other: string | null;
        last_author: string | null;
        last_body: string | null;
        last_kind: string | null;
        last_deleted: boolean | null;
      }
    >`
      select t.id, t.kind, t.title, t.about, t.audience, t.post_policy, t.last_seq, t.last_at, t.archived_at,
             m.role, m.last_read_seq,
             (select count(*)::int from chat_member x where x.thread_id = t.id and x.left_at is null) as readers,
             (select x.principal_id from chat_member x where x.thread_id = t.id and t.kind = 'direct'
                and x.principal_id <> ${c.ctx.principalId} limit 1) as other,
             lm.author_name as last_author, lm.body as last_body, lm.kind as last_kind,
             lm.deleted_at is not null as last_deleted
        from chat_member m join chat_thread t on t.id = m.thread_id
        left join chat_message lm on lm.thread_id = t.id and lm.seq = t.last_seq
       where m.principal_id = ${c.ctx.principalId} and m.left_at is null
         and (${ids === null} or t.id = any(${ids ?? []}::uuid[]))
       order by t.last_at desc nulls last, t.created_at desc`.execute(tx)
  ).rows;
  return rows.map((r) => {
    const seat: Seat = { role: r.role, last_read_seq: num(r.last_read_seq) };
    return {
      id: r.id,
      kind: r.kind,
      title: r.kind === "direct" ? (everyone.get(r.other ?? "")?.name ?? "—") : (r.title ?? "—"),
      about: r.about,
      audience: audienceOfRow(r.audience),
      postPolicy: r.post_policy,
      readers: r.readers,
      canPost: canPostIn(r, seat),
      canManage: canManageIn(r, seat, c),
      unread: Math.max(0, num(r.last_seq) - seat.last_read_seq),
      lastAt: r.last_at ? iso(r.last_at) : null,
      last:
        r.last_author && r.last_body !== null
          ? {
              author: r.last_author,
              preview: r.last_deleted ? "" : r.last_body.slice(0, 140),
              announcement: r.last_kind === "announcement",
            }
          : null,
      archived: !!r.archived_at,
    };
  });
}

// ── announcement blocks ─────────────────────────────────────────────────────────────────────
// control characters (except tab and new line) are dropped
const clean = (s: string) =>
  [...s]
    .filter((ch) => {
      const c = ch.charCodeAt(0);
      return c === 9 || c === 10 || c === 13 || c >= 32;
    })
    .join("")
    .trim();
const Https = z
  .string()
  .max(500)
  .refine((u) => {
    try {
      return new URL(u).protocol === "https:";
    } catch {
      return false;
    }
  }, "https");
const BlockZ = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("heading"),
      text: z.string().transform(clean).pipe(z.string().min(1).max(200)),
    })
    .strict(),
  z
    .object({
      type: z.literal("text"),
      text: z.string().transform(clean).pipe(z.string().min(1).max(4000)),
    })
    .strict(),
  z
    .object({
      type: z.literal("callout"),
      tone: z.enum(["info", "important", "date"]),
      title: z.string().transform(clean).pipe(z.string().max(200)),
      text: z.string().transform(clean).pipe(z.string().min(1).max(2000)),
    })
    .strict(),
  z
    .object({
      type: z.literal("button"),
      label: z.string().transform(clean).pipe(z.string().min(1).max(60)),
      url: Https,
    })
    .strict(),
  z.object({ type: z.literal("divider") }).strict(),
]);

export function registerChat(app: Api): void {
  const gate = (c: Caller) => c.ctx.role === "staff" || c.ctx.role === "teacher";
  const notFound = { ok: false, reason: "not_found" };
  const meName = (everyone: Map<string, ChatPerson>, c: Caller) =>
    everyone.get(c.ctx.principalId)?.name ?? "—";

  // the list, the people, the pulse ───────────────────────────────────────────────────────
  app.secured("GET", "/v1/chat", async (caller, _req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    return caller.tenant(async (tx): Promise<ChatList> => {
      const everyone = await people(tx);
      await joinMine(tx, caller, everyone);
      const threads = await summaries(tx, caller, null, everyone);
      const progs = await tx
        .selectFrom("k12_programme")
        .select(["id", "name"])
        .orderBy("sort")
        .orderBy("name")
        .execute();
      return {
        me: { pid: caller.ctx.principalId, name: meName(everyone, caller) },
        threads,
        unread: threads.reduce((n, t) => n + t.unread, 0),
        canMakeChannel: isAdmin(caller),
        programmes: progs,
        roles: STAFF_ROLES.map((r) => ({ key: r.key, label: r.label })),
        pulse: pulseOf(caller.ctx.orgId),
      };
    });
  });

  app.secured("GET", "/v1/chat/pulse", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const after = Number((req.query as { after?: string }).after);
    const org = caller.ctx.orgId;
    if (Number.isFinite(after) && after === pulseOf(org)) await waitFor(org, 25_000);
    return { pulse: pulseOf(org) };
  });

  app.secured("GET", "/v1/chat/people", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const q = String((req.query as { q?: string }).q ?? "")
      .trim()
      .toLowerCase();
    return caller.tenant(async (tx): Promise<ChatPerson[]> => {
      const everyone = await people(tx);
      return [...everyone.values()]
        .filter((p) => p.pid !== caller.ctx.principalId && (!q || p.name.toLowerCase().includes(q)))
        .slice(0, 60);
    });
  });

  // one conversation ─────────────────────────────────────────────────────────────────────
  async function threadFor(tx: TenantTx, c: Caller, id: string) {
    if (!Uuid.safeParse(id).success) return null;
    const t = (await tx
      .selectFrom("chat_thread")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst()) as ThreadRow | undefined;
    if (!t) return null;
    const seat = await seatOf(tx, id, c.ctx.principalId);
    if (!seat) return null;
    return { t, seat };
  }

  app.secured("GET", "/v1/chat/threads/:id", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const before = Number((req.query as { before?: string }).before);
    const out = await caller.tenant(async (tx): Promise<ChatThreadView | null> => {
      const f = await threadFor(tx, caller, id);
      if (!f) return null;
      const everyone = await people(tx);
      const [summary] = await summaries(tx, caller, [id], everyone);
      const manage = canManageIn(f.t, f.seat, caller);
      const page = 50;
      const rows = await tx
        .selectFrom("chat_message")
        .selectAll()
        .where("thread_id", "=", id)
        .$if(Number.isFinite(before), (q) => q.where("seq", "<", before))
        .orderBy("seq", "desc")
        .limit(page + 1)
        .execute();
      const hasMore = rows.length > page;
      const msgs = rows.slice(0, page).reverse();
      const confirmIds = msgs.filter((m) => m.confirm).map((m) => m.id);
      const mineConfirmed = new Set(
        confirmIds.length
          ? (
              await tx
                .selectFrom("chat_confirm")
                .select("message_id")
                .where("message_id", "in", confirmIds)
                .where("principal_id", "=", caller.ctx.principalId)
                .execute()
            ).map((r) => r.message_id)
          : [],
      );
      const counts = new Map(
        confirmIds.length
          ? (
              await tx
                .selectFrom("chat_confirm")
                .select(["message_id", sql<number>`count(*)::int`.as("n")])
                .where("message_id", "in", confirmIds)
                .groupBy("message_id")
                .execute()
            ).map((r) => [r.message_id, r.n])
          : [],
      );
      const members = (
        await tx
          .selectFrom("chat_member")
          .select(["principal_id", "role"])
          .where("thread_id", "=", id)
          .where("left_at", "is", null)
          .$if(f.t.kind === "channel", (q) => q.where("source", "=", "manual"))
          .execute()
      ).map((m) => ({
        pid: m.principal_id,
        name: everyone.get(m.principal_id)?.name ?? "—",
        role: m.role,
      }));
      return {
        thread: { ...summary!, members, lastReadSeq: f.seat.last_read_seq },
        hasMore,
        messages: msgs.map((m): ChatMessage => ({
          id: m.id,
          seq: num(m.seq),
          authorPid: m.author_pid,
          authorName: m.author_name,
          mine: m.author_pid === caller.ctx.principalId,
          kind: m.kind,
          body: m.deleted_at ? "" : m.body,
          blocks: m.deleted_at || !m.blocks ? null : (m.blocks as ChatBlock[]),
          confirm: m.confirm,
          confirmed: mineConfirmed.has(m.id),
          confirmedCount:
            m.confirm && (m.author_pid === caller.ctx.principalId || manage)
              ? (counts.get(m.id) ?? 0)
              : null,
          at: iso(m.created_at),
          editedAt: m.edited_at ? iso(m.edited_at) : null,
          deleted: !!m.deleted_at,
        })),
      };
    });
    if (!out) return reply.code(404).send(notFound);
    return out;
  });

  // marks read (no audit: reading is not a change anyone needs to trace)
  app.secured("POST", "/v1/chat/threads/:id/read", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const seq = Number((req.body as { seq?: unknown } | undefined)?.seq);
    if (!Uuid.safeParse(id).success || !Number.isInteger(seq) || seq < 0)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    await caller.tenant((tx) =>
      tx
        .updateTable("chat_member")
        .set({ last_read_seq: seq })
        .where("thread_id", "=", id)
        .where("principal_id", "=", caller.ctx.principalId)
        .where("last_read_seq", "<", seq)
        .execute(),
    );
    return { ok: true };
  });

  // a write: audit with ids only; then the pulse
  type Out = { status: number; body: unknown; audit: object };
  type Work = (
    tx: TenantTx,
    no: (reason: string, status?: number) => Out,
    ok: (body?: object) => Out,
  ) => Promise<Out>;
  const write = async (
    caller: Caller,
    route: string,
    body: unknown,
    resource: Record<string, unknown>,
    work: Work,
  ) => {
    await caller.write<unknown>(route, body, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "chat:write" as const,
        resource: { step: "chat", ...resource },
        outcome,
        ...extra,
      });
      return (await work(
        tx,
        (reason, status = 422) => ({
          status,
          body: { ok: false, reason },
          audit: audit("denied", { reason }),
        }),
        (b = {}) => ({ status: 200, body: { ok: true, ...b }, audit: audit("allowed") }),
      )) as { status: number; body: unknown; audit: ReturnType<typeof audit> };
    });
    bump(caller.ctx.orgId);
  };
  const bad = (reply: { code: (n: number) => { send: (b: unknown) => unknown } }) =>
    reply.code(400).send({ ok: false, reason: "invalid" });

  // ── open a conversation ────────────────────────────────────────────────────────────────
  const OpenBody = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("direct"), with: Pid }).strict(),
    z
      .object({
        kind: z.literal("group"),
        title: z.string().trim().min(1).max(120),
        members: z
          .array(Pid)
          .min(1)
          .max(CHAT_LIMITS.groupMembers - 1),
      })
      .strict(),
    z
      .object({
        kind: z.literal("channel"),
        title: z.string().trim().min(1).max(120),
        about: z.string().trim().max(300).nullable().optional(),
        audience: AudienceZ,
        members: z.array(Pid).max(500).default([]),
        posters: z.array(Pid).max(CHAT_LIMITS.posters).default([]),
        postPolicy: z.enum(["all", "posters"]),
      })
      .strict(),
  ]);
  app.secured("POST", "/v1/chat/threads", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const B = OpenBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      "POST /v1/chat/threads",
      b,
      { do: `open-${b.kind}` },
      async (tx, no, ok) => {
        const everyone = await people(tx);
        const me = caller.ctx.principalId;
        if (!everyone.has(me)) return no("not_staff", 403);
        const now = new Date(caller.now());
        const id = randomUUID();
        const seat = (pid: string, role: "owner" | "poster" | "member") => ({
          org_id: caller.ctx.orgId,
          thread_id: id,
          principal_id: pid,
          role,
          source: "manual" as const,
          last_read_seq: 0,
          joined_at: now,
          left_at: null,
        });
        const base = {
          org_id: caller.ctx.orgId,
          id,
          about: null as string | null,
          direct_key: null as string | null,
          audience: null as string | null,
          post_policy: "all" as "all" | "posters",
          last_seq: 0,
          last_at: null,
          created_by: me,
          created_at: now,
          archived_at: null,
        };
        if (b.kind === "direct") {
          if (b.with === me || !everyone.has(b.with)) return no("unknown_person");
          const key = [me, b.with].sort().join(":");
          const had = await tx
            .selectFrom("chat_thread")
            .select("id")
            .where("kind", "=", "direct")
            .where("direct_key", "=", key)
            .executeTakeFirst();
          if (had) {
            // someone who left comes back
            await tx
              .updateTable("chat_member")
              .set({ left_at: null })
              .where("thread_id", "=", had.id)
              .where("principal_id", "=", me)
              .execute();
            return ok({ id: had.id });
          }
          await tx
            .insertInto("chat_thread")
            .values({ ...base, kind: "direct", title: null, direct_key: key })
            .execute();
          await tx
            .insertInto("chat_member")
            .values([seat(me, "member"), seat(b.with, "member")])
            .execute();
          return ok({ id });
        }
        if (b.kind === "group") {
          const ms = [...new Set(b.members)].filter((p) => p !== me);
          if (!ms.length || ms.some((p) => !everyone.has(p))) return no("unknown_person");
          await tx
            .insertInto("chat_thread")
            .values({ ...base, kind: "group", title: b.title })
            .execute();
          await tx
            .insertInto("chat_member")
            .values([seat(me, "owner"), ...ms.map((p) => seat(p, "member"))])
            .execute();
          return ok({ id });
        }
        if (!isAdmin(caller)) return no("not_allowed", 403);
        const ms = [...new Set(b.members)];
        const ps = [...new Set(b.posters)];
        if ([...ms, ...ps].some((p) => !everyone.has(p))) return no("unknown_person");
        if (!hasAudience(b.audience) && !ms.length) return no("no_readers");
        if (b.postPolicy === "posters" && !ps.length) return no("no_posters");
        await tx
          .insertInto("chat_thread")
          .values({
            ...base,
            kind: "channel",
            title: b.title,
            about: b.about || null,
            audience: hasAudience(b.audience) ? JSON.stringify(b.audience) : null,
            post_policy: b.postPolicy,
          })
          .execute();
        const rows = new Map<string, ReturnType<typeof seat>>();
        for (const p of ms) rows.set(p, seat(p, "member"));
        for (const p of ps) rows.set(p, seat(p, "poster"));
        if (rows.size)
          await tx
            .insertInto("chat_member")
            .values([...rows.values()])
            .execute();
        const t = (await tx
          .selectFrom("chat_thread")
          .selectAll()
          .where("id", "=", id)
          .executeTakeFirst()) as unknown as ThreadRow;
        await syncAudience(tx, caller.ctx.orgId, t, everyone, now);
        return ok({ id });
      },
    );
  });

  // ── change a group or channel ──────────────────────────────────────────────────────────
  const EditBody = z
    .object({
      title: z.string().trim().min(1).max(120).optional(),
      about: z.string().trim().max(300).nullable().optional(),
      audience: AudienceZ.optional(),
      add: z.array(Pid).max(500).optional(),
      remove: z.array(Pid).max(500).optional(),
      posters: z.array(Pid).max(CHAT_LIMITS.posters).optional(),
      postPolicy: z.enum(["all", "posters"]).optional(),
      archive: z.boolean().optional(),
    })
    .strict();
  app.secured("POST", "/v1/chat/threads/:id", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = EditBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/chat/threads/${id}`,
      b,
      { thread: id, do: "edit" },
      async (tx, no, ok) => {
        const f = await threadFor(tx, caller, id);
        // administrators manage channels they are not in
        const t =
          f?.t ??
          (isAdmin(caller) && Uuid.safeParse(id).success
            ? ((await tx
                .selectFrom("chat_thread")
                .selectAll()
                .where("id", "=", id)
                .where("kind", "=", "channel")
                .executeTakeFirst()) as ThreadRow | undefined)
            : undefined);
        if (!t) return no("not_found", 404);
        if (!canManageIn(t, f?.seat ?? null, caller)) return no("not_allowed", 403);
        if (t.kind === "direct") return no("not_allowed", 403);
        if (
          t.kind === "group" &&
          (b.audience || b.posters || b.postPolicy || b.about !== undefined)
        )
          return no("not_a_channel");
        const everyone = await people(tx);
        const now = new Date(caller.now());
        const set: Record<string, unknown> = {};
        if (b.title) set.title = b.title;
        if (b.about !== undefined) set.about = b.about || null;
        if (b.audience) set.audience = hasAudience(b.audience) ? JSON.stringify(b.audience) : null;
        if (b.postPolicy) set.post_policy = b.postPolicy;
        if (b.archive !== undefined) set.archived_at = b.archive ? now : null;
        if (Object.keys(set).length)
          await tx.updateTable("chat_thread").set(set).where("id", "=", id).execute();
        const add = [...new Set(b.add ?? [])];
        if (add.some((p) => !everyone.has(p))) return no("unknown_person");
        for (const p of add)
          await tx
            .insertInto("chat_member")
            .values({
              org_id: caller.ctx.orgId,
              thread_id: id,
              principal_id: p,
              role: "member",
              source: "manual",
              last_read_seq: 0,
              joined_at: now,
              left_at: null,
            })
            .onConflict((oc) =>
              oc
                .columns(["org_id", "thread_id", "principal_id"])
                .doUpdateSet({ left_at: null, source: "manual" }),
            )
            .execute();
        const remove = [...new Set(b.remove ?? [])].filter(
          (p) => !(t.kind === "group" && p === caller.ctx.principalId),
        );
        if (remove.length)
          await tx
            .updateTable("chat_member")
            .set({ left_at: now })
            .where("thread_id", "=", id)
            .where("principal_id", "in", remove)
            .where("role", "<>", "owner")
            .execute();
        if (b.posters) {
          if (b.posters.some((p) => !everyone.has(p))) return no("unknown_person");
          await tx
            .updateTable("chat_member")
            .set({ role: "member" })
            .where("thread_id", "=", id)
            .where("role", "=", "poster")
            .execute();
          for (const p of new Set(b.posters))
            await tx
              .insertInto("chat_member")
              .values({
                org_id: caller.ctx.orgId,
                thread_id: id,
                principal_id: p,
                role: "poster",
                source: "manual",
                last_read_seq: 0,
                joined_at: now,
                left_at: null,
              })
              .onConflict((oc) =>
                oc
                  .columns(["org_id", "thread_id", "principal_id"])
                  .doUpdateSet({ role: "poster", source: "manual", left_at: null }),
              )
              .execute();
        }
        const after = (await tx
          .selectFrom("chat_thread")
          .selectAll()
          .where("id", "=", id)
          .executeTakeFirst()) as unknown as ThreadRow;
        if (after.kind === "channel") {
          if (after.post_policy === "posters") {
            const p = await tx
              .selectFrom("chat_member")
              .select("principal_id")
              .where("thread_id", "=", id)
              .where("role", "=", "poster")
              .where("left_at", "is", null)
              .executeTakeFirst();
            if (!p) return no("no_posters");
          }
          await syncAudience(tx, caller.ctx.orgId, after, everyone, now);
        }
        return ok();
      },
    );
  });

  app.secured("POST", "/v1/chat/threads/:id/leave", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    await write(
      caller,
      `POST /v1/chat/threads/${id}/leave`,
      {},
      { thread: id, do: "leave" },
      async (tx, no, ok) => {
        const f = await threadFor(tx, caller, id);
        if (!f) return no("not_found", 404);
        // a channel's audience keeps its readers; a group's owner hands it over first
        if (f.t.kind === "channel") return no("not_allowed", 403);
        if (f.t.kind === "group" && f.seat.role === "owner") return no("owner_stays");
        await tx
          .updateTable("chat_member")
          .set({ left_at: new Date(caller.now()) })
          .where("thread_id", "=", id)
          .where("principal_id", "=", caller.ctx.principalId)
          .execute();
        return ok();
      },
    );
  });

  // ── post ───────────────────────────────────────────────────────────────────────────────
  const PostBody = z.union([
    z
      .object({ body: z.string().transform(clean).pipe(z.string().min(1).max(CHAT_LIMITS.body)) })
      .strict(),
    z
      .object({
        announcement: z
          .object({
            blocks: z.array(BlockZ).min(1).max(CHAT_LIMITS.blocks),
            confirm: z.boolean(),
          })
          .strict(),
      })
      .strict(),
  ]);
  app.secured("POST", "/v1/chat/threads/:id/messages", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = PostBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/chat/threads/${id}/messages`,
      b,
      { thread: id, do: "post" },
      async (tx, no, ok) => {
        const f = await threadFor(tx, caller, id);
        if (!f) return no("not_found", 404);
        if (!canPostIn(f.t, f.seat)) return no("not_allowed", 403);
        const everyone = await people(tx);
        const now = new Date(caller.now());
        if (f.t.kind === "channel") await syncAudience(tx, caller.ctx.orgId, f.t, everyone, now);
        if (f.t.kind === "direct") {
          // the other person sees it again even if they had left
          await tx
            .updateTable("chat_member")
            .set({ left_at: null })
            .where("thread_id", "=", id)
            .execute();
        }
        const up = await tx
          .updateTable("chat_thread")
          .set({ last_seq: sql`last_seq + 1`, last_at: now })
          .where("id", "=", id)
          .returning("last_seq")
          .executeTakeFirstOrThrow();
        const seq = num(up.last_seq);
        const mid = randomUUID();
        const ann = "announcement" in b ? b.announcement : null;
        await tx
          .insertInto("chat_message")
          .values({
            org_id: caller.ctx.orgId,
            id: mid,
            thread_id: id,
            seq,
            author_pid: caller.ctx.principalId,
            author_name: meName(everyone, caller).slice(0, 120),
            kind: ann ? "announcement" : "text",
            body: ann
              ? chatBlocksText(ann.blocks as ChatBlock[]).slice(0, 20000) || "—"
              : (b as { body: string }).body,
            blocks: ann ? JSON.stringify(ann.blocks) : null,
            confirm: ann?.confirm ?? false,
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
          .where("principal_id", "=", caller.ctx.principalId)
          .execute();
        return ok({ id: mid, seq });
      },
    );
  });

  // ── edit, delete, confirm ──────────────────────────────────────────────────────────────
  async function messageFor(tx: TenantTx, c: Caller, id: string) {
    if (!Uuid.safeParse(id).success) return null;
    const m = await tx
      .selectFrom("chat_message")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
    if (!m) return null;
    const f = await threadFor(tx, c, m.thread_id);
    return f ? { m, ...f } : null;
  }
  const ChangeBody = z.discriminatedUnion("action", [
    z
      .object({
        action: z.literal("edit"),
        body: z.string().transform(clean).pipe(z.string().min(1).max(CHAT_LIMITS.body)),
      })
      .strict(),
    z.object({ action: z.literal("delete") }).strict(),
  ]);
  app.secured("POST", "/v1/chat/messages/:id", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = ChangeBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/chat/messages/${id}`,
      b,
      { message: id, do: b.action },
      async (tx, no, ok) => {
        const f = await messageFor(tx, caller, id);
        if (!f) return no("not_found", 404);
        if (f.m.deleted_at) return no("deleted");
        const mine = f.m.author_pid === caller.ctx.principalId;
        const now = new Date(caller.now());
        if (b.action === "edit") {
          if (!mine || f.m.kind !== "text") return no("not_allowed", 403);
          if (now.getTime() - f.m.created_at.getTime() > CHAT_LIMITS.editHours * 3_600_000)
            return no("too_late");
          await tx
            .updateTable("chat_message")
            .set({ body: b.body, edited_at: now })
            .where("id", "=", id)
            .execute();
          return ok();
        }
        if (!mine && !canManageIn(f.t, f.seat, caller)) return no("not_allowed", 403);
        await tx
          .updateTable("chat_message")
          .set({ deleted_at: now, deleted_by: caller.ctx.principalId })
          .where("id", "=", id)
          .execute();
        return ok();
      },
    );
  });

  app.secured("POST", "/v1/chat/messages/:id/confirm", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    await write(
      caller,
      `POST /v1/chat/messages/${id}/confirm`,
      {},
      { message: id, do: "confirm" },
      async (tx, no, ok) => {
        const f = await messageFor(tx, caller, id);
        if (!f || !f.m.confirm || f.m.deleted_at) return no("not_found", 404);
        await tx
          .insertInto("chat_confirm")
          .values({
            org_id: caller.ctx.orgId,
            message_id: id,
            principal_id: caller.ctx.principalId,
            at: new Date(caller.now()),
          })
          .onConflict((oc) => oc.doNothing())
          .execute();
        return ok();
      },
    );
  });

  app.secured("GET", "/v1/chat/messages/:id/confirms", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const out = await caller.tenant(async (tx): Promise<ChatConfirmList | null> => {
      const f = await messageFor(tx, caller, id);
      if (!f || !f.m.confirm) return null;
      if (f.m.author_pid !== caller.ctx.principalId && !canManageIn(f.t, f.seat, caller))
        return null;
      const everyone = await people(tx);
      const got = await tx
        .selectFrom("chat_confirm")
        .select(["principal_id", "at"])
        .where("message_id", "=", id)
        .orderBy("at")
        .execute();
      const done = new Set(got.map((g) => g.principal_id));
      const readers = await tx
        .selectFrom("chat_member")
        .select("principal_id")
        .where("thread_id", "=", f.m.thread_id)
        .where("left_at", "is", null)
        .execute();
      const name = (p: string) => everyone.get(p)?.name ?? "—";
      return {
        confirmed: got.map((g) => ({ name: name(g.principal_id), at: iso(g.at) })),
        pending: readers
          .filter((r) => !done.has(r.principal_id) && r.principal_id !== f.m.author_pid)
          .map((r) => ({ name: name(r.principal_id) }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    });
    if (!out) return reply.code(404).send(notFound);
    return out;
  });

  // ── search in the caller's conversations ───────────────────────────────────────────────
  app.secured("GET", "/v1/chat/search", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const q = String((req.query as { q?: string }).q ?? "").trim();
    if (q.length < 2 || q.length > 100) return [];
    return caller.tenant(async (tx): Promise<ChatSearchHit[]> => {
      const everyone = await people(tx);
      const like = `%${q.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
      const rows = (
        await sql<{
          id: string;
          thread_id: string;
          seq: string;
          author_name: string;
          created_at: Date;
          body: string;
          kind: string;
          title: string | null;
          other: string | null;
        }>`
          select m.id, m.thread_id, m.seq, m.author_name, m.created_at, m.body, t.kind, t.title,
                 (select x.principal_id from chat_member x where x.thread_id = t.id and t.kind = 'direct'
                    and x.principal_id <> ${caller.ctx.principalId} limit 1) as other
            from chat_message m
            join chat_member me on me.thread_id = m.thread_id and me.principal_id = ${caller.ctx.principalId} and me.left_at is null
            join chat_thread t on t.id = m.thread_id
           where m.deleted_at is null and m.body ilike ${like}
           order by m.created_at desc limit 30`.execute(tx)
      ).rows;
      const lower = q.toLowerCase();
      return rows.map((r) => {
        const i = r.body.toLowerCase().indexOf(lower);
        const from = Math.max(0, i - 40);
        return {
          threadId: r.thread_id,
          threadTitle:
            r.kind === "direct" ? (everyone.get(r.other ?? "")?.name ?? "—") : (r.title ?? "—"),
          messageId: r.id,
          seq: num(r.seq),
          authorName: r.author_name,
          at: iso(r.created_at),
          snippet: `${from > 0 ? "…" : ""}${r.body.slice(from, from + 160)}${from + 160 < r.body.length ? "…" : ""}`,
        };
      });
    });
  });

  // ── the default channels: the whole school; each programme's teachers ──────────────────
  app.secured("POST", "/v1/chat/defaults", async (caller, _req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    await write(caller, "POST /v1/chat/defaults", {}, { do: "defaults" }, async (tx, no, ok) => {
      if (!isAdmin(caller)) return no("not_allowed", 403);
      const everyone = await people(tx);
      if (!everyone.has(caller.ctx.principalId)) return no("not_staff", 403);
      const now = new Date(caller.now());
      const chans = (await tx
        .selectFrom("chat_thread")
        .select(["audience", "archived_at"])
        .where("kind", "=", "channel")
        .execute()) as { audience: unknown; archived_at: Date | null }[];
      const had = chans.map((c) => audienceOfRow(c.audience)).filter(Boolean) as ChatAudience[];
      const want: {
        title: string;
        about: string;
        audience: ChatAudience;
        policy: "all" | "posters";
      }[] = [];
      if (!had.some((a) => a.all))
        want.push({
          title: "Toàn trường",
          about: "Thông báo chung cho mọi nhân viên và giáo viên",
          audience: { all: true, programmes: [], roles: [] },
          policy: "posters",
        });
      const progs = await tx
        .selectFrom("k12_programme")
        .select(["id", "name"])
        .orderBy("sort")
        .execute();
      for (const p of progs)
        if (!had.some((a) => !a.all && a.programmes.length === 1 && a.programmes[0] === p.id))
          want.push({
            title: `Giáo viên ${p.name}`.slice(0, 120),
            about: `Giáo viên và Coordinator của ${p.name} năm học này`.slice(0, 300),
            audience: { all: false, programmes: [p.id], roles: [] },
            policy: "all",
          });
      for (const w of want) {
        const id = randomUUID();
        await tx
          .insertInto("chat_thread")
          .values({
            org_id: caller.ctx.orgId,
            id,
            kind: "channel",
            title: w.title,
            about: w.about,
            direct_key: null,
            audience: JSON.stringify(w.audience),
            post_policy: w.policy,
            last_seq: 0,
            last_at: null,
            created_by: caller.ctx.principalId,
            created_at: now,
            archived_at: null,
          })
          .execute();
        await tx
          .insertInto("chat_member")
          .values({
            org_id: caller.ctx.orgId,
            thread_id: id,
            principal_id: caller.ctx.principalId,
            role: "poster",
            source: "manual",
            last_read_seq: 0,
            joined_at: now,
            left_at: null,
          })
          .execute();
        const t = (await tx
          .selectFrom("chat_thread")
          .selectAll()
          .where("id", "=", id)
          .executeTakeFirst()) as unknown as ThreadRow;
        await syncAudience(tx, caller.ctx.orgId, t, everyone, now);
      }
      return ok({ created: want.length });
    });
  });
}
