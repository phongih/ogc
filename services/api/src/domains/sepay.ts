/*
 * Automatic payment matching with SePay (OGC-ADR-054).
 *
 * SePay watches the bank account that receives OGC's invoices and POSTs every transaction to
 * POST /v1/public/sepay/webhook, signed with HMAC-SHA256 over "{timestamp}.{raw body}"
 * (X-SePay-Signature: sha256=<hex>, X-SePay-Timestamp: unix seconds). OGC:
 *   1. refuses anything unsigned, wrongly signed or more than 5 minutes off (replay);
 *   2. ignores outgoing transfers (nothing is stored);
 *   3. stores each incoming transfer ONCE (SePay's id is unique: retries and replays are no-ops);
 *   4. pays the one unpaid invoice whose number is in the memo (dashes and spaces optional — many
 *      banks drop them) when the amount covers it; otherwise keeps the transfer as "unmatched"
 *      with a reason, for the platform admin to assign or ignore.
 * Answers {"success": true} with 200 once handled (also for duplicates and ignored transfers), so
 * SePay stops retrying. Data lands in the platform admin's organization (OGC_SEPAY_ORG_ID).
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { IiosGrantedContext } from "@ogc/contracts";
import { audit } from "../audit.js";
import { withTenant, type Db, type TenantTx } from "../db.js";
import { activateIfAnnual } from "./subscription.js";

export interface SepayConfig {
  /** The webhook's secret key, as set in SePay (HMAC-SHA256). */
  secret: string;
  /** The organization that holds OGC's business data (the platform admin's). */
  orgId: string;
}

const Payload = z.object({
  id: z.number().int().positive(),
  gateway: z.string().max(200).default(""),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
  accountNumber: z.string().max(200).default(""),
  code: z.string().max(200).nullable().optional(),
  content: z.string().max(2000).default(""),
  transferType: z.enum(["in", "out"]),
  transferAmount: z.number().int().min(0),
  referenceCode: z.string().max(200).nullable().optional(),
});
type Payload = z.infer<typeof Payload>;

/** Is this request really from SePay? Constant-time, with a 5-minute replay window. */
export function verifySepay(secret: string, raw: string, signature: string, timestamp: string, nowMs: number): boolean {
  if (!/^\d{9,11}$/.test(timestamp) || !/^sha256=[0-9a-f]{64}$/.test(signature)) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > 300) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex")}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The invoice numbers (as given) whose digits-and-letters appear in the memo as a whole token. */
export function invoiceNumbersIn(memo: string, numbers: string[]): string[] {
  const m = squash(memo);
  return numbers.filter((n) => {
    const k = squash(n);
    if (!k) return false;
    for (let at = m.indexOf(k); at >= 0; at = m.indexOf(k, at + 1)) {
      const after = m.charAt(at + k.length);
      if (!/[0-9]/.test(after)) return true; // OGC202612001 must not match OGC2026120012
    }
    return false;
  });
}

type Outcome =
  | { status: "matched"; invoiceId: string; number: string }
  | { status: "unmatched"; reason: "no_invoice" | "amount_short" | "ambiguous" };

/** Which unpaid invoice does this transfer pay? */
async function match(tx: TenantTx, p: Payload): Promise<Outcome> {
  const open = await tx.selectFrom("biz_invoice").select(["id", "number", "amount_vnd"]).where("status", "=", "issued").execute();
  const memo = `${p.content} ${p.code ?? ""}`;
  const hits = invoiceNumbersIn(memo, open.map((i) => i.number));
  if (hits.length === 0) return { status: "unmatched", reason: "no_invoice" };
  if (hits.length > 1) return { status: "unmatched", reason: "ambiguous" };
  const inv = open.find((i) => i.number === hits[0])!;
  if (p.transferAmount < Number(inv.amount_vnd)) return { status: "unmatched", reason: "amount_short" };
  return { status: "matched", invoiceId: inv.id, number: inv.number };
}

/** Mark an invoice paid by a bank transfer (shared with the manual "assign"). */
export async function payByTransfer(tx: TenantTx, invoiceId: string, txnAt: string, reference: string): Promise<boolean> {
  const r = await tx
    .updateTable("biz_invoice")
    .set({ status: "paid", paid_on: txnAt.slice(0, 10), paid_method: "transfer", paid_ref: reference.slice(0, 80), updated_at: new Date() })
    .where("id", "=", invoiceId)
    .where("status", "=", "issued")
    .executeTakeFirst();
  if (Number(r.numUpdatedRows) !== 1) return false;
  await activateIfAnnual(tx, invoiceId); // ADR-058: a 12-month invoice turns its plan on
  return true;
}

export function registerSepay(app: FastifyInstance, db: Db, cfg: SepayConfig | undefined, now: () => number): void {
  // An encapsulated context: this route alone keeps the raw body (the signature is over its bytes).
  void app.register(async (sub) => {
    sub.removeAllContentTypeParsers();
    sub.addContentTypeParser("application/json", { parseAs: "string", bodyLimit: 32 * 1024 }, (_req, body, done) => done(null, body));
    sub.post("/v1/public/sepay/webhook", { config: { public: true } }, async (req, reply) => {
      if (!cfg) return reply.code(404).send({ error: "not_found" });
      const raw = typeof req.body === "string" ? req.body : "";
      const ok = verifySepay(
        cfg.secret,
        raw,
        String(req.headers["x-sepay-signature"] ?? ""),
        String(req.headers["x-sepay-timestamp"] ?? ""),
        now(),
      );
      if (!ok) return reply.code(401).send({ success: false, error: "bad_signature" });
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return reply.code(400).send({ success: false, error: "bad_request" });
      }
      const p = Payload.safeParse(json);
      if (!p.success) return reply.code(400).send({ success: false, error: "bad_request" });
      if (p.data.transferType !== "in") return reply.code(200).send({ success: true }); // money out: not ours to keep

      const scope = { orgId: cfg.orgId, principalId: "sepay-webhook", requestId: req.id };
      const ctx = { orgId: cfg.orgId, principalId: "sepay-webhook", requestId: req.id } as unknown as IiosGrantedContext;
      const result = await withTenant(db, scope, async (tx) => {
        const id = randomUUID();
        const inserted = await tx
          .insertInto("biz_bank_txn")
          .values({
            org_id: cfg.orgId,
            id,
            provider: "sepay",
            provider_id: p.data.id,
            txn_at: p.data.transactionDate,
            gateway: p.data.gateway.slice(0, 60),
            account_no: p.data.accountNumber.slice(0, 40),
            amount_vnd: p.data.transferAmount,
            content: p.data.content.slice(0, 500),
            reference: (p.data.referenceCode ?? "").slice(0, 80),
            status: "unmatched",
            reason: null,
            invoice_id: null,
            handled_by: null,
          })
          .onConflict((oc) => oc.columns(["org_id", "provider", "provider_id"]).doNothing())
          .executeTakeFirst();
        if (Number(inserted.numInsertedOrUpdatedRows ?? 0) === 0) return "duplicate" as const;
        const m = await match(tx, p.data);
        if (m.status === "matched" && (await payByTransfer(tx, m.invoiceId, p.data.transactionDate, `SePay ${p.data.referenceCode || p.data.id}`))) {
          await tx.updateTable("biz_bank_txn").set({ status: "matched", invoice_id: m.invoiceId, updated_at: new Date() }).where("id", "=", id).execute();
          await audit(tx, ctx, req.id, {
            action: "business:invoice-autopay",
            resource: { invoice: m.invoiceId, number: m.number, txn: id },
            outcome: "allowed",
            after: { amount: p.data.transferAmount, provider: "sepay" },
          });
          return "matched" as const;
        }
        const reason = m.status === "unmatched" ? m.reason : "no_invoice";
        await tx.updateTable("biz_bank_txn").set({ reason, updated_at: new Date() }).where("id", "=", id).execute();
        await audit(tx, ctx, req.id, { action: "business:bank-txn", resource: { txn: id }, outcome: "allowed", after: { amount: p.data.transferAmount, reason } });
        return "unmatched" as const;
      });
      req.log.info({ result, provider: "sepay" }, "bank transaction");
      return reply.code(200).send({ success: true });
    });
  });
}
