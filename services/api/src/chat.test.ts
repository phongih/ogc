// CH-1 (owner 02/01/2027): staff chat — one-to-one, groups, channels by audience, announcements
// with "I have read this", unread counts, the long poll, search; learners have no chat; members
// only read a conversation; audits keep no words.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ChatConfirmList, ChatList, ChatSearchHit, ChatThreadView } from "@ogc/contracts";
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
    return (method: "GET" | "POST", url: string, body?: unknown) =>
      api.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${g}`,
          "x-ogc-org": orgId,
          ...(method !== "GET" ? { "idempotency-key": key() } : {}),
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
});
