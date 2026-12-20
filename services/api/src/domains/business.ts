/*
 * OGC business management (OGC-ADR-053, owner 20/12): OGC sells to centers.
 *
 * Platform admins only (OGC_PLATFORM_ADMINS who are org admins). Everything is stored in the
 * platform admin's own organization: customers (organizations) with a status and a tiered plan,
 * monthly invoices paid by bank transfer (a VietQR code; the platform admin records the payment),
 * and a revenue report. A customer's usage is read as two COUNTS (learners, centers) in a separate
 * transaction scoped to that customer: no row of a customer's data leaves its organization.
 * Limits only warn in this first round; nothing is blocked.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import type { Api, Caller } from "../server.js";
import { withTenant, type Db, type TenantTx } from "../db.js";
import { vietQrPayload } from "./vietqr.js";
import { payByTransfer } from "./sepay.js";
import { activateIfAnnual } from "./subscription.js";
import type { PlatformRule } from "./setup.js";

const UUID = z.string().uuid();
const Code = z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/);
const Day = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
const Period = z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/);
const Phone = z.string().trim().regex(/^[0-9 +().-]{0,20}$/);

const PlanBody = z.object({
  name: z.string().trim().min(1).max(60),
  priceVnd: z.number().int().min(0).max(1_000_000_000),
  maxLearners: z.number().int().min(1).max(100_000),
  maxCenters: z.number().int().min(1).max(1000),
  description: z.string().trim().max(300).default(""),
  active: z.boolean().default(true),
  sort: z.number().int().min(0).max(1000).default(0),
});
const Status = z.enum(["trial", "active", "suspended", "churned"]);
const CustomerFields = z.object({
  name: z.string().trim().min(2).max(80),
  status: Status,
  planCode: Code.nullable(),
  contactName: z.string().trim().max(120).default(""),
  contactPhone: Phone.default(""),
  contactEmail: z.union([z.literal(""), z.string().trim().toLowerCase().email().max(254)]).default(""),
  taxCode: z.string().trim().regex(/^([0-9]{10}(-[0-9]{3})?)?$/).default(""),
  notes: z.string().trim().max(1000).default(""),
  trialEndsOn: Day.nullable().default(null),
});
const AddCustomer = CustomerFields.extend({ orgId: UUID, startedOn: Day });
const Generate = z.object({ period: Period });
const Pay = z.object({ paidOn: Day, method: z.enum(["transfer", "cash", "other"]), ref: z.string().trim().max(80).default("") });
const Void = z.object({ reason: z.string().trim().min(3).max(200) });
const Settings = z.object({
  bankBin: z.string().regex(/^([0-9]{6})?$/),
  accountNo: z.string().regex(/^[0-9A-Za-z]{0,19}$/),
  accountName: z
    .string()
    .trim()
    .max(50)
    .transform((s) => s.toUpperCase()),
  invoicePrefix: z.string().regex(/^[A-Z0-9]{2,8}$/),
  dueDays: z.number().int().min(0).max(60),
  annualDiscountPct: z.number().int().min(0).max(50).default(0),
});

const vnd = (v: string | number | bigint) => Number(v);
const today = (now: number) => new Date(now + 7 * 3600_000).toISOString().slice(0, 10); // Viet Nam date
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const deny = (action: string, status: number, error: string, resource: Record<string, unknown> = {}) => ({
  status,
  body: { error },
  audit: { action, resource, outcome: "denied" as const, reason: error },
});

export function registerBusiness(
  app: Api,
  db: Db,
  platformRule: PlatformRule,
  signIn?: { orgId: string; orgName: string },
  bank: { sepay: boolean } = { sepay: false },
  platform?: { orgId: string; orgName: string },
): void {
  const allowed = (c: Caller) => platformRule(c.ctx);

  const plans = (tx: TenantTx) =>
    tx
      .selectFrom("biz_plan")
      .select(["code", "name", "price_vnd", "max_learners", "max_centers", "description", "active", "sort"])
      .orderBy("sort")
      .orderBy("price_vnd")
      .execute();
  const settingsOf = async (tx: TenantTx) =>
    (await tx
      .selectFrom("biz_settings")
      .select(["bank_bin", "account_no", "account_name", "invoice_prefix", "due_days", "annual_discount_pct"])
      .executeTakeFirst()) ?? { bank_bin: "", account_no: "", account_name: "", invoice_prefix: "OGC", due_days: 7, annual_discount_pct: 0 };
  const customers = (tx: TenantTx) =>
    tx
      .selectFrom("biz_customer")
      .select([
        "customer_org",
        "name",
        "status",
        "plan_code",
        "contact_name",
        "contact_phone",
        "contact_email",
        "tax_code",
        "notes",
        sql<string>`started_on::text`.as("started_on"),
        sql<string | null>`trial_ends_on::text`.as("trial_ends_on"),
        sql<string | null>`churned_on::text`.as("churned_on"),
        sql<string | null>`paid_until::text`.as("paid_until"),
      ])
      .orderBy("name")
      .execute();

  /** Two counts per customer, each read in that customer's own scope. */
  async function usageOf(caller: Caller, orgIds: string[]) {
    const out = new Map<string, { learners: number; centers: number } | null>();
    for (const org of orgIds) {
      try {
        out.set(
          org,
          await withTenant(db, { orgId: org, principalId: caller.ctx.principalId, requestId: caller.requestId }, async (tx) => {
            const l = await tx.selectFrom("learner").select((e) => e.fn.countAll<string>().as("n")).executeTakeFirstOrThrow();
            const c = await tx.selectFrom("center").select((e) => e.fn.countAll<string>().as("n")).executeTakeFirstOrThrow();
            return { learners: Number(l.n), centers: Number(c.n) };
          }),
        );
      } catch {
        out.set(org, null);
      }
    }
    return out;
  }

  /** Organizations that could become customers: this one, provisioned wizard drafts, public ones. */
  async function candidates(tx: TenantTx, caller: Caller, taken: Set<string>) {
    const m = new Map<string, string | null>();
    // ADR-056: the OGC Platform organization is not a customer; the pilot school is
    if (!platform || caller.ctx.orgId !== platform.orgId) m.set(caller.ctx.orgId, signIn?.orgId === caller.ctx.orgId ? signIn.orgName : null);
    if (signIn && signIn.orgId !== platform?.orgId) m.set(signIn.orgId, signIn.orgName);
    for (const d of await tx.selectFrom("setup_draft").select(["data", "result"]).where("kind", "=", "org").where("state", "=", "done").execute()) {
      const id = (d.result as { orgId?: unknown } | null)?.orgId;
      const name = (d.data as { info?: { name?: unknown } } | null)?.info?.name;
      if (typeof id === "string") m.set(id, typeof name === "string" ? name : null);
    }
    for (const p of await tx.selectFrom("public_org").select(["org_id", "name"]).execute()) if (!m.get(p.org_id)) m.set(p.org_id, p.name);
    return [...m].filter(([id]) => !taken.has(id)).map(([orgId, name]) => ({ orgId, name, self: orgId === caller.ctx.orgId }));
  }

  const invoiceView = (i: {
    id: string;
    number: string;
    customer_org: string;
    period: string;
    plan_code: string;
    plan_name: string;
    amount_vnd: string | number;
    status: string;
    issued_on: string;
    due_on: string;
    paid_on: string | null;
    paid_method: string | null;
    paid_ref: string | null;
    void_reason: string | null;
  }, name: string | undefined, day: string) => ({
    id: i.id,
    number: i.number,
    customerOrg: i.customer_org,
    customerName: name ?? "",
    period: i.period,
    planCode: i.plan_code,
    planName: i.plan_name,
    amountVnd: vnd(i.amount_vnd),
    status: i.status,
    overdue: i.status === "issued" && i.due_on < day,
    issuedOn: i.issued_on,
    dueOn: i.due_on,
    paidOn: i.paid_on,
    paidMethod: i.paid_method,
    paidRef: i.paid_ref,
    voidReason: i.void_reason,
  });
  const invoiceCols = [
    "id",
    "number",
    "customer_org",
    "period",
    "plan_code",
    "plan_name",
    "amount_vnd",
    "status",
    sql<string>`issued_on::text`.as("issued_on"),
    sql<string>`due_on::text`.as("due_on"),
    sql<string | null>`paid_on::text`.as("paid_on"),
    "paid_method",
    "paid_ref",
    "void_reason",
  ] as const;

  // ── overview: plans, customers with usage, candidates, settings, report ─────────────────────
  app.secured("GET", "/v1/business", async (caller, _req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const day = today(caller.now());
    const base = await caller.tenant(async (tx) => {
      const cs = await customers(tx);
      const ps = await plans(tx);
      const inv = await tx.selectFrom("biz_invoice").select(invoiceCols as never).execute() as unknown as Parameters<typeof invoiceView>[0][];
      const unmatched = await tx
        .selectFrom("biz_bank_txn")
        .select((e) => e.fn.countAll<string>().as("n"))
        .where("status", "=", "unmatched")
        .executeTakeFirstOrThrow();
      return {
        cs,
        ps,
        inv,
        unmatched: Number(unmatched.n),
        settings: await settingsOf(tx),
        cand: await candidates(tx, caller, new Set(cs.map((c) => c.customer_org))),
      };
    });
    const usage = await usageOf(caller, base.cs.map((c) => c.customer_org));
    const planOf = new Map(base.ps.map((p) => [p.code, p]));

    // report: the last 12 months (Viet Nam calendar)
    const months: string[] = [];
    {
      const [y, m] = day.slice(0, 7).split("-").map(Number) as [number, number];
      for (let k = 11; k >= 0; k--) {
        const d = new Date(Date.UTC(y, m - 1 - k, 1));
        months.push(d.toISOString().slice(0, 7));
      }
    }
    const live = base.inv.filter((i) => i.status !== "void");
    const report = {
      mrrVnd: base.cs.filter((c) => c.status === "active").reduce((s, c) => s + vnd(planOf.get(c.plan_code ?? "")?.price_vnd ?? 0), 0),
      byStatus: Object.fromEntries((["trial", "active", "suspended", "churned"] as const).map((s) => [s, base.cs.filter((c) => c.status === s).length])),
      outstandingVnd: live.filter((i) => i.status === "issued").reduce((s, i) => s + vnd(i.amount_vnd), 0),
      overdueVnd: live.filter((i) => i.status === "issued" && i.due_on < day).reduce((s, i) => s + vnd(i.amount_vnd), 0),
      months: months.map((p) => ({
        period: p,
        invoicedVnd: live.filter((i) => i.period === p).reduce((s, i) => s + vnd(i.amount_vnd), 0),
        collectedVnd: live.filter((i) => i.status === "paid" && (i.paid_on ?? "").startsWith(p)).reduce((s, i) => s + vnd(i.amount_vnd), 0),
        newCustomers: base.cs.filter((c) => c.started_on.startsWith(p)).length,
        churned: base.cs.filter((c) => (c.churned_on ?? "").startsWith(p)).length,
      })),
    };

    return {
      today: day,
      settings: {
        bankBin: base.settings.bank_bin,
        accountNo: base.settings.account_no,
        accountName: base.settings.account_name,
        invoicePrefix: base.settings.invoice_prefix,
        dueDays: base.settings.due_days,
        annualDiscountPct: base.settings.annual_discount_pct,
      },
      plans: base.ps.map((p) => ({
        code: p.code,
        name: p.name,
        priceVnd: vnd(p.price_vnd),
        maxLearners: p.max_learners,
        maxCenters: p.max_centers,
        description: p.description,
        active: p.active,
        sort: p.sort,
      })),
      customers: base.cs.map((c) => {
        const plan = c.plan_code ? planOf.get(c.plan_code) : undefined;
        const u = usage.get(c.customer_org) ?? null;
        const mine = live.filter((i) => i.customer_org === c.customer_org && i.status === "issued");
        return {
          orgId: c.customer_org,
          name: c.name,
          status: c.status,
          planCode: c.plan_code,
          contactName: c.contact_name,
          contactPhone: c.contact_phone,
          contactEmail: c.contact_email,
          taxCode: c.tax_code,
          notes: c.notes,
          startedOn: c.started_on,
          trialEndsOn: c.trial_ends_on,
          churnedOn: c.churned_on,
          paidUntil: c.paid_until,
          usage: u,
          overLimit: !!(u && plan && (u.learners > plan.max_learners || u.centers > plan.max_centers)),
          trialEnded: c.status === "trial" && !!c.trial_ends_on && c.trial_ends_on < day,
          outstandingVnd: mine.reduce((s, i) => s + vnd(i.amount_vnd), 0),
          overdue: mine.some((i) => i.due_on < day),
        };
      }),
      candidates: base.cand,
      bank: { sepay: bank.sepay, unmatched: base.unmatched },
      report,
    };
  });

  // ── plans ───────────────────────────────────────────────────────────────────────────────────
  app.secured("PUT", "/v1/business/plans/:code", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const code = Code.safeParse((req.params as { code?: string }).code);
    const b = PlanBody.safeParse(req.body);
    if (!code.success || !b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`PUT /v1/business/plans/${code.data}`, b.data, async (tx) => {
      const v = b.data;
      const row = {
        name: v.name,
        price_vnd: v.priceVnd,
        max_learners: v.maxLearners,
        max_centers: v.maxCenters,
        description: v.description,
        active: v.active,
        sort: v.sort,
        updated_by: caller.ctx.principalId,
        updated_at: new Date(),
      };
      await tx
        .insertInto("biz_plan")
        .values({ org_id: caller.ctx.orgId, code: code.data, ...row })
        .onConflict((oc) => oc.columns(["org_id", "code"]).doUpdateSet(row))
        .execute();
      return { status: 200, body: { ok: true, code: code.data }, audit: { action: "business:plan", resource: { code: code.data }, outcome: "allowed", after: v } };
    });
  });

  // ── customers ───────────────────────────────────────────────────────────────────────────────
  app.secured("POST", "/v1/business/customers", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const b = AddCustomer.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>("POST /v1/business/customers", b.data, async (tx) => {
      const v = b.data;
      const known = await candidates(tx, caller, new Set());
      if (!known.some((k) => k.orgId === v.orgId)) return deny("business:customer-add", 404, "unknown_org", { org: v.orgId });
      if (await tx.selectFrom("biz_customer").select("customer_org").where("customer_org", "=", v.orgId).executeTakeFirst())
        return deny("business:customer-add", 409, "already_customer", { org: v.orgId });
      if (v.planCode && !(await tx.selectFrom("biz_plan").select("code").where("code", "=", v.planCode).executeTakeFirst()))
        return deny("business:customer-add", 422, "unknown_plan", { org: v.orgId });
      await tx
        .insertInto("biz_customer")
        .values({
          org_id: caller.ctx.orgId,
          customer_org: v.orgId,
          name: v.name,
          status: v.status,
          plan_code: v.planCode,
          contact_name: v.contactName,
          contact_phone: v.contactPhone,
          contact_email: v.contactEmail,
          tax_code: v.taxCode,
          notes: v.notes,
          started_on: v.startedOn,
          trial_ends_on: v.trialEndsOn,
          churned_on: v.status === "churned" ? today(caller.now()) : null,
          created_by: caller.ctx.principalId,
        })
        .execute();
      return { status: 201, body: { ok: true, orgId: v.orgId }, audit: { action: "business:customer-add", resource: { org: v.orgId }, outcome: "allowed", after: { status: v.status, plan: v.planCode } } };
    });
  });

  app.secured("PUT", "/v1/business/customers/:org", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const org = UUID.safeParse((req.params as { org?: string }).org);
    const b = CustomerFields.safeParse(req.body);
    if (!org.success || !b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`PUT /v1/business/customers/${org.data}`, b.data, async (tx) => {
      const v = b.data;
      const prev = await tx.selectFrom("biz_customer").select(["status", "plan_code"]).where("customer_org", "=", org.data).executeTakeFirst();
      if (!prev) return deny("business:customer", 404, "unknown_customer", { org: org.data });
      if (v.planCode && !(await tx.selectFrom("biz_plan").select("code").where("code", "=", v.planCode).executeTakeFirst()))
        return deny("business:customer", 422, "unknown_plan", { org: org.data });
      await tx
        .updateTable("biz_customer")
        .set({
          name: v.name,
          status: v.status,
          plan_code: v.planCode,
          contact_name: v.contactName,
          contact_phone: v.contactPhone,
          contact_email: v.contactEmail,
          tax_code: v.taxCode,
          notes: v.notes,
          trial_ends_on: v.trialEndsOn,
          // churned: the day it happened; back from churned: cleared
          ...(v.status === "churned" && prev.status !== "churned" ? { churned_on: today(caller.now()) } : {}),
          ...(v.status !== "churned" ? { churned_on: null } : {}),
          updated_at: new Date(),
        })
        .where("customer_org", "=", org.data)
        .execute();
      return {
        status: 200,
        body: { ok: true },
        audit: { action: "business:customer", resource: { org: org.data }, outcome: "allowed", before: prev, after: { status: v.status, plan: v.planCode } },
      };
    });
  });

  // ── invoices ────────────────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/business/invoices", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const q = req.query as { period?: string; status?: string; customer?: string };
    const period = q.period ? Period.safeParse(q.period) : null;
    if (period && !period.success) return reply.code(400).send({ error: "bad_request" });
    const day = today(caller.now());
    return caller.tenant(async (tx) => {
      let s = tx.selectFrom("biz_invoice").select(invoiceCols as never);
      if (period?.success) s = s.where("period", "=", period.data);
      if (q.status && ["issued", "paid", "void"].includes(q.status)) s = s.where("status", "=", q.status as "issued");
      if (q.customer && UUID.safeParse(q.customer).success) s = s.where("customer_org", "=", q.customer);
      const rows = (await s.orderBy("period", "desc").orderBy("number").limit(500).execute()) as unknown as Parameters<typeof invoiceView>[0][];
      const names = new Map((await tx.selectFrom("biz_customer").select(["customer_org", "name"]).execute()).map((c) => [c.customer_org, c.name]));
      return { invoices: rows.map((r) => invoiceView(r, names.get(r.customer_org), day)) };
    });
  });

  // One invoice, with its VietQR payload when the bank account is set and it is unpaid.
  app.secured("GET", "/v1/business/invoices/:id", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const id = UUID.safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "bad_request" });
    const day = today(caller.now());
    const r = await caller.tenant(async (tx) => {
      const inv = (await tx.selectFrom("biz_invoice").select(invoiceCols as never).where("id", "=", id.data).executeTakeFirst()) as unknown as
        | Parameters<typeof invoiceView>[0]
        | undefined;
      if (!inv) return null;
      const c = await tx
        .selectFrom("biz_customer")
        .select(["name", "contact_name", "tax_code", "contact_email"])
        .where("customer_org", "=", inv.customer_org)
        .executeTakeFirst();
      return { inv, c, s: await settingsOf(tx) };
    });
    if (!r) return reply.code(404).send({ error: "unknown_invoice" });
    const v = invoiceView(r.inv, r.c?.name, day);
    const bankReady = !!(r.s.bank_bin && r.s.account_no);
    return {
      ...v,
      customer: { name: r.c?.name ?? "", contactName: r.c?.contact_name ?? "", taxCode: r.c?.tax_code ?? "", email: r.c?.contact_email ?? "" },
      bank: { bin: r.s.bank_bin, accountNo: r.s.account_no, accountName: r.s.account_name },
      vietqr: bankReady && v.status === "issued" ? vietQrPayload({ bin: r.s.bank_bin, account: r.s.account_no, amount: v.amountVnd, purpose: v.number }) : null,
    };
  });

  // Issue the month's invoices: one per ACTIVE customer with a plan; existing ones are kept.
  app.secured("POST", "/v1/business/invoices/generate", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const b = Generate.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>("POST /v1/business/invoices/generate", b.data, async (tx) => {
      const day = today(caller.now());
      const s = await settingsOf(tx);
      // a customer whose 12-month plan covers the month gets no monthly invoice (ADR-058)
      const cs = (await customers(tx)).filter((c) => c.status === "active" && c.plan_code && !(c.paid_until && c.paid_until >= `${b.data.period}-01`));
      const planOf = new Map((await plans(tx)).map((p) => [p.code, p]));
      const existing = new Set(
        (await tx.selectFrom("biz_invoice").select("customer_org").where("period", "=", b.data.period).where("status", "<>", "void").execute()).map((r) => r.customer_org),
      );
      const used = (await tx.selectFrom("biz_invoice").select("number").where("period", "=", b.data.period).execute()).length;
      let n = used;
      const created: string[] = [];
      for (const c of cs) {
        if (existing.has(c.customer_org)) continue;
        const p = planOf.get(c.plan_code!);
        if (!p) continue;
        n += 1;
        const number = `${s.invoice_prefix}-${b.data.period.replace("-", "")}-${String(n).padStart(3, "0")}`;
        await tx
          .insertInto("biz_invoice")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            number,
            customer_org: c.customer_org,
            period: b.data.period,
            plan_code: p.code,
            plan_name: p.name,
            amount_vnd: vnd(p.price_vnd),
            issued_on: day,
            due_on: addDays(day, s.due_days),
            paid_on: null,
            paid_method: null,
            paid_ref: null,
            void_reason: null,
            created_by: caller.ctx.principalId,
          })
          .execute();
        created.push(number);
      }
      return {
        status: 200,
        body: { ok: true, created: created.length, numbers: created, skipped: cs.length - created.length },
        audit: { action: "business:invoices-generate", resource: { period: b.data.period }, outcome: "allowed", after: { created: created.length } },
      };
    });
  });

  app.secured("POST", "/v1/business/invoices/:id/pay", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const id = UUID.safeParse((req.params as { id?: string }).id);
    const b = Pay.safeParse(req.body);
    if (!id.success || !b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`POST /v1/business/invoices/${id.data}/pay`, b.data, async (tx) => {
      const r = await tx
        .updateTable("biz_invoice")
        .set({ status: "paid", paid_on: b.data.paidOn, paid_method: b.data.method, paid_ref: b.data.ref || null, updated_at: new Date() })
        .where("id", "=", id.data)
        .where("status", "=", "issued")
        .executeTakeFirst();
      if (Number(r.numUpdatedRows) === 0) return deny("business:invoice-pay", 409, "not_payable", { id: id.data });
      await activateIfAnnual(tx, id.data); // ADR-058
      return { status: 200, body: { ok: true }, audit: { action: "business:invoice-pay", resource: { id: id.data }, outcome: "allowed", after: { paidOn: b.data.paidOn, method: b.data.method } } };
    });
  });

  app.secured("POST", "/v1/business/invoices/:id/void", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const id = UUID.safeParse((req.params as { id?: string }).id);
    const b = Void.safeParse(req.body);
    if (!id.success || !b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`POST /v1/business/invoices/${id.data}/void`, b.data, async (tx) => {
      const r = await tx
        .updateTable("biz_invoice")
        .set({ status: "void", void_reason: b.data.reason, updated_at: new Date() })
        .where("id", "=", id.data)
        .where("status", "=", "issued")
        .executeTakeFirst();
      if (Number(r.numUpdatedRows) === 0) return deny("business:invoice-void", 409, "not_voidable", { id: id.data });
      return { status: 200, body: { ok: true }, audit: { action: "business:invoice-void", resource: { id: id.data }, outcome: "allowed", after: { reason: b.data.reason } } };
    });
  });

  // ── bank transactions from SePay (ADR-054) ──────────────────────────────────────────────────
  app.secured("GET", "/v1/business/bank-txns", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const status = String((req.query as { status?: string }).status ?? "");
    return caller.tenant(async (tx) => {
      let q = tx
        .selectFrom("biz_bank_txn")
        .leftJoin("biz_invoice", (j) => j.onRef("biz_invoice.id", "=", "biz_bank_txn.invoice_id").onRef("biz_invoice.org_id", "=", "biz_bank_txn.org_id"))
        .select([
          "biz_bank_txn.id",
          sql<string>`to_char(biz_bank_txn.txn_at, 'YYYY-MM-DD HH24:MI')`.as("txn_at"),
          "biz_bank_txn.gateway",
          "biz_bank_txn.amount_vnd",
          "biz_bank_txn.content",
          "biz_bank_txn.reference",
          "biz_bank_txn.status",
          "biz_bank_txn.reason",
          "biz_bank_txn.invoice_id",
          "biz_invoice.number",
        ]);
      if (["matched", "unmatched", "assigned", "ignored"].includes(status)) q = q.where("biz_bank_txn.status", "=", status as "unmatched");
      const rows = await q.orderBy("biz_bank_txn.txn_at", "desc").limit(200).execute();
      return {
        txns: rows.map((r) => ({
          id: r.id,
          txnAt: r.txn_at,
          gateway: r.gateway,
          amountVnd: vnd(r.amount_vnd),
          content: r.content,
          reference: r.reference,
          status: r.status,
          reason: r.reason,
          invoiceId: r.invoice_id,
          invoiceNumber: r.number ?? null,
        })),
      };
    });
  });

  // The platform admin decides: this transfer pays that invoice (any unpaid one).
  app.secured("POST", "/v1/business/bank-txns/:id/assign", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const id = UUID.safeParse((req.params as { id?: string }).id);
    const b = z.object({ invoiceId: UUID }).safeParse(req.body);
    if (!id.success || !b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`POST /v1/business/bank-txns/${id.data}/assign`, b.data, async (tx) => {
      const t = await tx
        .selectFrom("biz_bank_txn")
        .select(["status", "reference", "provider_id", sql<string>`to_char(txn_at, 'YYYY-MM-DD')`.as("day")])
        .where("id", "=", id.data)
        .executeTakeFirst();
      if (!t || t.status !== "unmatched") return deny("business:bank-txn-assign", 409, "not_open", { txn: id.data });
      if (!(await payByTransfer(tx, b.data.invoiceId, t.day, `SePay ${t.reference || t.provider_id}`)))
        return deny("business:bank-txn-assign", 409, "not_payable", { txn: id.data, invoice: b.data.invoiceId });
      await tx
        .updateTable("biz_bank_txn")
        .set({ status: "assigned", invoice_id: b.data.invoiceId, handled_by: caller.ctx.principalId, updated_at: new Date() })
        .where("id", "=", id.data)
        .execute();
      return { status: 200, body: { ok: true }, audit: { action: "business:bank-txn-assign", resource: { txn: id.data, invoice: b.data.invoiceId }, outcome: "allowed" } };
    });
  });

  app.secured("POST", "/v1/business/bank-txns/:id/ignore", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const id = UUID.safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`POST /v1/business/bank-txns/${id.data}/ignore`, {}, async (tx) => {
      const r = await tx
        .updateTable("biz_bank_txn")
        .set({ status: "ignored", handled_by: caller.ctx.principalId, updated_at: new Date() })
        .where("id", "=", id.data)
        .where("status", "=", "unmatched")
        .executeTakeFirst();
      if (Number(r.numUpdatedRows) === 0) return deny("business:bank-txn-ignore", 409, "not_open", { txn: id.data });
      return { status: 200, body: { ok: true }, audit: { action: "business:bank-txn-ignore", resource: { txn: id.data }, outcome: "allowed" } };
    });
  });

  // ── settings ────────────────────────────────────────────────────────────────────────────────
  app.secured("PUT", "/v1/business/settings", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const b = Settings.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    if (!!b.data.bankBin !== !!b.data.accountNo) return reply.code(400).send({ error: "bank_incomplete" });
    await caller.write<unknown>("PUT /v1/business/settings", b.data, async (tx) => {
      const v = b.data;
      const row = {
        bank_bin: v.bankBin,
        account_no: v.accountNo,
        account_name: v.accountName,
        invoice_prefix: v.invoicePrefix,
        due_days: v.dueDays,
        annual_discount_pct: v.annualDiscountPct,
        updated_by: caller.ctx.principalId,
        updated_at: new Date(),
      };
      await tx
        .insertInto("biz_settings")
        .values({ org_id: caller.ctx.orgId, ...row })
        .onConflict((oc) => oc.column("org_id").doUpdateSet(row))
        .execute();
      return { status: 200, body: { ok: true }, audit: { action: "business:settings", resource: {}, outcome: "allowed", after: { bankSet: !!v.accountNo, prefix: v.invoicePrefix, dueDays: v.dueDays } } };
    });
  });
}
