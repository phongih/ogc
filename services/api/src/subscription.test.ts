// OGC-ADR-058: a school on a trial picks a 12-month plan, pays the VietQR invoice, and SePay's
// payment turns the plan on (paid_until +12 months; renewals extend from the old end).
import { createHmac, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildIiosMock } from "@ogc/iios-mock";
import { annualPrice } from "./domains/subscription.js";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const HOOK = "sepay-webhook-secret-for-tests";
const NOVA = "00000000-0000-4000-8000-000000000001"; // the school (its admin signs in)
const LUMEN = "00000000-0000-4000-8000-000000000002"; // here: the OGC Platform organization
const ADMIN = "iios-principal-admin-1";
const NOW = Date.UTC(2026, 11, 20, 3, 0);

describe("12-month price", () => {
  it("monthly × 12 less the discount, to the nearest 1,000 ₫", () => {
    expect(annualPrice(990000, 0)).toBe(11_880_000);
    expect(annualPrice(990000, 15)).toBe(10_098_000);
    expect(annualPrice(1_490_500, 17)).toBe(14_845_000);
  });
});

describe.skipIf(!hasPg)("api — upgrade to a 12-month plan (ADR-058)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let api: ReturnType<typeof buildApi>;
  let own: pg.Client;

  beforeAll(async () => {
    t = await freshDb();
    own = new pg.Client({ connectionString: t.ownerUrl });
    await own.connect();
    await own.query(`BEGIN; SELECT set_config('app.org_id', '${LUMEN}', true);
      INSERT INTO biz_plan (org_id, code, name, price_vnd, max_learners, max_centers, active, sort, updated_by) VALUES
        ('${LUMEN}', 'dung-thu', 'Dùng thử', 0, 15, 1, false, 0, 'x'),
        ('${LUMEN}', 'basic', 'Cơ bản', 990000, 100000, 1000, true, 1, 'x'),
        ('${LUMEN}', 'old', 'Gói cũ', 500000, 100000, 1000, false, 2, 'x');
      INSERT INTO biz_settings (org_id, bank_bin, account_no, account_name, invoice_prefix, due_days, annual_discount_pct, updated_by)
        VALUES ('${LUMEN}', '970436', '0123456789', 'OGC', 'OGC', 7, 15, 'x');
      INSERT INTO biz_customer (org_id, customer_org, name, status, plan_code, started_on, trial_ends_on, created_by)
        VALUES ('${LUMEN}', '${NOVA}', 'Nova', 'trial', 'dung-thu', '2026-12-10', '2026-12-24', 'x');
      COMMIT;`);
    ({ app: iios } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: base, clientSecret: SECRET }),
      platform: { orgId: LUMEN, orgName: "OGC Platform" },
      sepay: { secret: HOOK, orgId: LUMEN },
      now: () => NOW,
    });
    await api.ready();
  });
  afterAll(async () => {
    await own?.end();
    await api?.close();
    await iios?.close();
    await t?.drop();
  });

  const grant = async () =>
    (
      (await (
        await fetch(`${base}/v1/dev/grants`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({ principalId: ADMIN, orgId: NOVA }),
        })
      ).json()) as { grant: string }
    ).grant;
  const as = async (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) =>
    api.inject({
      method,
      url,
      headers: { authorization: `Bearer ${await grant()}`, "x-ogc-org": NOVA, "idempotency-key": randomBytes(12).toString("hex") },
      ...(payload ? { payload } : {}),
    });
  const pay = (id: number, content: string, amount: number) => {
    const body = JSON.stringify({
      id,
      gateway: "Vietcombank",
      transactionDate: "2026-12-20 16:40:12",
      accountNumber: "0123456789",
      code: null,
      content,
      transferType: "in",
      transferAmount: amount,
      accumulated: 0,
      subAccount: null,
      referenceCode: `FT${id}`,
      description: "",
    });
    const ts = Math.floor(NOW / 1000);
    return api.inject({
      method: "POST",
      url: "/v1/public/sepay/webhook",
      headers: {
        "content-type": "application/json",
        "x-sepay-timestamp": String(ts),
        "x-sepay-signature": `sha256=${createHmac("sha256", HOOK).update(`${ts}.${body}`).digest("hex")}`,
      },
      payload: body,
    });
  };
  const inPlatform = async (q: string) => {
    await own.query("BEGIN");
    await own.query(`SELECT set_config('app.org_id', '${LUMEN}', true)`);
    const r = await own.query(q);
    await own.query("COMMIT");
    return r.rows;
  };

  it("the school sees its trial and the paid plans with their 12-month price", async () => {
    const s = (await as("GET", "/v1/me/subscription")).json();
    expect(s.customer).toMatchObject({ status: "trial", trialEndsOn: "2026-12-24", daysLeft: 4 });
    expect(s.discountPct).toBe(15);
    expect(s.paymentsReady).toBe(true);
    expect(s.plans).toEqual([expect.objectContaining({ code: "basic", monthlyVnd: 990000, fullVnd: 11_880_000, annualVnd: 10_098_000, fits: true })]);
    expect(s.invoice).toBeNull();
  });

  it("checkout: a 12-month invoice with a VietQR code; choosing again replaces the unpaid one", async () => {
    expect((await as("POST", "/v1/me/subscription/checkout", { planCode: "old" })).json()).toEqual({ error: "unknown_plan" });
    expect((await as("POST", "/v1/me/subscription/checkout", { planCode: "dung-thu" })).json()).toEqual({ error: "unknown_plan" });
    expect((await as("POST", "/v1/me/subscription/checkout", { planCode: "basic" })).json()).toEqual({ ok: true, number: "OGC-202612-001", amountVnd: 10_098_000 });
    expect((await as("POST", "/v1/me/subscription/checkout", { planCode: "basic" })).json()).toEqual({ ok: true, number: "OGC-202612-002", amountVnd: 10_098_000 });
    const s = (await as("GET", "/v1/me/subscription")).json();
    expect(s.invoice).toMatchObject({ number: "OGC-202612-002", status: "issued", amountVnd: 10_098_000, planName: "Cơ bản", dueOn: "2026-12-27" });
    expect(s.invoice.vietqr).toMatch(/^000201/);
    expect(await inPlatform("select number, status, term_months from biz_invoice order by number")).toEqual([
      { number: "OGC-202612-001", status: "void", term_months: 12 },
      { number: "OGC-202612-002", status: "issued", term_months: 12 },
    ]);
  });

  it("SePay's payment turns the plan on at once: active, basic, paid until 12 months on; OGC is told", async () => {
    expect((await pay(501, "OGC202612002 Nova nang goi", 10_098_000)).json()).toMatchObject({ success: true });
    expect(await inPlatform("select status, plan_code, paid_until::text from biz_customer")).toEqual([{ status: "active", plan_code: "basic", paid_until: "2027-12-19" }]);
    expect(await inPlatform("select kind from staff_notice where kind = 'subscription_paid'")).toEqual([{ kind: "subscription_paid" }]);
    const s = (await as("GET", "/v1/me/subscription")).json();
    expect(s.customer).toMatchObject({ status: "active", plan: { code: "basic" }, paidUntil: "2027-12-19" });
    expect(s.invoice).toMatchObject({ status: "paid", paidOn: "2026-12-20", vietqr: null });
    expect((await as("GET", "/v1/me/trial")).json()).toEqual({ trial: null }); // more than 30 days left
  });

  it("from 30 days before the end the school is reminded; a renewal extends from the old end", async () => {
    await inPlatform(`update biz_customer set paid_until = (now() at time zone 'Asia/Ho_Chi_Minh')::date + 10`);
    expect((await as("GET", "/v1/me/trial")).json()).toMatchObject({ trial: null, renewal: { daysLeft: 10 } });
    // (the paid invoice belongs to an earlier month in real life)
    await inPlatform(`update biz_invoice set period = '2026-11', number = 'OGC-202611-001' where number = 'OGC-202612-002'; update biz_customer set paid_until = '2027-01-10'`);
    const c = (await as("POST", "/v1/me/subscription/checkout", { planCode: "basic" })).json();
    expect(c).toMatchObject({ ok: true, number: "OGC-202612-002" });
    await pay(502, c.number, c.amountVnd);
    expect(await inPlatform("select paid_until::text from biz_customer")).toEqual([{ paid_until: "2028-01-10" }]);
  });

  it("only a school's admin; not the platform organization itself", async () => {
    const platformSide = buildApi({ db: t.app, iios: httpIiosClient({ baseUrl: base, clientSecret: SECRET }), platform: { orgId: NOVA, orgName: "OGC Platform" } });
    await platformSide.ready();
    const r = await platformSide.inject({ method: "GET", url: "/v1/me/subscription", headers: { authorization: `Bearer ${await grant()}`, "x-ogc-org": NOVA } });
    expect(r.statusCode).toBe(403);
    await platformSide.close();
  });
});
