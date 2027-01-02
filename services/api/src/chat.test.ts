// CH-1 (owner 02/01/2027): staff chat — one-to-one, groups, channels by audience, announcements
// with "I have read this", unread counts, the long poll, search; learners have no chat; members
// only read a conversation; audits keep no words.
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CHAT_CHUNK,
  type ChatActionCard,
  type ChatConfirmList,
  type ChatDecisionCard,
  type ChatDecisionList,
  type ChatMeetingCard,
  type ChatMeetingList,
  type ChatMyActions,
  type ChatPollCard,
  type ChatList,
  type ChatPosted,
  type ChatSearchHit,
  type ChatThreadView,
} from "@ogc/contracts";
import { runChatDigest } from "./chatDigest.js";
import { connect } from "./db.js";
import type { DriveClient } from "./gdrive.js";
import { buildIiosMock, type IiosMockState } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { ADMIN_URL, freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "chat-test-secret-0123456789abcdef";
vi.setConfig({ testTimeout: 30_000 });
const NOW = Date.parse("2027-01-05T02:00:00Z");
const PLATFORM = "00000000-0000-4000-8000-0000000000ff";
const OLIVIA = "iios-principal-admin-1";
const SAM = "iios-principal-staff-1";
const TARA = "iios-principal-teacher-1";
const BEN = "iios-principal-teacher-2";
const LINH = "iios-principal-learner-1";
const MAI = "iios-principal-guardian-1";
let seq = 0;
const key = () => `chat-${Date.now()}-${++seq}-abc`;

/** CH-1b: an in-memory Shared Drive */
const driveFiles = new Map<string, { bytes: Buffer; trashed: boolean }>();
const driveSessions = new Map<string, Buffer[]>();
const folders: string[][] = [];
const fakeDrive: DriveClient = {
  async ensureFolder(parts) {
    folders.push(parts);
    return "folder";
  },
  async startUpload() {
    const id = `session-${randomUUID()}`;
    driveSessions.set(id, []);
    return id;
  },
  async putChunk(session, bytes, start, total) {
    const got = driveSessions.get(session)!;
    const have = got.reduce((n, b) => n + b.length, 0);
    if (start !== have) throw new Error("gap");
    got.push(Buffer.from(bytes));
    if (have + bytes.length < total) return { received: have + bytes.length, fileId: null };
    const fileId = `drv${randomUUID().replace(/-/g, "")}`;
    driveFiles.set(fileId, { bytes: Buffer.concat(got), trashed: false });
    return { received: total, fileId };
  },
  async stat(id) {
    const f = driveFiles.get(id);
    return f ? { id, size: f.bytes.length, mimeType: "x", driveId: "d", trashed: f.trashed } : null;
  },
  async download(id) {
    const f = driveFiles.get(id)!;
    return new Response(f.bytes, { status: 200 });
  },
  async thumbnail() {
    return null;
  },
  async trash(id) {
    driveFiles.get(id)!.trashed = true;
  },
};

describe.skipIf(!hasPg)("staff chat — API (CH-1)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let state: IiosMockState;
  let iiosUrl = "";
  let api: ReturnType<typeof buildApi>;
  let su: pg.Client;
  let now = NOW;

  beforeAll(async () => {
    ({ app: iios, state } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
    }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    iiosUrl = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    t = await freshDb();
    await seedDev(t.ownerUrl, NOW);
    state.attachments.clear();
    const u = new URL(ADMIN_URL);
    u.pathname = `/${t.name}`;
    su = new pg.Client({ connectionString: u.toString() });
    await su.connect();
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }),
      now: () => now,
      platform: { orgId: PLATFORM, orgName: "OGC Platform" },
      drive: fakeDrive,
    });
    await api.ready();
  });
  afterAll(async () => {
    await su?.end();
    await api?.close();
    await iios?.close();
    await t?.drop();
  });

  const as = async (principalId: string, orgId = NOVA) => {
    const r = await fetch(`${iiosUrl}/v1/dev/grants`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ principalId, orgId }),
    });
    const g = ((await r.json()) as { grant: string }).grant;
    return (method: "GET" | "POST" | "PUT", url: string, body?: unknown) =>
      api.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${g}`,
          "x-ogc-org": orgId,
          ...(method !== "GET" ? { "idempotency-key": key() } : {}),
          ...(Buffer.isBuffer(body) ? { "content-type": "application/octet-stream" } : {}),
        },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
  };
  const json = <T>(r: { json: () => unknown }) => r.json() as T;
  const reason = (r: { json: () => unknown }) => (r.json() as { reason?: string }).reason;

  it("one-to-one, groups, channels, announcements, read confirmation, search, the pulse", async () => {
    const olivia = await as(OLIVIA);
    const tara = await as(TARA);
    const ben = await as(BEN);
    const sam = await as(SAM);
    // learners and parents have no chat
    expect((await (await as(LINH))("GET", "/v1/chat")).statusCode).toBe(404);
    expect((await (await as(MAI))("GET", "/v1/chat")).statusCode).toBe(404);

    // a teacher may not open channels; the administrator opens the default ones
    let list = json<ChatList>(await tara("GET", "/v1/chat"));
    expect(list).toMatchObject({
      me: { pid: TARA, name: "Tara" },
      threads: [],
      canMakeChannel: false,
    });
    expect(
      reason(
        await tara("POST", "/v1/chat/threads", {
          kind: "channel",
          title: "X",
          audience: { all: true, programmes: [], roles: [] },
          postPolicy: "all",
        }),
      ),
    ).toBe("not_allowed");
    expect(json<{ created: number }>(await olivia("POST", "/v1/chat/defaults", {})).created).toBe(
      1,
    );
    expect(json<{ created: number }>(await olivia("POST", "/v1/chat/defaults", {})).created).toBe(
      0,
    );
    list = json<ChatList>(await tara("GET", "/v1/chat"));
    const school = list.threads.find((x) => x.title === "Toàn trường")!;
    // Olivia, Sam, Tara, Ben (and the seed's other teachers)
    expect(school).toMatchObject({ kind: "channel", canPost: false, canManage: false });
    expect(school.readers).toBeGreaterThanOrEqual(4);

    // one-to-one: one per pair
    const d1 = json<{ id: string }>(
      await tara("POST", "/v1/chat/threads", { kind: "direct", with: BEN }),
    ).id;
    expect(
      json<{ id: string }>(await ben("POST", "/v1/chat/threads", { kind: "direct", with: TARA }))
        .id,
    ).toBe(d1);
    expect(reason(await tara("POST", "/v1/chat/threads", { kind: "direct", with: LINH }))).toBe(
      "unknown_person",
    );
    const m1 = json<{ id: string; seq: number }>(
      await tara("POST", `/v1/chat/threads/${d1}/messages`, {
        body: "  Chào Ben, see https://example.test/plan  ",
      }),
    );
    expect(m1.seq).toBe(1);
    list = json<ChatList>(await ben("GET", "/v1/chat"));
    expect(list.threads.find((x) => x.id === d1)).toMatchObject({ title: "Tara", unread: 1 });
    expect(list.unread).toBe(1);
    let v = json<ChatThreadView>(await ben("GET", `/v1/chat/threads/${d1}`));
    expect(v.messages.map((m) => [m.authorName, m.body, m.mine])).toEqual([
      ["Tara", "Chào Ben, see https://example.test/plan", false],
    ]);
    await ben("POST", `/v1/chat/threads/${d1}/read`, { seq: 1 });
    expect(json<ChatList>(await ben("GET", "/v1/chat")).unread).toBe(0);
    // the administrator does not read others' chats
    expect((await olivia("GET", `/v1/chat/threads/${d1}`)).statusCode).toBe(404);
    // edit (author, 24 h), delete
    expect(
      reason(await ben("POST", `/v1/chat/messages/${m1.id}`, { action: "edit", body: "x" })),
    ).toBe("not_allowed");
    await tara("POST", `/v1/chat/messages/${m1.id}`, { action: "edit", body: "Chào Ben!" });
    v = json<ChatThreadView>(await ben("GET", `/v1/chat/threads/${d1}`));
    expect(v.messages[0]).toMatchObject({ body: "Chào Ben!", editedAt: expect.any(String) });
    now += 25 * 3_600_000;
    expect(
      reason(await tara("POST", `/v1/chat/messages/${m1.id}`, { action: "edit", body: "late" })),
    ).toBe("too_late");
    await tara("POST", `/v1/chat/messages/${m1.id}`, { action: "delete" });
    v = json<ChatThreadView>(await ben("GET", `/v1/chat/threads/${d1}`));
    expect(v.messages[0]).toMatchObject({ deleted: true, body: "" });

    // a group: the owner manages it
    const g = json<{ id: string }>(
      await tara("POST", "/v1/chat/threads", {
        kind: "group",
        title: "Tổ tiếng Anh",
        members: [BEN, SAM],
      }),
    ).id;
    expect(reason(await ben("POST", `/v1/chat/threads/${g}`, { title: "Đổi tên" }))).toBe(
      "not_allowed",
    );
    await tara("POST", `/v1/chat/threads/${g}`, { title: "Tổ Anh văn" });
    await ben("POST", `/v1/chat/threads/${g}/messages`, { body: "Họp tổ thứ Năm về rubric viết" });
    expect(reason(await tara("POST", `/v1/chat/threads/${g}/leave`, {}))).toBe("owner_stays");
    await sam("POST", `/v1/chat/threads/${g}/leave`, {});
    expect((await sam("GET", `/v1/chat/threads/${g}`)).statusCode).toBe(404);
    v = json<ChatThreadView>(await tara("GET", `/v1/chat/threads/${g}`));
    expect(v.thread.title).toBe("Tổ Anh văn");
    expect(v.thread.members.map((m) => m.name).sort()).toEqual(["Ben", "Tara"]);

    // a channel with posters: an announcement asking to confirm
    expect(
      reason(await tara("POST", `/v1/chat/threads/${school.id}/messages`, { body: "hi" })),
    ).toBe("not_allowed");
    expect(
      (
        await olivia("POST", `/v1/chat/threads/${school.id}/messages`, {
          announcement: {
            blocks: [{ type: "button", label: "Open", url: "javascript:alert(1)" }],
            confirm: false,
          },
        })
      ).statusCode,
    ).toBe(400);
    const ann = json<{ id: string }>(
      await olivia("POST", `/v1/chat/threads/${school.id}/messages`, {
        announcement: {
          blocks: [
            { type: "heading", text: "Lịch họp tổ chuyên môn" },
            { type: "text", text: "Các tổ họp vào thứ Năm." },
            {
              type: "callout",
              tone: "date",
              title: "Thứ Năm 07/01",
              text: "15:30, phòng hội đồng",
            },
            { type: "button", label: "Xem lịch", url: "https://example.test/lich" },
            { type: "divider" },
          ],
          confirm: true,
        },
      }),
    ).id;
    v = json<ChatThreadView>(await tara("GET", `/v1/chat/threads/${school.id}`));
    expect(v.messages.at(-1)).toMatchObject({
      kind: "announcement",
      confirm: true,
      confirmed: false,
      confirmedCount: null,
    });
    expect(v.messages.at(-1)!.blocks).toHaveLength(5);
    expect(v.messages.at(-1)!.body).toContain("15:30, phòng hội đồng");
    await tara("POST", `/v1/chat/messages/${ann}/confirm`, {});
    await tara("POST", `/v1/chat/messages/${ann}/confirm`, {});
    expect((await tara("GET", `/v1/chat/messages/${ann}/confirms`)).statusCode).toBe(404);
    const c = json<ChatConfirmList>(await olivia("GET", `/v1/chat/messages/${ann}/confirms`));
    expect(c.confirmed.map((x) => x.name)).toEqual(["Tara"]);
    expect(c.pending.map((x) => x.name)).toEqual(
      expect.arrayContaining(["Ben", "Sam (Org Staff)"]),
    );
    expect(c.pending.map((x) => x.name)).not.toContain("Olivia (Org Admin)");
    v = json<ChatThreadView>(await olivia("GET", `/v1/chat/threads/${school.id}`));
    expect(v.messages.at(-1)!.confirmedCount).toBe(1);

    // search: only the caller's conversations
    const hits = json<ChatSearchHit[]>(await ben("GET", "/v1/chat/search?q=rubric"));
    expect(hits.map((h) => h.threadTitle)).toEqual(["Tổ Anh văn"]);
    expect(json<ChatSearchHit[]>(await sam("GET", "/v1/chat/search?q=rubric"))).toEqual([]);

    // the long poll wakes on a change
    const p0 = json<{ pulse: number }>(await ben("GET", "/v1/chat/pulse?after=x")).pulse;
    const waiting = ben("GET", `/v1/chat/pulse?after=${p0}`);
    await new Promise((r) => setTimeout(r, 50));
    await tara("POST", `/v1/chat/threads/${g}/messages`, { body: "ok" });
    expect(json<{ pulse: number }>(await waiting).pulse).toBeGreaterThan(p0);

    // a channel by chosen people, everyone posts; the audience of a role
    await su.query(
      `insert into staff_access (org_id, principal_id, roles, centers, updated_by, updated_at) values ($1, $2, '{admissions_manager}', '{}', 'test', now())`,
      [NOVA, SAM],
    );
    const adm = json<{ id: string }>(
      await olivia("POST", "/v1/chat/threads", {
        kind: "channel",
        title: "Tuyển sinh",
        audience: { all: false, programmes: [], roles: ["admissions_manager"] },
        members: [TARA],
        posters: [],
        postPolicy: "all",
      }),
    ).id;
    v = json<ChatThreadView>(await sam("GET", `/v1/chat/threads/${adm}`));
    expect(v.thread).toMatchObject({ canPost: true, readers: 2 });
    expect((await ben("GET", `/v1/chat/threads/${adm}`)).statusCode).toBe(404);

    // audits keep ids, never the words
    const words = await su.query(
      "select count(*)::int as n from audit_event where resource::text like '%rubric%' or resource::text like '%Chào%'",
    );
    expect(words.rows[0].n).toBe(0);
  });

  it("CH-1b: files on Drive for members only, the menu's count, the daily e-mail", async () => {
    const tara = await as(TARA);
    const ben = await as(BEN);
    const sam = await as(SAM);
    const d = json<{ id: string }>(
      await tara("POST", "/v1/chat/threads", { kind: "direct", with: BEN }),
    ).id;
    expect(json<ChatList>(await tara("GET", "/v1/chat"))).toMatchObject({
      files: true,
      digest: true,
    });
    // a type that is not allowed, too many files
    expect(
      reason(
        await tara("POST", `/v1/chat/threads/${d}/messages`, {
          files: [{ name: "x.exe", mime: "application/x-msdownload", size: 10 }],
        }),
      ),
    ).toBe("file_not_allowed");
    // files only: an empty body; the browser sends chunks
    const size = CHAT_CHUNK + 1000;
    const bytes = randomBytes(size);
    const p = json<ChatPosted>(
      await tara("POST", `/v1/chat/threads/${d}/messages`, {
        files: [{ name: "Kế hoạch.pdf", mime: "application/pdf", size }],
      }),
    );
    expect(p.uploads).toHaveLength(1);
    expect(folders.at(-1)).toEqual(["ogc-chat", NOVA, d]);
    const fid = p.uploads[0]!.id;
    let v = json<ChatThreadView>(await ben("GET", `/v1/chat/threads/${d}`));
    const msg = v.messages.find((m) => m.id === p.id)!;
    expect(msg).toMatchObject({ body: "", files: [{ id: fid, state: "uploading", kind: "file" }] });
    expect(v.thread.last?.preview).toBe("📎");
    // only the author sends chunks; in order
    expect(
      (
        await ben(
          "PUT",
          `/v1/portfolio/files/chat/${fid}/chunk?offset=0`,
          bytes.subarray(0, CHAT_CHUNK),
        )
      ).statusCode,
    ).toBe(404);
    expect(
      reason(
        await tara("PUT", `/v1/portfolio/files/chat/${fid}/chunk?offset=5`, bytes.subarray(0, 10)),
      ),
    ).toBe("offset");
    expect(
      json<{ done: boolean }>(
        await tara(
          "PUT",
          `/v1/portfolio/files/chat/${fid}/chunk?offset=0`,
          bytes.subarray(0, CHAT_CHUNK),
        ),
      ).done,
    ).toBe(false);
    expect(
      json<{ done: boolean }>(
        await tara(
          "PUT",
          `/v1/portfolio/files/chat/${fid}/chunk?offset=${CHAT_CHUNK}`,
          bytes.subarray(CHAT_CHUNK),
        ),
      ).done,
    ).toBe(true);
    // members read by a signed link; others get nothing
    expect((await sam("POST", `/v1/chat/files/${fid}/link`, {})).statusCode).toBe(404);
    const url = json<{ url: string }>(await ben("POST", `/v1/chat/files/${fid}/link`, {})).url;
    expect(url).toMatch(/^\/v1\/public\/portfolio\/chat\//);
    const got = await api.inject({ method: "GET", url });
    expect(got.statusCode).toBe(200);
    expect(got.rawPayload.equals(bytes)).toBe(true);
    expect(got.headers["content-disposition"]).toContain("inline");
    expect((await api.inject({ method: "GET", url: url.replace(/.$/, "x") })).statusCode).toBe(404);

    // the menu's count
    expect(json<{ unread: number }>(await ben("GET", "/v1/chat/unread")).unread).toBeGreaterThan(0);

    // the daily e-mail: after 16:00 Viet Nam time, once a day, no words, not for who turned it off
    await tara("POST", `/v1/chat/threads/${d}/messages`, { body: "bí mật rubric" });
    const sent: { to: string; text: string }[] = [];
    const owner = connect(t.ownerUrl, 1);
    const run = (at: number) =>
      runChatDigest({
        db: owner,
        mailer: {
          send: async (to, _subject, text) => {
            sent.push({ to, text });
            return true;
          },
        },
        addresses: async (_org, pids) => new Map(pids.map((x) => [x, `${x}@example.test`])),
        appUrl: "https://app.example.test",
        now: () => at,
        log: () => {},
      });
    try {
      // 17:00 in Viet Nam (10:00 UTC), the first one at least an hour after the messages
      const at17 = (ms: number) => {
        const d = Date.parse(
          `${new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10)}T10:00:00Z`,
        );
        return d >= ms + 3_600_000 ? d : d + 86_400_000;
      };
      const evening = at17(now);
      expect((await run(evening - 5 * 3_600_000)).sent).toBe(0); // 12:00: not yet
      await run(evening);
      const toBen = sent.filter((m) => m.to.startsWith(BEN));
      expect(toBen).toHaveLength(1);
      expect(toBen[0]!.text).toContain("Tara");
      expect(toBen[0]!.text).toContain("https://app.example.test/chat");
      expect(sent.some((m) => m.text.includes("bí mật"))).toBe(false);
      expect(sent.some((m) => m.to.startsWith(TARA) && m.text.includes("Chat · Ben"))).toBe(false);
      // once a day
      expect((await run(evening + 3600_000)).sent).toBe(0);
      // the next day: only what is new; Ben turned it off
      await ben("POST", "/v1/chat/digest", { on: false });
      expect(json<ChatList>(await ben("GET", "/v1/chat")).digest).toBe(false);
      now = evening + 3_600_000;
      await tara("POST", `/v1/chat/threads/${d}/messages`, { body: "ngày mai" });
      sent.length = 0;
      await run(evening + 86_400_000);
      expect(sent.filter((m) => m.to.startsWith(BEN))).toHaveLength(0);
    } finally {
      await owner.destroy();
    }

    // deleting the message puts its file in Drive's trash; the link stops
    const before = [...driveFiles.values()].filter((f) => f.trashed).length;
    expect(
      json<{ ok: boolean }>(await tara("POST", `/v1/chat/messages/${p.id}`, { action: "delete" }))
        .ok,
    ).toBe(true);
    expect([...driveFiles.values()].filter((f) => f.trashed).length).toBe(before + 1);
    expect((await api.inject({ method: "GET", url })).statusCode).toBe(404);
    v = json<ChatThreadView>(await ben("GET", `/v1/chat/threads/${d}`));
    expect(v.messages.find((m) => m.id === p.id)!.files).toEqual([]);
  });

  it("CH-2: /action, /decision, /meeting, /poll — cards, lists, rights, the daily e-mail", async () => {
    const tara = await as(TARA);
    const ben = await as(BEN);
    const sam = await as(SAM);
    const olivia = await as(OLIVIA);
    const g = json<{ id: string }>(
      await tara("POST", "/v1/chat/threads", {
        kind: "group",
        title: "Tổ Khoa học",
        members: [BEN, SAM],
      }),
    ).id;
    const card = async <T>(who: typeof tara, messageId: string) =>
      json<ChatThreadView>(await who("GET", `/v1/chat/threads/${g}`)).messages.find(
        (m) => m.id === messageId,
      )!.record as T;
    const today = new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
    const yesterday = new Date(now - 17 * 3_600_000).toISOString().slice(0, 10);

    // /action: only to a member; the creator and the assignee change it
    expect(
      reason(await tara("POST", `/v1/chat/threads/${g}/actions`, { title: "X", assignee: OLIVIA })),
    ).toBe("not_a_member");
    const a = json<{ id: string; messageId: string }>(
      await tara("POST", `/v1/chat/threads/${g}/actions`, {
        title: "Nộp rubric MYP",
        assignee: BEN,
        dueOn: yesterday,
        priority: "high",
      }),
    );
    let ac = await card<ChatActionCard>(ben, a.messageId);
    expect(ac).toMatchObject({
      kind: "action",
      assignee: { pid: BEN, name: "Ben" },
      status: "not_started",
      overdue: true,
      canEdit: true,
    });
    expect((await card<ChatActionCard>(sam, a.messageId)).canEdit).toBe(false);
    expect(reason(await sam("POST", `/v1/chat/actions/${a.id}`, { status: "done" }))).toBe(
      "not_allowed",
    );
    await ben("POST", `/v1/chat/actions/${a.id}`, { status: "blocked", blockedReason: "Chờ mẫu" });
    ac = await card<ChatActionCard>(tara, a.messageId);
    expect(ac).toMatchObject({ status: "blocked", blockedReason: "Chờ mẫu" });
    const mine = json<ChatMyActions>(await ben("GET", "/v1/chat/actions"));
    expect(mine.items.map((x) => [x.title, x.threadTitle])).toEqual([
      ["Nộp rubric MYP", "Tổ Khoa học"],
    ]);
    expect(json<ChatMyActions>(await olivia("GET", "/v1/chat/actions")).items).toEqual([]);

    // /decision: the owner agrees; actions carry it out
    const d = json<{ id: string; messageId: string }>(
      await tara("POST", `/v1/chat/threads/${g}/decisions`, {
        title: "Dùng rubric chung cho khối 8",
        decision: "Từ học kỳ 2",
        owner: SAM,
      }),
    );
    expect(reason(await tara("POST", `/v1/chat/decisions/${d.id}`, { action: "agree" }))).toBe(
      "not_allowed",
    );
    expect((await card<ChatDecisionCard>(sam, d.messageId)).canAgree).toBe(true);
    await sam("POST", `/v1/chat/decisions/${d.id}`, { action: "agree" });
    const a2 = json<{ id: string; messageId: string }>(
      await sam("POST", `/v1/chat/threads/${g}/actions`, {
        title: "Gửi rubric cho khối 8",
        assignee: TARA,
        decisionId: d.id,
      }),
    );
    await tara("POST", `/v1/chat/actions/${a2.id}`, { status: "done" });
    expect(await card<ChatDecisionCard>(ben, d.messageId)).toMatchObject({
      status: "agreed",
      actions: { total: 1, done: 1 },
    });
    expect(json<ChatDecisionList>(await ben("GET", "/v1/chat/decisions")).items[0]).toMatchObject({
      title: "Dùng rubric chung cho khối 8",
      status: "agreed",
      threadTitle: "Tổ Khoa học",
    });
    expect(json<ChatDecisionList>(await olivia("GET", "/v1/chat/decisions")).items).toEqual([]);
    // an agreed decision's message stays
    expect(
      reason(await sam("POST", `/v1/chat/messages/${d.messageId}`, { action: "delete" })),
    ).toBe("not_allowed");
    expect(
      reason(await tara("POST", `/v1/chat/messages/${d.messageId}`, { action: "delete" })),
    ).toBe("agreed");

    // /meeting: tomorrow 15:30 in Viet Nam; answers; minutes by who comes; actions from it
    const tomorrow = new Date(now + 31 * 3_600_000).toISOString().slice(0, 10);
    const m = json<{ id: string; messageId: string }>(
      await tara("POST", `/v1/chat/threads/${g}/meetings`, {
        title: "Họp tổ tuần 2",
        startsAt: `${tomorrow}T15:30:00+07:00`,
        endsAt: `${tomorrow}T16:30:00+07:00`,
        location: "Phòng 201",
        joinUrl: "https://meet.example.test/abc",
      }),
    );
    await ben("POST", `/v1/chat/meetings/${m.id}`, { action: "rsvp", answer: "maybe" });
    await sam("POST", `/v1/chat/meetings/${m.id}`, { action: "rsvp", answer: "no" });
    let mc = await card<ChatMeetingCard>(ben, m.messageId);
    expect(mc).toMatchObject({
      mine: "maybe",
      counts: { yes: 1, no: 1, maybe: 1, invited: 3 },
      canEdit: false,
    });
    expect(
      reason(await ben("POST", `/v1/chat/meetings/${m.id}`, { action: "notes", notes: "x" })),
    ).toBe("not_allowed");
    await ben("POST", `/v1/chat/meetings/${m.id}`, { action: "rsvp", answer: "yes" });
    await ben("POST", `/v1/chat/meetings/${m.id}`, {
      action: "notes",
      notes: "1. Rubric\n2. Lịch kiểm tra",
    });
    await ben("POST", `/v1/chat/threads/${g}/actions`, {
      title: "Soạn lịch kiểm tra",
      assignee: BEN,
      dueOn: today,
      meetingId: m.id,
    });
    mc = await card<ChatMeetingCard>(tara, m.messageId);
    expect(mc).toMatchObject({ notes: "1. Rubric\n2. Lịch kiểm tra", notesBy: "Ben" });
    expect(mc.actions.map((x) => x.title)).toEqual(["Soạn lịch kiểm tra"]);
    // the schedule pages: not for who declined
    expect(json<ChatMeetingList>(await ben("GET", "/v1/chat/meetings")).items[0]).toMatchObject({
      title: "Họp tổ tuần 2",
      mine: "yes",
      threadId: g,
    });
    expect(json<ChatMeetingList>(await sam("GET", "/v1/chat/meetings")).items).toEqual([]);

    // /poll: anonymous, results after voting; one choice; the creator closes it
    const p = json<{ id: string; messageId: string }>(
      await tara("POST", `/v1/chat/threads/${g}/polls`, {
        question: "Chọn ngày dã ngoại",
        options: ["Thứ Sáu", "Thứ Bảy"],
        multi: false,
        anonymous: true,
        hideResults: true,
      }),
    );
    let pc = await card<ChatPollCard>(ben, p.messageId);
    expect(pc).toMatchObject({ showResults: false, voted: 0 });
    expect(pc.options[0]!.votes).toBeNull();
    expect(
      reason(await ben("POST", `/v1/chat/polls/${p.id}`, { action: "vote", choices: [0, 1] })),
    ).toBe("invalid");
    await ben("POST", `/v1/chat/polls/${p.id}`, { action: "vote", choices: [1] });
    await sam("POST", `/v1/chat/polls/${p.id}`, { action: "vote", choices: [1] });
    pc = await card<ChatPollCard>(ben, p.messageId);
    expect(pc).toMatchObject({ showResults: true, voted: 2, mine: [1] });
    expect(pc.options.map((o) => [o.votes, o.voters])).toEqual([
      [0, null],
      [2, null],
    ]);
    expect(reason(await ben("POST", `/v1/chat/polls/${p.id}`, { action: "close" }))).toBe(
      "not_allowed",
    );
    await tara("POST", `/v1/chat/polls/${p.id}`, { action: "close" });
    expect(
      reason(await ben("POST", `/v1/chat/polls/${p.id}`, { action: "vote", choices: [0] })),
    ).toBe("closed");
    const anonymous = await su.query(
      "select count(*)::int as n from audit_event where resource::text like '%choices%'",
    );
    expect(anonymous.rows[0].n).toBe(0);

    // deleting a proposed decision's message withdraws it; an action's cancels it
    const d2 = json<{ id: string; messageId: string }>(
      await ben("POST", `/v1/chat/threads/${g}/decisions`, { title: "Đổi giờ họp", owner: BEN }),
    );
    await ben("POST", `/v1/chat/messages/${d2.messageId}`, { action: "delete" });
    expect(
      (await su.query("select status from chat_decision where id = $1", [d2.id])).rows[0].status,
    ).toBe("withdrawn");

    // the daily e-mail: Ben's late action, today's one, tomorrow's meeting — never the words
    const sent: { to: string; text: string }[] = [];
    const owner = connect(t.ownerUrl, 1);
    try {
      await su.query("update chat_digest set sent_at = null, off = false");
      const at17 = Date.parse(`${today}T10:00:00Z`) > now ? Date.parse(`${today}T10:00:00Z`) : now;
      await runChatDigest({
        db: owner,
        mailer: {
          send: async (to, _s, text) => {
            sent.push({ to, text });
            return true;
          },
        },
        addresses: async (_o, pids) => new Map(pids.map((x) => [x, `${x}@example.test`])),
        appUrl: "https://app.example.test",
        now: () => at17,
        log: () => {},
      });
      const toBen = sent.find((x) => x.to.startsWith(BEN))!;
      expect(toBen.text).toContain("Việc quá hạn · Nộp rubric MYP");
      expect(toBen.text).toContain("Việc đến hạn · Soạn lịch kiểm tra");
      expect(toBen.text).toContain("Họp ngày mai · Họp tổ tuần 2");
      expect(sent.find((x) => x.to.startsWith(SAM))?.text ?? "").not.toContain("Họp ngày mai");
      expect(sent.some((x) => x.text.includes("Lịch kiểm tra\n"))).toBe(false);
    } finally {
      await owner.destroy();
    }
  });
});
