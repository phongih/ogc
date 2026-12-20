/*
 * Self sign-up for a trial (OGC-ADR-057). A school asks on the public /signup page after signing
 * in with Google (IIOS verifies the token). The request is kept in the OGC Platform organization;
 * a super admin approves it with one click, which queues `provision_org` in IIOS with the super
 * admin's own grant — IIOS checks that the caller is an admin of the platform organization, and
 * the directory worker opens the school: kernel login, directory, 1 center, the admin's invite,
 * and a 14-day trial customer (≤ 15 learners, 1 center). Nothing exists before approval.
 */
import { randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { withTenant, type Db, type TenantTx } from "../db.js";
import type { IiosClient } from "../iios.js";
import type { Api, Caller } from "../server.js";
import { rateLimiter } from "./growth.js";
import type { PlatformRule } from "./setup.js";

export const TERMS_VERSION = "2026-12-v1";
export const TRIAL = { days: 14, maxLearners: 15, maxCenters: 1 };
export const SIGNUP_LIMITS = {
  perAddress: { n: 5, ms: 60 * 60_000 },
  perDay: { n: 100, ms: 24 * 3_600_000 },
};

const NO_LINKS = (s: string) => !/https?:|www\.|@/i.test(s);
const text = (min: number, max: number) =>
  z
    .string()
    .transform((s) => s.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(min).max(max));
export const SignupBody = z.object({
  idToken: z.string().min(10).max(4096),
  orgName: text(2, 80).refine(NO_LINKS, "a name only"),
  centerName: text(2, 80).refine(NO_LINKS, "a name only"),
  centerAddress: text(0, 200).default(""),
  contactName: text(2, 120).refine(NO_LINKS, "a name only"),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9 +().-]{8,20}$/),
  learnersHint: z.number().int().min(0).max(100000).nullable().default(null),
  note: text(0, 500).default(""),
  terms: z.literal(TERMS_VERSION),
});

const grantOf = (req: FastifyRequest) => (req.headers.authorization ?? "").slice(7).trim();
const ID = z.string().uuid();
const deny = (action: string, status: number, error: string, resource: Record<string, unknown> = {}) => ({
  status,
  body: { error },
  audit: { action, resource, outcome: "denied" as const, reason: error },
});

export function registerSignup(
  app: Api,
  db: Db,
  iios: IiosClient,
  rule: PlatformRule,
  platform: { orgId: string; orgName: string } | undefined,
  now: () => number = Date.now,
): void {
  const allow = rateLimiter(now);

  app.post("/v1/public/signup", { config: { public: true } }, async (req, reply) => {
    if (!platform || !iios.verifySignup) return reply.code(404).send({ error: "not_found" });
    if (!allow(`signup|${req.ip}`, SIGNUP_LIMITS.perAddress) || !allow("signup|all", SIGNUP_LIMITS.perDay))
      return reply.code(429).send({ error: "too_many_requests" });
    const b = SignupBody.safeParse(req.body ?? {});
    if (!b.success) {
      const i = b.error.issues[0];
      return reply.code(400).send({ error: "invalid", path: i?.path.join(".") ?? "" });
    }
    const who = await iios.verifySignup(b.data.idToken);
    if (who === null) return reply.code(503).send({ error: "iios_unavailable" });
    if (who === "refused") return reply.code(401).send({ error: "not_signed_in" });
    const v = b.data;
    const out = await withTenant(db, { orgId: platform.orgId, principalId: "public", requestId: req.id }, async (tx) => {
      const mine = await tx
        .selectFrom("signup_request")
        .select("state")
        .where((e) => e.or([e("email", "=", who.email), e("google_sub", "=", who.sub)]))
        .where("state", "in", ["pending", "approved", "provisioned"])
        .execute();
      if (mine.some((m) => m.state === "provisioned")) return "already_has_trial" as const;
      if (mine.length) return "already_requested" as const;
      if (await tx.selectFrom("biz_customer").select("customer_org").where("contact_email", "=", who.email).executeTakeFirst())
        return "already_customer" as const;
      await tx
        .insertInto("signup_request")
        .values({
          org_id: platform.orgId,
          id: randomUUID(),
          google_sub: who.sub,
          email: who.email,
          contact_name: v.contactName,
          phone: v.phone,
          org_name: v.orgName,
          center_name: v.centerName,
          center_address: v.centerAddress,
          learners_hint: v.learnersHint,
          note: v.note,
          terms_version: v.terms,
        })
        .execute();
      await tx
        .insertInto("staff_notice")
        .values({ org_id: platform.orgId, kind: "signup_request", text: `Đăng ký dùng thử mới: ${v.orgName} (${who.email})`.slice(0, 300) })
        .execute();
      return "ok" as const;
    });
    if (out !== "ok") return reply.code(409).send({ error: out });
    return { ok: true, email: who.email };
  });

  const view = (r: {
    id: string;
    state: string;
    email: string;
    contact_name: string;
    phone: string;
    org_name: string;
    center_name: string;
    center_address: string;
    learners_hint: number | null;
    note: string;
    created_at: Date;
    decided_by: string | null;
    decided_at: Date | null;
    reject_reason: string | null;
    new_org_id: string | null;
    error: string | null;
  }) => ({
    id: r.id,
    state: r.state,
    email: r.email,
    contactName: r.contact_name,
    phone: r.phone,
    orgName: r.org_name,
    centerName: r.center_name,
    centerAddress: r.center_address,
    learnersHint: r.learners_hint,
    note: r.note,
    createdAt: r.created_at.toISOString(),
    decidedBy: r.decided_by,
    decidedAt: r.decided_at ? r.decided_at.toISOString() : null,
    rejectReason: r.reject_reason,
    newOrgId: r.new_org_id,
    error: r.error,
  });
  const COLS = [
    "id", "state", "email", "contact_name", "phone", "org_name", "center_name", "center_address", "learners_hint", "note",
    "created_at", "decided_by", "decided_at", "reject_reason", "new_org_id", "error", "iios_request",
  ] as const;

  const allowed = (c: Caller) => rule(c.ctx) && !!platform && c.ctx.orgId === platform.orgId;

  // A school's own trial (owner: expiry only warns). Read from OGC's customer record in the
  // platform organization: the school sees its end date and nothing else of it.
  app.secured("GET", "/v1/me/trial", async (caller) => {
    if (!platform || !caller.ctx.orgAdmin || caller.ctx.orgId === platform.orgId) return { trial: null };
    const c = await withTenant(db, { orgId: platform.orgId, principalId: caller.ctx.principalId, requestId: caller.requestId }, (tx) =>
      tx
        .selectFrom("biz_customer")
        .select([
          "status",
          sql<string | null>`to_char(trial_ends_on, 'YYYY-MM-DD')`.as("ends"),
          sql<number | null>`trial_ends_on - (now() at time zone 'Asia/Ho_Chi_Minh')::date`.as("days_left"),
          sql<string | null>`to_char(paid_until, 'YYYY-MM-DD')`.as("paid_until"),
          sql<number | null>`paid_until - (now() at time zone 'Asia/Ho_Chi_Minh')::date`.as("paid_days_left"),
        ])
        .where("customer_org", "=", caller.ctx.orgId)
        .executeTakeFirst(),
    );
    // ADR-058: a paid plan ending within 30 days (or ended) is a renewal reminder; never a lock
    if (c?.status === "active" && c.paid_until && c.paid_days_left !== null && Number(c.paid_days_left) <= 30)
      return { trial: null, renewal: { paidUntil: c.paid_until, daysLeft: Number(c.paid_days_left) } };
    if (c?.status !== "trial" || !c.ends || c.days_left === null) return { trial: null };
    return { trial: { endsOn: c.ends, daysLeft: Number(c.days_left), maxLearners: TRIAL.maxLearners, maxCenters: TRIAL.maxCenters } };
  });

  app.secured("GET", "/v1/platform/signups", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    // An approved request the worker refused becomes "failed", with IIOS's reason.
    const waiting = await caller.tenant((tx) =>
      tx.selectFrom("signup_request").select(["id", "iios_request"]).where("state", "=", "approved").execute(),
    );
    if (waiting.length && iios.directory) {
      const s = await iios.directory.state(grantOf(req), caller.ctx.orgId);
      if (s && s !== "denied") {
        const failed = waiting
          .map((w) => ({ id: w.id, r: s.requests.find((q) => q.id === w.iios_request && q.state === "rejected") }))
          .filter((x) => x.r);
        if (failed.length)
          await caller.tenant(async (tx) => {
            for (const f of failed)
              await tx
                .updateTable("signup_request")
                .set({ state: "failed", error: String(f.r!.error ?? "rejected").slice(0, 300), updated_at: new Date() })
                .where("id", "=", f.id)
                .where("state", "=", "approved")
                .execute();
          });
      }
    }
    const rows = await caller.tenant((tx) => tx.selectFrom("signup_request").select(COLS).orderBy("created_at", "desc").limit(200).execute());
    return { signups: rows.map(view), trial: TRIAL, terms: TERMS_VERSION };
  });

  app.secured("POST", "/v1/platform/signups/:id/approve", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const id = ID.safeParse((req.params as { id?: unknown }).id);
    if (!id.success) return reply.code(400).send({ error: "bad_request" });
    const dir = iios.directory;
    if (!dir) return reply.code(501).send({ error: "directory_not_configured" });
    const grant = grantOf(req);
    await caller.write<unknown>(`POST /v1/platform/signups/${id.data}/approve`, {}, async (tx: TenantTx) => {
      // the row is locked: a second click waits, then finds it no longer pending
      const r = await tx.selectFrom("signup_request").select(COLS).where("id", "=", id.data).forUpdate().executeTakeFirst();
      if (!r) return deny("platform:signup-approve", 404, "unknown_signup", { id: id.data });
      if (r.state !== "pending" && r.state !== "failed") return deny("platform:signup-approve", 409, "not_pending", { id: id.data, state: r.state });
      const q = await dir.request(grant, caller.ctx.orgId, "provision_org", {
        name: r.org_name,
        admin: { name: r.contact_name, email: r.email },
        center: { name: r.center_name, address: r.center_address, phone: r.phone },
        trialDays: TRIAL.days,
        signupId: r.id,
      });
      if (!q) return deny("platform:signup-approve", 503, "iios_unavailable", { id: id.data });
      const body = (q.body ?? {}) as { requestId?: unknown; orgId?: unknown; error?: unknown };
      if (q.status !== 200 || typeof body.orgId !== "string")
        return deny("platform:signup-approve", q.status === 200 ? 502 : q.status, typeof body.error === "string" ? body.error : "iios_refused", { id: id.data });
      await tx
        .updateTable("signup_request")
        .set({
          state: "approved",
          decided_by: caller.ctx.principalId,
          decided_at: new Date(),
          iios_request: String(body.requestId ?? "").slice(0, 40) || null,
          new_org_id: body.orgId,
          error: null,
          updated_at: new Date(),
        })
        .where("id", "=", id.data)
        .execute();
      return {
        status: 200,
        body: { ok: true, orgId: body.orgId },
        audit: { action: "platform:signup-approve", resource: { id: id.data, org: body.orgId }, outcome: "allowed" as const },
      };
    });
  });

  const Reject = z.object({ reason: text(0, 300).default("") });
  app.secured("POST", "/v1/platform/signups/:id/reject", async (caller, req, reply) => {
    if (!allowed(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const id = ID.safeParse((req.params as { id?: unknown }).id);
    const b = Reject.safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`POST /v1/platform/signups/${id.data}/reject`, b.data, async (tx) => {
      const n = await tx
        .updateTable("signup_request")
        .set({ state: "rejected", decided_by: caller.ctx.principalId, decided_at: new Date(), reject_reason: b.data.reason || null, updated_at: new Date() })
        .where("id", "=", id.data)
        .where("state", "in", ["pending", "failed"])
        .executeTakeFirst();
      if (!Number(n.numUpdatedRows)) return deny("platform:signup-reject", 409, "not_pending", { id: id.data });
      return { status: 200, body: { ok: true }, audit: { action: "platform:signup-reject", resource: { id: id.data }, outcome: "allowed" as const } };
    });
  });
}
