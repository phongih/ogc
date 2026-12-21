// L-1 (owner 21/12): letters of encouragement — teacher, guardian and staff write; learners read
// (never reply); a guardian reads the letters to their child; staff hide; senders withdraw.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Letter, LettersView } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "letters-test-secret-0123456789ab";
const NOW = Date.parse("2026-12-21T05:00:00Z");
const SAM = "iios-principal-staff-1";
const TARA = "iios-principal-teacher-1";
const BEN = "iios-principal-teacher-2";
const LINH = "iios-principal-learner-1";
const MAI = "iios-principal-guardian-1";

describe.skipIf(!hasPg)("api — letters (L-1)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let iiosUrl = "";
  let api: ReturnType<typeof buildApi>;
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
    await t?.drop();
    t = await freshDb();
    await seedDev(t.ownerUrl, NOW);
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }),
      now: () => NOW,
    });
    await api.ready();
  });
  afterAll(async () => {
    await api?.close();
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
          ...(method !== "GET" ? { "idempotency-key": `lt-${++seq}-key` } : {}),
        },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
  };

  it("who writes to whom; the learner reads (and cannot write); the guardian sees letters to their child", async () => {
    const tara = await as(TARA);
    const ben = await as(BEN);
    const mai = await as(MAI);
    const linh = await as(LINH);
    const sam = await as(SAM);
    const tv = (await tara("GET", "/v1/letters")).json() as LettersView;
    expect(tv.recipients.map((r) => r.name)).toEqual([
      "An P.",
      "Huy D.",
      "Linh N.",
      "Minh T.",
      "Thao V.",
    ]);
    const linhId = tv.recipients.find((r) => r.name === "Linh N.")!.learnerId;
    expect(
      (await ben("POST", "/v1/letters", { learnerIds: [linhId], body: "Hi" })).statusCode,
    ).toBe(403);
    expect(
      (await tara("POST", "/v1/letters", { learnerIds: [linhId], body: "  " })).statusCode,
    ).toBe(422);
    expect(
      (await tara("POST", "/v1/letters", { learnerIds: [linhId], body: "Great", sticker: "💩" }))
        .statusCode,
    ).toBe(422);
    expect(
      (
        await tara("POST", "/v1/letters", {
          learnerIds: [linhId],
          body: "Con làm bài rất tốt!",
          sticker: "⭐",
        })
      ).json(),
    ).toEqual({ ok: true, sent: 1 });
    const mv = (await mai("GET", "/v1/letters")).json() as LettersView;
    expect(mv.recipients.map((r) => r.name)).toEqual(["Linh N."]);
    expect(mv.letters.map((l) => l.fromName)).toEqual(["Tara"]); // the teacher's letter to her child
    expect(mv.myName).toBe("Mai (Guardian)");
    const long = { learnerIds: [linhId], body: "x", fromName: "M".repeat(41) };
    expect((await mai("POST", "/v1/letters", long)).statusCode).toBe(422);
    const signed = { learnerIds: [linhId], body: "Mẹ tự hào về con.", fromName: " Mẹ " };
    expect((await mai("POST", "/v1/letters", signed)).json()).toMatchObject({ ok: true });

    let mine = (await linh("GET", "/v1/me/letters")).json() as Letter[];
    expect(mine.map((l) => [l.fromName, l.fromRole, l.read])).toEqual([
      ["Mẹ", "guardian", false],
      ["Tara", "teacher", false],
    ]);
    expect((await linh("POST", `/v1/me/letters/${mine[1]!.id}/read`, {})).statusCode).toBe(200);
    expect(
      (await linh("POST", "/v1/letters", { learnerIds: [linhId], body: "hi" })).statusCode,
    ).toBe(403);
    expect((await linh("GET", "/v1/letters")).statusCode).toBe(403);

    // staff see all and hide one; the learner no longer sees it; Ben sees none of Tara's
    const all = (await sam("GET", "/v1/letters")).json() as LettersView;
    expect(all.canHide).toBe(true);
    expect(all.letters).toHaveLength(2);
    expect((await sam("POST", `/v1/letters/${mine[0]!.id}/hide`, {})).statusCode).toBe(200);
    mine = (await linh("GET", "/v1/me/letters")).json() as Letter[];
    expect(mine.map((l) => [l.fromRole, l.read])).toEqual([["teacher", true]]);
    expect(((await ben("GET", "/v1/letters")).json() as LettersView).letters).toEqual([]);
    expect((await ben("POST", `/v1/letters/${mine[0]!.id}/hide`, {})).statusCode).toBe(404);
  });
});
