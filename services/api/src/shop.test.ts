// R-1 (owner 21/12): points (the learner's XP) spent in the school's shop; a garden that grows
// with each course and holds the garden items bought; staff keep the shop and hand gifts over.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { LearnerShop, ShopAdmin } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "shop-test-secret-0123456789abcdef";
const NOW = Date.parse("2026-12-21T05:00:00Z");
const SAM = "iios-principal-staff-1";
const TARA = "iios-principal-teacher-1";
const LINH = "iios-principal-learner-1";
const MAI = "iios-principal-guardian-1";

describe.skipIf(!hasPg)("api — reward shop and garden (R-1)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let iiosUrl = "";
  let api: ReturnType<typeof buildApi>;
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
    api = buildApi({ db: t.app, iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }), now: () => NOW });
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
        headers: { authorization: `Bearer ${g}`, "x-ogc-org": NOVA, ...(method !== "GET" ? { "idempotency-key": `shop-${++seq}-key` } : {}) },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
  };

  it("staff stock the shop; a learner spends their XP; gifts are handed over or cancelled (refunded)", async () => {
    const sam = await as(SAM);
    const linh = await as(LINH);
    expect((await (await as(TARA))("POST", "/v1/rewards/shop/defaults", {})).statusCode).toBe(403);
    expect((await sam("POST", "/v1/rewards/shop/defaults", {})).json()).toMatchObject({ ok: true, added: 11 });
    expect((await sam("POST", "/v1/rewards/shop/defaults", {})).json()).toMatchObject({ added: 0 });
    const gift = await sam("POST", "/v1/rewards/shop/items", { kind: "gift", name: "Test gift", emoji: "🎁", price: 5, stock: 1 });
    expect(gift.statusCode).toBe(200);
    const giftId = gift.json().id as string;
    expect((await sam("POST", "/v1/rewards/shop/items", { kind: "car", name: "x", emoji: "x", price: 5 })).statusCode).toBe(422);

    let shop = ((await linh("GET", "/v1/me/shop")).json() as LearnerShop[])[0]!;
    const xp = (await linh("GET", "/v1/me/rewards")).json()[0].xp as number;
    expect(xp).toBeGreaterThan(15);
    expect(shop.points).toEqual({ earned: xp, spent: 0, balance: xp });
    expect(shop.garden.plants.length).toBeGreaterThan(0);
    expect(shop.garden.plots).toHaveLength(9);
    const stone = shop.items.find((i) => i.name === "Đá bước")!;
    const tooDear = shop.items.find((i) => i.price > xp)!;
    expect((await linh("POST", "/v1/me/shop/buy", { itemId: tooDear.id })).json()).toMatchObject({ ok: false, detail: "not enough points" });
    const bought = (await linh("POST", "/v1/me/shop/buy", { itemId: stone.id })).json();
    expect(bought).toMatchObject({ ok: true, balance: xp - 10 });
    expect((await linh("POST", "/v1/me/garden/place", { slot: 4, redemptionId: bought.id })).statusCode).toBe(200);
    expect((await linh("POST", "/v1/me/garden/place", { slot: 9, redemptionId: bought.id })).statusCode).toBe(422);

    // the gift: asked for, last one in stock; staff cancel → refunded and back in stock; then handed
    expect((await linh("POST", "/v1/me/shop/buy", { itemId: giftId })).json()).toMatchObject({ ok: true });
    expect((await linh("POST", "/v1/me/shop/buy", { itemId: giftId })).json()).toMatchObject({ ok: false, detail: "sold out" });
    let admin = (await sam("GET", "/v1/rewards/shop")).json() as ShopAdmin;
    const req = admin.requests.find((r) => r.itemId === giftId)!;
    expect(req).toMatchObject({ status: "requested", learnerName: "Linh N." });
    expect((await sam("POST", `/v1/rewards/shop/requests/${req.id}/cancel`, {})).statusCode).toBe(200);
    shop = ((await linh("GET", "/v1/me/shop")).json() as LearnerShop[])[0]!;
    expect(shop.points.spent).toBe(10);
    expect(shop.garden.plots[4]).toBe(bought.id);
    const again = (await linh("POST", "/v1/me/shop/buy", { itemId: giftId })).json();
    admin = (await sam("GET", "/v1/rewards/shop")).json() as ShopAdmin;
    expect((await sam("POST", `/v1/rewards/shop/requests/${again.id}/hand`, {})).statusCode).toBe(200);
    expect((await sam("POST", `/v1/rewards/shop/requests/${again.id}/hand`, {})).statusCode).toBe(422);

    // the guardian looks, does not buy; teachers see no shop
    const kids = (await (await as(MAI))("GET", "/v1/me/shop")).json() as LearnerShop[];
    expect(kids[0]).toMatchObject({ name: "Linh N.", canBuy: false });
    expect((await (await as(MAI))("POST", "/v1/me/shop/buy", { itemId: stone.id })).statusCode).toBe(403);
    expect((await (await as(TARA))("GET", "/v1/me/shop")).statusCode).toBe(403);
  });
});
