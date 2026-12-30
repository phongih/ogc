/*
 * MOCK IIOS server for the OGC Platform (ADR-040 §3.3) — dev / staging, synthetic data only.
 *
 * Plays the IIOS side of the handoff (23/11): issues sealed grants for synthetic principals,
 * resolves a presented grant to a DECIDED state + context, carries `orgAdmin` and `narrowing`,
 * and revokes. It holds the dev signing key; the OGC API holds only a client secret and calls
 * `resolve`. Replacing this with real IIOS changes the URL and credentials, not OGC's logic.
 *
 * Every endpoint requires the client secret (Authorization: Bearer <secret>). It refuses to start
 * without a key of at least 32 bytes and refuses NODE_ENV=production (see main.ts).
 */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { IiosGrantedContext, type IiosContextResolution, type PolicyRule } from "@ogc/contracts";
import {
  adminView,
  isOrgAdmin,
  memoryStore,
  narrowingFor,
  ops,
  rolePolicy,
  type AdminCall,
  type PolicyRecord,
  type PolicyStore,
} from "./policies.js";
import { MEMBERS, ORGS, seedPolicies, type Member } from "./seed.js";
import { open, sign } from "./token.js";
import type { KernelResolver } from "./kernel/client.js";
import type { GoogleVerifier } from "./google.js";
import type { IdentityStore } from "./identity.js";
import type { MicrosoftIdentity, MicrosoftVerifier, MsTenantStore } from "./microsoft.js";
import { emailCodes, emailTicket, openEmailTicket, type EmailCodeStore, type Mailer } from "./emailCode.js";
import { openZaloTicket, zaloTicket, type ZaloIdentity, type ZaloLinks, type ZaloVerifier } from "./zalo.js";
import type { DirectoryQueue, RequestKind } from "./directoryQueue.js";
import { KINDS } from "./directoryQueue.js";
import {
  CONSENT_METHODS,
  CONSENT_PURPOSE,
  CONSENT_SCOPE,
  type CenterConsentStore,
  type ConsentKernel,
  type ConsentMethod,
  type ConsentTextStore,
} from "./consent.js";

export interface IiosMockOptions {
  key: Buffer; // dev signing key, ≥ 32 bytes
  clientId: string; // the one client allowed (OGC)
  clientSecret: string;
  now?: () => number; // ms, for tests
  /** Where policies live. Default: in memory (`state`); main.ts passes the PostgreSQL store. */
  store?: PolicyStore;
  /** When set (S3c, OGC-ADR-043), role + orgAdmin come from the IIOS kernel instead of the
   *  seed directory; narrowing still comes from the policy store. Membership is the kernel's. */
  kernel?: KernelResolver;
  /** Real sign-in (OGC-ADR-047): both set → POST /v1/signin/google is served. */
  google?: GoogleVerifier;
  identities?: IdentityStore;
  /**
   * Sign-in with Zalo (OGC-ADR-059): POST /v1/signin/zalo exchanges a PKCE code; accounts are
   * linked by one-time codes the center creates (POST /v1/identity/zalo-code).
   */
  zalo?: { verifier: ZaloVerifier; links: ZaloLinks; codeTtlMs?: number };
  /** SI-1 (OGC-ADR-086): sign in with Microsoft 365 — only accounts of the tenants an org registered. */
  microsoft?: { verifier: MicrosoftVerifier; tenants: MsTenantStore };
  /** SI-1 (OGC-ADR-086): sign in with a one-time code by e-mail. */
  emailCode?: { store: EmailCodeStore; mailer: Mailer; hourlyCap?: number };
  /**
   * Revoked grant ids. Default: in memory (`state.revoked`); main.ts passes the PostgreSQL store
   * so a sign-out survives a restart.
   */
  revocations?: RevocationStore;
  /**
   * Production mode (A2b-1b, OGC-ADR-046/047): membership only from the kernel, sign-in only with
   * Google, revocations persisted; the synthetic surfaces — /v1/dev/*, the seed-based policy
   * administration (/v1/admin/*) and /v1/orgs — answer 404. Refuses to build without a kernel,
   * Google sign-in and a revocation store.
   */
  production?: boolean;
  /**
   * Guardian consent (A2b-3): the kernel records and answers consents; the text store holds the
   * exact text shown. When set, a LEARNER may sign in only with an active guardian consent —
   * given from the parent's own account (kernel) or recorded by the center (`center`, ADR-050).
   */
  consent?: { kernel: ConsentKernel; texts: ConsentTextStore; center?: CenterConsentStore };
  /**
   * User management (OGC-ADR-049): the Org Admin queues directory changes; the worker applies them.
   * `verifier` (the kernel) lets a staff member verify a guardian link with D-14 in the kernel.
   */
  directory?: {
    queue: DirectoryQueue;
    verifier?: {
      verifyGuardianLink(orgId: string, staffSub: string, guardianSub: string, learnerSub: string, evidence: string): Promise<string>;
    };
  };
}

export interface RevocationStore {
  add(jti: string, expiresAt: Date): Promise<void>;
  has(jti: string): Promise<boolean>;
  /** owner 30/12: a principal whose access was removed — no grant resolves, none is issued */
  blocked?(orgId: string, principalId: string): Promise<boolean>;
  removed?(orgId: string): Promise<{ principal: string; email: string | null; at: string }[]>;
}

export interface IiosMockState {
  policies: Map<string, PolicyRecord>; // the memory store's data (unused with a PostgreSQL store)
  attachments: Map<string, string>; // principalId → policy ref
  revoked: Set<string>; // grant ids
}

const DEFAULT_TTL = 8 * 3600;
const PLATFORM_LOGIN = "iios_app_o_platform"; // ADR-056
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TTL = 24 * 3600;

export function buildIiosMock(opts: IiosMockOptions): {
  app: FastifyInstance;
  state: IiosMockState;
} {
  if (opts.key.length < 32) throw new Error("iios-mock: signing key must be at least 32 bytes");
  const now = opts.now ?? Date.now;
  const state: IiosMockState = {
    policies: new Map(seedPolicies().map((p) => [p.ref, p])),
    attachments: new Map(),
    revoked: new Set(),
  };
  const store = opts.store ?? memoryStore(state);
  const production = opts.production === true;
  if (production && !(opts.kernel && opts.google && opts.identities && opts.revocations))
    throw new Error(
      "iios: production mode needs the kernel directory, Google sign-in, identity links and a revocation store",
    );
  // Write-through: the memory set answers fast and the store survives restarts.
  const revocations: RevocationStore = {
    async add(jti, expiresAt) {
      state.revoked.add(jti);
      await opts.revocations?.add(jti, expiresAt);
    },
    async has(jti) {
      return state.revoked.has(jti) || ((await opts.revocations?.has(jti)) ?? false);
    },
  };
  const app = Fastify({ logger: false, bodyLimit: 32 * 1024 });
  const secret = Buffer.from(opts.clientSecret);

  app.addHook("onRequest", async (req, reply) => {
    const h = req.headers.authorization ?? "";
    const got = Buffer.from(h.startsWith("Bearer ") ? h.slice(7) : "");
    if (got.length !== secret.length || !timingSafeEqual(got, secret))
      return reply.code(401).send({ error: "client_unauthorized" });
  });

  // Production: the synthetic surfaces do not exist (checked after the client credential).
  if (production)
    app.addHook("onRequest", async (req, reply) => {
      const path = req.url.split("?")[0] ?? "";
      if (/^\/v1\/(dev|admin|orgs)(\/|$)/.test(path)) return reply.code(404).send({ error: "not_found" });
    });

  const memberOf = (principalId: string, orgId: string): Member | undefined =>
    MEMBERS.find((m) => m.principalId === principalId && m.orgId === orgId);

  // Dev login: issue a grant for a synthetic member of the organization.
  app.post("/v1/dev/grants", async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const principalId = typeof b.principalId === "string" ? b.principalId : "";
    const orgId = typeof b.orgId === "string" ? b.orgId : "";
    const ac = typeof b.activeCenter === "string" ? b.activeCenter : undefined;
    const ttl = typeof b.ttlSeconds === "number" ? b.ttlSeconds : DEFAULT_TTL;
    const m = memberOf(principalId, orgId);
    if (!m || m.role === null) return reply.code(404).send({ error: "not_a_member" });
    if (ac && !ORGS.find((o) => o.id === orgId)?.centers.some((c) => c.id === ac))
      return reply.code(422).send({ error: "unknown_center" });
    if (!(ttl > 0 && ttl <= MAX_TTL)) return reply.code(422).send({ error: "bad_ttl" });
    const iat = Math.floor(now() / 1000);
    const { token, payload } = sign(opts.key, {
      cid: opts.clientId,
      org: orgId,
      sub: principalId,
      purpose: "ogc.platform",
      ...(ac ? { ac } : {}),
      iat,
      exp: iat + ttl,
    });
    return { grant: token, expiresAt: new Date(payload.exp * 1000).toISOString() };
  });

  // Membership from the kernel. The kernel derives "teacher" from class assignments, so a teacher
  // added from the Members page has no role until a class is assigned. Such a teacher is still a
  // member when the kernel holds the principal as a teacher AND the principal is linked to a
  // Google account: deactivation deletes the link (and ends assignments), so it still ends access.
  const kernelMember = async (orgId: string, sub: string) => {
    const k = opts.kernel!;
    // owner 30/12: "Remove access" ends access at once — grants already issued included
    if (await opts.revocations?.blocked?.(orgId, sub)) return null;
    const m = await k.resolve(orgId, sub);
    if (m) return m;
    const linked = (opts.identities?.linked ? await opts.identities.linked(orgId, sub) : false) || (opts.zalo ? await opts.zalo.links.linked(orgId, sub) : false);
    if (k.holds && linked && (await k.holds(orgId, sub, "teacher")))
      return { role: "teacher" as const, orgAdmin: false };
    return null;
  };

  // Real sign-in (OGC-ADR-047): IIOS verifies the Google ID token, maps the account to a principal
  // through an invite-first identity link, checks membership in the directory, and issues the
  // same sealed grant as the dev path. Refusals carry no detail beyond their code.
  const google = opts.google;
  const identities = opts.identities;
  // ADR-057: a trial sign-up proves who is asking with Google; IIOS verifies the token and says
  // which verified e-mail it is. Nothing is linked or issued.
  if (google)
    app.post("/v1/signup/google", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const who = await google.verify(typeof b.idToken === "string" ? b.idToken : "");
      if (!who) return reply.code(401).send({ error: "not_signed_in" });
      return { sub: who.sub, email: who.email, name: who.name ?? null };
    });
  if (google && identities) {
    app.post("/v1/signin/google", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      let orgId = typeof b.orgId === "string" ? b.orgId : "";
      if (orgId && !UUID_RE.test(orgId)) return reply.code(400).send({ error: "bad_request" });
      const who = await google.verify(typeof b.idToken === "string" ? b.idToken : "");
      if (!who) return reply.code(401).send({ error: "not_signed_in" });
      // No organization named (OGC-ADR-052): the account's own organizations decide. One → sign in
      // there; several → the caller chooses (the list goes only to the holder of this Google token);
      // none → not invited. With a kernel, only organizations the kernel serves count.
      if (!orgId) {
        if (!identities.orgsFor) return reply.code(400).send({ error: "bad_request" });
        const served = opts.kernel?.orgIds ? new Set(opts.kernel.orgIds()) : null;
        const orgs = (await identities.orgsFor(who.sub, who.email)).filter((o) => !served || served.has(o)).sort();
        if (orgs.length === 0) return reply.code(403).send({ error: "not_invited" });
        if (orgs.length > 1) return { choose: orgs };
        orgId = orgs[0]!;
      }
      const link = await identities.signIn(orgId, who.sub, who.email);
      if (!link) return reply.code(403).send({ error: "not_invited" });
      const member = opts.kernel
        ? await kernelMember(orgId, link.principalId)
        : (() => {
            const m = memberOf(link.principalId, orgId);
            return m && m.role !== null ? m : null;
          })();
      if (!member) return reply.code(403).send({ error: "not_a_member" });
      // A learner signs in only once a guardian has consented (ADR-047 §6).
      if (
        opts.consent &&
        member.role === "learner" &&
        !(await opts.consent.kernel.hasConsent(orgId, link.principalId, CONSENT_PURPOSE)) &&
        !(await opts.consent.center?.has(orgId, link.principalId))
      )
        return reply.code(403).send({ error: "consent_required" });
      const iat = Math.floor(now() / 1000);
      const { token, payload } = sign(opts.key, {
        cid: opts.clientId,
        org: orgId,
        sub: link.principalId,
        purpose: "ogc.platform",
        iat,
        exp: iat + DEFAULT_TTL,
      });
      return {
        grant: token,
        expiresAt: new Date(payload.exp * 1000).toISOString(),
        orgId,
        principalId: link.principalId,
        displayName: who.name ?? who.email,
      };
    });
  }

  // ── SI-1 (OGC-ADR-086): Microsoft 365 and e-mail codes ──────────────────────────────────────
  // Both end like Google's: an identity link (invite first), membership in the directory, a
  // learner only with a guardian's consent, then the sealed grant.
  const finish = async (
    reply: import("fastify").FastifyReply,
    orgId: string,
    principalId: string,
    displayName: string,
  ) => {
    const member = opts.kernel
      ? await kernelMember(orgId, principalId)
      : (() => {
          const m = memberOf(principalId, orgId);
          return m && m.role !== null ? m : null;
        })();
    if (!member) return reply.code(403).send({ error: "not_a_member" });
    if (
      opts.consent &&
      member.role === "learner" &&
      !(await opts.consent.kernel.hasConsent(orgId, principalId, CONSENT_PURPOSE)) &&
      !(await opts.consent.center?.has(orgId, principalId))
    )
      return reply.code(403).send({ error: "consent_required" });
    const iat = Math.floor(now() / 1000);
    const { token, payload } = sign(opts.key, {
      cid: opts.clientId,
      org: orgId,
      sub: principalId,
      purpose: "ogc.platform",
      iat,
      exp: iat + DEFAULT_TTL,
    });
    return { grant: token, expiresAt: new Date(payload.exp * 1000).toISOString(), orgId, principalId, displayName };
  };
  const servedOrgs = () => (opts.kernel?.orgIds ? new Set(opts.kernel.orgIds()) : null);
  const seal = (label: string, v: object, ttlMs = 5 * 60_000) => {
    const body = Buffer.from(JSON.stringify({ ...v, exp: now() + ttlMs })).toString("base64url");
    return `${body}.${createHmac("sha256", opts.key).update(`${label}.${body}`).digest("base64url")}`;
  };
  const unseal = <T>(label: string, t: string): T | null => {
    const [body = "", sig = ""] = t.split(".");
    const want = createHmac("sha256", opts.key).update(`${label}.${body}`).digest();
    const got = Buffer.from(sig, "base64url");
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    try {
      const v = JSON.parse(Buffer.from(body, "base64url").toString()) as T & { exp?: unknown };
      return typeof v.exp === "number" && v.exp > now() ? v : null;
    } catch {
      return null;
    }
  };

  const ms = opts.microsoft;
  if (ms && identities?.signInAs && identities.orgsForAs) {
    const ids = identities;
    app.post("/v1/signin/microsoft", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const orgId = typeof b.orgId === "string" ? b.orgId : "";
      if (orgId && !UUID_RE.test(orgId)) return reply.code(400).send({ error: "bad_request" });
      let who: MicrosoftIdentity | null = null;
      if (typeof b.ticket === "string" && b.ticket) who = unseal<MicrosoftIdentity>("ms-ticket", b.ticket);
      else {
        const code = typeof b.code === "string" ? b.code : "";
        const verifier = typeof b.codeVerifier === "string" ? b.codeVerifier : "";
        if (!code || code.length > 4096 || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return reply.code(400).send({ error: "bad_request" });
        try {
          who = await ms.verifier.exchange(code, verifier);
        } catch {
          return reply.code(503).send({ error: "microsoft_unavailable" });
        }
      }
      if (!who) return reply.code(401).send({ error: "not_signed_in" });
      const subject = `${who.tid}:${who.oid}`;
      const allowed = new Set(await ms.tenants.orgsOf(who.tid));
      if (allowed.size === 0) return reply.code(403).send({ error: "tenant_not_registered" });
      const served = servedOrgs();
      const orgs = (await ids.orgsForAs!("microsoft", subject, who.email))
        .filter((o) => allowed.has(o) && (!served || served.has(o)))
        .sort();
      if (orgs.length === 0 || (orgId && !orgs.includes(orgId))) return reply.code(403).send({ error: "not_invited" });
      if (!orgId && orgs.length > 1) return { choose: orgs, ticket: seal("ms-ticket", who) };
      const org = orgId || orgs[0]!;
      const link = await ids.signInAs!("microsoft", org, subject, who.email);
      if (!link) return reply.code(403).send({ error: "not_invited" });
      return finish(reply, org, link.principalId, who.name ?? who.email);
    });
  }

  const ec = opts.emailCode;
  if (ec && identities?.signInAs && identities.orgsForAs) {
    const ids = identities;
    const EMAIL = /^[^@\s]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/;
    const codes = emailCodes({
      key: opts.key,
      store: ec.store,
      mailer: ec.mailer,
      now,
      ...(ec.hourlyCap ? { hourlyCap: ec.hourlyCap } : {}),
      known: async (email) => {
        const served = servedOrgs();
        return (await ids.orgsForAs!("email", email, email)).some((o) => !served || served.has(o));
      },
    });
    // Always the same answer: nobody learns from it whether an address belongs to a member.
    app.post("/v1/signin/email/start", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
      if (!EMAIL.test(email)) return reply.code(400).send({ error: "bad_request" });
      await codes.start(email);
      return { sent: true };
    });
    app.post("/v1/signin/email/verify", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const orgId = typeof b.orgId === "string" ? b.orgId : "";
      if (orgId && !UUID_RE.test(orgId)) return reply.code(400).send({ error: "bad_request" });
      let email: string | null = null;
      if (typeof b.ticket === "string" && b.ticket) email = openEmailTicket(opts.key, b.ticket, now());
      else {
        const e = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
        const code = typeof b.code === "string" ? b.code.trim() : "";
        if (!EMAIL.test(e)) return reply.code(400).send({ error: "bad_request" });
        email = (await codes.check(e, code)) ? e : null;
      }
      if (!email) return reply.code(401).send({ error: "code_invalid" });
      const served = servedOrgs();
      const orgs = (await ids.orgsForAs!("email", email, email)).filter((o) => !served || served.has(o)).sort();
      if (orgs.length === 0 || (orgId && !orgs.includes(orgId))) return reply.code(403).send({ error: "not_invited" });
      if (!orgId && orgs.length > 1) return { choose: orgs, ticket: emailTicket(opts.key, email, now()) };
      const org = orgId || orgs[0]!;
      const link = await ids.signInAs!("email", org, email, email);
      if (!link) return reply.code(403).send({ error: "not_invited" });
      return finish(reply, org, link.principalId, email);
    });
  }

  // ── sign-in with Zalo (OGC-ADR-059) ─────────────────────────────────────────────────────────
  const zalo = opts.zalo;
  if (zalo) {
    const ZCODE = /^[A-Za-z0-9_-]{16,64}$/;
    app.post("/v1/signin/zalo", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const orgId = typeof b.orgId === "string" ? b.orgId : "";
      if (orgId && !UUID_RE.test(orgId)) return reply.code(400).send({ error: "bad_request" });
      // who: from a ticket (choosing an organization after signing in), or Zalo's code
      let who: ZaloIdentity | null = null;
      if (typeof b.ticket === "string" && b.ticket) who = openZaloTicket(opts.key, b.ticket, now());
      else if (typeof b.accessToken === "string" && zalo.verifier.identify) {
        // ADR-060: the Zalo Mini App's own access token (zmp-sdk); Zalo says whose it is
        if (!/^[A-Za-z0-9._~+/=-]{10,4096}$/.test(b.accessToken)) return reply.code(400).send({ error: "bad_request" });
        try {
          who = await zalo.verifier.identify(b.accessToken);
        } catch {
          return reply.code(503).send({ error: "zalo_unavailable" });
        }
      } else {
        const code = typeof b.code === "string" ? b.code : "";
        const verifier = typeof b.codeVerifier === "string" ? b.codeVerifier : "";
        if (code.length < 8 || code.length > 2048 || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return reply.code(400).send({ error: "bad_request" });
        try {
          who = await zalo.verifier.exchange(code, verifier);
        } catch {
          return reply.code(503).send({ error: "zalo_unavailable" });
        }
      }
      if (!who) return reply.code(401).send({ error: "not_signed_in" });
      // a code from the center links this Zalo account first
      if (typeof b.invite === "string" && b.invite) {
        if (!ZCODE.test(b.invite)) return reply.code(403).send({ error: "invite_invalid" });
        const r = await zalo.links.redeem(b.invite, who);
        if (!r.ok) return reply.code(403).send({ error: r.reason });
      }
      const served = opts.kernel?.orgIds ? new Set(opts.kernel.orgIds()) : null;
      const mine = (await zalo.links.links(who.sub)).filter((l) => !served || served.has(l.orgId));
      const pick = orgId ? mine.find((l) => l.orgId === orgId) : mine.length === 1 ? mine[0] : undefined;
      if (!pick) {
        if (mine.length > 1 && !orgId) return { choose: mine.map((l) => l.orgId).sort(), ticket: zaloTicket(opts.key, who, now()) };
        return reply.code(403).send({ error: "not_linked" });
      }
      const member = opts.kernel
        ? await kernelMember(pick.orgId, pick.principalId)
        : (() => {
            const m = memberOf(pick.principalId, pick.orgId);
            return m && m.role !== null ? m : null;
          })();
      if (!member) return reply.code(403).send({ error: "not_a_member" });
      if (
        opts.consent &&
        member.role === "learner" &&
        !(await opts.consent.kernel.hasConsent(pick.orgId, pick.principalId, CONSENT_PURPOSE)) &&
        !(await opts.consent.center?.has(pick.orgId, pick.principalId))
      )
        return reply.code(403).send({ error: "consent_required" });
      const iat = Math.floor(now() / 1000);
      const { token, payload } = sign(opts.key, { cid: opts.clientId, org: pick.orgId, sub: pick.principalId, purpose: "ogc.platform", iat, exp: iat + DEFAULT_TTL });
      return {
        grant: token,
        expiresAt: new Date(payload.exp * 1000).toISOString(),
        orgId: pick.orgId,
        principalId: pick.principalId,
        displayName: who.name, // null when Zalo withholds it; OGC takes the directory's name
      };
    });
  }

  // ── guardian consent (A2b-3) ────────────────────────────────────────────────────────────────
  // Called by the OGC API with the GUARDIAN'S grant. IIOS opens the grant itself, checks the
  // caller is a guardian of the org, and lets the kernel decide.
  const consent = opts.consent;
  if (consent) {
    const guardianOf = async (
      b: Record<string, unknown>,
    ): Promise<{ org: string; sub: string } | null> => {
      const p = open(opts.key, typeof b.grant === "string" ? b.grant : "");
      if (!p || p.cid !== opts.clientId || p.exp * 1000 <= now() || (await revocations.has(p.jti)))
        return null;
      if (typeof b.orgId !== "string" || b.orgId !== p.org) return null;
      const role = opts.kernel
        ? (await kernelMember(p.org, p.sub))?.role
        : memberOf(p.sub, p.org)?.role;
      return role === "guardian" ? { org: p.org, sub: p.sub } : null;
    };
    app.post("/v1/consent/status", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const g = await guardianOf(b);
      if (!g) return reply.code(403).send({ error: "not_a_guardian" });
      const learners = Array.isArray(b.learners)
        ? b.learners.filter((x): x is string => typeof x === "string").slice(0, 50)
        : [];
      const text = await consent.texts.current(g.org, CONSENT_PURPOSE);
      return {
        text,
        learners: await Promise.all(
          learners.map(async (learner) => ({
            learner,
            consented: await consent.kernel.hasConsent(g.org, learner, CONSENT_PURPOSE, g.sub),
          })),
        ),
      };
    });
    app.post("/v1/consent/record", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const g = await guardianOf(b);
      if (!g) return reply.code(403).send({ error: "not_a_guardian" });
      if (typeof b.learner !== "string" || !b.learner)
        return reply.code(400).send({ error: "bad_request" });
      const text = await consent.texts.current(g.org, CONSENT_PURPOSE);
      if (!text || b.version !== text.version || b.sha256 !== text.sha256)
        return reply.code(409).send({ ok: false, reason: "text_changed" });
      if (await consent.kernel.hasConsent(g.org, b.learner, CONSENT_PURPOSE, g.sub))
        return { ok: true, already: true };
      const ok = await consent.kernel.recordConsent(g.org, g.sub, b.learner, {
        purpose: CONSENT_PURPOSE,
        scope: CONSENT_SCOPE,
        version: text.version,
        sha256: text.sha256,
      });
      return ok ? { ok: true } : reply.code(403).send({ ok: false, reason: "refused" });
    });
  }

  // ── user management (OGC-ADR-049) ───────────────────────────────────────────────────────────
  // Called by the OGC API with the ADMIN's (or, for verify, the staff member's) grant. IIOS opens
  // the grant and asks the directory who the caller is; the change itself is only queued.
  const directory = opts.directory;
  if (directory) {
    const callerOfGrant = async (b: Record<string, unknown>) => {
      const p = open(opts.key, typeof b.grant === "string" ? b.grant : "");
      if (!p || p.cid !== opts.clientId || p.exp * 1000 <= now() || (await revocations.has(p.jti))) return null;
      if (typeof b.orgId !== "string" || b.orgId !== p.org) return null;
      if (opts.kernel) {
        const m = await kernelMember(p.org, p.sub);
        return m ? { org: p.org, sub: p.sub, role: m.role as string, orgAdmin: m.orgAdmin === true } : null;
      }
      const m = memberOf(p.sub, p.org); // seed (staging without a kernel): "admin" = staff + org admin
      if (!m?.role) return null;
      return { org: p.org, sub: p.sub, role: m.role === "admin" ? "staff" : m.role, orgAdmin: m.role === "admin" };
    };
    const LABEL = /^[a-z0-9][a-z0-9-]{0,63}$/;
    // K12-MB-sync (owner 25/12): the OGC API's nightly ManageBac sync acts as a system actor, not
    // a person. Only the API holds the client secret every call here already proves, and only three
    // routes accept it: the directory state, queued changes (the sync's kinds) and consent from the
    // school's records. It never verifies a parent (D-14 stays with a person).
    const SERVICE_GRANT = "service:managebac-sync";
    const SERVICE_SUB = "svc-managebac";
    const SERVICE_KINDS = new Set(["add_person", "claim_guardian", "add_class", "set_class_teacher", "add_to_class_many", "remove_from_class", "deactivate_person"]);
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const callerOrService = async (b: Record<string, unknown>) =>
      b.grant === SERVICE_GRANT && typeof b.orgId === "string" && UUID_RE.test(b.orgId)
        ? { org: b.orgId, sub: SERVICE_SUB, role: "staff", orgAdmin: true, service: true as const }
        : await callerOfGrant(b);

    // OGC-ADR-059: a one-time code that links a Zalo account to a person of the organization.
    // The org admin or staff create it for anyone in the directory; anyone for themselves.
    if (opts.zalo) {
      const zl = opts.zalo.links;
      app.post("/v1/identity/zalo-code", async (req, reply) => {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const c = await callerOfGrant(b);
        const pid = typeof b.principalId === "string" ? b.principalId : "";
        if (!c) return reply.code(403).send({ error: "not_a_member" });
        if (!LABEL.test(pid) && pid !== c.sub) return reply.code(400).send({ error: "bad_request" });
        if (pid !== c.sub && !c.orgAdmin && c.role !== "staff") return reply.code(403).send({ error: "not_staff" });
        const exists = opts.kernel
          ? !!(await opts.kernel.resolve(c.org, pid)) || (opts.kernel.holds ? await opts.kernel.holds(c.org, pid, "teacher") : false)
          : !!memberOf(pid, c.org)?.role;
        if (!exists) return reply.code(404).send({ error: "unknown_person" });
        const r = await zl.createCode(c.org, pid, c.sub, opts.zalo!.codeTtlMs ?? 7 * 86400_000);
        return { code: r.code, expiresAt: r.expiresAt.toISOString() };
      });
    }
    // SI-1 (OGC-ADR-086): the Microsoft 365 tenants whose accounts may sign in — the org admin's.
    if (opts.microsoft) {
      const tenants = opts.microsoft.tenants;
      const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/;
      app.post("/v1/identity/microsoft-tenants", async (req, reply) => {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const c = await callerOfGrant(b);
        if (!c?.orgAdmin) return reply.code(403).send({ error: "not_org_admin" });
        if (b.add !== undefined) {
          const domain = typeof b.add === "string" ? b.add.trim().toLowerCase() : "";
          if (!DOMAIN.test(domain) || domain.length > 190) return reply.code(400).send({ error: "bad_request" });
          let tid: string | null = null;
          try {
            tid = await opts.microsoft!.verifier.tenantOf(domain);
          } catch {
            return reply.code(503).send({ error: "microsoft_unavailable" });
          }
          if (!tid) return reply.code(404).send({ error: "tenant_not_found" });
          await tenants.add(c.org, tid, domain, c.sub);
        } else if (b.remove !== undefined) {
          const tid = typeof b.remove === "string" ? b.remove.toLowerCase() : "";
          if (!UUID_RE.test(tid)) return reply.code(400).send({ error: "bad_request" });
          await tenants.remove(c.org, tid);
        }
        return { tenants: await tenants.list(c.org) };
      });
    }
    const PREFIX: Record<string, string> = { admin: "adm", staff: "stf", teacher: "tch", learner: "lrn", guardian: "gdn" };

    app.post("/v1/directory/state", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const c = await callerOrService(b);
      if (!c?.orgAdmin) return reply.code(403).send({ error: "not_org_admin" });
      // Per learner the caller names: consent recorded by the center, and whether a parent
      // consented from their own account (ADR-050). Up to 2,000 (a K-12 school's whole roll; it
      // was 50, so the Members page counted most of a large school as without consent).
      const learners = Array.isArray(b.learners)
        ? b.learners.filter((x): x is string => typeof x === "string" && LABEL.test(x)).slice(0, 2000)
        : [];
      const center = opts.consent?.center ? await opts.consent.center.list(c.org) : [];
      const consents = await Promise.all(
        learners.map(async (learner) => ({
          learner,
          center: center.find((x) => x.learner === learner) ?? null,
          parent: opts.consent ? await opts.consent.kernel.hasConsent(c.org, learner, CONSENT_PURPOSE) : false,
        })),
      );
      return {
        signIn: opts.identities ? await opts.identities.states(c.org) : [],
        zalo: opts.zalo ? await opts.zalo.links.states(c.org) : [],
        claims: await directory.queue.claims(c.org),
        requests: await directory.queue.list(c.org, 50),
        consents,
        // owner 30/12: whose access was removed, to restore it
        removed: opts.revocations?.removed ? await opts.revocations.removed(c.org) : [],
      };
    });

    // The center records a parent's consent given on paper, by Zalo, in person or by phone, so the
    // parent needs no account (ADR-050). Staff only; who recorded it and how is kept.
    app.post("/v1/directory/consent", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const c = await callerOrService(b);
      if (!c || c.role !== "staff") return reply.code(403).send({ error: "not_staff" });
      const store = opts.consent?.center;
      if (!store) return reply.code(501).send({ error: "not_configured" });
      const learner = typeof b.learner === "string" ? b.learner : "";
      const method = b.method as ConsentMethod;
      const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
      if (!LABEL.test(learner) || !CONSENT_METHODS.includes(method)) return reply.code(400).send({ error: "bad_request" });
      const guardianName = str(b.guardianName, 120);
      if (!guardianName) return reply.code(400).send({ error: "guardian_name_required" });
      // only a learner of this organization (the kernel holds the principal as a learner)
      if (opts.kernel?.holds && !(await opts.kernel.holds(c.org, learner, "learner")))
        return reply.code(404).send({ error: "unknown_learner" });
      const text = await opts.consent!.texts.current(c.org, CONSENT_PURPOSE);
      const ok = await store.record(c.org, {
        learner,
        guardianName,
        method,
        note: str(b.note, 200),
        textVersion: text?.version ?? null,
        recordedBy: c.sub,
      });
      return ok ? { ok: true } : { ok: true, already: true };
    });

    app.post("/v1/directory/consent-revoke", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const c = await callerOfGrant(b);
      if (!c || c.role !== "staff") return reply.code(403).send({ error: "not_staff" });
      const store = opts.consent?.center;
      if (!store) return reply.code(501).send({ error: "not_configured" });
      const learner = typeof b.learner === "string" ? b.learner : "";
      if (!LABEL.test(learner)) return reply.code(400).send({ error: "bad_request" });
      return (await store.revoke(c.org, learner, c.sub)) ? { ok: true } : reply.code(404).send({ error: "no_consent" });
    });

    app.post("/v1/directory/request", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const c = await callerOrService(b);
      if (!c?.orgAdmin) return reply.code(403).send({ error: "not_org_admin" });
      const kind = b.kind as RequestKind;
      if (!KINDS.includes(kind) || kind === "link_guardian_ogc") return reply.code(400).send({ error: "bad_kind" });
      if (c && "service" in c && (!SERVICE_KINDS.has(kind) || (kind === "add_person" && !["learner", "guardian", "teacher"].includes(String((b.payload as Record<string, unknown> | undefined)?.role)))))
        return reply.code(403).send({ error: "not_for_service" });
      // the sync lets only students go (ManageBac no longer has them)
      if (c && "service" in c && kind === "deactivate_person") {
        const id = String((b.payload as Record<string, unknown> | undefined)?.id ?? "");
        if (!opts.kernel?.holds || !(await opts.kernel.holds(c.org, id, "learner"))) return reply.code(403).send({ error: "not_for_service" });
      }
      const payload = { ...((b.payload ?? {}) as Record<string, unknown>) };
      // New people and classes get a server-chosen id; the UI never invents principal ids.
      if (kind === "add_person") payload.id = `${PREFIX[String(payload.role)] ?? "usr"}-${randomBytes(4).toString("hex")}`;
      if (kind === "add_class") payload.id = `cls-${randomBytes(4).toString("hex")}`;
      if (kind === "open_center") payload.id = `ctr-${randomBytes(4).toString("hex")}`;
      // ADR-057: only the OGC Platform organization's admins open organizations; IIOS picks the
      // new organization's id and its kernel login (never the caller).
      if (kind === "provision_org") {
        if (opts.kernel?.roleOf?.(c.org) !== PLATFORM_LOGIN) return reply.code(403).send({ error: "not_platform" });
        const orgId = randomUUID();
        payload.orgId = orgId;
        payload.login = `iios_app_o_t${orgId.replace(/-/g, "").slice(0, 12)}`;
      }
      if (typeof payload.id === "string" && !LABEL.test(payload.id)) return reply.code(400).send({ error: "bad_request" });
      if (JSON.stringify(payload).length > (kind === "open_center" || kind === "provision_org" ? 8000 : 4000)) return reply.code(400).send({ error: "bad_request" });
      const id = await directory.queue.enqueue(c.org, kind, payload, c.sub);
      return {
        ok: true,
        requestId: id,
        ...(typeof payload.id === "string" ? { id: payload.id } : {}),
        ...(typeof payload.orgId === "string" ? { orgId: payload.orgId } : {}),
      };
    });

    app.post("/v1/directory/verify-guardian", async (req, reply) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const c = await callerOfGrant(b);
      if (!c || c.role !== "staff") return reply.code(403).send({ error: "not_staff" });
      const verifier = directory.verifier;
      if (!verifier) return reply.code(501).send({ error: "kernel_required" });
      const guardian = typeof b.guardian === "string" ? b.guardian : "";
      const learner = typeof b.learner === "string" ? b.learner : "";
      const evidence = typeof b.evidence === "string" ? b.evidence.trim().slice(0, 200) : "";
      if (!LABEL.test(guardian) || !LABEL.test(learner) || !evidence) return reply.code(400).send({ error: "bad_request" });
      const r = await verifier.verifyGuardianLink(c.org, c.sub, guardian, learner, evidence);
      if (r !== "ok")
        return reply.code(403).send({ error: r === "AZ_SELF_VERIFY" ? "self_verify" : "refused", code: r });
      await directory.queue.markClaimVerified(c.org, guardian, learner, c.sub);
      await directory.queue.enqueue(c.org, "link_guardian_ogc", { guardian, learner }, c.sub);
      return { ok: true };
    });
  }

  // The decision OGC consumes. Anything but "valid" carries no context.
  app.post("/v1/grants/resolve", async (req): Promise<IiosContextResolution> => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const p = open(opts.key, typeof b.grant === "string" ? b.grant : "");
    if (!p || p.cid !== opts.clientId) return { state: "missing" };
    if (await revocations.has(p.jti)) return { state: "revoked" };
    if (p.exp * 1000 <= now()) return { state: "expired" };
    if (typeof b.intendedOrgId !== "string" || b.intendedOrgId !== p.org)
      return { state: "cross_tenant" };
    const seedMember = memberOf(p.sub, p.org);
    let role: "staff" | "teacher" | "learner" | "guardian";
    let orgAdmin: boolean;
    if (opts.kernel) {
      // The kernel is the authority for membership, role and orgAdmin (Option A).
      const k = await kernelMember(p.org, p.sub);
      if (!k) return { state: "revoked" }; // not (or no longer) a member in the kernel
      role = k.role;
      orgAdmin = k.orgAdmin;
    } else {
      if (!seedMember || seedMember.role === null) return { state: "revoked" };
      role = seedMember.role === "admin" ? "staff" : seedMember.role;
      orgAdmin = seedMember.role === "admin";
    }
    // Narrowing stays in the mock policy store, keyed by the member. Prefer the seed member so
    // behaviour is unchanged; synthesize one from the kernel result if the seed lacks it.
    const forNarrowing: Member =
      seedMember ?? { principalId: p.sub, orgId: p.org, displayName: p.sub, role: orgAdmin ? "admin" : role };
    const context = IiosGrantedContext.parse({
      clientId: p.cid,
      orgId: p.org,
      principalId: p.sub,
      role,
      purpose: p.purpose,
      ...(p.ac ? { activeCenter: p.ac } : {}),
      orgAdmin,
      narrowing: narrowingFor(forNarrowing, await store.read(p.org)),
      requestId: p.rid,
      grantRef: p.jti,
      expiresAt: new Date(p.exp * 1000).toISOString(),
    });
    return { state: "valid", context };
  });

  app.post("/v1/dev/grants/revoke", async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const p = open(opts.key, typeof b.grant === "string" ? b.grant : "");
    if (!p) return reply.code(422).send({ error: "bad_grant" });
    await revocations.add(p.jti, new Date(p.exp * 1000));
    return { ok: true };
  });

  // Sign-out (both modes): the holder of a grant may revoke it. A grant that does not open, or was
  // issued to another client, is refused; revoking twice is fine.
  app.post("/v1/grants/revoke", async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const p = open(opts.key, typeof b.grant === "string" ? b.grant : "");
    if (!p || p.cid !== opts.clientId) return reply.code(422).send({ error: "bad_grant" });
    await revocations.add(p.jti, new Date(p.exp * 1000));
    return { ok: true };
  });

  // Operator status: which directory this IIOS actually resolves membership/role from — the real
  // kernel (OGC-ADR-043) or the synthetic seed — and, for the kernel, which orgs are configured.
  // Read-only, no DB access; the OGC API surfaces it at /v1/iios/status so an operator sees the
  // true state rather than a deploy-time label.
  app.get("/v1/status", async () => ({
    ...(production ? { mode: "production" } : {}),
    directory: opts.kernel ? "kernel" : "seed",
    orgs: opts.kernel?.orgIds?.() ?? [],
  }));

  // Dev login (staging): who may be picked. Synthetic members with a role, per organization.
  app.get("/v1/dev/members", async () =>
    MEMBERS.filter((m) => m.role !== null).map((m) => ({
      principalId: m.principalId,
      orgId: m.orgId,
      orgName: ORGS.find((o) => o.id === m.orgId)?.name ?? m.orgId,
      displayName: m.displayName,
      role: m.role,
    })),
  );

  // ── access policy administration (OGC-ADR-039 option C) ─────────────────────────────────
  // Called server-to-server by the OGC API with the CALLER'S grant. IIOS opens the grant itself
  // and decides admin from its own member data; a caller's flag is never trusted.
  const callerOf = async (b: Record<string, unknown>): Promise<AdminCall | null> => {
    const p = open(opts.key, typeof b.grant === "string" ? b.grant : "");
    if (!p || p.cid !== opts.clientId || (await revocations.has(p.jti)) || p.exp * 1000 <= now())
      return null;
    if (typeof b.orgId !== "string" || b.orgId !== p.org) return null;
    const m = memberOf(p.sub, p.org);
    if (!m || m.role === null) return null;
    return {
      viewer: p.sub,
      orgId: p.org,
      nowIso: new Date(now()).toISOString(),
      newRef: () => `policy-${randomUUID().slice(0, 8)}`,
    };
  };
  const body = (req: { body: unknown }) => (req.body ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : -1);

  app.post("/v1/admin/policies/view", async (req, reply) => {
    const c = await callerOf(body(req));
    if (!c) return reply.code(401).send({ error: "grant" });
    if (!isOrgAdmin(c.viewer, c.orgId)) return reply.code(403).send({ error: "not_admin" });
    return adminView(await store.read(c.orgId), c.viewer, c.orgId);
  });
  app.post("/v1/admin/policies/create", async (req, reply) => {
    const b = body(req);
    const c = await callerOf(b);
    if (!c) return reply.code(401).send({ error: "grant" });
    const input = (b.input ?? {}) as Parameters<typeof ops.create>[2];
    return store.write(c.orgId, (s) => ops.create(s, c, input));
  });
  app.post("/v1/admin/policies/revise", async (req, reply) => {
    const b = body(req);
    const c = await callerOf(b);
    if (!c) return reply.code(401).send({ error: "grant" });
    const patch = (b.patch ?? {}) as Parameters<typeof ops.revise>[4];
    return store.write(c.orgId, (s) =>
      ops.revise(s, c, String(b.ref ?? ""), num(b.expectedVersion), patch),
    );
  });
  app.post("/v1/admin/policies/retire", async (req, reply) => {
    const b = body(req);
    const c = await callerOf(b);
    if (!c) return reply.code(401).send({ error: "grant" });
    return store.write(c.orgId, (s) =>
      ops.retire(s, c, String(b.ref ?? ""), num(b.expectedVersion)),
    );
  });
  app.post("/v1/admin/attach", async (req, reply) => {
    const b = body(req);
    const c = await callerOf(b);
    if (!c) return reply.code(401).send({ error: "grant" });
    const ref =
      b.policyRef === null ? null : typeof b.policyRef === "string" ? b.policyRef : undefined;
    if (ref === undefined)
      return { ok: false, reason: "invalid", detail: "policyRef", path: "policyRef" };
    return store.write(c.orgId, (s) => ops.attach(s, c, String(b.principalId ?? ""), ref));
  });

  // AR-1 (owner 27/12): OGC asks to narrow a staff member to the rules of their roles ("Basic":
  // no rule), or to lift it. IIOS opens the caller's grant itself and decides from its own member
  // data — the kernel in production — that the caller is an org admin and the target a staff
  // member (never oneself, never an org admin).
  app.post("/v1/admin/role-policy", async (req, reply) => {
    const b = body(req);
    const p = open(opts.key, typeof b.grant === "string" ? b.grant : "");
    if (!p || p.cid !== opts.clientId || (await revocations.has(p.jti)) || p.exp * 1000 <= now())
      return reply.code(401).send({ error: "grant" });
    if (typeof b.orgId !== "string" || b.orgId !== p.org) return reply.code(401).send({ error: "grant" });
    const target = typeof b.principalId === "string" ? b.principalId.slice(0, 64) : "";
    const rules = b.rules === null ? null : Array.isArray(b.rules) ? (b.rules as PolicyRule[]) : undefined;
    if (!target || rules === undefined || typeof b.name !== "string")
      return { ok: false, reason: "invalid", detail: "principalId, name, rules" };
    const who = async (pid: string) => {
      if (opts.kernel) {
        const k = await kernelMember(p.org, pid);
        return k ? { principalId: pid, role: k.role as string, orgAdmin: k.orgAdmin } : null;
      }
      const m = MEMBERS.find((x) => x.principalId === pid && x.orgId === p.org);
      return m && m.role
        ? { principalId: pid, role: m.role === "admin" ? "staff" : m.role, orgAdmin: m.role === "admin" }
        : null;
    };
    const viewer = await who(p.sub);
    const t = await who(target);
    return store.write(p.org, (s) =>
      rolePolicy(
        s,
        {
          viewer: p.sub,
          orgId: p.org,
          nowIso: new Date(now()).toISOString(),
          newRef: () => `policy-${randomUUID().slice(0, 8)}`,
          viewerIsAdmin: !!viewer?.orgAdmin,
          target: t,
        },
        b.name as string,
        rules,
      ),
    );
  });

  app.get("/v1/orgs/:orgId", async (req, reply) => {
    const o = ORGS.find((x) => x.id === (req.params as { orgId: string }).orgId);
    return o
      ? { id: o.id, name: o.name, centers: o.centers }
      : reply.code(404).send({ error: "not_found" });
  });

  return { app, state };
}
