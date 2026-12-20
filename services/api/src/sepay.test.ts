// OGC-ADR-054: SePay posts incoming transfers; OGC verifies the signature, stores each once and pays
// the invoice named in the memo, or keeps the transfer for the platform admin.
import { createHmac, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildIiosMock } from "@ogc/iios-mock";
import { invoiceNumbersIn, verifySepay } from "./domains/sepay.js";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const HOOK = "sepay-webhook-secret-for-tests";
const NOVA = "00000000-0000-4000-8000-000000000001";
const OTHER = "4461fc2f-a28a-5c53-8d15-ac5c7132d088";
const ADMIN = "iios-principal-admin-1";
const NOW = Date.UTC(2026, 11, 20, 3, 0);
const sign = (body: string, ts = Math.floor(NOW / 1000)) => ({
  "x-sepay-timestamp": String(ts),
  "x-sepay-signature": `sha256=${createHmac("sha256", HOOK).update(`${ts}.${body}`).digest("hex")}`,
});

describe("SePay checks", () => {
  it("signature over timestamp.body, constant length, 5-minute window", () => {
    const body = '{"id":1}';
    const h = sign(body);
    expect(verifySepay(HOOK, body, h["x-sepay-signature"], h["x-sepay-timestamp"], NOW)).toBe(true);
    expect(verifySepay(HOOK, body + " ", h["x-sepay-signature"], h["x-sepay-timestamp"], NOW)).toBe(false);
    expect(verifySepay("other-secret", body, h["x-sepay-signature"], h["x-sepay-timestamp"], NOW)).toBe(false);
    expect(verifySepay(HOOK, body, h["x-sepay-signature"], h["x-sepay-timestamp"], NOW + 301_000)).toBe(false);
    expect(verifySepay(HOOK, body, "sha256=abc", h["x-sepay-timestamp"], NOW)).toBe(false);
  });
  it("finds invoice numbers with or without dashes, never a longer number", () => {
    const n = ["OGC-202612-001", "OGC-202612-002"];
    expect(invoiceNumbersIn("CT DEN:0123 OGC202612001 thanh toan", n)).toEqual(["OGC-202612-001"]);
    expect(invoiceNumbersIn("ogc-202612-002", n)).toEqual(["OGC-202612-002"]);
    expect(invoiceNumbersIn("OGC 202612 001", n)).toEqual(["OGC-202612-001"]);
    expect(invoiceNumbersIn("OGC2026120012", n)).toEqual([]);
    expect(invoiceNumbersIn("chuyen tien", n)).toEqual([]);
  });
});

describe.skipIf(!hasPg)("api — SePay webhook (ADR-054)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let api: ReturnType<typeof buildApi>;
  let off: ReturnType<typeof buildApi>;

  beforeAll(async () => {
    t = await freshDb();
    const o = new pg.Client({ connectionString: t.ownerUrl });
    await o.connect();
    await o.query(`BEGIN; SELECT set_config('app.org_id', '${OTHER}', true);
      INSERT INTO public_org (slug, org_id, name) VALUES ('super-youth', '${OTHER}', 'Super Youth'); COMMIT;`);
    await o.end();
    ({ app: iios } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    const client = httpIiosClient({ baseUrl: base, clientSecret: SECRET });
    api = buildApi({ db: t.app, iios: client, platformAdmins: [ADMIN], now: () => NOW, sepay: { secret: HOOK, orgId: NOVA } });
    off = buildApi({ db: t.app, iios: client, now: () => NOW });
    await api.ready();
    await off.ready();
  });
  afterAll(async () => {
    await api?.close();
    await off?.close();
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
  const as = async (method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
    api.inject({
      method,
      url,
      headers: { authorization: `Bearer ${await grant()}`, "x-ogc-org": NOVA, "idempotency-key": crypto.randomUUID() },
      ...(payload ? { payload } : {}),
    });
  const hook = (p: object, opts: { a?: typeof api; headers?: Record<string, string> } = {}) => {
    const body = JSON.stringify(p);
    return (opts.a ?? api).inject({
      method: "POST",
      url: "/v1/public/sepay/webhook",
      headers: { "content-type": "application/json", ...(opts.headers ?? sign(body)) },
      payload: body,
    });
  };
  const txn = (id: number, content: string, amount: number, transferType = "in") => ({
    id,
    gateway: "Vietcombank",
    transactionDate: "2026-12-20 16:40:12",
    accountNumber: "0123456789",
    code: null,
    content,
    transferType,
    transferAmount: amount,
    accumulated: 0,
    subAccount: null,
    referenceCode: `FT${id}`,
    description: "",
  });
  let inv1 = "";
  let inv2 = "";

  it("set up: a plan, two customers' invoices", async () => {
    await as("PUT", "/v1/business/plans/basic", { name: "Cơ bản", priceVnd: 990000, maxLearners: 100, maxCenters: 1 });
    await as("POST", "/v1/business/customers", { orgId: OTHER, name: "Super Youth", status: "active", planCode: "basic", startedOn: "2026-12-01" });
    await as("POST", "/v1/business/customers", { orgId: NOVA, name: "Anh Ngữ London", status: "active", planCode: "basic", startedOn: "2026-12-01" });
    expect((await as("POST", "/v1/business/invoices/generate", { period: "2026-12" })).json().created).toBe(2);
    const list = (await as("GET", "/v1/business/invoices?period=2026-12")).json().invoices as { id: string; number: string }[];
    inv1 = list.find((i) => i.number === "OGC-202612-001")!.id;
    inv2 = list.find((i) => i.number === "OGC-202612-002")!.id;
  });

  it("refuses: not configured 404, unsigned or forged 401, too old 401", async () => {
    expect((await hook(txn(1, "x", 1), { a: off })).statusCode).toBe(404);
    expect((await hook(txn(1, "x", 1), { headers: {} })).statusCode).toBe(401);
    expect((await hook(txn(1, "x", 1), { headers: { ...sign("{}") } })).statusCode).toBe(401);
    const body = JSON.stringify(txn(1, "x", 1));
    expect((await hook(txn(1, "x", 1), { headers: sign(body, Math.floor(NOW / 1000) - 600) })).statusCode).toBe(401);
  });

  it("a transfer naming the invoice pays it; the same transfer again changes nothing", async () => {
    const r = await hook(txn(9001, "CT DEN:635501 OGC202612001 Super Youth", 990000));
    expect([r.statusCode, r.json()]).toEqual([200, { success: true }]);
    const i = (await as("GET", `/v1/business/invoices/${inv1}`)).json();
    expect(i).toMatchObject({ status: "paid", paidOn: "2026-12-20", paidMethod: "transfer", paidRef: "SePay FT9001" });
    expect((await hook(txn(9001, "CT DEN:635501 OGC202612001 Super Youth", 990000))).json()).toEqual({ success: true });
    const all = (await as("GET", "/v1/business/bank-txns")).json().txns;
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ status: "matched", invoiceNumber: "OGC-202612-001", amountVnd: 990000, txnAt: "2026-12-20 16:40" });
  });

  it("money out is not stored; short or unnamed transfers wait for the platform admin", async () => {
    expect((await hook(txn(9002, "rut tien", 500000, "out"))).json()).toEqual({ success: true });
    await hook(txn(9003, "OGC-202612-002", 500000)); // short
    await hook(txn(9004, "chuyen tien hoc phi", 990000)); // no invoice number
    const open = (await as("GET", "/v1/business/bank-txns?status=unmatched")).json().txns as { id: string; reason: string }[];
    expect(open.map((x) => x.reason).sort()).toEqual(["amount_short", "no_invoice"]);
    expect((await as("GET", "/v1/business")).json().bank).toEqual({ sepay: true, unmatched: 2 });
    expect((await as("GET", `/v1/business/invoices/${inv2}`)).json().status).toBe("issued");
    // the admin assigns the unnamed transfer to invoice 2, and ignores the short one
    const unnamed = open.find((x) => x.reason === "no_invoice")!;
    const short = open.find((x) => x.reason === "amount_short")!;
    expect((await as("POST", `/v1/business/bank-txns/${unnamed.id}/assign`, { invoiceId: inv2 })).statusCode).toBe(200);
    expect((await as("GET", `/v1/business/invoices/${inv2}`)).json()).toMatchObject({ status: "paid", paidRef: "SePay FT9004" });
    expect((await as("POST", `/v1/business/bank-txns/${short.id}/assign`, { invoiceId: inv2 })).json()).toEqual({ error: "not_payable" });
    expect((await as("POST", `/v1/business/bank-txns/${short.id}/ignore`)).statusCode).toBe(200);
    expect((await as("POST", `/v1/business/bank-txns/${short.id}/ignore`)).json()).toEqual({ error: "not_open" });
    expect((await as("GET", "/v1/business")).json().bank.unmatched).toBe(0);
  });
});
