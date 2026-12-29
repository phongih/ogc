/*
 * K12-4d (owner 29/12): a K-12 school's fees for the year, on OGC's existing invoices.
 *  - Items: per school year (a programme's year) and grades: category, name, amount, the
 *    instalment ("đợt") they belong to, due date; optional extras billed only to learners signed
 *    up. Staff with billing:manage propose; an org admin approves, rejects or retires — never
 *    their own proposal; only approved items are billed; an approved item is never edited.
 *  - Discounts: per learner and year, percent or an amount over the year, on tuition or on all
 *    items, with a reason; proposed and approved the same way.
 *  - Generate: for a year and an instalment, one invoice per learner with every approved item
 *    of that instalment for their grade (extras only if signed up), discounts applied, an item
 *    never billed twice to a learner (unless the invoice was voided). A dry run shows the plan.
 *    Invoices, payments, VietQR, SePay and the families' Tuition page are the existing ones.
 * Learned from EduOS's fee schedules (code read only, no data).
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  authorize,
  SCHOOL_FEE_CATEGORIES,
  type SchoolFeeDiscount,
  type SchoolFeeGenerate,
  type SchoolFeeImportResult,
  type SchoolFeeInvoicePlan,
  type SchoolFeeItem,
  type SchoolFeeOptins,
  type SchoolFeesView,
} from "@ogc/contracts";
import type { AuditEntry } from "../audit.js";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { lockBilling, MIN_DAYS_TO_PAY } from "./billing.js";

const DAY = 86_400_000;
const vnDay = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
const ymd = (d: Date | string) =>
  typeof d === "string"
    ? d.slice(0, 10)
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const mayManage = (c: Caller) =>
  c.ctx.role === "staff" && authorize(c.ctx, "billing:manage", { orgId: c.ctx.orgId }).allow;
const mayApprove = (c: Caller) => c.ctx.role === "staff" && !!c.ctx.orgAdmin;

async function nameOf(tx: TenantTx, c: Caller) {
  return (
    (
      await tx
        .selectFrom("staff_member")
        .select("display_name")
        .where("principal_id", "=", c.ctx.principalId)
        .executeTakeFirst()
    )?.display_name ?? c.ctx.principalId
  );
}

type Item = Omit<SchoolFeeItem, "mine" | "signedUp" | "invoiced"> & { proposedById: string };
async function itemsOf(tx: TenantTx, yearId: string): Promise<Item[]> {
  return (
    await tx
      .selectFrom("k12_fee_item")
      .selectAll()
      .where("year_id", "=", yearId)
      .orderBy("due_date")
      .orderBy("name")
      .execute()
  ).map((r) => ({
    id: r.id,
    yearId: r.year_id,
    gradeIds: r.grade_ids ?? [],
    category: r.category as SchoolFeeItem["category"],
    name: r.name,
    amountVnd: Number(r.amount_vnd),
    period: r.period,
    dueDate: ymd(r.due_date),
    optional: r.optional,
    status: r.status,
    proposedBy: r.proposed_by_name,
    proposedById: r.proposed_by,
  }));
}

/** the learners enrolled in a year, with their grade */
async function enrolledIn(tx: TenantTx, yearId: string) {
  return (
    await sql<{ id: string; name: string; grade_id: string | null; grade: string | null }>`
      select l.id, l.display_name as name, e.grade_id, g.label as grade
        from k12_enrolment e join learner l on l.id = e.learner_id
        left join k12_grade g on g.id = e.grade_id
       where e.year_id = ${yearId}
       order by g.number nulls last, l.display_name`.execute(tx)
  ).rows;
}

/** the items each learner of the year is billed for an instalment, with discounts applied */
async function plan(
  tx: TenantTx,
  yearId: string,
  period: string,
): Promise<{
  invoices: SchoolFeeInvoicePlan[];
  held: SchoolFeeGenerate["held"];
}> {
  const items = (await itemsOf(tx, yearId)).filter(
    (i) => i.status === "approved" && i.period === period,
  );
  const learners = await enrolledIn(tx, yearId);
  const optins = new Set(
    (
      await tx
        .selectFrom("k12_fee_optin")
        .select(["item_id", "learner_id"])
        .where(
          "item_id",
          "in",
          items.length ? items.map((i) => i.id) : ["00000000-0000-0000-0000-000000000000"],
        )
        .execute()
    ).map((o) => `${o.item_id}:${o.learner_id}`),
  );
  const billed = new Set(
    (
      await sql<{ k: string }>`
        select l.k12_item_id || ':' || i.learner_id as k
          from invoice_line l join invoice i on i.id = l.invoice_id
         where l.k12_item_id is not null and i.voided_at is null`.execute(tx)
    ).rows.map((r) => r.k),
  );
  const discounts = await tx
    .selectFrom("k12_fee_discount")
    .selectAll()
    .where("year_id", "=", yearId)
    .where("status", "=", "approved")
    .execute();
  // an amount off over the year: what is left of it after earlier invoices
  const usedOff = new Map(
    (
      await sql<{ learner_id: string; off: string }>`
        select i.learner_id, coalesce(sum(f.amount_vnd - l.amount_vnd), 0) as off
          from invoice_line l join invoice i on i.id = l.invoice_id
          join k12_fee_item f on f.id = l.k12_item_id
         where i.voided_at is null and f.year_id = ${yearId}
         group by i.learner_id`.execute(tx)
    ).rows.map((r) => [r.learner_id, Number(r.off)]),
  );
  const invoices: SchoolFeeInvoicePlan[] = [];
  const held: SchoolFeeGenerate["held"] = [];
  for (const l of learners) {
    const mine = items.filter(
      (i) =>
        (!i.gradeIds.length || (l.grade_id !== null && i.gradeIds.includes(l.grade_id))) &&
        (!i.optional || optins.has(`${i.id}:${l.id}`)),
    );
    const fresh = mine.filter((i) => !billed.has(`${i.id}:${l.id}`));
    if (!mine.length) continue;
    if (!fresh.length) {
      held.push({ learnerId: l.id, name: l.name, reason: "already_invoiced" });
      continue;
    }
    const lines = fresh.map((i) => ({
      itemId: i.id,
      name: i.name,
      category: i.category,
      amountVnd: i.amountVnd,
      discountVnd: 0,
    }));
    for (const d of discounts.filter((x) => x.learner_id === l.id)) {
      const applies = lines.filter((x) => d.applies_to === "all" || x.category === "tuition");
      if (d.kind === "percent")
        for (const x of applies)
          x.discountVnd += Math.round(((x.amountVnd - x.discountVnd) * Number(d.value)) / 100);
      else {
        let left = Math.max(0, Number(d.value) - (usedOff.get(l.id) ?? 0));
        for (const x of applies) {
          const off = Math.min(left, x.amountVnd - x.discountVnd);
          x.discountVnd += off;
          left -= off;
        }
      }
    }
    const kept = lines.filter((x) => x.amountVnd - x.discountVnd > 0);
    if (!kept.length) {
      held.push({ learnerId: l.id, name: l.name, reason: "fully_discounted" });
      continue;
    }
    invoices.push({
      learnerId: l.id,
      name: l.name,
      grade: l.grade,
      lines: kept.map(({ itemId, name, amountVnd, discountVnd }) => ({
        itemId,
        name,
        amountVnd,
        discountVnd,
      })),
      totalVnd: kept.reduce((t, x) => t + x.amountVnd - x.discountVnd, 0),
    });
  }
  return { invoices, held };
}

export function registerSchoolFees(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  type Out = { status: number; body: unknown; audit: AuditEntry };
  const run = (
    url: string,
    step: string,
    fn: (
      tx: TenantTx,
      caller: Caller,
      body: Record<string, unknown>,
      params: Record<string, string>,
    ) => Promise<Out | ({ ok: true } & Record<string, unknown>)>,
  ) =>
    app.secured("POST", url, async (caller, req, reply) => {
      if (!(await isK12(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
      const body = (req.body ?? {}) as Record<string, unknown>;
      const params = req.params as Record<string, string>;
      await caller.write<unknown>(`POST ${url}`, { params, body }, async (tx) => {
        await lockBilling(tx, caller.ctx.orgId);
        const r = await fn(tx, caller, body, params);
        if ("status" in r && typeof r.status === "number" && "audit" in r) return r as Out;
        return {
          status: 200,
          body: r,
          audit: {
            action: "billing:manage",
            resource: { step, ...params },
            outcome: "allowed",
            after: body,
          },
        };
      });
    });
  const no = (step: string, reason: string, status = 422): Out => ({
    status,
    body: { ok: false, reason },
    audit: { action: "billing:manage", resource: { step }, outcome: "denied", reason },
  });

  // ── the year's fee items and discounts ─────────────────────────────────────────────────────
  app.secured("GET", "/v1/school-fees", async (caller, req, reply) => {
    if (!(await isK12(caller)) || (!mayManage(caller) && !mayApprove(caller)))
      return reply.code(404).send({ error: "not_found" });
    const q = (req.query ?? {}) as { year?: string };
    return caller.tenant(async (tx): Promise<SchoolFeesView> => {
      const years = (
        await sql<{ id: string; label: string; programme: string }>`
          select y.id, y.label, g.name as programme from k12_year y join k12_programme g on g.id = y.programme_id
           where y.is_current or y.starts_on > now() order by g.sort, g.name, y.starts_on`.execute(
          tx,
        )
      ).rows;
      const year = years.find((y) => y.id === q.year) ?? years[0];
      if (!year)
        return {
          years: [],
          yearId: null,
          grades: [],
          items: [],
          discounts: [],
          periods: [],
          canPropose: mayManage(caller),
          canApprove: mayApprove(caller),
        };
      const grades = (
        await sql<{ id: string; label: string; number: number }>`
          select gr.id, gr.label, gr.number from k12_grade gr join k12_year y on y.programme_id = gr.programme_id
           where y.id = ${year.id} order by gr.number`.execute(tx)
      ).rows;
      const items = await itemsOf(tx, year.id);
      const counts = new Map(
        (
          await sql<{ item_id: string; n: number }>`
            select item_id, count(*)::int as n from k12_fee_optin
             where item_id = any(${items.length ? items.map((i) => i.id) : ["00000000-0000-0000-0000-000000000000"]}::uuid[])
             group by item_id`.execute(tx)
        ).rows.map((r) => [r.item_id, r.n]),
      );
      const invoiced = new Map(
        (
          await sql<{ item_id: string; n: number }>`
            select l.k12_item_id as item_id, count(distinct i.learner_id)::int as n
              from invoice_line l join invoice i on i.id = l.invoice_id
             where i.voided_at is null and l.k12_item_id = any(${items.length ? items.map((i) => i.id) : ["00000000-0000-0000-0000-000000000000"]}::uuid[])
             group by l.k12_item_id`.execute(tx)
        ).rows.map((r) => [r.item_id, r.n]),
      );
      const discounts = await sql<{
        id: string;
        learner_id: string;
        name: string;
        kind: "percent" | "amount";
        value: string;
        applies_to: "tuition" | "all";
        reason: SchoolFeeDiscount["reason"];
        note: string | null;
        status: SchoolFeeDiscount["status"];
        proposed_by: string;
        proposed_by_name: string;
      }>`
        select d.*, l.display_name as name from k12_fee_discount d join learner l on l.id = d.learner_id
         where d.year_id = ${year.id} order by case d.status when 'pending' then 0 when 'approved' then 1 else 2 end, l.display_name`.execute(
        tx,
      );
      const me = caller.ctx.principalId;
      return {
        years,
        yearId: year.id,
        grades,
        items: items.map(({ proposedById, ...i }) => ({
          ...i,
          mine: proposedById === me,
          signedUp: counts.get(i.id) ?? 0,
          invoiced: invoiced.get(i.id) ?? 0,
        })),
        discounts: discounts.rows.map((d) => ({
          id: d.id,
          learnerId: d.learner_id,
          learnerName: d.name,
          kind: d.kind,
          value: Number(d.value),
          appliesTo: d.applies_to,
          reason: d.reason,
          note: d.note,
          status: d.status,
          proposedBy: d.proposed_by_name,
          mine: d.proposed_by === me,
        })),
        periods: [...new Set(items.filter((i) => i.status === "approved").map((i) => i.period))],
        canPropose: mayManage(caller),
        canApprove: mayApprove(caller),
      };
    });
  });

  const ItemBody = z
    .object({
      yearId: z.string().uuid(),
      gradeIds: z.array(z.string().uuid()).max(20),
      category: z.enum(SCHOOL_FEE_CATEGORIES),
      name: z.string().trim().min(1).max(160),
      amountVnd: z.number().int().min(1000).max(2_000_000_000),
      period: z.string().trim().min(1).max(40),
      dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      optional: z.boolean(),
    })
    .strict();
  run("/v1/school-fees/items", "fee-item", async (tx, caller, body) => {
    if (!mayManage(caller)) return no("fee-item", "not_allowed", 403);
    const B = ItemBody.safeParse(body);
    if (!B.success) return no("fee-item", "invalid", 400);
    const b = B.data;
    const grades = (
      await sql<{ id: string }>`
        select gr.id from k12_grade gr join k12_year y on y.programme_id = gr.programme_id where y.id = ${b.yearId}`.execute(
        tx,
      )
    ).rows.map((g) => g.id);
    if (
      !grades.length &&
      !(await tx.selectFrom("k12_year").select("id").where("id", "=", b.yearId).executeTakeFirst())
    )
      return no("fee-item", "not_found", 404);
    if (b.gradeIds.some((g) => !grades.includes(g))) return no("fee-item", "unknown_grade");
    const id = randomUUID();
    await tx
      .insertInto("k12_fee_item")
      .values({
        org_id: caller.ctx.orgId,
        id,
        year_id: b.yearId,
        grade_ids: b.gradeIds,
        category: b.category,
        name: b.name,
        amount_vnd: b.amountVnd,
        period: b.period,
        due_date: b.dueDate,
        optional: b.optional,
        status: "pending",
        proposed_by: caller.ctx.principalId,
        proposed_by_name: await nameOf(tx, caller),
        proposed_at: new Date(caller.now()),
        decided_by: null,
        decided_at: null,
      })
      .execute();
    return { ok: true, id };
  });

  // ── K12-4e: a whole fee schedule from Excel (read in the browser), proposed in one go ─────────
  const sameItem = (a: { name: string; period: string; gradeIds: string[] }, b: typeof a) =>
    a.name.toLowerCase() === b.name.toLowerCase() &&
    a.period.toLowerCase() === b.period.toLowerCase() &&
    [...a.gradeIds].sort().join() === [...b.gradeIds].sort().join();
  run("/v1/school-fees/import", "fee-import", async (tx, caller, body) => {
    if (!mayManage(caller)) return no("fee-import", "not_allowed", 403);
    const B = z
      .object({
        yearId: z.string().uuid(),
        items: z.array(z.unknown()).min(1).max(300),
        dryRun: z.boolean(),
      })
      .strict()
      .safeParse(body);
    if (!B.success) return no("fee-import", "invalid", 400);
    const { yearId, items, dryRun } = B.data;
    if (!(await tx.selectFrom("k12_year").select("id").where("id", "=", yearId).executeTakeFirst()))
      return no("fee-import", "not_found", 404);
    const grades = (
      await sql<{ id: string }>`
        select gr.id from k12_grade gr join k12_year y on y.programme_id = gr.programme_id where y.id = ${yearId}`.execute(
        tx,
      )
    ).rows.map((g) => g.id);
    const have = (await itemsOf(tx, yearId)).filter(
      (i) => i.status === "pending" || i.status === "approved",
    );
    const taken: { name: string; period: string; gradeIds: string[] }[] = [];
    const rows: SchoolFeeImportResult["rows"] = [];
    const add: z.infer<typeof ItemBody>[] = [];
    for (const raw of items) {
      const P = ItemBody.safeParse({ ...(raw as object), yearId });
      if (!P.success) {
        rows.push({ status: "invalid", reason: "invalid" });
        continue;
      }
      const b = P.data;
      if (b.gradeIds.some((g) => !grades.includes(g))) {
        rows.push({ status: "invalid", reason: "unknown_grade" });
        continue;
      }
      if (have.some((h) => sameItem(h, b))) {
        rows.push({ status: "exists" });
        continue;
      }
      if (taken.some((t) => sameItem(t, b))) {
        rows.push({ status: "duplicate" });
        continue;
      }
      taken.push(b);
      add.push(b);
      rows.push({ status: "new" });
    }
    if (!dryRun && add.length) {
      const by = await nameOf(tx, caller);
      await tx
        .insertInto("k12_fee_item")
        .values(
          add.map((b) => ({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            year_id: yearId,
            grade_ids: b.gradeIds,
            category: b.category,
            name: b.name,
            amount_vnd: b.amountVnd,
            period: b.period,
            due_date: b.dueDate,
            optional: b.optional,
            status: "pending" as const,
            proposed_by: caller.ctx.principalId,
            proposed_by_name: by,
            proposed_at: new Date(caller.now()),
            decided_by: null,
            decided_at: null,
          })),
        )
        .execute();
    }
    const out: SchoolFeeImportResult = { dryRun, rows, created: dryRun ? 0 : add.length };
    if (dryRun) return { ok: true, ...out };
    return {
      status: 200,
      body: { ok: true, ...out },
      audit: {
        action: "billing:manage",
        resource: { step: "fee-import", yearId },
        outcome: "allowed",
        after: { created: add.length, skipped: rows.length - add.length },
      },
    };
  });

  /** an org admin approves every item of the year proposed by someone else and still pending */
  run("/v1/school-fees/approve-pending", "fee-items-approve", async (tx, caller, body) => {
    if (!mayApprove(caller)) return no("fee-items-approve", "not_org_admin", 403);
    const B = z.object({ yearId: z.string().uuid() }).strict().safeParse(body);
    if (!B.success) return no("fee-items-approve", "invalid", 400);
    const r = await tx
      .updateTable("k12_fee_item")
      .set({
        status: "approved",
        decided_by: caller.ctx.principalId,
        decided_at: new Date(caller.now()),
      })
      .where("year_id", "=", B.data.yearId)
      .where("status", "=", "pending")
      .where("proposed_by", "<>", caller.ctx.principalId)
      .executeTakeFirst();
    return { ok: true, approved: Number(r.numUpdatedRows) };
  });

  /** an org admin decides on an item or a discount — never their own proposal */
  for (const table of ["items", "discounts"] as const)
    run(`/v1/school-fees/${table}/:id/:verb`, `fee-${table}`, async (tx, caller, _b, p) => {
      const step = `fee-${table}`;
      if (!mayApprove(caller)) return no(step, "not_org_admin", 403);
      const verb = p.verb;
      if (!["approve", "reject", "retire"].includes(verb)) return no(step, "invalid", 400);
      if (!z.string().uuid().safeParse(p.id).success) return no(step, "invalid", 400);
      const t = table === "items" ? "k12_fee_item" : "k12_fee_discount";
      const r = await tx
        .selectFrom(t)
        .select(["status", "proposed_by"])
        .where("id", "=", p.id)
        .executeTakeFirst();
      if (!r) return no(step, "not_found", 404);
      if (verb === "retire" ? r.status !== "approved" : r.status !== "pending")
        return no(step, "invalid_step", 409);
      if (verb === "approve" && r.proposed_by === caller.ctx.principalId)
        return no(step, "own_proposal", 403);
      await tx
        .updateTable(t)
        .set({
          status: verb === "approve" ? "approved" : verb === "reject" ? "rejected" : "retired",
          decided_by: caller.ctx.principalId,
          decided_at: new Date(caller.now()),
        })
        .where("id", "=", p.id)
        .execute();
      return { ok: true };
    });

  // ── sign-ups for optional extras ───────────────────────────────────────────────────────────
  app.secured("GET", "/v1/school-fees/items/:id/optins", async (caller, req, reply) => {
    if (!(await isK12(caller)) || !mayManage(caller))
      return reply.code(404).send({ error: "not_found" });
    const id = String((req.params as { id: string }).id);
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: "invalid" });
    const out = await caller.tenant(async (tx): Promise<SchoolFeeOptins | null> => {
      const item =
        (await tx.selectFrom("k12_fee_item").selectAll().where("id", "=", id).executeTakeFirst()) ??
        null;
      if (!item || !item.optional) return null;
      const on = new Set(
        (
          await tx
            .selectFrom("k12_fee_optin")
            .select("learner_id")
            .where("item_id", "=", id)
            .execute()
        ).map((o) => o.learner_id),
      );
      const gs = item.grade_ids ?? [];
      return {
        item: { id: item.id, name: item.name },
        learners: (await enrolledIn(tx, item.year_id))
          .filter((l) => !gs.length || (l.grade_id !== null && gs.includes(l.grade_id)))
          .map((l) => ({ id: l.id, name: l.name, grade: l.grade, signedUp: on.has(l.id) })),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });
  const OptinBody = z
    .object({
      itemId: z.string().uuid(),
      learnerIds: z.array(z.string().min(1).max(64)).min(1).max(2000),
      on: z.boolean(),
    })
    .strict();
  run("/v1/school-fees/optins", "fee-optin", async (tx, caller, body) => {
    if (!mayManage(caller)) return no("fee-optin", "not_allowed", 403);
    const B = OptinBody.safeParse(body);
    if (!B.success) return no("fee-optin", "invalid", 400);
    const b = B.data;
    const item = await tx
      .selectFrom("k12_fee_item")
      .selectAll()
      .where("id", "=", b.itemId)
      .executeTakeFirst();
    if (!item || !item.optional || item.status === "retired" || item.status === "rejected")
      return no("fee-optin", "not_optional");
    const enrolled = new Set((await enrolledIn(tx, item.year_id)).map((l) => l.id));
    const ids = [...new Set(b.learnerIds)].filter((l) => enrolled.has(l));
    if (!ids.length) return no("fee-optin", "not_enrolled");
    await tx
      .deleteFrom("k12_fee_optin")
      .where("item_id", "=", item.id)
      .where("learner_id", "in", ids)
      .execute();
    if (b.on)
      await tx
        .insertInto("k12_fee_optin")
        .values(
          ids.map((l) => ({
            org_id: caller.ctx.orgId,
            item_id: item.id,
            learner_id: l,
            set_by: caller.ctx.principalId,
            set_at: new Date(caller.now()),
          })),
        )
        .execute();
    return { ok: true, saved: ids.length };
  });

  // ── a year's learners, to find one for a discount ──────────────────────────────────────────
  app.secured("GET", "/v1/school-fees/learners", async (caller, req, reply) => {
    if (!(await isK12(caller)) || !mayManage(caller))
      return reply.code(404).send({ error: "not_found" });
    const q = (req.query ?? {}) as { year?: string; q?: string };
    if (!q.year || !z.string().uuid().safeParse(q.year).success)
      return reply.code(400).send({ error: "invalid" });
    const find = String(q.q ?? "")
      .trim()
      .toLowerCase();
    return caller.tenant(async (tx) =>
      (await enrolledIn(tx, q.year!))
        .filter((l) => !find || l.name.toLowerCase().includes(find))
        .slice(0, 20)
        .map((l) => ({ id: l.id, name: l.name, grade: l.grade })),
    );
  });

  // ── discounts ──────────────────────────────────────────────────────────────────────────────
  const DiscountBody = z
    .object({
      yearId: z.string().uuid(),
      learnerId: z.string().min(1).max(64),
      kind: z.enum(["percent", "amount"]),
      value: z.number().int().min(1).max(2_000_000_000),
      appliesTo: z.enum(["tuition", "all"]),
      reason: z.enum(["sibling", "scholarship", "staff", "early_payment", "other"]),
      note: z.string().trim().max(300).optional(),
    })
    .strict();
  run("/v1/school-fees/discounts", "fee-discount", async (tx, caller, body) => {
    if (!mayManage(caller)) return no("fee-discount", "not_allowed", 403);
    const B = DiscountBody.safeParse(body);
    if (!B.success || (B.data.kind === "percent" && B.data.value > 100))
      return no("fee-discount", "invalid", 400);
    const b = B.data;
    if (!(await enrolledIn(tx, b.yearId)).some((l) => l.id === b.learnerId))
      return no("fee-discount", "not_enrolled");
    const id = randomUUID();
    await tx
      .insertInto("k12_fee_discount")
      .values({
        org_id: caller.ctx.orgId,
        id,
        year_id: b.yearId,
        learner_id: b.learnerId,
        kind: b.kind,
        value: b.value,
        applies_to: b.appliesTo,
        reason: b.reason,
        note: b.note || null,
        status: "pending",
        proposed_by: caller.ctx.principalId,
        proposed_by_name: await nameOf(tx, caller),
        proposed_at: new Date(caller.now()),
        decided_by: null,
        decided_at: null,
      })
      .execute();
    return { ok: true, id };
  });

  // ── generate an instalment's invoices ──────────────────────────────────────────────────────
  const GenBody = z
    .object({
      yearId: z.string().uuid(),
      period: z.string().trim().min(1).max(40),
      dryRun: z.boolean(),
    })
    .strict();
  run("/v1/school-fees/generate", "fee-generate", async (tx, caller, body) => {
    if (!mayManage(caller)) return no("fee-generate", "not_allowed", 403);
    const B = GenBody.safeParse(body);
    if (!B.success) return no("fee-generate", "invalid", 400);
    const b = B.data;
    const p = await plan(tx, b.yearId, b.period);
    const out: SchoolFeeGenerate = {
      dryRun: b.dryRun,
      invoices: p.invoices,
      created: [],
      held: p.held,
    };
    if (b.dryRun) return { ok: true, ...out };
    const now = new Date(caller.now());
    const items = new Map((await itemsOf(tx, b.yearId)).map((i) => [i.id, i]));
    const centers = (await tx.selectFrom("center").select("id").orderBy("id").execute()).map(
      (c) => c.id,
    );
    if (!centers.length) return no("fee-generate", "no_center");
    const earliest = vnDay(now.getTime() + MIN_DAYS_TO_PAY * DAY);
    for (const inv of p.invoices) {
      // the learner's center: where most of their classes are (else the first center)
      const center =
        (
          await sql<{ center_id: string }>`
            select c.center_id from roster r join class c on c.id = r.class_id
             where r.learner_id = ${inv.learnerId} group by c.center_id order by count(*) desc limit 1`.execute(
            tx,
          )
        ).rows[0]?.center_id ?? centers[0]!;
      const g = await tx
        .selectFrom("guardian_link")
        .select(["guardian_principal_id", "guardian_name"])
        .where("learner_id", "=", inv.learnerId)
        .orderBy("guardian_principal_id")
        .executeTakeFirst();
      const { rows } = await sql<{ n: number }>`select count(*)::int as n from invoice`.execute(tx);
      const n = rows[0]!.n + 1;
      const id = `I-${n}`;
      const no_ = `INV-${now.toISOString().slice(0, 4)}-${String(n).padStart(4, "0")}`;
      const due = inv.lines.map((l) => items.get(l.itemId)!.dueDate).sort()[0]!;
      await tx
        .insertInto("invoice")
        .values({
          org_id: caller.ctx.orgId,
          id,
          no: no_,
          center_id: center,
          learner_name: inv.name,
          learner_id: inv.learnerId,
          lead_id: null,
          payer_principal_id: g?.guardian_principal_id ?? null,
          payer_name: g ? (g.guardian_name ?? g.guardian_principal_id) : null,
          subtotal_vnd: inv.totalVnd,
          credit_applied_vnd: 0,
          issued_at: now,
          due_date: due > earliest ? due : earliest,
          void_reason: null,
          voided_at: null,
        })
        .execute();
      await tx
        .insertInto("invoice_line")
        .values(
          inv.lines.map((l) => {
            const it = items.get(l.itemId)!;
            return {
              org_id: caller.ctx.orgId,
              invoice_id: id,
              fee_line_id: null,
              k12_item_id: l.itemId,
              description: `${it.name} · ${it.period}${l.discountVnd ? ` (−${l.discountVnd.toLocaleString("vi-VN")} ₫)` : ""}`,
              amount_vnd: l.amountVnd - l.discountVnd,
            };
          }),
        )
        .execute();
      out.created.push(no_);
    }
    return { ok: true, ...out };
  });
}
