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
 *  - CH-1b: photos and files go to the school's Shared Drive (gdrive.ts, as the Portfolio), in
 *    ogc-chat/<org>/<thread>/<file id> — no names on Drive. The browser sends 4 MiB chunks to
 *    PUT /v1/portfolio/files/chat/:id/chunk and reads a file by a link signed here (30 minutes)
 *    under /v1/public/portfolio/chat/…: both under the Portfolio's nginx blocks, so the VM needs no
 *    new nginx lines. Only the thread's members get a link. Deleting a message puts its files in
 *    Drive's trash. The daily e-mail of unread messages is chatDigest.ts.
 */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  CHAT_CHUNK,
  CHAT_FILES,
  CHAT_LIMITS,
  chatKindOf,
  chatBlocksText,
  STAFF_ROLES,
  type ChatAudience,
  type ChatBlock,
  type ChatConfirmList,
  type ChatFile,
  type ChatList,
  type ChatMessage,
  type ChatPerson,
  type ChatSearchHit,
  type ChatThreadSummary,
  type ChatThreadView,
} from "@ogc/contracts";
import { withTenant, type Db, type TenantTx } from "../db.js";
import type { DriveClient } from "../gdrive.js";
import type { Api, Caller } from "../server.js";
import { recordOnDelete, recordsFor } from "./chatRecords.js";

// ── CH-1b: links to read a file (signed by this process, 30 minutes) ─────────────────────────
const LINK_KEY = randomBytes(32);
const LINK_MS = 30 * 60_000;
const signLink = (s: string) => createHmac("sha256", LINK_KEY).update(s).digest("base64url");
export function chatFileLink(orgId: string, fileId: string, now: number): string {
  const p = `${orgId}/${fileId}/${now + LINK_MS}`;
  return `/v1/public/portfolio/chat/${p}/${signLink(p)}`;
}
function readLink(token: string, now: number): { orgId: string; fileId: string } | null {
  const m = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\/(\d{13})\/([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const p = `${m[1]}/${m[2]}/${m[3]}`;
  const a = Buffer.from(signLink(p));
  const b = Buffer.from(m[4]!);
  if (a.length !== b.length || !timingSafeEqual(a, b) || Number(m[3]) < now) return null;
  return { orgId: m[1]!, fileId: m[2]! };
}
/** why a Drive call failed, for the API's log: the step and Google's status, never a token */
const driveWhy = (e: unknown) =>
  e instanceof Error ? e.message.replace(/Bearer\s+\S+/g, "Bearer …").slice(0, 200) : String(e);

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
export async function people(tx: TenantTx): Promise<Map<string, ChatPerson>> {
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

export type ThreadRow = {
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
export async function syncAudience(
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

export type Seat = { role: "owner" | "poster" | "member"; last_read_seq: number };
export async function seatOf(tx: TenantTx, threadId: string, pid: string): Promise<Seat | null> {
  const m = await tx
    .selectFrom("chat_member")
    .select(["role", "last_read_seq"])
    .where("thread_id", "=", threadId)
    .where("principal_id", "=", pid)
    .where("left_at", "is", null)
    .executeTakeFirst();
  return m ? { role: m.role, last_read_seq: num(m.last_read_seq) } : null;
}
export const canPostIn = (t: ThreadRow, s: Seat | null) =>
  !!s &&
  !t.archived_at &&
  (t.kind !== "channel" || t.post_policy === "all" || s.role === "owner" || s.role === "poster");
export const canManageIn = (t: ThreadRow, s: Seat | null, c: Caller) =>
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
              preview: r.last_deleted ? "" : r.last_body.slice(0, 140) || "📎",
              announcement: r.last_kind === "announcement",
            }
          : null,
      archived: !!r.archived_at,
    };
  });
}

// ── announcement blocks ─────────────────────────────────────────────────────────────────────
// control characters (except tab and new line) are dropped
export const clean = (s: string) =>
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

// a write: audit with ids only; then the pulse
type Out = { status: number; body: unknown; audit: object };
export type ChatWork = (
  tx: TenantTx,
  no: (reason: string, status?: number) => Out,
  ok: (body?: object) => Out,
) => Promise<Out>;
export async function chatWrite(
  caller: Caller,
  route: string,
  body: unknown,
  resource: Record<string, unknown>,
  work: ChatWork,
): Promise<void> {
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
}
export const badRequest = (reply: { code: (n: number) => { send: (b: unknown) => unknown } }) =>
  reply.code(400).send({ ok: false, reason: "invalid" });

export function registerChat(
  app: Api,
  db: Db,
  drive: DriveClient | null = null,
  now: () => number = Date.now,
): void {
  const gate = (c: Caller) => c.ctx.role === "staff" || c.ctx.role === "teacher";
  const notFound = { ok: false, reason: "not_found" };
  const meName = (everyone: Map<string, ChatPerson>, c: Caller) =>
    everyone.get(c.ctx.principalId)?.name ?? "—";
  const write = chatWrite;
  const bad = badRequest;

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
      const dg = await tx
        .selectFrom("chat_digest")
        .select("off")
        .where("principal_id", "=", caller.ctx.principalId)
        .executeTakeFirst();
      return {
        me: { pid: caller.ctx.principalId, name: meName(everyone, caller) },
        threads,
        unread: threads.reduce((n, t) => n + t.unread, 0),
        canMakeChannel: isAdmin(caller),
        programmes: progs,
        roles: STAFF_ROLES.map((r) => ({ key: r.key, label: r.label })),
        pulse: pulseOf(caller.ctx.orgId),
        files: !!drive,
        digest: !dg?.off,
      };
    });
  });

  // CH-1b: the menu's count (cheap: no audience sync, no summaries)
  app.secured("GET", "/v1/chat/unread", async (caller, _req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    return caller.tenant(async (tx) => {
      const r = await sql<{ n: number }>`
        select coalesce(sum(greatest(t.last_seq - m.last_read_seq, 0)), 0)::int as n
          from chat_member m join chat_thread t on t.id = m.thread_id
         where m.principal_id = ${caller.ctx.principalId} and m.left_at is null
           and t.archived_at is null`.execute(tx);
      return { unread: r.rows[0]?.n ?? 0, pulse: pulseOf(caller.ctx.orgId) };
    });
  });

  // CH-1b: the daily e-mail of unread messages, on or off
  app.secured("POST", "/v1/chat/digest", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const B = z.object({ on: z.boolean() }).strict().safeParse(req.body);
    if (!B.success) return bad(reply);
    await write(caller, "POST /v1/chat/digest", B.data, { do: "digest" }, async (tx, _no, ok) => {
      await tx
        .insertInto("chat_digest")
        .values({ org_id: caller.ctx.orgId, principal_id: caller.ctx.principalId, off: !B.data.on })
        .onConflict((oc) => oc.columns(["org_id", "principal_id"]).doUpdateSet({ off: !B.data.on }))
        .execute();
      return ok();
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
      const fileRows = msgs.length
        ? await tx
            .selectFrom("chat_file")
            .select(["id", "message_id", "kind", "name", "mime", "size", "state", "received"])
            .where(
              "message_id",
              "in",
              msgs.map((m) => m.id),
            )
            .where("trashed_at", "is", null)
            .orderBy("sort")
            .execute()
        : [];
      const filesOf = new Map<string, ChatFile[]>();
      for (const x of fileRows)
        filesOf.set(x.message_id, [
          ...(filesOf.get(x.message_id) ?? []),
          {
            id: x.id,
            kind: x.kind,
            name: x.name,
            mime: x.mime,
            size: num(x.size),
            state: x.state,
            received: num(x.received),
          },
        ]);
      const records = await recordsFor(tx, caller, manage, id, msgs, everyone);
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
          files: m.deleted_at ? [] : (filesOf.get(m.id) ?? []),
          record: records.get(m.id) ?? null,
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
  const FileIn = z
    .object({
      name: z.string().trim().min(1).max(200),
      mime: z.string().trim().min(1).max(120),
      size: z.number().int().positive(),
    })
    .strict();
  const PostBody = z.union([
    z
      .object({
        body: z.string().transform(clean).pipe(z.string().max(CHAT_LIMITS.body)).optional(),
        files: z.array(FileIn).max(CHAT_LIMITS.files).optional(),
      })
      .strict()
      .refine((b) => !!b.body || !!b.files?.length),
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
    const files = ("files" in b ? (b.files ?? []) : []).map((x) => ({
      ...x,
      mime: x.mime.split(";")[0]!.trim().toLowerCase(),
      kind: chatKindOf(x.mime),
    }));
    for (const x of files)
      if (!x.kind || x.size > CHAT_FILES[x.kind].maxBytes)
        return reply.code(400).send({ ok: false, reason: "file_not_allowed", file: x.name });
    if (files.length && !drive) return reply.code(409).send({ ok: false, reason: "no_storage" });
    // the Drive sessions first (no transaction is held over the network), for members only
    const ups: ((typeof files)[number] & { id: string; session: string })[] = [];
    if (files.length) {
      const may = await caller.tenant(async (tx) => {
        const f = await threadFor(tx, caller, id);
        return !!f && canPostIn(f.t, f.seat);
      });
      if (!may) return reply.code(404).send(notFound);
      try {
        const folder = await drive!.ensureFolder(["ogc-chat", caller.ctx.orgId, id]);
        for (const x of files) {
          const fid = randomUUID();
          const ext = /(\.[A-Za-z0-9]{1,8})$/.exec(x.name)?.[1]?.toLowerCase() ?? "";
          ups.push({
            ...x,
            id: fid,
            session: await drive!.startUpload(folder, `${fid}${ext}`, x.mime, x.size),
          });
        }
      } catch (e) {
        req.log.warn({ drive: driveWhy(e) }, "chat: Drive upload session failed");
        return reply.code(502).send({ ok: false, reason: "storage_unreachable" });
      }
    }
    await write(
      caller,
      `POST /v1/chat/threads/${id}/messages`,
      b,
      { thread: id, do: "post", files: ups.length },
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
              : ((b as { body?: string }).body ?? ""),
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
        let sort = 0;
        for (const u of ups)
          await tx
            .insertInto("chat_file")
            .values({
              org_id: caller.ctx.orgId,
              id: u.id,
              thread_id: id,
              message_id: mid,
              author_pid: caller.ctx.principalId,
              kind: u.kind!,
              name: u.name,
              mime: u.mime,
              size: u.size,
              session: u.session,
              drive_id: null,
              sort: sort++,
              created_at: now,
              trashed_at: null,
            })
            .execute();
        // everyone posted to may get the daily e-mail (chatDigest.ts)
        await sql`
          insert into chat_digest (org_id, principal_id)
          select org_id, principal_id from chat_member where thread_id = ${id} and left_at is null
          on conflict do nothing`.execute(tx);
        return ok({
          id: mid,
          seq,
          uploads: ups.map((u) => ({ id: u.id, name: u.name, size: u.size })),
          chunk: CHAT_CHUNK,
        });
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
    const trash: string[] = [];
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
        // CH-2: the record follows (an agreed decision's message stays)
        const stop = await recordOnDelete(tx, id, f.m.kind, now);
        if (stop) return no(stop);
        await tx
          .updateTable("chat_message")
          .set({ deleted_at: now, deleted_by: caller.ctx.principalId })
          .where("id", "=", id)
          .execute();
        const gone = await tx
          .updateTable("chat_file")
          .set({ trashed_at: now, session: null })
          .where("message_id", "=", id)
          .where("trashed_at", "is", null)
          .returning("drive_id")
          .execute();
        trash.push(...gone.map((g) => g.drive_id).filter((d): d is string => !!d));
        return ok();
      },
    );
    // Drive's trash, after the change is saved (a failure leaves the file, never the message)
    for (const d of trash)
      await drive?.trash(d).catch((e: unknown) => {
        req.log.warn({ drive: driveWhy(e) }, "chat: Drive trash failed");
      });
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
  // ── CH-1b: files — chunks from the author, links for members, the bytes by a signed link ──
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  app.secured(
    "PUT",
    "/v1/portfolio/files/chat/:id/chunk",
    async (caller, req, reply) => {
      if (!gate(caller)) return reply.code(404).send(notFound);
      const fid = String((req.params as { id: string }).id);
      const offset = Number((req.query as { offset?: string }).offset);
      const bytes = req.body;
      if (
        !drive ||
        !UUID_RE.test(fid) ||
        !Number.isInteger(offset) ||
        offset < 0 ||
        !Buffer.isBuffer(bytes) ||
        !bytes.length
      )
        return bad(reply);
      const f = await caller.tenant((tx) =>
        tx
          .selectFrom("chat_file")
          .select(["size", "received", "state", "session", "author_pid", "trashed_at"])
          .where("id", "=", fid)
          .executeTakeFirst(),
      );
      if (!f || f.author_pid !== caller.ctx.principalId || f.trashed_at)
        return reply.code(404).send(notFound);
      const size = num(f.size);
      const received = num(f.received);
      if (f.state === "ready") return { ok: true, received: size, done: true };
      if (offset !== received)
        return reply.code(409).send({ ok: false, reason: "offset", received });
      const last = offset + bytes.length >= size;
      if (offset + bytes.length > size || (!last && bytes.length % (256 * 1024) !== 0))
        return reply.code(400).send({ ok: false, reason: "chunk_size" });
      let r: { received: number; fileId: string | null };
      try {
        r = await drive.putChunk(f.session!, bytes, offset, size);
      } catch (e) {
        req.log.warn({ drive: driveWhy(e) }, "chat: Drive chunk failed");
        return reply.code(502).send({ ok: false, reason: "storage_unreachable" });
      }
      let ready = false;
      if (r.fileId) {
        const st = await drive.stat(r.fileId).catch((e: unknown) => {
          req.log.warn({ drive: driveWhy(e) }, "chat: Drive stat failed");
          return null;
        });
        if (!st || st.size !== size)
          return reply.code(502).send({ ok: false, reason: "storage_mismatch" });
        ready = true;
      }
      await caller.write<unknown>(
        "PUT /v1/portfolio/files/chat/:id/chunk",
        { fid, offset, n: bytes.length },
        async (tx) => {
          await tx
            .updateTable("chat_file")
            .set(
              ready
                ? { state: "ready", received: size, drive_id: r.fileId, session: null }
                : { received: r.received },
            )
            .where("id", "=", fid)
            .execute();
          return {
            status: 200,
            body: { ok: true, received: ready ? size : r.received, done: ready },
            audit: {
              action: "chat:upload",
              resource: { fileId: fid },
              outcome: "allowed" as const,
              after: { received: ready ? size : r.received, done: ready },
            },
          };
        },
      );
      if (ready) bump(caller.ctx.orgId);
    },
    { bodyLimit: CHAT_CHUNK + 1024 },
  );

  // a short link to one file, for the thread's members
  app.secured("POST", "/v1/chat/files/:id/link", async (caller, req, reply) => {
    if (!gate(caller)) return reply.code(404).send(notFound);
    const fid = String((req.params as { id: string }).id);
    if (!drive || !UUID_RE.test(fid)) return reply.code(404).send(notFound);
    const ok = await caller.tenant(async (tx) => {
      const f = await tx
        .selectFrom("chat_file as f")
        .innerJoin("chat_message as m", "m.id", "f.message_id")
        .select(["f.state", "f.thread_id", "f.trashed_at", "m.deleted_at"])
        .where("f.id", "=", fid)
        .executeTakeFirst();
      if (!f || f.state !== "ready" || f.trashed_at || f.deleted_at) return false;
      return !!(await seatOf(tx, f.thread_id, caller.ctx.principalId));
    });
    if (!ok) return reply.code(404).send(notFound);
    return { ok: true, url: chatFileLink(caller.ctx.orgId, fid, caller.now()) };
  });

  const serve = async (
    token: string,
    thumb: boolean,
    req: {
      id: string;
      headers: Record<string, unknown>;
      log: { warn: (o: object, m: string) => void };
    },
    reply: import("fastify").FastifyReply,
  ) => {
    reply.header("cache-control", "private, max-age=600");
    const l = readLink(token, now());
    if (!l || !drive) return reply.code(404).send({ error: "not_found" });
    const f = await withTenant(
      db,
      { orgId: l.orgId, principalId: "chat-link", requestId: req.id },
      (tx) =>
        tx
          .selectFrom("chat_file")
          .select(["drive_id", "mime", "name"])
          .where("id", "=", l.fileId)
          .where("state", "=", "ready")
          .where("trashed_at", "is", null)
          .executeTakeFirst(),
    );
    if (!f?.drive_id) return reply.code(404).send({ error: "not_found" });
    if (thumb) {
      const t = await drive.thumbnail(f.drive_id, 800).catch(() => null);
      if (!t) return reply.code(404).send({ error: "no_preview" });
      return reply.type(t.type).send(Buffer.from(t.bytes));
    }
    const range =
      typeof req.headers.range === "string" && /^bytes=\d*-\d*$/.test(req.headers.range)
        ? req.headers.range
        : undefined;
    const r = await drive.download(f.drive_id, range).catch((e: unknown) => {
      req.log.warn({ drive: driveWhy(e) }, "chat: Drive download failed");
      return null;
    });
    if (!r || !(r.status === 200 || r.status === 206) || !r.body)
      return reply.code(502).send({ error: "storage_unreachable" });
    reply.code(r.status).type(f.mime);
    for (const h of ["content-length", "content-range", "accept-ranges"]) {
      const v = r.headers.get(h);
      if (v) reply.header(h, v);
    }
    const inline = /^(image|video|audio)\//.test(f.mime) || f.mime === "application/pdf";
    reply.header(
      "content-disposition",
      `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    );
    reply.header("x-content-type-options", "nosniff");
    return reply.send(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream));
  };
  type P = { org: string; file: string; exp: string; sig: string };
  const tokenOf = (p: P) => `${p.org}/${p.file}/${p.exp}/${p.sig}`;
  app.get(
    "/v1/public/portfolio/chat/:org/:file/:exp/:sig",
    { config: { public: true } },
    async (req, reply) => serve(tokenOf(req.params as P), false, req, reply),
  );
  app.get(
    "/v1/public/portfolio/chatthumb/:org/:file/:exp/:sig",
    { config: { public: true } },
    async (req, reply) => serve(tokenOf(req.params as P), true, req, reply),
  );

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
