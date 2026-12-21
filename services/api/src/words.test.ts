// W-1 (owner 21/12): "Words I know" — words from the vocabulary cards of completed lessons,
// reviewed with Leitner boxes; a day of 5+ reviews earns the words_reviewed XP.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MyLessonView, MyWords } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "words-test-secret-0123456789abcd";
const NOW = Date.parse("2026-12-21T05:00:00Z");
const DAY = 86_400_000;
const LINH = "iios-principal-learner-1";
const MAI = "iios-principal-guardian-1";

describe.skipIf(!hasPg)("api — words I know (W-1)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let iiosUrl = "";
  let api: ReturnType<typeof buildApi>;
  let now = NOW;
  let seq = 0;
  beforeAll(async () => {
    ({ app: iios } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    iiosUrl = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
  });
  beforeEach(async () => {
    await api?.close();
    await t?.drop();
    t = await freshDb();
    await seedDev(t.ownerUrl, NOW);
    now = NOW;
    api = buildApi({ db: t.app, iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }), now: () => now });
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
        headers: { authorization: `Bearer ${g}`, "x-ogc-org": NOVA, ...(method !== "GET" ? { "idempotency-key": `words-${++seq}-key` } : {}) },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
  };

  it("completing a lesson with vocabulary adds its words; reviews move them through the boxes; 5 a day earn XP", async () => {
    const linh = await as(LINH);
    const before = ((await linh("GET", "/v1/me/words")).json() as MyWords[])[0]!;
    // Linh completes "At the market" (it has a vocabulary card)
    const lesson = (await linh("GET", "/v1/me/class-courses/CS-A2-EVERYDAY/a2-l1")).json() as MyLessonView;
    const answers: Record<string, number> = {};
    const reflections: Record<string, string> = {};
    for (const b of lesson.lesson.blocks) {
      if (b.kind === "quiz") answers[b.id] = 0;
      if (b.kind === "reflection") reflections[b.id] = "I liked it.";
    }
    expect((await linh("POST", "/v1/me/class-courses/CS-A2-EVERYDAY/a2-l1/complete", { answers, reflections })).statusCode).toBe(200);
    let w = ((await linh("GET", "/v1/me/words")).json() as MyWords[])[0]!;
    expect(w.words.length).toBeGreaterThan(before.words.length);
    const word = w.words.find((x) => x.key === "a kilo of")!;
    expect(word).toMatchObject({ word: "a kilo of", translation: "một ký", box: 0, dueOn: null, known: false });
    expect(w.due).toBe(w.words.length);

    expect((await linh("POST", "/v1/me/words/review", { key: "a kilo of", remembered: true })).json()).toEqual({ ok: true, box: 1, dueOn: "2026-12-22" });
    expect((await linh("POST", "/v1/me/words/review", { key: "a kilo of", remembered: true })).json()).toMatchObject({ box: 2, dueOn: "2026-12-23" });
    expect((await linh("POST", "/v1/me/words/review", { key: "a kilo of", remembered: false })).json()).toMatchObject({ box: 1, dueOn: "2026-12-22" });
    expect((await linh("POST", "/v1/me/words/review", { key: "never met", remembered: true })).statusCode).toBe(404);
    w = ((await linh("GET", "/v1/me/words")).json() as MyWords[])[0]!;
    expect(w.reviewedToday).toBe(1);

    // XP: the day counts once 5 different words were reviewed
    const xp = async () => ((await linh("GET", "/v1/me/rewards")).json()[0].recent as { kind: string }[]).filter((e) => e.kind === "words_reviewed").length;
    expect(await xp()).toBe(0);
    for (const x of w.words.slice(0, 5)) await linh("POST", "/v1/me/words/review", { key: x.key, remembered: true });
    if (w.words.length >= 5) expect(await xp()).toBe(1);

    // a guardian sees the words, read-only
    const kid = ((await (await as(MAI))("GET", "/v1/me/words")).json() as MyWords[])[0]!;
    expect(kid).toMatchObject({ name: "Linh N.", canReview: false });
    expect((await (await as(MAI))("POST", "/v1/me/words/review", { key: "a kilo of", remembered: true })).statusCode).toBe(403);
    now = NOW + DAY;
    expect(((await linh("GET", "/v1/me/words")).json() as MyWords[])[0]!.reviewedToday).toBe(0);
  });
});
