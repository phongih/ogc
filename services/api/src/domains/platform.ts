/*
 * The OGC Platform organization's own pages (OGC-ADR-056): super admins see every school they
 * know of — as COUNTS only, read in each school's own scope (no learner, parent or payment row
 * ever leaves its organization) — and the system's state. Read-only: a super admin never changes
 * a school's data from here.
 */
import { sql } from "kysely";
import { z } from "zod";
import type { IiosClient } from "../iios.js";
import type { Api, Caller } from "../server.js";
import { withTenant, type Db, type TenantTx } from "../db.js";
import type { PlatformRule } from "./setup.js";

interface Opts {
  platform?: { orgId: string; orgName: string };
  signIn?: { orgId: string; orgName: string };
  backend: "mock" | "kernel";
  environment: "staging" | "production";
  sepay: boolean;
  secretsKey: boolean;
}

const count = async (tx: TenantTx, table: "center" | "class" | "teacher" | "learner" | "staff_member" | "course") =>
  Number((await tx.selectFrom(table).select((e) => e.fn.countAll<string>().as("n")).executeTakeFirstOrThrow()).n);

export function registerPlatform(app: Api, db: Db, iios: IiosClient, rule: PlatformRule, o: Opts): void {
  const allowed = (c: Caller) => rule(c.ctx);

  /** Organizations a super admin knows of, with a name: the pilot, customers, provisioned drafts, public ones. */
  async function known(caller: Caller): Promise<Map<string, { name: string | null; customer: { status: string; plan: string | null } | null }>> {
    return caller.tenant(async (tx) => {
      const m = new Map<string, { name: string | null; customer: { status: string; plan: string | null } | null }>();
      const put = (id: string, name: string | null) => {
        if (id === o.platform?.orgId) return;
        const prev = m.get(id);
        m.set(id, { name: prev?.name ?? name, customer: prev?.customer ?? null });
      };
      if (o.signIn) put(o.signIn.orgId, o.signIn.orgName);
      if (!o.platform) put(caller.ctx.orgId, null);
      for (const d of await tx.selectFrom("setup_draft").select(["data", "result"]).where("kind", "=", "org").where("state", "=", "done").execute()) {
        const id = (d.result as { orgId?: unknown } | null)?.orgId;
        const name = (d.data as { info?: { name?: unknown } } | null)?.info?.name;
        if (typeof id === "string") put(id, typeof name === "string" ? name : null);
      }
      for (const p of await tx.selectFrom("public_org").select(["org_id", "name"]).execute()) put(p.org_id, p.name);
      for (const c of await tx.selectFrom("biz_customer").select(["customer_org", "name", "status", "plan_code"]).execute()) {
        put(c.customer_org, c.name);
        m.get(c.customer_org)!.customer = { status: c.status, plan: c.plan_code };
        if (!m.get(c.customer_org)!.name) m.get(c.customer_org)!.name = c.name;
      }
      return m;
    });
  }

  /** One school's overview, in its own scope: counts and dates only. */
  async function overview(caller: Caller, org: string) {
    return withTenant(db, { orgId: org, principalId: caller.ctx.principalId, requestId: caller.requestId }, async (tx) => {
      const last = await tx.selectFrom("audit_event").select((e) => e.fn.max("at").as("at")).executeTakeFirst();
      const pay = await tx.selectFrom("org_payment_account").select(["account_no", sql<boolean>`sepay_secret is not null`.as("sepay")]).executeTakeFirst();
      const open = await tx
        .selectFrom("invoice")
        .select((e) => e.fn.countAll<string>().as("n"))
        .where("void_reason", "is", null)
        .executeTakeFirstOrThrow();
      return {
        centers: await count(tx, "center"),
        classes: await count(tx, "class"),
        courses: await count(tx, "course"),
        teachers: await count(tx, "teacher"),
        learners: await count(tx, "learner"),
        staff: await count(tx, "staff_member"),
        invoices: Number(open.n),
        lastActivity: last?.at ? new Date(last.at as unknown as string).toISOString() : null,
        bankAccount: !!pay?.account_no,
        sepay: pay?.sepay === true,
      };
    });
  }

  app.secured("GET", "/v1/platform/orgs", async (caller, _req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const orgs = await known(caller);
    const out = [];
    for (const [orgId, k] of orgs) {
      let o2: Awaited<ReturnType<typeof overview>> | null = null;
      try {
        o2 = await overview(caller, orgId);
      } catch {
        o2 = null;
      }
      out.push({ orgId, name: k.name, customer: k.customer, overview: o2 });
    }
    out.sort((a, b) => String(a.name ?? "~").localeCompare(String(b.name ?? "~")));
    return { orgs: out };
  });

  // Support view of one school: its centers (names, addresses) and the counts above.
  app.secured("GET", "/v1/platform/orgs/:id", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "bad_request" });
    const k = (await known(caller)).get(id.data);
    if (!k) return reply.code(404).send({ error: "unknown_org" });
    const o2 = await overview(caller, id.data);
    const centers = await withTenant(db, { orgId: id.data, principalId: caller.ctx.principalId, requestId: caller.requestId }, async (tx) => {
      const cs = await tx.selectFrom("center").select(["id", "name", "address", "hours", sql<string | null>`opened_at::text`.as("opened_at")]).orderBy("name").execute();
      const classes = await tx.selectFrom("class").select(["center_id", (e) => e.fn.countAll<string>().as("n")]).groupBy("center_id").execute();
      const rooms = await tx.selectFrom("room").select(["center_id", (e) => e.fn.countAll<string>().as("n")]).groupBy("center_id").execute();
      return cs.map((c) => ({
        id: c.id,
        name: c.name,
        address: c.address,
        hours: c.hours,
        openedAt: c.opened_at,
        classes: Number(classes.find((x) => x.center_id === c.id)?.n ?? 0),
        rooms: Number(rooms.find((x) => x.center_id === c.id)?.n ?? 0),
      }));
    });
    // PK-0: the school's packages (OGC's record, in this organization)
    const pk = await caller.tenant((tx) =>
      tx.selectFrom("org_package").select(["packages", "max_learners"]).where("customer_org", "=", id.data).executeTakeFirst(),
    );
    return {
      orgId: id.data,
      name: k.name,
      customer: k.customer,
      overview: o2,
      centers,
      packages: pk?.packages?.length ? pk.packages : ["language_school"],
      maxLearners: pk?.max_learners ?? null,
    };
  });

  // The system's state, for the platform's monitoring page.
  app.secured("GET", "/v1/platform/system", async (caller, _req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const st = iios.status ? await iios.status() : null;
    const bank = await caller.tenant(async (tx) => {
      const last = await tx.selectFrom("biz_bank_txn").select((e) => e.fn.max("received_at").as("at")).executeTakeFirst();
      const open = await tx.selectFrom("biz_bank_txn").select((e) => e.fn.countAll<string>().as("n")).where("status", "=", "unmatched").executeTakeFirstOrThrow();
      return { lastAt: last?.at ? new Date(last.at as unknown as string).toISOString() : null, unmatched: Number(open.n) };
    });
    const t0 = Date.now();
    await sql`select 1`.execute(db);
    return {
      environment: o.environment,
      backend: o.backend,
      directory: st?.directory ?? "unknown",
      kernelOrgs: st?.orgs ?? [],
      platformOrg: o.platform ? { orgId: o.platform.orgId, name: o.platform.orgName } : null,
      databaseMs: Date.now() - t0,
      sepay: { ogcInvoices: o.sepay, lastTransferAt: bank.lastAt, toCheck: bank.unmatched },
      secretsKey: o.secretsKey,
      apiUptimeS: Math.round(process.uptime()),
    };
  });
}
