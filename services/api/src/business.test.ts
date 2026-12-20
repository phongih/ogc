// OGC-ADR-053: OGC business management — plans, customers with usage counts, monthly invoices
// with a VietQR payload, payments recorded by hand, the revenue report. Platform admins only.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildIiosMock } from "@ogc/iios-mock";
import { crc16, purposeText, vietQrPayload } from "./domains/vietqr.js";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const NOVA = "00000000-0000-4000-8000-000000000001"; // the platform admin's organization
const OTHER = "4461fc2f-a28a-5c53-8d15-ac5c7132d088"; // a customer organization
const ADMIN = "iios-principal-admin-1";
const NOW = Date.UTC(2026, 11, 20, 3, 0); // 20/12/2026 10:00 in Viet Nam

describe("VietQR payload", () => {
  it("CRC-16/CCITT-FALSE check value; purpose text without marks", () => {
    expect(crc16("123456789")).toBe("29B1");
    expect(purposeText("Hoá đơn OGC-202612-001 — Đà Nẵng!")).toBe("Hoa don OGC-202612-001 Da");
  });
  it("the NAPAS fields in order, amount and purpose, a valid CRC", () => {
    const p = vietQrPayload({ bin: "970436", account: "0123456789", amount: 2500000, purpose: "OGC-202612-001" });
    expect(p.startsWith("000201010212")).toBe(true);
    expect(p).toContain("38540010A00000072701240006970436011001234567890208QRIBFTTA");
    expect(p).toContain("5303704540725000005802VN");
    expect(p).toContain("62180814OGC-202612-001");
    expect(p.slice(-8, -4)).toBe("6304");
    expect(p.slice(-4)).toBe(crc16(p.slice(0, -4)));
    expect(() => vietQrPayload({ bin: "97", account: "1", amount: 1, purpose: "" })).toThrow();
  });
});

describe.skipIf(!hasPg)("api — business management (ADR-053)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let api: ReturnType<typeof buildApi>;
  let plain: ReturnType<typeof buildApi>;

  beforeAll(async () => {
    t = await freshDb();
    const o = new pg.Client({ connectionString: t.ownerUrl });
    await o.connect();
    await o.query(`BEGIN; SELECT set_config('app.org_id', '${OTHER}', true);
      INSERT INTO public_org (slug, org_id, name) VALUES ('super-youth', '${OTHER}', 'Super Youth');
      INSERT INTO center (org_id, id, name) VALUES ('${OTHER}', 'c1', 'SY Q1');
      INSERT INTO learner (org_id, id, principal_id, display_name) VALUES ('${OTHER}', 'l1', NULL, 'A'), ('${OTHER}', 'l2', NULL, 'B');
      COMMIT;`);
    await o.end();
    ({ app: iios } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    const client = httpIiosClient({ baseUrl: base, clientSecret: SECRET });
    api = buildApi({ db: t.app, iios: client, platformAdmins: [ADMIN], now: () => NOW, signIn: { googleClientId: "x", orgId: NOVA, orgName: "Anh Ngữ London" } });
    plain = buildApi({ db: t.app, iios: client, now: () => NOW });
    await api.ready();
    await plain.ready();
  });
  afterAll(async () => {
    await api?.close();
    await plain?.close();
    await iios?.close();
    await t?.drop();
  });

  const grantFor = async (principalId: string) =>
    (
      (await (
        await fetch(`${base}/v1/dev/grants`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({ principalId, orgId: NOVA }),
        })
      ).json()) as { grant: string }
    ).grant;
  const as = async (method: "GET" | "POST" | "PUT", url: string, payload?: object, a = api, who = ADMIN) =>
    a.inject({
      method,
      url,
      headers: { authorization: `Bearer ${await grantFor(who)}`, "x-ogc-org": NOVA, "idempotency-key": crypto.randomUUID() },
      ...(payload ? { payload } : {}),
    });

  it("platform admins only: another staff member and a non-platform deployment get 403", async () => {
    expect((await as("GET", "/v1/business", undefined, api, "iios-principal-staff-1")).statusCode).toBe(403);
    expect((await as("GET", "/v1/business", undefined, plain)).statusCode).toBe(403);
  });

  it("plans, customers (only known organizations), usage counts and limits", async () => {
    expect((await as("PUT", "/v1/business/plans/basic", { name: "Cơ bản", priceVnd: 990000, maxLearners: 1, maxCenters: 1, sort: 1 })).statusCode).toBe(200);
    expect((await as("PUT", "/v1/business/plans/pro", { name: "Chuyên nghiệp", priceVnd: 2500000, maxLearners: 300, maxCenters: 3, sort: 2 })).statusCode).toBe(200);
    const v0 = (await as("GET", "/v1/business")).json();
    expect(v0.candidates).toEqual(
      expect.arrayContaining([
        { orgId: NOVA, name: "Anh Ngữ London", self: true },
        { orgId: OTHER, name: "Super Youth", self: false },
      ]),
    );
    const add = (orgId: string, name: string, status: string, planCode: string | null) =>
      as("POST", "/v1/business/customers", { orgId, name, status, planCode, startedOn: "2026-12-01" });
    expect((await add("11111111-1111-4111-8111-111111111111", "Nobody", "trial", null)).json()).toEqual({ error: "unknown_org" });
    expect((await add(OTHER, "Super Youth", "active", "basic")).statusCode).toBe(201);
    expect((await add(OTHER, "Super Youth", "active", "basic")).json()).toEqual({ error: "already_customer" });
    expect((await add(NOVA, "Anh Ngữ London", "trial", "pro")).statusCode).toBe(201);
    const v = (await as("GET", "/v1/business")).json();
    const sy = v.customers.find((c: { orgId: string }) => c.orgId === OTHER);
    expect(sy).toMatchObject({ status: "active", planCode: "basic", usage: { learners: 2, centers: 1 }, overLimit: true });
    expect(v.report).toMatchObject({ mrrVnd: 990000, byStatus: { trial: 1, active: 1, suspended: 0, churned: 0 } });
    expect(v.candidates.some((c: { orgId: string }) => c.orgId === OTHER)).toBe(false);
    // move to Pro: within limits
    expect(
      (await as("PUT", `/v1/business/customers/${OTHER}`, { name: "Super Youth", status: "active", planCode: "pro", contactPhone: "0901 234 567" })).statusCode,
    ).toBe(200);
    const v2 = (await as("GET", "/v1/business")).json();
    expect(v2.customers.find((c: { orgId: string }) => c.orgId === OTHER)).toMatchObject({ planCode: "pro", overLimit: false, contactPhone: "0901 234 567" });
    expect(v2.report.mrrVnd).toBe(2500000);
  });

  it("monthly invoices: active customers with a plan, numbered, never twice; VietQR once the bank is set", async () => {
    expect((await as("PUT", "/v1/business/settings", { bankBin: "970436", accountNo: "", accountName: "x", invoicePrefix: "OGC", dueDays: 7 })).json()).toEqual({
      error: "bank_incomplete",
    });
    expect(
      (await as("PUT", "/v1/business/settings", { bankBin: "970436", accountNo: "0123456789", accountName: "Tran Quoc Phong", invoicePrefix: "OGC", dueDays: 7 })).statusCode,
    ).toBe(200);
    const g = (await as("POST", "/v1/business/invoices/generate", { period: "2026-12" })).json();
    expect(g).toMatchObject({ ok: true, created: 1, numbers: ["OGC-202612-001"] }); // the trial customer gets none
    expect((await as("POST", "/v1/business/invoices/generate", { period: "2026-12" })).json()).toMatchObject({ created: 0, skipped: 1 });
    const list = (await as("GET", "/v1/business/invoices?period=2026-12")).json().invoices;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ number: "OGC-202612-001", customerName: "Super Youth", amountVnd: 2500000, status: "issued", issuedOn: "2026-12-20", dueOn: "2026-12-27", overdue: false });
    const one = (await as("GET", `/v1/business/invoices/${list[0].id}`)).json();
    expect(one.bank).toEqual({ bin: "970436", accountNo: "0123456789", accountName: "TRAN QUOC PHONG" });
    expect(one.vietqr).toBe(vietQrPayload({ bin: "970436", account: "0123456789", amount: 2500000, purpose: "OGC-202612-001" }));
    expect((await as("GET", "/v1/business")).json().report).toMatchObject({ outstandingVnd: 2500000, overdueVnd: 0 });

    // paid by transfer → no QR any more, collected this month
    expect((await as("POST", `/v1/business/invoices/${list[0].id}/pay`, { paidOn: "2026-12-21", method: "transfer", ref: "FT2635501" })).statusCode).toBe(200);
    expect((await as("POST", `/v1/business/invoices/${list[0].id}/pay`, { paidOn: "2026-12-21", method: "transfer" })).json()).toEqual({ error: "not_payable" });
    const paid = (await as("GET", `/v1/business/invoices/${list[0].id}`)).json();
    expect(paid).toMatchObject({ status: "paid", paidOn: "2026-12-21", paidMethod: "transfer", paidRef: "FT2635501", vietqr: null });
    const r = (await as("GET", "/v1/business")).json().report;
    expect(r.outstandingVnd).toBe(0);
    expect(r.months.at(-1)).toMatchObject({ period: "2026-12", invoicedVnd: 2500000, collectedVnd: 2500000, newCustomers: 2, churned: 0 });
    expect(r.months).toHaveLength(12);
  });

  it("a void invoice frees the month; churn is dated", async () => {
    const g = (await as("POST", "/v1/business/invoices/generate", { period: "2027-01" })).json();
    const inv = (await as("GET", "/v1/business/invoices?period=2027-01")).json().invoices[0];
    expect(g.numbers).toEqual(["OGC-202701-001"]);
    expect((await as("POST", `/v1/business/invoices/${inv.id}/void`, { reason: "wrong plan" })).statusCode).toBe(200);
    expect((await as("POST", "/v1/business/invoices/generate", { period: "2027-01" })).json().numbers).toEqual(["OGC-202701-002"]);
    await as("PUT", `/v1/business/customers/${OTHER}`, { name: "Super Youth", status: "churned", planCode: "pro" });
    const c = (await as("GET", "/v1/business")).json().customers.find((x: { orgId: string }) => x.orgId === OTHER);
    expect(c).toMatchObject({ status: "churned", churnedOn: "2026-12-20" });
  });
});
