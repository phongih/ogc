// Z-1 (OGC-ADR-067): reminders by Zalo — contacts with consent, what gets queued, and the worker.
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { LettersView, MyNotifyView, NotifyAdminView } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { connect, withTenant, type Db } from "./db.js";
import { httpIiosClient } from "./iios.js";
import { normalizePhone, scanDue, vnTime } from "./notify.js";
import { inWindow, readOa, runOnce, writeOa } from "./notifyWorker.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "notify-test-secret-0123456789abcd";
const NOW = Date.parse("2026-12-21T05:00:00Z"); // 12:00 in Viet Nam
const DAY = 86_400_000;
const SAM = "iios-principal-staff-1";
const TARA = "iios-principal-teacher-1";
const LINH = "iios-principal-learner-1";
const MAI = "iios-principal-guardian-1";
const REF = "CS-IELTS-W1";

describe("notify helpers", () => {
  it("phones, times, the sending window", () => {
    expect(normalizePhone("0912 345 678")).toBe("84912345678");
    expect(normalizePhone("+84 912.345.678")).toBe("84912345678");
    expect(normalizePhone("0212345678")).toBeNull();
    expect(normalizePhone("091234567")).toBeNull();
    expect(vnTime(new Date("2026-12-23T11:00:00Z"))).toBe("18:00 Thứ 4, 23/12/2026");
    expect(inWindow(Date.parse("2026-12-21T05:00:00Z"))).toBe(true); // 12:00
    expect(inWindow(Date.parse("2026-12-21T15:30:00Z"))).toBe(false); // 22:30
    expect(inWindow(Date.parse("2026-12-20T23:00:00Z"))).toBe(true); // 06:00
  });
});

describe.skipIf(!hasPg)("api — Zalo reminders (Z-1)", () => {
  let t: TestDb;
  let owner: Db;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let iiosUrl = "";
  let api: ReturnType<typeof buildApi>;
  let now = NOW;
  let seq = 0;
  beforeAll(async () => {
    ({ app: iios } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
    }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    iiosUrl = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
  });
  beforeEach(async () => {
    await api?.close();
    await owner?.destroy();
    await t?.drop();
    t = await freshDb();
    await seedDev(t.ownerUrl, NOW);
    owner = connect(t.ownerUrl, 2);
    now = NOW;
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }),
      now: () => now,
    });
    await api.ready();
  });
  afterAll(async () => {
    await api?.close();
    await owner?.destroy();
    await iios?.close();
    await t?.drop();
  });
  const as = async (principalId: string) => {
    const r = await fetch(`${iiosUrl}/v1/dev/grants`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ principalId, orgId: NOVA }),
    });
    const g = ((await r.json()) as { grant: string }).grant;
    return (method: "GET" | "POST", url: string, body?: unknown) =>
      api.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${g}`,
          "x-ogc-org": NOVA,
          ...(method !== "GET" ? { "idempotency-key": `nt-${++seq}-key` } : {}),
        },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
  };
  const outbox = async () =>
    (
      await owner
        .selectFrom("notify_outbox")
        .select([
          "principal_id",
          "event",
          "data",
          "dedupe",
          "status",
          "attempts",
          "zalo_msg_id",
          "last_error",
        ])
        .orderBy("id")
        .execute()
    ).map((r) => ({
      ...r,
      data: r.data as Record<string, string>,
    }));

  it("tuition due within 3 days and unpaid: the payer and guardians, once", async () => {
    const mai = await as(MAI);
    await mai("POST", "/v1/me/notify", { phone: "0912345678", consent: true });
    const scope = { orgId: NOVA, principalId: "test", requestId: "t" };
    const inv = await withTenant(owner, scope, async (tx) => {
      const l = await tx
        .selectFrom("learner")
        .select("id")
        .where("principal_id", "=", LINH)
        .executeTakeFirstOrThrow();
      const i = await tx
        .selectFrom("invoice")
        .select(["id", "no"])
        .where("learner_id", "=", l.id)
        .where("voided_at", "is", null)
        .executeTakeFirstOrThrow();
      await tx.deleteFrom("payment").where("invoice_id", "=", i.id).execute();
      await tx
        .updateTable("invoice")
        .set({ due_date: "2026-12-23" })
        .where("id", "=", i.id)
        .execute();
      return i;
    });
    expect(await withTenant(owner, scope, (tx) => scanDue(tx, new Date(NOW)))).toBe(1);
    expect(await withTenant(owner, scope, (tx) => scanDue(tx, new Date(NOW + 3_600_000)))).toBe(0);
    const ob = await outbox();
    expect(ob.map((o) => [o.principal_id, o.event, o.data.invoice_no, o.data.due_date])).toEqual([
      [MAI, "tuition_due", inv.no, "23/12/2026"],
    ]);
    expect(ob[0]!.data.amount).toMatch(/^[0-9.]+đ$/);
  });

  it("contacts need consent; letters, due courses and tuition are queued once; the worker sends", async () => {
    const mai = await as(MAI);
    const linh = await as(LINH);
    const sam = await as(SAM);
    const tara = await as(TARA);

    // a guardian adds their own phone, with consent
    expect((await mai("POST", "/v1/me/notify", { phone: "0912 345 678" })).statusCode).toBe(422);
    expect((await mai("POST", "/v1/me/notify", { phone: "123", consent: true })).statusCode).toBe(
      422,
    );
    expect(
      (await mai("POST", "/v1/me/notify", { phone: "0912 345 678", consent: true })).json(),
    ).toEqual({ ok: true });
    const me = (await mai("GET", "/v1/me/notify")).json() as MyNotifyView;
    expect(me.contact).toMatchObject({
      phone: "84912345678",
      phoneMasked: "09•• ••• 678",
      role: "guardian",
      consentMethod: "self",
    });
    // changing events only needs no new consent
    expect(
      (
        await mai("POST", "/v1/me/notify", { events: ["letter", "course_due", "tuition_due"] })
      ).json(),
    ).toEqual({ ok: true });

    // a learner: only after staff confirmed 16+
    expect((await linh("GET", "/v1/me/notify")).json()).toMatchObject({
      contact: null,
      canSelfRegister: false,
    });
    expect(
      (await linh("POST", "/v1/me/notify", { phone: "0987654321", consent: true })).statusCode,
    ).toBe(403);
    expect(
      (
        await sam("POST", "/v1/notify/contacts", {
          principalId: LINH,
          phone: "0987654321",
          method: "paper",
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await sam("POST", "/v1/notify/contacts", {
          principalId: LINH,
          phone: "0987654321",
          method: "paper",
          age16: true,
        })
      ).json(),
    ).toEqual({ ok: true });
    expect((await tara("GET", "/v1/notify")).statusCode).toBe(403);
    const adm = (await sam("GET", "/v1/notify")).json() as NotifyAdminView;
    expect(adm.contacts.map((c) => [c.role, c.phoneMasked])).toEqual(
      expect.arrayContaining([
        ["guardian", "09•• ••• 678"],
        ["learner", "09•• ••• 321"],
      ]),
    );

    // a teacher's letter: Mai and Linh; a second letter the same day adds nothing
    const lv = (await tara("GET", "/v1/letters")).json() as LettersView;
    const linhId = lv.recipients.find((r) => r.name === "Linh N.")!.learnerId;
    await tara("POST", "/v1/letters", { learnerIds: [linhId], body: "Giỏi lắm!" });
    await tara("POST", "/v1/letters", { learnerIds: [linhId], body: "Cố lên!" });
    let ob = await outbox();
    expect(ob.map((o) => [o.principal_id, o.event])).toEqual([
      [MAI, "letter"],
      [LINH, "letter"],
    ]);
    expect(ob[0]!.data).toMatchObject({ learner_name: "Linh N.", sender: "Thầy cô" });
    expect(JSON.stringify(ob)).not.toContain("Giỏi lắm"); // no letter text leaves OGC

    // Mai turns it off; the next day's letter reaches Linh only
    expect((await mai("POST", "/v1/me/notify/off", {})).json()).toEqual({ ok: true });
    now = NOW + DAY;
    await tara("POST", "/v1/letters", { learnerIds: [linhId], body: "Hôm nay tốt!" });
    ob = await outbox();
    expect(ob.slice(2).map((o) => o.principal_id)).toEqual([LINH]);
    expect(
      (await mai("POST", "/v1/me/notify", { phone: "0912345678", consent: true })).json(),
    ).toEqual({ ok: true });

    // a course given with a due date in two days → course_due once
    expect(
      (
        await tara("POST", `/v1/courses/${REF}/assignments`, {
          learnerIds: [linhId],
          dueOn: "2026-12-24",
        })
      ).json(),
    ).toMatchObject({ ok: true });
    const dir = mkdtempSync(join(tmpdir(), "oa-"));
    const oaPath = join(dir, "zalo-oa.json");
    const calls: { url: string; body: string; headers: Record<string, string> }[] = [];
    let reply: () => Response = () =>
      new Response(
        JSON.stringify({ error: 0, message: "Success", data: { msg_id: `m${calls.length}` } }),
      );
    const fake = (async (u: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(u),
        body: String(init?.body ?? ""),
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      if (String(u).includes("oauth.zaloapp.com"))
        return new Response(
          JSON.stringify({ access_token: "AT2", refresh_token: "RT2", expires_in: "90000" }),
        );
      return reply();
    }) as typeof fetch;
    const deps = {
      db: owner,
      fetch: fake,
      oaPath,
      appId: "app",
      appSecret: "sec",
      now: () => now,
      log: () => {},
    };

    // not connected: queued reminders are skipped, nothing is sent
    let r = await runOnce(deps);
    expect(r.queued).toBe(2); // course_due for Mai and Linh
    expect(r.sent).toBe(0);
    ob = await outbox();
    expect(
      ob
        .filter((o) => o.event === "course_due")
        .map((o) => [o.principal_id, o.data.status, o.data.due_date]),
    ).toEqual([
      [MAI, "sắp đến hạn", "24/12/2026"],
      [LINH, "sắp đến hạn", "24/12/2026"],
    ]);
    expect(new Set(ob.map((o) => o.status))).toEqual(new Set(["skipped"]));
    expect(ob.find((o) => o.event === "course_due")!.last_error).toBe("OA not connected");

    // connected (token near expiry → refreshed and saved), templates set: sends by phone
    writeOa(oaPath, {
      templates: { letter: "T1", course_due: "T2" },
      tokens: { access_token: "AT1", refresh_token: "RT1", expires_at: now + 60_000 },
    });
    now += DAY; // 23/12, a new letter
    await tara("POST", "/v1/letters", { learnerIds: [linhId], body: "Tuyệt!" });
    r = await runOnce(deps);
    expect(r.sent).toBe(2);
    expect(readOa(oaPath).tokens).toMatchObject({ access_token: "AT2", refresh_token: "RT2" });
    const sends = calls.filter((c) => c.url.includes("business.openapi"));
    expect(sends.map((c) => JSON.parse(c.body).phone)).toEqual(["84912345678", "84987654321"]);
    expect(JSON.parse(sends[0]!.body)).toMatchObject({
      template_id: "T1",
      template_data: { learner_name: "Linh N.", sender: "Thầy cô" },
    });
    expect(sends[0]!.headers.access_token).toBe("AT2");
    expect(readFileSync(oaPath, "utf8")).toContain("RT2");

    // a failure is retried later, then given up
    now += DAY; // 24/12
    reply = () => new Response(JSON.stringify({ error: -108, message: "Phone number is invalid" }));
    await tara("POST", "/v1/letters", { learnerIds: [linhId], body: "Một thư nữa" });
    await runOnce(deps);
    ob = await outbox();
    const last = ob.slice(-2);
    expect(last.map((o) => [o.status, o.attempts, o.last_error])).toEqual([
      ["queued", 1, "-108: Phone number is invalid"],
      ["queued", 1, "-108: Phone number is invalid"],
    ]);
    for (const step of [10, 60, 360]) {
      now += step * 60_000 + 1;
      await runOnce(deps);
    }
    expect((await outbox()).slice(-2).map((o) => [o.status, o.attempts])).toEqual([
      ["failed", 4],
      ["failed", 4],
    ]);

    // outside 06:00–22:00 nothing is sent
    now = Date.parse("2026-12-25T16:00:00Z"); // 23:00
    reply = () => new Response(JSON.stringify({ error: 0, data: { msg_id: "x" } }));
    await tara("POST", "/v1/letters", { learnerIds: [linhId], body: "Đêm" });
    const before = calls.length;
    expect((await runOnce(deps)).sent).toBe(0);
    expect(calls.length).toBe(before);
    const recent = ((await mai("GET", "/v1/me/notify")).json() as MyNotifyView).recent;
    expect(
      recent
        .filter((m) => m.status === "queued")
        .map((m) => m.event)
        .sort(),
    ).toEqual(["course_due", "letter"]); // the course is now overdue
    expect((await outbox()).find((o) => o.dedupe.endsWith(":over"))!.data.status).toBe(
      "đã quá hạn",
    );
  });
});
