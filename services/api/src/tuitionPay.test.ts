// OGC-ADR-055: tuition paid by bank transfer — the organization's account and SePay key (stored
// encrypted), VietQR on invoices, transfers that become receipts, overpayments and transfers that
// wait for staff, notices in the bell.
import { createHmac, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { open, seal } from "./secretBox.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const NOVA = "00000000-0000-4000-8000-000000000001";
const ADMIN = "iios-principal-admin-1";
const STAFF = "iios-principal-staff-1";
const GUARDIAN = "iios-principal-guardian-1";
const KEY = randomBytes(32);
const HOOK = "tuition-sepay-key-for-tests";
const NOW = Date.UTC(2026, 11, 20, 3, 0);
const sign = (body: string, secret = HOOK, ts = Math.floor(NOW / 1000)) => ({
  "x-sepay-timestamp": String(ts),
  "x-sepay-signature": `sha256=${createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex")}`,
});

describe("secret box", () => {
  it("seals and opens; another organization's label or a changed byte does not open", () => {
    const box = seal(KEY, "s3cret-value", "sepay:a");
    expect(box.toString("utf8")).not.toContain("s3cret");
    expect(open(KEY, box, "sepay:a")).toBe("s3cret-value");
    expect(open(KEY, box, "sepay:b")).toBeNull();
    box[box.length - 1] ^= 1;
    expect(open(KEY, box, "sepay:a")).toBeNull();
  });
});

describe.skipIf(!hasPg)("api — tuition paid by transfer (ADR-055)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let api: ReturnType<typeof buildApi>;
  let owner: pg.Client;

  beforeAll(async () => {
    t = await freshDb();
    owner = new pg.Client({ connectionString: t.ownerUrl });
    await owner.connect();
    await owner.query(`BEGIN; SELECT set_config('app.org_id', '${NOVA}', true);
      INSERT INTO center (org_id, id, name) VALUES ('${NOVA}', 'c1', 'Branch 1');
      INSERT INTO staff_member (org_id, principal_id, display_name, role) VALUES ('${NOVA}', '${ADMIN}', 'Olivia', 'admin'), ('${NOVA}', '${STAFF}', 'Sam', 'staff');
      INSERT INTO learner (org_id, id, principal_id, display_name) VALUES ('${NOVA}', 'kid-1', NULL, 'Linh N.'), ('${NOVA}', 'kid-2', NULL, 'Minh T.');
      INSERT INTO invoice (org_id, id, no, center_id, learner_name, learner_id, payer_principal_id, payer_name, subtotal_vnd, issued_at, due_date)
        VALUES ('${NOVA}', 'I-1', 'INV-2026-0001', 'c1', 'Linh N.', 'kid-1', '${GUARDIAN}', 'Mai', 1500000, now(), '2026-12-31'),
               ('${NOVA}', 'I-2', 'INV-2026-0002', 'c1', 'Minh T.', 'kid-2', NULL, NULL, 990000, now(), '2026-12-31');
      COMMIT;`);
    ({ app: iios } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    api = buildApi({ db: t.app, iios: httpIiosClient({ baseUrl: base, clientSecret: SECRET }), now: () => NOW, secretsKey: KEY });
    await api.ready();
  });
  afterAll(async () => {
    await owner?.end();
    await api?.close();
    await iios?.close();
    await t?.drop();
  });

  const grant = async (who: string) =>
    (
      (await (
        await fetch(`${base}/v1/dev/grants`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({ principalId: who, orgId: NOVA }),
        })
      ).json()) as { grant: string }
    ).grant;
  const as = async (who: string, method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
    api.inject({
      method,
      url,
      headers: { authorization: `Bearer ${await grant(who)}`, "x-ogc-org": NOVA, "idempotency-key": crypto.randomUUID() },
      ...(payload ? { payload } : {}),
    });
  let path = "";
  const hook = (p: object, headers?: Record<string, string>, at = path) => {
    const body = JSON.stringify(p);
    return api.inject({ method: "POST", url: at, headers: { "content-type": "application/json", ...(headers ?? sign(body)) }, payload: body });
  };
  const txn = (id: number, content: string, amount: number) => ({
    id,
    gateway: "MBBank",
    transactionDate: "2026-12-20 18:05:00",
    accountNumber: "0987654321",
    code: null,
    content,
    transferType: "in",
    transferAmount: amount,
    accumulated: 0,
    referenceCode: `MB${id}`,
  });

  it("only the org admin sets the account; the SePay key is stored encrypted; staff see it is on", async () => {
    const body = { bankBin: "970422", accountNo: "0987654321", accountName: "Anh Ngu London", sepaySecret: HOOK };
    expect((await as(STAFF, "PUT", "/v1/billing/payment-account", body)).statusCode).toBe(403);
    expect((await as(ADMIN, "PUT", "/v1/billing/payment-account", { ...body, sepaySecret: "short" })).json()).toEqual({ error: "secret_too_short" });
    expect((await as(ADMIN, "PUT", "/v1/billing/payment-account", body)).statusCode).toBe(200);
    const a = (await as(ADMIN, "GET", "/v1/billing/payment-account")).json();
    expect(a).toMatchObject({ bankBin: "970422", accountNo: "0987654321", accountName: "ANH NGU LONDON", sepayOn: true, canEdit: true, secretsReady: true });
    expect(a.webhookPath).toMatch(/^\/v1\/public\/sepay\/t\/[0-9a-f]{40}$/);
    path = a.webhookPath;
    expect((await as(STAFF, "GET", "/v1/billing/payment-account")).json()).toMatchObject({ sepayOn: true, canEdit: false, webhookPath: null });
    const stored = await owner.query(
      `BEGIN; SELECT set_config('app.org_id', '${NOVA}', true); SELECT encode(sepay_secret, 'escape') AS s FROM org_payment_account; COMMIT;`,
    );
    const rows = (stored as unknown as { rows: { s: string }[] }[])[2]!.rows;
    expect(rows[0]!.s).not.toContain(HOOK);
  });

  it("invoices carry a VietQR code for what is still owed", async () => {
    const inv = (await as(ADMIN, "GET", "/v1/billing/invoices")).json() as { no: string; vietqr: string }[];
    expect(inv.find((i) => i.no === "INV-2026-0001")!.vietqr).toContain("54071500000");
    const mine = (await as(GUARDIAN, "GET", "/v1/me/billing")).json();
    expect(mine.payTo).toEqual({ bankBin: "970422", accountNo: "0987654321", accountName: "ANH NGU LONDON" });
    expect(mine.invoices[0].vietqr).toContain("0813INV-2026-0001");
  });

  it("refuses an unknown token and a bad signature", async () => {
    expect((await hook(txn(1, "x", 1), undefined, `/v1/public/sepay/t/${"0".repeat(40)}`)).statusCode).toBe(404);
    expect((await hook(txn(1, "x", 1), sign("{}", HOOK))).statusCode).toBe(401);
    expect((await hook(txn(1, "x", 1), sign(JSON.stringify(txn(1, "x", 1)), "another-secret-key-123"))).statusCode).toBe(401);
  });

  it("a transfer naming the invoice becomes a receipt; the parent sees it; staff get a notice", async () => {
    expect((await hook(txn(7001, "MBVCB.123 INV20260001 Linh N dong hoc phi", 1000000))).json()).toEqual({ success: true });
    expect((await hook(txn(7001, "MBVCB.123 INV20260001 Linh N dong hoc phi", 1000000))).json()).toEqual({ success: true }); // replay
    const mine = (await as(GUARDIAN, "GET", "/v1/me/billing")).json();
    expect(mine.invoices[0]).toMatchObject({ no: "INV-2026-0001", paidVnd: 1000000, balanceVnd: 500000, status: "partially_paid" });
    expect(mine.invoices[0].payments).toEqual([expect.objectContaining({ amountVnd: 1000000, method: "bank_transfer", recordedBy: "SePay (tự động)" })]);
    expect(mine.invoices[0].vietqr).toContain("5406500000");
    const bell = (await as(STAFF, "GET", "/v1/me/notifications")).json() as { id: string; text: string; read: boolean }[];
    const n = bell.find((x) => x.text.startsWith("Đã nhận"))!;
    expect(n.text).toMatch(/^Đã nhận 1\.000\.000 ₫ cho INV-2026-0001 \(Linh N\.\) — phiếu thu RC-2026-0001\.$/);
    expect((await as(STAFF, "POST", `/v1/me/notifications/${n.id}/read`, {})).statusCode).toBe(200);
    expect(((await as(STAFF, "GET", "/v1/me/notifications")).json() as { id: string; read: boolean }[]).find((x) => x.id === n.id)!.read).toBe(true);
  });

  it("more than owed: the balance is paid, the rest waits; unnamed transfers wait; staff assign or ignore", async () => {
    await hook(txn(7002, "INV-2026-0001", 800000)); // owes 500 000
    await hook(txn(7003, "hoc phi be Minh", 990000)); // no invoice number
    const open = (await as(STAFF, "GET", "/v1/billing/bank-txns?status=unmatched")).json().txns as { id: string; reason: string; leftVnd: number }[];
    const over = open.find((x) => x.reason === "overpaid")!;
    const unnamed = open.find((x) => x.reason === "no_invoice")!;
    expect(over.leftVnd).toBe(300000);
    const inv1 = (await as(ADMIN, "GET", "/v1/billing/invoices")).json().find((i: { no: string }) => i.no === "INV-2026-0001");
    expect(inv1).toMatchObject({ status: "paid", balanceVnd: 0, vietqr: null });
    // the unnamed transfer pays Minh's invoice
    expect((await as(STAFF, "POST", `/v1/billing/bank-txns/${unnamed.id}/assign`, { invoiceId: "I-2", amountVnd: 990001 })).json()).toMatchObject({
      error: "more_than_transfer",
    });
    expect((await as(STAFF, "POST", `/v1/billing/bank-txns/${unnamed.id}/assign`, { invoiceId: "I-2", amountVnd: 990000 })).statusCode).toBe(200);
    const inv2 = (await as(ADMIN, "GET", "/v1/billing/invoices")).json().find((i: { no: string }) => i.no === "INV-2026-0002");
    expect(inv2).toMatchObject({ status: "paid" });
    // the extra 300 000 cannot pay a closed invoice; staff ignore it (refund outside OGC)
    expect((await as(STAFF, "POST", `/v1/billing/bank-txns/${over.id}/assign`, { invoiceId: "I-1", amountVnd: 300000 })).json()).toMatchObject({
      error: "invoice_closed",
    });
    expect((await as(STAFF, "POST", `/v1/billing/bank-txns/${over.id}/ignore`)).statusCode).toBe(200);
    expect((await as(STAFF, "GET", "/v1/billing/bank-txns?status=unmatched")).json().txns).toEqual([]);
    const bell = (await as(STAFF, "GET", "/v1/me/notifications")).json() as { text: string }[];
    expect(bell.some((x) => x.text.includes("Chuyển dư 300.000 ₫"))).toBe(true);
    expect(bell.some((x) => x.text.startsWith("Có chuyển khoản 990.000 ₫ cần kiểm tra"))).toBe(true);
  });
});
