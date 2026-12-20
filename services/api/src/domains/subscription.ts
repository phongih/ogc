/*
 * A school upgrades itself to a 12-month plan and pays by transfer (OGC-ADR-058, owner 20/12).
 *
 * The school's admin opens "Plan & payment", picks a plan, and gets an OGC invoice for 12 months
 * (monthly price × 12, less OGC's discount) with a VietQR code. When SePay reports the transfer
 * (ADR-054), the plan is active at once: the customer becomes "active" on that plan and
 * paid_until moves 12 months on (from today, or from the old end date for a renewal). From 30 days
 * before the end the school is warned; nothing is ever locked.
 *
 * OGC's records stay in the OGC Platform organization. The school sees only its own customer
 * record and its own 12-month invoices; usage is read as counts in its own scope.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import { withTenant, type Db, type TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { vietQrPayload } from "./vietqr.js";

export const TERM_MONTHS = 12;
export const RENEW_WARN_DAYS = 30;

const today = (now: number) => new Date(now + 7 * 3600_000).toISOString().slice(0, 10); // Viet Nam date
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** 12 months of a monthly price, less the discount, rounded to 1,000 ₫. */
export function annualPrice(monthlyVnd: number, discountPct: number): number {
  const full = monthlyVnd * TERM_MONTHS;
  return Math.round((full * (100 - discountPct)) / 100 / 1000) * 1000;
}

/**
 * After an invoice is paid (SePay, an assigned transfer or by hand): a 12-month invoice activates
 * its plan. Call in the same transaction, in the platform organization's scope.
 */
export async function activateIfAnnual(tx: TenantTx, invoiceId: string): Promise<boolean> {
  const inv = await tx
    .selectFrom("biz_invoice")
    .select(["customer_org", "plan_code", "plan_name", "number", "term_months", "status", sql<string>`paid_on::text`.as("paid_on")])
    .where("id", "=", invoiceId)
    .executeTakeFirst();
  if (!inv || inv.status !== "paid" || inv.term_months !== TERM_MONTHS || !inv.paid_on) return false;
  // from the payment day, or the day after the current end for a renewal paid early
  await sql`
    update biz_customer
       set status = 'active',
           plan_code = ${inv.plan_code},
           paid_until = (greatest(${inv.paid_on}::date, coalesce(paid_until + 1, ${inv.paid_on}::date)) + interval '12 months' - interval '1 day')::date,
           updated_at = now()
     where customer_org = ${inv.customer_org}`.execute(tx);
  const c = await tx.selectFrom("biz_customer").select(["name", sql<string>`paid_until::text`.as("until")]).where("customer_org", "=", inv.customer_org).executeTakeFirst();
  await tx
    .insertInto("staff_notice")
    .values({
      org_id: sql<string>`ogc_current_org()`,
      kind: "subscription_paid",
      text: `${c?.name ?? "Khách hàng"} đã thanh toán ${inv.plan_name} 12 tháng (${inv.number}), dùng đến ${c?.until ?? ""}`.slice(0, 300),
    })
    .execute();
  return true;
}

const Checkout = z.object({ planCode: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/) });

export function registerSubscription(app: Api, db: Db, platform: { orgId: string; orgName: string } | undefined): void {
  const inPlatform = <T>(caller: Caller, fn: (tx: TenantTx) => Promise<T>) =>
    withTenant(db, { orgId: platform!.orgId, principalId: caller.ctx.principalId, requestId: caller.requestId }, fn);
  const school = (caller: Caller) => !!platform && caller.ctx.orgAdmin === true && caller.ctx.orgId !== platform.orgId;

  const usage = (caller: Caller) =>
    caller.tenant(async (tx) => ({
      learners: Number((await tx.selectFrom("learner").select((e) => e.fn.countAll<string>().as("n")).executeTakeFirstOrThrow()).n),
      centers: Number((await tx.selectFrom("center").select((e) => e.fn.countAll<string>().as("n")).executeTakeFirstOrThrow()).n),
    }));

  const settings = async (tx: TenantTx) =>
    (await tx.selectFrom("biz_settings").select(["bank_bin", "account_no", "account_name", "invoice_prefix", "due_days", "annual_discount_pct"]).executeTakeFirst()) ?? {
      bank_bin: "",
      account_no: "",
      account_name: "",
      invoice_prefix: "OGC",
      due_days: 7,
      annual_discount_pct: 0,
    };

  /** Everything the "Plan & payment" page shows, read in the platform organization. */
  async function state(caller: Caller, day: string) {
    const use = await usage(caller);
    return inPlatform(caller, async (tx) => {
      const c = await tx
        .selectFrom("biz_customer")
        .select([
          "status",
          "plan_code",
          sql<string | null>`trial_ends_on::text`.as("trial_ends_on"),
          sql<string | null>`paid_until::text`.as("paid_until"),
        ])
        .where("customer_org", "=", caller.ctx.orgId)
        .executeTakeFirst();
      const s = await settings(tx);
      const plans = await tx
        .selectFrom("biz_plan")
        .select(["code", "name", "price_vnd", "max_learners", "max_centers", "description"])
        .where("active", "=", true)
        .where("price_vnd", ">", 0)
        .orderBy("sort")
        .orderBy("price_vnd")
        .execute();
      const current = c?.plan_code
        ? await tx.selectFrom("biz_plan").select(["code", "name", "max_learners", "max_centers"]).where("code", "=", c.plan_code).executeTakeFirst()
        : undefined;
      const inv = await tx
        .selectFrom("biz_invoice")
        .select(["id", "number", "plan_code", "plan_name", "amount_vnd", "status", sql<string>`due_on::text`.as("due_on"), sql<string | null>`paid_on::text`.as("paid_on")])
        .where("customer_org", "=", caller.ctx.orgId)
        .where("term_months", "=", TERM_MONTHS)
        .where("status", "<>", "void")
        .orderBy("issued_on", "desc")
        .orderBy("number", "desc")
        .limit(1)
        .executeTakeFirst();
      const bankReady = !!(s.bank_bin && s.account_no);
      const daysTo = (d: string | null) => (d ? Math.round((Date.parse(d) - Date.parse(day)) / 86400_000) : null);
      return {
        customer: c
          ? {
              status: c.status,
              plan: current ? { code: current.code, name: current.name, maxLearners: current.max_learners, maxCenters: current.max_centers } : null,
              trialEndsOn: c.trial_ends_on,
              paidUntil: c.paid_until,
              daysLeft: c.status === "trial" ? daysTo(c.trial_ends_on) : daysTo(c.paid_until),
            }
          : null,
        usage: use,
        discountPct: s.annual_discount_pct,
        termMonths: TERM_MONTHS,
        paymentsReady: bankReady,
        plans: plans.map((p) => ({
          code: p.code,
          name: p.name,
          description: p.description,
          monthlyVnd: Number(p.price_vnd),
          annualVnd: annualPrice(Number(p.price_vnd), s.annual_discount_pct),
          fullVnd: Number(p.price_vnd) * TERM_MONTHS,
          maxLearners: p.max_learners,
          maxCenters: p.max_centers,
          fits: use.learners <= p.max_learners && use.centers <= p.max_centers,
        })),
        invoice: inv
          ? {
              id: inv.id,
              number: inv.number,
              planCode: inv.plan_code,
              planName: inv.plan_name,
              amountVnd: Number(inv.amount_vnd),
              status: inv.status,
              dueOn: inv.due_on,
              paidOn: inv.paid_on,
              bank: inv.status === "issued" ? { bin: s.bank_bin, accountNo: s.account_no, accountName: s.account_name } : null,
              vietqr:
                bankReady && inv.status === "issued"
                  ? vietQrPayload({ bin: s.bank_bin, account: s.account_no, amount: Number(inv.amount_vnd), purpose: inv.number })
                  : null,
            }
          : null,
      };
    });
  }

  app.secured("GET", "/v1/me/subscription", async (caller, _req, reply) => {
    if (!school(caller)) return reply.code(403).send({ error: "not_school_admin" });
    return state(caller, today(caller.now()));
  });

  app.secured("POST", "/v1/me/subscription/checkout", async (caller, req, reply) => {
    if (!school(caller)) return reply.code(403).send({ error: "not_school_admin" });
    const b = Checkout.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    const use = await usage(caller);
    const deny = (status: number, error: string) => ({
      status,
      body: { error },
      audit: { action: "subscription:checkout", resource: { plan: b.data.planCode }, outcome: "denied" as const, reason: error },
    });
    // the idempotency key and the audit entry live with the school; OGC's invoice in the platform org
    await caller.write<unknown>("POST /v1/me/subscription/checkout", b.data, async () => {
      const day = today(caller.now());
      const out = await inPlatform(caller, async (tx) => {
        await sql`select pg_advisory_xact_lock(hashtext('subscription:' || ${caller.ctx.orgId}))`.execute(tx);
        const c = await tx.selectFrom("biz_customer").select(["status"]).where("customer_org", "=", caller.ctx.orgId).executeTakeFirst();
        if (!c) return "not_customer" as const;
        if (c.status === "churned" || c.status === "suspended") return "not_open" as const;
        const p = await tx
          .selectFrom("biz_plan")
          .select(["code", "name", "price_vnd", "max_learners", "max_centers"])
          .where("code", "=", b.data.planCode)
          .where("active", "=", true)
          .where("price_vnd", ">", 0)
          .executeTakeFirst();
        if (!p) return "unknown_plan" as const;
        if (use.learners > p.max_learners || use.centers > p.max_centers) return "over_limit" as const;
        const s = await settings(tx);
        if (!s.bank_bin || !s.account_no) return "payments_not_ready" as const;
        // one open 12-month invoice: a new choice replaces the unpaid one
        await tx
          .updateTable("biz_invoice")
          .set({ status: "void", void_reason: "Khách chọn lại gói", updated_at: new Date() })
          .where("customer_org", "=", caller.ctx.orgId)
          .where("term_months", "=", TERM_MONTHS)
          .where("status", "=", "issued")
          .execute();
        const period = day.slice(0, 7);
        const monthly = await tx
          .selectFrom("biz_invoice")
          .select("id")
          .where("customer_org", "=", caller.ctx.orgId)
          .where("period", "=", period)
          .where("status", "<>", "void")
          .executeTakeFirst();
        if (monthly) return "invoice_this_month" as const;
        const n = (await tx.selectFrom("biz_invoice").select("number").where("period", "=", period).execute()).length + 1;
        const number = `${s.invoice_prefix}-${period.replace("-", "")}-${String(n).padStart(3, "0")}`;
        const amount = annualPrice(Number(p.price_vnd), s.annual_discount_pct);
        await tx
          .insertInto("biz_invoice")
          .values({
            org_id: platform!.orgId,
            id: randomUUID(),
            number,
            customer_org: caller.ctx.orgId,
            period,
            plan_code: p.code,
            plan_name: p.name,
            amount_vnd: amount,
            issued_on: day,
            due_on: addDays(day, s.due_days),
            paid_on: null,
            paid_method: null,
            paid_ref: null,
            void_reason: null,
            term_months: TERM_MONTHS,
            created_by: caller.ctx.principalId,
          })
          .execute();
        return { number, amount };
      });
      if (typeof out === "string") return deny(out === "not_customer" ? 404 : out === "payments_not_ready" ? 503 : out === "unknown_plan" ? 422 : 409, out);
      return {
        status: 200,
        body: { ok: true, number: out.number, amountVnd: out.amount },
        audit: { action: "subscription:checkout", resource: { plan: b.data.planCode, invoice: out.number }, outcome: "allowed" as const },
      };
    });
  });
}
