/*
 * OGC Platform API (ADR-040). Request pipeline, in order:
 *   request id → grant resolve at IIOS (fail-closed) → authorize() from @ogc/contracts (the same
 *   evaluator the demo runs) → handler inside the DAK (one tenant-scoped transaction) → audit.
 *
 * Headers: `Authorization: Bearer <IIOS grant>` and `X-OGC-Org: <organization id>` (the tenant the
 * caller intends to act in — IIOS decides whether the grant covers it). Writes also need
 * `Idempotency-Key`.
 */
import { systemDns, type DnsClient } from "./domains/siteDomain.js";
import { registerIbCore } from "./domains/ibCore.js";
import { registerIbProjects } from "./domains/ibProjects.js";
import { registerIbManager } from "./domains/ibManager.js";
import { registerK12Workforce } from "./domains/workforceK12.js";
import { registerWorkforcePlan } from "./domains/workforcePlan.js";
import { registerWorkforceHiring } from "./domains/workforceHiring.js";
import { registerSite } from "./domains/site.js";
import { registerWpImport } from "./domains/wpImport.js";
import { httpsFetcher, type Fetcher } from "./safeFetch.js";
import { registerSchoolClasses } from "./domains/schoolClasses.js";
import type { DriveClient } from "./gdrive.js";
import { registerPortfolio } from "./domains/portfolio.js";
import { registerPortfolioTags } from "./domains/portfolioTags.js";
import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { sql } from "kysely";
import {
  POLICY_CATALOG,
  authorize,
  roleHolds,
  type AuthzDecision,
  type AuthzResource,
  type IiosGrantedContext,
  type PolicyAction,
  type CredentialVerifier,
} from "@ogc/contracts";
import { audit, type AuditEntry } from "./audit.js";
import { routeNeed } from "./routeAccess.js";
import { withTenant, type Db, type TenantTx } from "./db.js";
import { idempotent, KEY_FORMAT } from "./idempotency.js";
import type { IiosClient } from "./iios.js";
import { registerAccess } from "./domains/access.js";
import { registerConsent } from "./domains/consent.js";
import { registerMembers } from "./domains/members.js";
import { registerAppearance } from "./domains/appearance.js";
import { registerSetup } from "./domains/setup.js";
import { registerBusiness } from "./domains/business.js";
import { registerPlatform } from "./domains/platform.js";
import { registerPackages } from "./domains/packages.js";
import { registerSchool } from "./domains/school.js";
import { registerSchoolMatrix } from "./domains/schoolMatrix.js";
import { registerSchoolTimetable } from "./domains/schoolTimetable.js";
import { registerSchoolHomeroom } from "./domains/schoolHomeroom.js";
import { registerSchoolManagebac } from "./domains/schoolManagebac.js";
import { registerMbSyncRoutes } from "./domains/mbSync.js";
import { registerSchoolPositions } from "./domains/schoolPositions.js";
import { registerUnitPlanner } from "./domains/unitPlanner.js";
import { registerClassTabs } from "./domains/classTabs.js";
import { registerSchoolQa } from "./domains/schoolQa.js";
import { registerSchoolCriteria } from "./domains/schoolCriteria.js";
import { registerSchoolPlans } from "./domains/schoolPlans.js";
import { registerSchoolTermGrades } from "./domains/schoolTermGrades.js";
import { registerSchoolGdpt } from "./domains/schoolGdpt.js";
import { registerSchoolHocBa } from "./domains/schoolHocBa.js";
import { registerStudentProfile } from "./domains/studentProfile.js";
import { registerAttendanceIntel } from "./domains/attendanceIntel.js";
import { registerSchoolReports } from "./domains/schoolReports.js";
import { registerSchoolReportAtl } from "./domains/schoolReportAtl.js";
import { registerSchoolQaPeriod } from "./domains/schoolQaPeriod.js";
import { registerContactBook } from "./domains/contactBook.js";
import { registerConferences } from "./domains/conferences.js";
import { registerChat } from "./domains/chat.js";
import { registerChatRecords } from "./domains/chatRecords.js";
import { registerConduct } from "./domains/conduct.js";
import { registerAwards } from "./domains/awards.js";
import { registerSchoolFees } from "./domains/schoolFees.js";
import { registerClassTaskLinks } from "./domains/classTaskLinks.js";
import { registerSignup } from "./domains/signup.js";
import { registerSubscription } from "./domains/subscription.js";
import { registerSepay, type SepayConfig } from "./domains/sepay.js";
import { registerTuitionPay } from "./domains/tuitionPay.js";
import { registerAdmissions } from "./domains/admissions.js";
import { registerBilling } from "./domains/billing.js";
import { registerPartners } from "./domains/partners.js";
import { registerCourses } from "./domains/courses.js";
import { registerAvatars } from "./domains/avatars.js";
import { registerMedia } from "./domains/media.js";
import { registerShop } from "./domains/shop.js";
import { registerWords } from "./domains/words.js";
import { registerLetters } from "./domains/letters.js";
import { registerNotify } from "./domains/notify.js";
import { registerDashboard } from "./domains/dashboard.js";
import { registerTeaching } from "./domains/teaching.js";
import type { Unsplash } from "./unsplash.js";
import { registerClassCourses } from "./domains/classCourses.js";
import { registerStudents } from "./domains/students.js";
import { registerEngine } from "./domains/engine.js";
import { registerGrowth } from "./domains/growth.js";
import { registerShowcase, shownCount } from "./domains/showcase.js";
import { registerBrand } from "./domains/brand.js";
import { registerRewards } from "./domains/rewards.js";
import { fakeCredly } from "./credentials.js";
import { registerAttendance } from "./domains/attendance.js";
import { registerAttendanceBoard } from "./domains/attendanceBoard.js";
import { registerExcuses } from "./domains/excuses.js";
import { registerMySchedule } from "./domains/mySchedule.js";
import { registerLive } from "./domains/live.js";
import { registerMakeup } from "./domains/makeup.js";
import { registerWorkforce } from "./domains/workforce.js";
import { registerSchedule } from "./domains/schedule.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

declare module "fastify" {
  interface FastifyRequest {
    grant: IiosGrantedContext | null;
  }
  interface FastifyContextConfig {
    public?: boolean; // no grant needed (health, dev login, /join, the public showcase)
  }
}

export interface ApiDeps {
  db: Db;
  iios: IiosClient;
  logger?: boolean;
  now?: () => number; // ms; injectable for tests
  /**
   * Staging only: expose the mock IIOS's dev login (persona picker) at /v1/dev/*. Off unless set;
   * main.ts refuses it with NODE_ENV=production. Synthetic principals only (ADR-040 §6).
   */
  devLogin?: boolean;
  /**
   * Which IIOS the API is bound to for this deployment: the mock (staging default) or the real
   * kernel. Display/observability only — it never changes how a request is decided (IIOS always
   * decides). Surfaced read-only at GET /v1/iios/status so an operator can see, before and during
   * the mock→kernel cutover, which IIOS is actually answering. Set from IIOS_BACKEND in main.ts.
   */
  iiosBackend?: "mock" | "kernel";
  /**
   * Which environment this process serves (ADR-046): "production" for the pilot, anything else is
   * staging. Public at GET /v1/health so the web shell labels itself; it changes no decision.
   * Set from NODE_ENV in main.ts.
   */
  environment?: "staging" | "production";
  /**
   * Real sign-in (OGC-ADR-047): the Google OAuth client id (public) and the organization people
   * sign in to (the pilot has one). Served at GET /v1/health so the web shows the button; the
   * token goes to IIOS through POST /v1/auth/google. Unset → no Google sign-in.
   */
  signIn?: {
    googleClientId: string;
    orgId: string;
    orgName: string;
    /** OGC-ADR-059: Zalo app id (public); IIOS holds its secret. */
    zaloAppId?: string;
    /** SI-1 (OGC-ADR-086): Microsoft 365 app's client id (public); IIOS holds its secret. */
    microsoftClientId?: string;
    /** SI-1: sign-in with a code by e-mail is on (IIOS sends the mail). */
    emailCode?: boolean;
  };
  /**
   * Platform admins (OGC-ADR-051): IIOS principal ids allowed to prepare NEW organizations with the
   * organization wizard. Each must also be an org admin of the organization they sign in to.
   * Set from OGC_PLATFORM_ADMINS (comma-separated). Empty = nobody.
   */
  platformAdmins?: readonly string[];
  /**
   * The OGC Platform organization (OGC-ADR-056): super admins sign in to it; its org admins are
   * the platform admins (OGC's business, organizations, support, monitoring). Set from
   * OGC_PLATFORM_ORG_ID / OGC_PLATFORM_ORG_NAME. Unset → the earlier rule (OGC_PLATFORM_ADMINS).
   */
  platform?: { orgId: string; orgName: string };
  /**
   * OGC-ADR-060: browser origins allowed to call the API across origins — the Zalo Mini App runs
   * on https://h5.zdn.vn. Credentials go in headers (Authorization), never cookies.
   */
  corsOrigins?: string[];
  /** C-1 (owner 21/12): Unsplash as a source of course covers. Unset → library images only. */
  unsplash?: Unsplash;
  /** WS-9: how the WordPress importer reaches other sites (tests give their own) */
  wpFetch?: Fetcher;
  /**
   * WS-4: schools' own domains — where their names must point (an A record to one of `ips`, or a
   * CNAME to `host`; `ips` empty: those of `host`), how OGC reads the DNS (tests give their own).
   * Set from OGC_SITE_TARGET / OGC_SITE_IPS. Unset → app.ogc.eduos.vn, the system resolver.
   */
  siteDomains?: { target?: string; ips?: string[]; dns?: DnsClient };
  /**
   * Automatic payment matching (OGC-ADR-054): SePay's webhook secret and the organization that
   * holds OGC's business data. Unset → POST /v1/public/sepay/webhook answers 404.
   */
  sepay?: SepayConfig;
  /** 32-byte key that encrypts secrets organizations give OGC, e.g. their SePay key (ADR-055). */
  secretsKey?: Buffer;
  /** K12-MB-sync: the wait between the sync's passes (tests: 0; default 4 minutes). */
  mbSyncPauseMs?: number;
  /** K12-MB-1: how the API reaches ManageBac (tests inject a fake; unset → the real network). */
  managebacFetch?: typeof fetch;
  /** SP-5a: the school's Shared Drive for portfolio files (gdrive.ts); unset → notes and links only */
  drive?: DriveClient | null;
  /** Badge registers (staging: the fake Credly only — a real one is later work behind a gate). */
  credentials?: CredentialVerifier[];
}

/** What a route handler gets: the decided grant and helpers bound to it. */
export interface Caller {
  ctx: IiosGrantedContext;
  requestId: string;
  now: () => number;
  /** The decision, without replying: a denial is audited. */
  decide(action: PolicyAction, res: Omit<AuthzResource, "orgId">): Promise<AuthzDecision>;
  /** Allowed → the read-only fields; denied → audited and a 403 is sent (returns null). */
  authorize(action: PolicyAction, res: Omit<AuthzResource, "orgId">): Promise<string[] | null>;
  /** One tenant-scoped transaction (RLS on `ctx.orgId`). */
  tenant<T>(fn: (tx: TenantTx) => Promise<T>): Promise<T>;
  /** A write: idempotency key checked, work + audit + stored result in one transaction. */
  write<T>(
    route: string,
    body: unknown,
    work: (tx: TenantTx) => Promise<{ status: number; body: T; audit: AuditEntry }>,
  ): Promise<void>;
}

export type Handler = (
  caller: Caller,
  req: FastifyRequest,
  reply: FastifyReply,
) => Promise<unknown>;

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
/**
 * AR-0: why a narrowed staff member may not reach a route (null: may). The handler still applies
 * its own checks (centers, academic scope, ownership).
 */
export async function staffGate(
  ctx: IiosGrantedContext,
  method: string,
  url: string,
  hasPosition: () => Promise<boolean>,
): Promise<string | null> {
  const need = routeNeed(method, url);
  if (need === null) return "route_unlisted";
  if (need === "basic" || need === "self") return null;
  const holds = (a: PolicyAction) =>
    roleHolds(ctx.role, a) &&
    ctx.narrowing?.state === "policy" &&
    ctx.narrowing.rules.some((r) => r.action === a);
  // the same reason the handlers give for a policy refusal (the web knows it)
  if (need === "academic")
    return holds("school:manage") || (await hasPosition()) ? null : "access_policy";
  return need.some(holds) ? null : "access_policy";
}

export type Api = FastifyInstance & {
  /** Register a route that needs a decided grant; the handler gets a `Caller`. */
  secured: (method: Method, url: string, h: Handler, opts?: { bodyLimit?: number }) => void;
  /**
   * K12-MB-sync: run a secured route in-process as a system actor (no person, no HTTP): the
   * nightly ManageBac sync. `ctx` is the actor's context; `grant` is what the route passes on to
   * IIOS (which accepts the system actor on a few routes only). Audited like any call.
   */
  /** AR-0: every secured route ("METHOD /url"), for the staff access table's completeness test */
  securedRoutes: () => string[];
  runService: (
    method: Method,
    url: string,
    ctx: IiosGrantedContext,
    grant: string,
    body: unknown,
  ) => Promise<{ status: number; body: unknown }>;
};

export function buildApi(deps: ApiDeps): Api {
  const fastify = Fastify({
    logger: deps.logger ?? false,
    bodyLimit: 64 * 1024,
    genReqId: () => randomUUID(),
    // nginx on the same machine proxies /v1: trust its X-Forwarded-For (rate limits of /join)
    trustProxy: ["127.0.0.1", "::1"],
  });
  const app = fastify as unknown as Api;
  /** OGC-ADR-056: org admins of the OGC Platform organization (or, before it exists, OGC_PLATFORM_ADMINS). */
  const isPlatformAdmin = (ctx: {
    orgId: string;
    principalId: string;
    orgAdmin?: boolean;
  }): boolean =>
    ctx.orgAdmin === true &&
    (deps.platform
      ? ctx.orgId === deps.platform.orgId
      : (deps.platformAdmins ?? []).includes(ctx.principalId));
  app.decorateRequest("grant", null);

  app.addHook("onSend", async (req, reply) => {
    reply.header("x-request-id", req.id);
    reply.header("cache-control", "no-store");
  });

  // Cross-origin calls from listed origins only (the Zalo Mini App, ADR-060).
  const cors = new Set(deps.corsOrigins ?? []);
  if (cors.size) {
    const allow = (req: FastifyRequest, reply: FastifyReply) => {
      const o = req.headers.origin;
      if (typeof o !== "string" || !cors.has(o)) return false;
      reply.header("access-control-allow-origin", o);
      reply.header("vary", "Origin");
      reply.header("access-control-expose-headers", "x-request-id");
      return true;
    };
    app.addHook("onRequest", async (req, reply) => {
      allow(req, reply);
    });
    app.options("/v1/*", { config: { public: true } }, async (req, reply) => {
      if (!allow(req, reply)) return reply.code(403).send();
      reply.header("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE");
      reply.header(
        "access-control-allow-headers",
        "authorization, content-type, x-ogc-org, idempotency-key, x-study-pass, x-display-key",
      );
      reply.header("access-control-max-age", "600");
      return reply.code(204).send();
    });
  }

  // Grant resolution for every non-public route. Fail-closed.
  app.addHook("preHandler", async (req, reply) => {
    if (req.routeOptions.config.public) return;
    const h = req.headers.authorization ?? "";
    const grant = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
    const org = String(req.headers["x-ogc-org"] ?? "");
    if (!grant) return reply.code(401).send({ error: "iios_denied", state: "missing" });
    if (!UUID.test(org)) return reply.code(400).send({ error: "bad_org_header" });
    const r = await deps.iios.resolve(grant, org);
    if (r.kind === "unavailable") {
      req.log.warn({ detail: r.detail }, "iios unavailable — refusing");
      return reply.code(503).send({ error: "iios_unavailable" });
    }
    if (r.kind === "denied") return reply.code(401).send({ error: "iios_denied", state: r.state });
    req.grant = r.context;
  });

  app.setErrorHandler((err, req, reply) => {
    req.log.error({ err }, "unhandled");
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    return reply.code(status).send({ error: status === 500 ? "internal" : "bad_request" });
  });

  const handlers = new Map<string, Handler>();
  app.securedRoutes = () => [...handlers.keys()].sort();
  app.runService = async (method, url, ctx, grant, body) => {
    const h = handlers.get(`${method} ${url}`);
    if (!h) throw new Error(`no secured route ${method} ${url}`);
    const id = randomUUID();
    const scope = { orgId: ctx.orgId, principalId: ctx.principalId, requestId: id };
    const out = { status: 200, body: undefined as unknown, sent: false };
    const reply = {
      code(n: number) {
        out.status = n;
        return reply;
      },
      header() {
        return reply;
      },
      async send(b: unknown) {
        out.body = b;
        out.sent = true;
        return reply;
      },
    };
    const caller: Caller = {
      ctx,
      requestId: id,
      now: deps.now ?? Date.now,
      tenant: (fn) => withTenant(deps.db, scope, fn),
      async decide(action, res) {
        return authorize(ctx, action, { orgId: ctx.orgId, ...res });
      },
      async authorize(action, res) {
        const d = authorize(ctx, action, { orgId: ctx.orgId, ...res });
        if (d.allow) return d.readonly;
        out.status = 403;
        out.body = { error: "forbidden", reason: d.reason };
        return null;
      },
      async write(_route, _b, work) {
        const r = await withTenant(deps.db, scope, async (tx) => {
          const w = await work(tx);
          await audit(tx, ctx, id, w.audit);
          return w;
        });
        out.status = r.status;
        out.body = r.body;
      },
    };
    const req = {
      id,
      body,
      params: {},
      query: {},
      headers: { authorization: `Bearer ${grant}` },
      log: { warn() {}, error() {}, info() {} },
    };
    const ret = await h(caller, req as unknown as FastifyRequest, reply as unknown as FastifyReply);
    if (!out.sent && out.body === undefined && ret !== undefined) out.body = ret;
    return { status: out.status, body: out.body };
  };

  app.secured = (method, url, h, opts) => {
    handlers.set(`${method} ${url}`, h);
    app.route({
      method,
      url,
      ...(opts?.bodyLimit ? { bodyLimit: opts.bodyLimit } : {}),
      handler: async (req, reply) => {
        const ctx = req.grant;
        if (!ctx) return reply.code(401).send({ error: "iios_denied", state: "missing" });
        const scope = { orgId: ctx.orgId, principalId: ctx.principalId, requestId: req.id };
        // AR-0: a staff member whose access IIOS narrows reaches a route only as the table says
        if (ctx.role === "staff" && ctx.narrowing && ctx.narrowing.state !== "none") {
          const why = await staffGate(ctx, method, url, () =>
            withTenant(
              deps.db,
              scope,
              async (tx) =>
                !!(await tx
                  .selectFrom("k12_position")
                  .select("id")
                  .where("principal_id", "=", ctx.principalId)
                  .where("ended_at", "is", null)
                  .executeTakeFirst()),
            ),
          );
          if (why) {
            await withTenant(deps.db, scope, (tx) =>
              audit(tx, ctx, req.id, {
                action: "route:access",
                resource: { route: `${method} ${url}` },
                outcome: "denied",
                reason: why,
              }),
            );
            return reply.code(403).send({ ok: false, error: "forbidden", reason: why });
          }
        }
        const caller: Caller = {
          ctx,
          requestId: req.id,
          now: deps.now ?? Date.now,
          tenant: (fn) => withTenant(deps.db, scope, fn),
          async decide(action, res) {
            const d = authorize(ctx, action, { orgId: ctx.orgId, ...res });
            if (!d.allow)
              await withTenant(deps.db, scope, (tx) =>
                audit(tx, ctx, req.id, {
                  action,
                  resource: { ...res },
                  outcome: "denied",
                  reason: d.reason,
                }),
              );
            return d;
          },
          async authorize(action, res) {
            const d = await caller.decide(action, res);
            if (d.allow) return d.readonly;
            await reply.code(403).send({ error: "forbidden", reason: d.reason });
            return null;
          },
          async write(route, body, work) {
            const key = String(req.headers["idempotency-key"] ?? "");
            if (!KEY_FORMAT.test(key)) {
              await reply.code(400).send({ error: "idempotency_key_required" });
              return;
            }
            const out = await withTenant(deps.db, scope, (tx) =>
              idempotent(
                tx,
                { orgId: ctx.orgId, principalId: ctx.principalId, key, route, body },
                async () => {
                  const w = await work(tx);
                  await audit(tx, ctx, req.id, w.audit);
                  return { status: w.status, body: w.body };
                },
              ),
            );
            if (out.kind === "conflict")
              await reply.code(409).send({ error: "idempotency_key_reused" });
            else {
              if (out.kind === "replay") reply.header("idempotent-replay", "true");
              await reply.code(out.status).send(out.body);
            }
          },
        };
        return h(caller, req, reply);
      },
    });
  };

  // ── routes ────────────────────────────────────────────────────────────────────────────────
  app.get("/v1/health", { config: { public: true } }, async (_req, reply) => {
    try {
      await sql`select 1`.execute(deps.db);
      return {
        ok: true,
        environment: deps.environment ?? "staging",
        ...(deps.signIn
          ? {
              signIn: {
                google: deps.signIn.googleClientId,
                orgId: deps.signIn.orgId,
                orgName: deps.signIn.orgName,
                ...(deps.signIn.zaloAppId && deps.iios.signInZalo
                  ? { zalo: deps.signIn.zaloAppId }
                  : {}),
                ...(deps.signIn.microsoftClientId && deps.iios.signInVia
                  ? { microsoft: deps.signIn.microsoftClientId }
                  : {}),
                ...(deps.signIn.emailCode && deps.iios.signInVia && deps.iios.emailStart
                  ? { emailCode: true }
                  : {}),
              },
            }
          : {}),
        // ADR-057: the public trial sign-up is open (Google sign-in + the platform organization)
        ...(deps.signIn && deps.platform && deps.iios.verifySignup ? { signup: true } : {}),
      };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  // What the caller may do (for the UI's hints); enforcement stays per route.
  app.secured("GET", "/v1/me/access", async ({ ctx }) => {
    const n = ctx.narrowing ?? { state: "none" as const };
    const allowed = POLICY_CATALOG.map((c) => c.action).filter(
      (a) =>
        roleHolds(ctx.role, a) &&
        n.state !== "unavailable" &&
        (n.state === "none" || n.rules.some((r) => r.action === a)),
    );
    return {
      orgId: ctx.orgId,
      principalId: ctx.principalId,
      role: ctx.role,
      orgAdmin: ctx.orgAdmin ?? false,
      // OGC-ADR-051/053: may prepare organizations and run OGC's business pages
      platformAdmin: isPlatformAdmin(ctx),
      // ADR-056: in the OGC Platform organization the app shows the platform pages only
      platformOrg: !!deps.platform && ctx.orgId === deps.platform.orgId,
      // the technical IIOS console: super admins (or, without a platform org, any org admin)
      iiosConsole: deps.platform ? isPlatformAdmin(ctx) : ctx.orgAdmin === true,
      activeCenter: ctx.activeCenter ?? null,
      narrowing:
        n.state === "policy"
          ? {
              state: "policy",
              policyRef: n.policyRef,
              version: n.version,
              name: n.name,
              rules: n.rules,
            }
          : n,
      allowed,
    };
  });

  /*
   * IIOS operator status (admin-only, read-only). The backbone of the IIOS console: it reports
   * which IIOS this deployment is bound to (mock vs real kernel) and whether dev login is open,
   * alongside the caller's own resolved context. `resolve` is always "ok" here — the secured
   * pipeline already resolved this grant at IIOS to let the request through; a failing resolve
   * never reaches a handler (it is refused 503 upstream). This endpoint decides nothing and
   * returns no learner data; it only makes the mock→kernel state visible to an operator.
   */
  app.secured("GET", "/v1/iios/status", async ({ ctx }, _req, reply) => {
    if (deps.platform ? !isPlatformAdmin(ctx) : !ctx.orgAdmin)
      return reply.code(403).send({ error: "not_admin" });
    // The TRUE directory IIOS resolves from (kernel vs seed), asked of IIOS itself — not the
    // deploy-declared `backend` label. "unknown" when IIOS does not expose it or is unreachable.
    const dir = (await deps.iios.status?.()) ?? null;
    return {
      backend: deps.iiosBackend ?? "mock",
      directory: dir?.directory ?? "unknown",
      kernelOrgs: dir?.orgs ?? [],
      devLogin: deps.devLogin ?? false,
      resolve: "ok" as const,
      orgId: ctx.orgId,
      principalId: ctx.principalId,
      role: ctx.role,
      orgAdmin: ctx.orgAdmin ?? false,
      activeCenter: ctx.activeCenter ?? null,
    };
  });

  // Real sign-in (OGC-ADR-047): relay the Google ID token to IIOS, then ask IIOS (resolve) what
  // the new grant means, so the browser gets its role for navigation. IIOS decides both steps.
  const signIn = deps.signIn;
  const signInGoogle = deps.iios.signInGoogle?.bind(deps.iios);
  if (signIn && signInGoogle) {
    // Organization names for the chooser and the session: the configured pilot name, else the
    // public directory (public_org), else none (the web shows a neutral label).
    const orgNames = async (ids: string[]): Promise<Map<string, string>> => {
      const m = new Map<string, string>();
      if (ids.length)
        for (const o of await deps.db
          .selectFrom("public_org")
          .select(["org_id", "name"])
          .where("org_id", "in", ids)
          .execute())
          m.set(o.org_id, o.name);
      if (ids.includes(signIn.orgId)) m.set(signIn.orgId, signIn.orgName);
      if (deps.platform && ids.includes(deps.platform.orgId))
        m.set(deps.platform.orgId, deps.platform.orgName);
      // ADR-057: a school opened from a trial sign-up is known by OGC's customer record
      const rest = ids.filter((i) => !m.has(i));
      if (deps.platform && rest.length)
        for (const c of await withTenant(
          deps.db,
          { orgId: deps.platform.orgId, principalId: "sign-in", requestId: "sign-in" },
          (tx) =>
            tx
              .selectFrom("biz_customer")
              .select(["customer_org", "name"])
              .where("customer_org", "in", rest)
              .execute(),
        ))
          m.set(c.customer_org, c.name);
      return m;
    };
    app.post("/v1/auth/google", { config: { public: true } }, async (req, reply) => {
      const b = (req.body ?? {}) as { idToken?: unknown; orgId?: unknown };
      if (typeof b.idToken !== "string" || b.idToken.length < 20 || b.idToken.length > 8192)
        return reply.code(400).send({ error: "bad_request" });
      if (b.orgId !== undefined && (typeof b.orgId !== "string" || !UUID.test(b.orgId)))
        return reply.code(400).send({ error: "bad_request" });
      // OGC-ADR-052: without a chosen organization IIOS uses the account's own; with several, the
      // browser shows a chooser and calls again with the one picked.
      const r = await signInGoogle(b.idToken, b.orgId as string | undefined);
      if (r.kind === "unavailable") return reply.code(503).send({ error: "iios_unavailable" });
      if (r.kind === "refused")
        return reply.code(r.reason === "not_signed_in" ? 401 : 403).send({ error: r.reason });
      if (r.kind === "choose") {
        const names = await orgNames(r.orgIds);
        const orgs = r.orgIds
          .map((id) => ({ orgId: id, orgName: names.get(id) ?? null }))
          .sort(
            (a, b2) =>
              Number(b2.orgId === signIn.orgId) - Number(a.orgId === signIn.orgId) ||
              String(a.orgName).localeCompare(String(b2.orgName)),
          );
        return { choose: orgs };
      }
      const orgId = r.orgId ?? (b.orgId as string | undefined) ?? signIn.orgId;
      const d = await deps.iios.resolve(r.grant, orgId);
      if (d.kind !== "valid") return reply.code(503).send({ error: "iios_unavailable" });
      return {
        grant: r.grant,
        expiresAt: r.expiresAt,
        orgId,
        orgName: (await orgNames([orgId])).get(orgId) ?? null,
        principalId: r.principalId,
        displayName: r.displayName,
        role: d.context.role,
        orgAdmin: d.context.orgAdmin ?? false,
      };
    });
  }

  // Sign-in with Zalo (OGC-ADR-059): the browser did PKCE with Zalo; IIOS exchanges the code with
  // the app's secret, links with a center's one-time code, and issues. Same answer as Google's.
  const signInZalo = deps.iios.signInZalo?.bind(deps.iios);
  if (signIn?.zaloAppId && signInZalo) {
    const names = async (ids: string[]) => {
      const m = new Map<string, string>();
      for (const id of ids) if (id === signIn.orgId) m.set(id, signIn.orgName);
      const rest = ids.filter((i) => !m.has(i));
      if (rest.length)
        for (const r of await deps.db
          .selectFrom("public_org")
          .select(["org_id", "name"])
          .where("org_id", "in", rest)
          .execute())
          m.set(r.org_id, r.name);
      if (deps.platform && ids.includes(deps.platform.orgId))
        m.set(deps.platform.orgId, deps.platform.orgName);
      const left = ids.filter((i) => !m.has(i));
      if (deps.platform && left.length)
        for (const c of await withTenant(
          deps.db,
          { orgId: deps.platform.orgId, principalId: "sign-in", requestId: "sign-in" },
          (tx) =>
            tx
              .selectFrom("biz_customer")
              .select(["customer_org", "name"])
              .where("customer_org", "in", left)
              .execute(),
        ))
          m.set(c.customer_org, c.name);
      return m;
    };
    const s = (v: unknown, max: number, re: RegExp) =>
      typeof v === "string" && v.length <= max && re.test(v) ? v : undefined;
    app.post("/v1/auth/zalo", { config: { public: true } }, async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const code = s(b.code, 2048, /^[A-Za-z0-9._~-]{8,}$/);
      const codeVerifier = s(b.codeVerifier, 128, /^[A-Za-z0-9._~-]{43,128}$/);
      const invite = s(b.invite, 64, /^[A-Za-z0-9_-]{16,64}$/);
      const orgId = s(b.orgId, 36, UUID);
      const ticket = s(b.ticket, 1024, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      // ADR-060: the Zalo Mini App sends its own Zalo access token (zmp-sdk) instead of a code
      const accessToken = s(b.accessToken, 4096, /^[A-Za-z0-9._~+/=-]{10,}$/);
      if (b.orgId !== undefined && !orgId) return reply.code(400).send({ error: "bad_request" });
      if (b.invite !== undefined && !invite)
        return reply.code(403).send({ error: "invite_invalid" });
      if (!ticket && !accessToken && !(code && codeVerifier))
        return reply.code(400).send({ error: "bad_request" });
      const r = await signInZalo({
        ...(ticket ? { ticket } : accessToken ? { accessToken } : { code, codeVerifier }),
        ...(invite ? { invite } : {}),
        ...(orgId ? { orgId } : {}),
      });
      if (r.kind === "unavailable") return reply.code(503).send({ error: "iios_unavailable" });
      if (r.kind === "refused") return reply.code(r.status).send({ error: r.reason });
      if (r.kind === "choose") {
        const n = await names(r.orgIds);
        return {
          choose: r.orgIds.map((id) => ({ orgId: id, orgName: n.get(id) ?? null })),
          ticket: r.ticket,
        };
      }
      const org = r.orgId ?? orgId ?? signIn.orgId;
      const d = await deps.iios.resolve(r.grant, org);
      if (d.kind !== "valid") return reply.code(503).send({ error: "iios_unavailable" });
      // Zalo withholds the name from servers outside Viet Nam: the center's directory has it
      const dirName = async () =>
        withTenant(
          deps.db,
          { orgId: org, principalId: r.principalId, requestId: req.id },
          async (tx) => {
            const pid = r.principalId;
            return (
              (
                await tx
                  .selectFrom("staff_member")
                  .select("display_name as n")
                  .where("principal_id", "=", pid)
                  .executeTakeFirst()
              )?.n ??
              (
                await tx
                  .selectFrom("teacher")
                  .select("name as n")
                  .where("principal_id", "=", pid)
                  .executeTakeFirst()
              )?.n ??
              (
                await tx
                  .selectFrom("learner")
                  .select("display_name as n")
                  .where("principal_id", "=", pid)
                  .executeTakeFirst()
              )?.n ??
              (
                await tx
                  .selectFrom("guardian_link")
                  .select("guardian_name as n")
                  .where("guardian_principal_id", "=", pid)
                  .where("guardian_name", "is not", null)
                  .executeTakeFirst()
              )?.n ??
              null
            );
          },
        );
      return {
        grant: r.grant,
        expiresAt: r.expiresAt,
        orgId: org,
        orgName: (await names([org])).get(org) ?? null,
        principalId: r.principalId,
        displayName: r.displayName || (await dirName()) || "Zalo",
        role: d.context.role,
        orgAdmin: d.context.orgAdmin ?? false,
      };
    });
  }
  // SI-1 (OGC-ADR-086): sign in with Microsoft 365 and with an e-mail code. The browser did PKCE
  // with Microsoft (or got a code by mail); IIOS redeems, checks the tenant, links by invite and
  // issues. Same answer as Google's and Zalo's.
  const signInVia = deps.iios.signInVia?.bind(deps.iios);
  if (signIn && signInVia && (signIn.microsoftClientId || signIn.emailCode)) {
    const viaNames = async (ids: string[]) => {
      const m = new Map<string, string>();
      if (ids.includes(signIn.orgId)) m.set(signIn.orgId, signIn.orgName);
      const rest = ids.filter((i) => !m.has(i));
      if (rest.length)
        for (const r of await deps.db
          .selectFrom("public_org")
          .select(["org_id", "name"])
          .where("org_id", "in", rest)
          .execute())
          m.set(r.org_id, r.name);
      if (deps.platform && ids.includes(deps.platform.orgId))
        m.set(deps.platform.orgId, deps.platform.orgName);
      const left = ids.filter((i) => !m.has(i));
      if (deps.platform && left.length)
        for (const c of await withTenant(
          deps.db,
          { orgId: deps.platform.orgId, principalId: "sign-in", requestId: "sign-in" },
          (tx) =>
            tx
              .selectFrom("biz_customer")
              .select(["customer_org", "name"])
              .where("customer_org", "in", left)
              .execute(),
        ))
          m.set(c.customer_org, c.name);
      return m;
    };
    const s = (v: unknown, max: number, re: RegExp) =>
      typeof v === "string" && v.length <= max && re.test(v) ? v : undefined;
    const finishVia = async (
      reqId: string,
      r: Awaited<ReturnType<typeof signInVia>>,
      orgId: string | undefined,
      reply: import("fastify").FastifyReply,
    ) => {
      if (r.kind === "unavailable") return reply.code(503).send({ error: "iios_unavailable" });
      if (r.kind === "refused") return reply.code(r.status).send({ error: r.reason });
      if (r.kind === "choose") {
        const n = await viaNames(r.orgIds);
        return {
          choose: r.orgIds.map((id) => ({ orgId: id, orgName: n.get(id) ?? null })),
          ticket: r.ticket,
        };
      }
      const org = r.orgId ?? orgId ?? signIn.orgId;
      const d = await deps.iios.resolve(r.grant, org);
      if (d.kind !== "valid") return reply.code(503).send({ error: "iios_unavailable" });
      // the person's name as the center wrote it (an e-mail code knows only the address)
      const pid = r.principalId;
      const dirName = await withTenant(
        deps.db,
        { orgId: org, principalId: pid, requestId: reqId },
        async (tx) =>
          (
            await tx
              .selectFrom("staff_member")
              .select("display_name as n")
              .where("principal_id", "=", pid)
              .executeTakeFirst()
          )?.n ??
          (
            await tx
              .selectFrom("teacher")
              .select("name as n")
              .where("principal_id", "=", pid)
              .executeTakeFirst()
          )?.n ??
          (
            await tx
              .selectFrom("learner")
              .select("display_name as n")
              .where("principal_id", "=", pid)
              .executeTakeFirst()
          )?.n ??
          (
            await tx
              .selectFrom("guardian_link")
              .select("guardian_name as n")
              .where("guardian_principal_id", "=", pid)
              .where("guardian_name", "is not", null)
              .executeTakeFirst()
          )?.n ??
          null,
      );
      return {
        grant: r.grant,
        expiresAt: r.expiresAt,
        orgId: org,
        orgName: (await viaNames([org])).get(org) ?? null,
        principalId: pid,
        displayName: dirName || r.displayName || pid,
        role: d.context.role,
        orgAdmin: d.context.orgAdmin ?? false,
      };
    };
    const TICKET = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
    if (signIn.microsoftClientId)
      app.post("/v1/auth/microsoft", { config: { public: true } }, async (req, reply) => {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const code = s(b.code, 4096, /^[\x21-\x7e]{8,}$/);
        const codeVerifier = s(b.codeVerifier, 128, /^[A-Za-z0-9._~-]{43,128}$/);
        const orgId = s(b.orgId, 36, UUID);
        const ticket = s(b.ticket, 2048, TICKET);
        if (b.orgId !== undefined && !orgId) return reply.code(400).send({ error: "bad_request" });
        if (!ticket && !(code && codeVerifier))
          return reply.code(400).send({ error: "bad_request" });
        const r = await signInVia("microsoft", {
          ...(ticket ? { ticket } : { code: code!, codeVerifier: codeVerifier! }),
          ...(orgId ? { orgId } : {}),
        });
        return finishVia(req.id, r, orgId, reply);
      });
    const emailStart = deps.iios.emailStart?.bind(deps.iios);
    const EMAIL = /^[^@\s]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,}$/;
    if (signIn.emailCode && emailStart) {
      app.post("/v1/auth/email/start", { config: { public: true } }, async (req, reply) => {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const email = typeof b.email === "string" ? b.email.trim() : "";
        if (!EMAIL.test(email)) return reply.code(400).send({ error: "bad_request" });
        const ok = await emailStart(email.toLowerCase());
        if (ok === null) return reply.code(503).send({ error: "iios_unavailable" });
        if (!ok) return reply.code(400).send({ error: "bad_request" });
        return { sent: true };
      });
      app.post("/v1/auth/email/verify", { config: { public: true } }, async (req, reply) => {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
        const code = s(b.code, 6, /^[0-9]{6}$/);
        const orgId = s(b.orgId, 36, UUID);
        const ticket = s(b.ticket, 2048, TICKET);
        if (b.orgId !== undefined && !orgId) return reply.code(400).send({ error: "bad_request" });
        if (!ticket && !(EMAIL.test(email) && code))
          return reply.code(400).send({ error: "bad_request" });
        const r = await signInVia("email", {
          ...(ticket ? { ticket } : { email, code: code! }),
          ...(orgId ? { orgId } : {}),
        });
        return finishVia(req.id, r, orgId, reply);
      });
    }
  }
  // SI-1: the Microsoft 365 tenants whose accounts may sign in to this org (the org admin's).
  const msTenants = deps.iios.msTenants?.bind(deps.iios);
  if (signIn?.microsoftClientId && msTenants)
    app.secured("POST", "/v1/identity/microsoft-tenants", async (caller, req, reply) => {
      if (!caller.ctx.orgAdmin) return reply.code(403).send({ error: "not_org_admin" });
      const b = (req.body ?? {}) as { add?: unknown; remove?: unknown };
      const add = typeof b.add === "string" ? b.add.trim().toLowerCase() : undefined;
      const remove = typeof b.remove === "string" ? b.remove : undefined;
      if ((b.add !== undefined && !add) || (b.remove !== undefined && !remove))
        return reply.code(400).send({ error: "bad_request" });
      const grant = (req.headers.authorization ?? "").slice(7).trim();
      const r = await msTenants(grant, caller.ctx.orgId, {
        ...(add ? { add } : {}),
        ...(remove ? { remove } : {}),
      });
      if (!r) return reply.code(503).send({ error: "iios_unavailable" });
      return reply.code(r.status).send(r.body);
    });

  // A one-time link for signing in with Zalo: staff and the org admin for anyone; anyone for
  // themselves. IIOS checks who may.
  const zaloCode = deps.iios.zaloCode?.bind(deps.iios);
  if (signIn?.zaloAppId && zaloCode)
    app.secured("POST", "/v1/identity/zalo-code", async (caller, req, reply) => {
      const b = (req.body ?? {}) as { principalId?: unknown };
      const pid = b.principalId === undefined ? caller.ctx.principalId : b.principalId;
      if (typeof pid !== "string" || pid.length > 128)
        return reply.code(400).send({ error: "bad_request" });
      const grant = (req.headers.authorization ?? "").slice(7).trim();
      const r = await zaloCode(grant, caller.ctx.orgId, pid);
      if (!r) return reply.code(503).send({ error: "iios_unavailable" });
      const body = (r.body ?? {}) as { code?: unknown; expiresAt?: unknown; error?: unknown };
      if (r.status !== 200 || typeof body.code !== "string")
        return reply
          .code(r.status === 200 ? 502 : r.status)
          .send({ error: typeof body.error === "string" ? body.error : "iios_refused" });
      return { code: body.code, expiresAt: body.expiresAt };
    });

  // Sign-out (A2b-3): IIOS revokes the presented grant. Public so an already-expired session can
  // still sign out cleanly; a grant that does not open is simply not revoked.
  const revoke = deps.iios.revoke?.bind(deps.iios);
  if (revoke)
    app.post("/v1/auth/signout", { config: { public: true } }, async (req) => {
      const h = req.headers.authorization ?? "";
      const grant = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
      return { ok: grant ? await revoke(grant) : false };
    });

  if (deps.devLogin) {
    const dev = deps.iios.dev;
    if (!dev) throw new Error("api: devLogin needs an IIOS client with dev endpoints");
    app.get("/v1/dev/personas", { config: { public: true } }, async (_req, reply) => {
      const m = await dev.members();
      return m ?? reply.code(503).send({ error: "iios_unavailable" });
    });
    app.post("/v1/dev/login", { config: { public: true } }, async (req, reply) => {
      const b = (req.body ?? {}) as { principalId?: unknown; orgId?: unknown };
      if (typeof b.principalId !== "string" || typeof b.orgId !== "string" || !UUID.test(b.orgId))
        return reply.code(400).send({ error: "bad_request" });
      const g = await dev.issue(b.principalId, b.orgId);
      return g ? { ...g, orgId: b.orgId } : reply.code(404).send({ error: "not_a_member" });
    });
  }

  registerSchedule(app);
  registerAttendance(app);
  registerAttendanceBoard(app);
  registerExcuses(app);
  registerMySchedule(app);
  registerLive(app, deps.db, deps.now ?? Date.now);
  registerMakeup(app);
  registerWorkforce(app);
  registerAdmissions(app);
  registerBilling(app);
  registerPartners(app);
  registerCourses(app, deps.unsplash);
  registerMedia(app, deps.unsplash);
  registerAvatars(app);
  registerClassCourses(app);
  registerStudents(app);
  registerEngine(app);
  registerGrowth(app, deps.db, deps.now ?? Date.now);
  registerShowcase(app, deps.db, deps.now ?? Date.now);
  registerSite(app, deps.db, deps.now ?? Date.now, deps.unsplash, deps.drive ?? null, {
    target: deps.siteDomains?.target ?? "app.ogc.eduos.vn",
    ips: deps.siteDomains?.ips ?? [],
    dns: deps.siteDomains?.dns ?? systemDns(),
    fetcher: deps.wpFetch ?? httpsFetcher(),
  });
  registerWpImport(app, deps.now ?? Date.now, deps.wpFetch ?? httpsFetcher(), deps.drive ?? null);
  registerBrand(app, deps.db, deps.now ?? Date.now, deps.credentials ?? [fakeCredly], (tx) =>
    shownCount(tx, (deps.now ?? Date.now)()),
  );
  registerRewards(app);
  registerShop(app);
  registerWords(app);
  registerLetters(app);
  registerNotify(app);
  registerDashboard(app);
  registerTeaching(app);
  registerAccess(app, deps.iios);
  registerConsent(app, deps.iios);
  registerMembers(app, deps.iios);
  registerAppearance(app);
  registerSetup(app, deps.iios, isPlatformAdmin, deps.platform?.orgId);
  registerBusiness(
    app,
    deps.db,
    isPlatformAdmin,
    deps.signIn,
    { sepay: !!deps.sepay },
    deps.platform,
  );
  registerSignup(app, deps.db, deps.iios, isPlatformAdmin, deps.platform, deps.now ?? Date.now);
  registerSubscription(app, deps.db, deps.platform);
  const { packagesOf } = registerPackages(app, deps.db, deps.platform, isPlatformAdmin);
  registerSchool(app, packagesOf);
  registerSchoolMatrix(app, packagesOf);
  registerSchoolTimetable(app, packagesOf);
  registerSchoolHomeroom(app, packagesOf);
  registerSchoolPositions(app, packagesOf);
  registerUnitPlanner(app, packagesOf);
  registerClassTabs(app);
  registerClassTaskLinks(app);
  registerSchoolQa(app, async (c) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"));
  registerSchoolCriteria(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerSchoolPlans(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerSchoolTermGrades(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerSchoolGdpt(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerSchoolHocBa(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerStudentProfile(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerPortfolio(
    app,
    deps.db,
    async (c) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
    deps.drive ?? null,
    deps.now ?? Date.now,
  );
  registerPortfolioTags(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerIbCore(app, async (c) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"));
  registerIbProjects(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerIbManager(app, async (c) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"));
  registerK12Workforce(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerWorkforcePlan(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerWorkforceHiring(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerSchoolClasses(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerAttendanceIntel(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerSchoolReports(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerSchoolReportAtl(app);
  registerSchoolFees(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerAwards(app, async (c) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"));
  registerConduct(app, async (c) => (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"));
  registerContactBook(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerConferences(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerChat(app, deps.db, deps.drive ?? null, deps.now ?? Date.now);
  registerChatRecords(app);
  registerSchoolQaPeriod(app, async (c) =>
    (await packagesOf(c.ctx.orgId, c.requestId)).includes("k12"),
  );
  registerSchoolManagebac(
    app,
    packagesOf,
    deps.secretsKey,
    deps.managebacFetch ?? fetch,
    deps.managebacFetch ? 0 : 250,
    deps.iios,
  );
  // K12-MB-sync: the nightly ManageBac sync (main.ts starts the timer)
  registerMbSyncRoutes(
    app,
    {
      db: deps.db,
      iios: deps.iios,
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.mbSyncPauseMs !== undefined ? { pauseMs: deps.mbSyncPauseMs } : {}),
    },
    async (orgId, requestId) => (await packagesOf(orgId, requestId)).includes("k12"),
  );
  registerPlatform(app, deps.db, deps.iios, isPlatformAdmin, {
    ...(deps.platform ? { platform: deps.platform } : {}),
    ...(deps.signIn ? { signIn: deps.signIn } : {}),
    backend: deps.iiosBackend ?? "mock",
    environment: deps.environment ?? "staging",
    sepay: !!deps.sepay,
    secretsKey: !!deps.secretsKey,
  });
  registerSepay(app, deps.db, deps.sepay, deps.now ?? Date.now);
  registerTuitionPay(app, deps.db, deps.secretsKey, deps.now ?? Date.now);
  return app;
}
