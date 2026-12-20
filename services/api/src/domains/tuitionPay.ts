/*
 * Tuition paid by bank transfer, recorded automatically (OGC-ADR-055).
 *
 * - One bank account per organization (org admin sets it). Tuition invoices carry a VietQR code
 *   for the amount still owed, with the invoice number (INV-…) as the transfer note.
 * - The org admin may connect SePay: its webhook key is stored encrypted (secretBox) and SePay
 *   calls POST /v1/public/sepay/t/<token>, a random token per organization.
 * - A transfer that names exactly one open invoice becomes a payment through the same path as
 *   staff at the desk (recordPayment: one receipt, lead marked paid). More than owed: the balance
 *   is paid and the transfer waits for staff with the rest. Anything else waits for staff, who
 *   assign it (any amount up to what is left) or ignore it.
 * - Staff get an in-app notice; parents see the payment on their Tuition page.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { authorize, type IiosGrantedContext } from "@ogc/contracts";
import { audit } from "../audit.js";
import { withTenant, type Db, type TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { open, seal } from "../secretBox.js";
import { lockBilling, openInvoices, recordPayment } from "./billing.js";
import { invoiceNumbersIn, verifySepay } from "./sepay.js";
export { payToOf, tuitionQr } from "./payTo.js";

const AAD = (org: string) => `sepay:${org}`;
const money = (n: number) => `${n.toLocaleString("vi-VN")} ₫`;
const BY = "SePay (tự động)";

const Account = z.object({
  bankBin: z.string().regex(/^([0-9]{6})?$/),
  accountNo: z.string().regex(/^[0-9A-Za-z]{0,19}$/),
  accountName: z.string().trim().max(50).transform((s) => s.toUpperCase()),
  /** absent: keep; "": disconnect; otherwise the new key */
  sepaySecret: z.string().trim().max(200).optional(),
});
const Payload = z.object({
  id: z.number().int().positive(),
  gateway: z.string().max(200).default(""),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
  code: z.string().max(200).nullable().optional(),
  content: z.string().max(2000).default(""),
  transferType: z.enum(["in", "out"]),
  transferAmount: z.number().int().min(0),
  referenceCode: z.string().max(200).nullable().optional(),
});

async function notice(tx: TenantTx, orgId: string, kind: "payment_received" | "payment_to_check", text: string) {
  await tx.insertInto("staff_notice").values({ org_id: orgId, kind, text: text.slice(0, 300) }).execute();
}

export function registerTuitionPay(app: Api, db: Db, secretsKey: Buffer | undefined, now: () => number): void {
  const mayManage = (c: Caller) => c.ctx.role === "staff" && authorize(c.ctx, "billing:manage", { orgId: c.ctx.orgId }).allow;

  app.secured("GET", "/v1/billing/payment-account", async (caller, _req, reply) => {
    if (caller.ctx.role !== "staff") return reply.code(403).send({ error: "not_staff" });
    return caller.tenant(async (tx) => {
      const a = await tx.selectFrom("org_payment_account").selectAll().executeTakeFirst();
      const admin = caller.ctx.orgAdmin === true;
      return {
        bankBin: a?.bank_bin ?? "",
        accountNo: a?.account_no ?? "",
        accountName: a?.account_name ?? "",
        sepayOn: !!a?.sepay_secret,
        canEdit: admin,
        secretsReady: !!secretsKey,
        webhookPath: admin && a ? `/v1/public/sepay/t/${a.webhook_token}` : null,
      };
    });
  });

  app.secured("PUT", "/v1/billing/payment-account", async (caller, req, reply) => {
    if (!caller.ctx.orgAdmin) return reply.code(403).send({ error: "not_org_admin" });
    const b = Account.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    if (!!b.data.bankBin !== !!b.data.accountNo) return reply.code(400).send({ error: "bank_incomplete" });
    if (b.data.sepaySecret && !secretsKey) return reply.code(501).send({ error: "secrets_key_missing" });
    if (b.data.sepaySecret !== undefined && b.data.sepaySecret !== "" && b.data.sepaySecret.length < 16)
      return reply.code(400).send({ error: "secret_too_short" });
    const audited = { bankSet: !!b.data.accountNo, sepay: b.data.sepaySecret === undefined ? "kept" : b.data.sepaySecret ? "set" : "cleared" };
    await caller.write<unknown>("PUT /v1/billing/payment-account", { ...b.data, sepaySecret: audited.sepay }, async (tx) => {
      const org = caller.ctx.orgId;
      const prev = await tx.selectFrom("org_payment_account").select(["webhook_token"]).executeTakeFirst();
      const secret =
        b.data.sepaySecret === undefined ? undefined : b.data.sepaySecret === "" ? null : seal(secretsKey!, b.data.sepaySecret, AAD(org));
      const row = {
        bank_bin: b.data.bankBin,
        account_no: b.data.accountNo,
        account_name: b.data.accountName,
        updated_by: caller.ctx.principalId,
        updated_at: new Date(),
        ...(secret !== undefined ? { sepay_secret: secret } : {}),
      };
      if (prev) await tx.updateTable("org_payment_account").set(row).execute();
      else {
        const token = randomBytes(20).toString("hex");
        await tx.insertInto("org_payment_account").values({ org_id: org, webhook_token: token, sepay_secret: secret ?? null, ...row }).execute();
        await tx.insertInto("org_webhook_route").values({ token, org_id: org }).execute();
      }
      return { status: 200, body: { ok: true }, audit: { action: "billing:payment-account", resource: {}, outcome: "allowed", after: audited } };
    });
  });

  app.secured("GET", "/v1/billing/bank-txns", async (caller, req, reply) => {
    if (!mayManage(caller)) return reply.code(403).send({ error: "not_allowed" });
    const status = String((req.query as { status?: string }).status ?? "");
    return caller.tenant(async (tx) => {
      let q = tx
        .selectFrom("bank_txn")
        .leftJoin("invoice", (j) => j.onRef("invoice.id", "=", "bank_txn.invoice_id").onRef("invoice.org_id", "=", "bank_txn.org_id"))
        .select([
          "bank_txn.id",
          sql<string>`to_char(bank_txn.txn_at, 'YYYY-MM-DD HH24:MI')`.as("txn_at"),
          "bank_txn.gateway",
          "bank_txn.amount_vnd",
          "bank_txn.applied_vnd",
          "bank_txn.content",
          "bank_txn.reference",
          "bank_txn.status",
          "bank_txn.reason",
          "bank_txn.receipt_no",
          "invoice.no",
        ]);
      if (["applied", "unmatched", "assigned", "ignored"].includes(status)) q = q.where("bank_txn.status", "=", status as "unmatched");
      const rows = await q.orderBy("bank_txn.txn_at", "desc").limit(200).execute();
      return {
        txns: rows.map((r) => ({
          id: r.id,
          txnAt: r.txn_at,
          gateway: r.gateway,
          amountVnd: Number(r.amount_vnd),
          leftVnd: Number(r.amount_vnd) - Number(r.applied_vnd),
          content: r.content,
          reference: r.reference,
          status: r.status,
          reason: r.reason,
          invoiceNo: r.no ?? null,
          receiptNo: r.receipt_no,
        })),
      };
    });
  });

  app.secured("POST", "/v1/billing/bank-txns/:id/assign", async (caller, req, reply) => {
    if (!mayManage(caller)) return reply.code(403).send({ error: "not_allowed" });
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    const b = z.object({ invoiceId: z.string().regex(/^I-[0-9]{1,9}$/), amountVnd: z.number().int().positive() }).safeParse(req.body);
    if (!id.success || !b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`POST /v1/billing/bank-txns/${id.data}/assign`, b.data, async (tx) => {
      const deny = (error: string, detail?: string) => ({
        status: 409,
        body: { error, ...(detail ? { detail } : {}) },
        audit: { action: "billing:bank-txn-assign", resource: { txn: id.data }, outcome: "denied" as const, reason: error },
      });
      await lockBilling(tx, caller.ctx.orgId);
      const t = await tx.selectFrom("bank_txn").select(["status", "amount_vnd", "applied_vnd"]).where("id", "=", id.data).executeTakeFirst();
      if (!t || t.status !== "unmatched") return deny("not_open");
      const left = Number(t.amount_vnd) - Number(t.applied_vnd);
      if (b.data.amountVnd > left) return deny("more_than_transfer", money(left));
      const inv = (await openInvoices(tx)).find((i) => i.id === b.data.invoiceId);
      if (!inv) return deny("invoice_closed");
      const r = await recordPayment(tx, caller.ctx.orgId, inv, b.data.amountVnd, "bank_transfer", BY, new Date(caller.now()));
      if (!r.ok) return deny(r.reason, r.detail);
      const applied = Number(t.applied_vnd) + b.data.amountVnd;
      await tx
        .updateTable("bank_txn")
        .set({
          status: applied >= Number(t.amount_vnd) ? "assigned" : "unmatched",
          applied_vnd: applied,
          invoice_id: inv.id,
          receipt_no: r.receiptNo,
          handled_by: caller.ctx.principalId,
          updated_at: new Date(),
        })
        .where("id", "=", id.data)
        .execute();
      return {
        status: 200,
        body: { ok: true, receiptNo: r.receiptNo },
        audit: { action: "billing:bank-txn-assign", resource: { txn: id.data, invoice: inv.id }, outcome: "allowed", after: { amount: b.data.amountVnd } },
      };
    });
  });

  app.secured("POST", "/v1/billing/bank-txns/:id/ignore", async (caller, req, reply) => {
    if (!mayManage(caller)) return reply.code(403).send({ error: "not_allowed" });
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`POST /v1/billing/bank-txns/${id.data}/ignore`, {}, async (tx) => {
      const r = await tx
        .updateTable("bank_txn")
        .set({ status: "ignored", handled_by: caller.ctx.principalId, updated_at: new Date() })
        .where("id", "=", id.data)
        .where("status", "=", "unmatched")
        .executeTakeFirst();
      if (Number(r.numUpdatedRows) === 0)
        return { status: 409, body: { error: "not_open" }, audit: { action: "billing:bank-txn-ignore", resource: { txn: id.data }, outcome: "denied", reason: "not_open" } };
      return { status: 200, body: { ok: true }, audit: { action: "billing:bank-txn-ignore", resource: { txn: id.data }, outcome: "allowed" } };
    });
  });

  // ── SePay → one organization's tuition ─────────────────────────────────────────────────────
  void (app as unknown as FastifyInstance).register(async (sub) => {
    sub.removeAllContentTypeParsers();
    sub.addContentTypeParser("application/json", { parseAs: "string", bodyLimit: 32 * 1024 }, (_req, body, done) => done(null, body));
    sub.post("/v1/public/sepay/t/:token", { config: { public: true } }, async (req, reply) => {
      const token = String((req.params as { token?: string }).token ?? "");
      if (!/^[0-9a-f]{40}$/.test(token) || !secretsKey) return reply.code(404).send({ error: "not_found" });
      const route = await db.selectFrom("org_webhook_route").select("org_id").where("token", "=", token).executeTakeFirst();
      if (!route) return reply.code(404).send({ error: "not_found" });
      const org = route.org_id;
      const raw = typeof req.body === "string" ? req.body : "";
      const scope = { orgId: org, principalId: "sepay-webhook", requestId: req.id };
      const ctx = { orgId: org, principalId: "sepay-webhook", requestId: req.id } as unknown as IiosGrantedContext;
      const secret = await withTenant(db, scope, async (tx) => {
        const a = await tx.selectFrom("org_payment_account").select("sepay_secret").executeTakeFirst();
        return a?.sepay_secret ? open(secretsKey, a.sepay_secret, AAD(org)) : null;
      });
      if (!secret) return reply.code(404).send({ error: "not_found" });
      if (!verifySepay(secret, raw, String(req.headers["x-sepay-signature"] ?? ""), String(req.headers["x-sepay-timestamp"] ?? ""), now()))
        return reply.code(401).send({ success: false, error: "bad_signature" });
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return reply.code(400).send({ success: false, error: "bad_request" });
      }
      const p = Payload.safeParse(json);
      if (!p.success) return reply.code(400).send({ success: false, error: "bad_request" });
      if (p.data.transferType !== "in") return reply.code(200).send({ success: true });

      const result = await withTenant(db, scope, async (tx) => {
        const id = randomUUID();
        const ins = await tx
          .insertInto("bank_txn")
          .values({
            org_id: org,
            id,
            provider: "sepay",
            provider_id: p.data.id,
            txn_at: p.data.transactionDate,
            gateway: p.data.gateway.slice(0, 60),
            amount_vnd: p.data.transferAmount,
            content: p.data.content.slice(0, 500),
            reference: (p.data.referenceCode ?? "").slice(0, 80),
            status: "unmatched",
            reason: null,
            invoice_id: null,
            receipt_no: null,
            handled_by: null,
          })
          .onConflict((oc) => oc.columns(["org_id", "provider", "provider_id"]).doNothing())
          .executeTakeFirst();
        if (Number(ins.numInsertedOrUpdatedRows ?? 0) === 0) return "duplicate";
        await lockBilling(tx, org);
        const owed = await openInvoices(tx);
        const hits = invoiceNumbersIn(`${p.data.content} ${p.data.code ?? ""}`, owed.map((i) => i.no));
        const amount = p.data.transferAmount;
        const setTxn = (v: { status: "applied" | "unmatched"; reason: "no_invoice" | "ambiguous" | "overpaid" | null; applied?: number; invoice?: string; receipt?: string }) =>
          tx
            .updateTable("bank_txn")
            .set({ status: v.status, reason: v.reason, applied_vnd: v.applied ?? 0, invoice_id: v.invoice ?? null, receipt_no: v.receipt ?? null, updated_at: new Date() })
            .where("id", "=", id)
            .execute();
        if (hits.length !== 1 || amount <= 0) {
          const reason = hits.length > 1 ? "ambiguous" : "no_invoice";
          await setTxn({ status: "unmatched", reason });
          await notice(tx, org, "payment_to_check", `Có chuyển khoản ${money(amount)} cần kiểm tra ở trang Học phí (“${p.data.content.slice(0, 80)}”).`);
          await audit(tx, ctx, req.id, { action: "billing:bank-txn", resource: { txn: id }, outcome: "allowed", after: { amount, reason } });
          return "unmatched";
        }
        const inv = owed.find((i) => i.no === hits[0])!;
        const pay = Math.min(amount, inv.balanceVnd);
        const r = await recordPayment(tx, org, inv, pay, "bank_transfer", BY, new Date(now()));
        if (!r.ok) {
          await setTxn({ status: "unmatched", reason: "no_invoice" });
          return "unmatched";
        }
        const over = amount > inv.balanceVnd;
        await setTxn({ status: over ? "unmatched" : "applied", reason: over ? "overpaid" : null, applied: pay, invoice: inv.id, receipt: r.receiptNo });
        await notice(
          tx,
          org,
          "payment_received",
          `Đã nhận ${money(pay)} cho ${inv.no} (${inv.learnerName}) — phiếu thu ${r.receiptNo}.` +
            (over ? ` Chuyển dư ${money(amount - pay)}: kiểm tra ở trang Học phí.` : ""),
        );
        await audit(tx, ctx, req.id, {
          action: "billing:invoice-autopay",
          resource: { invoice: inv.id, txn: id, receipt: r.receiptNo },
          outcome: "allowed",
          after: { amount: pay, over: amount - pay },
        });
        return over ? "overpaid" : "applied";
      });
      req.log.info({ result, provider: "sepay", scope: "tuition" }, "bank transaction");
      return reply.code(200).send({ success: true });
    });
  });
}
