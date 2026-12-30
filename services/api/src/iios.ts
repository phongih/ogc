/*
 * IIOS client (ADR-040 §3.3, IIOS handoff 23/11). The API presents the caller's opaque grant and
 * the organization it intends to act in; IIOS (the mock until real IIOS exists) DECIDES. The API
 * never holds a signing key and never verifies a signature (OGC-DEC-027).
 *
 * Fail-closed: a timeout, a network error, a non-200 answer or an answer that does not match the
 * contract is reported as `unavailable` — the request is refused, never let through.
 */
import { IiosContextResolution, type IiosGrantedContext } from "@ogc/contracts";

export type ResolveOutcome =
  | { kind: "valid"; context: IiosGrantedContext }
  | { kind: "denied"; state: Exclude<IiosContextResolution["state"], "valid"> }
  | { kind: "unavailable"; detail: string };

export interface DevMember {
  principalId: string;
  orgId: string;
  orgName: string;
  displayName: string;
  role: string;
}

/** IIOS's answer to a policy admin call: the decision, IIOS's refusal, or no usable answer. */
export type AdminOutcome<T> =
  | { kind: "ok"; body: T }
  | { kind: "not_admin" }
  | { kind: "denied" } // IIOS would not open the grant (expired / revoked / other org)
  | { kind: "unavailable" };

export interface IiosClient {
  resolve(grant: string, intendedOrgId: string): Promise<ResolveOutcome>;
  /**
   * Access policy administration (OGC-ADR-039 option C): IIOS stores and decides; OGC passes the
   * caller's own grant and relays the result. `path` is the IIOS admin operation.
   */
  policyAdmin?(
    path: "view" | "create" | "revise" | "retire" | "attach" | "role-policy",
    grant: string,
    orgId: string,
    body: Record<string, unknown>,
  ): Promise<AdminOutcome<unknown>>;
  /**
   * Operator status (read-only): which directory IIOS resolves membership/role from — the real
   * kernel or the synthetic seed — and the kernel orgs configured. null when IIOS does not expose
   * it or is unreachable. Surfaced (admin-only) at GET /v1/iios/status so the console shows the
   * true state, not just the deploy-declared backend label.
   */
  status?(): Promise<{ directory: "kernel" | "seed"; orgs: string[] } | null>;
  /**
   * Real sign-in (OGC-ADR-047): hand a Google ID token to IIOS, which verifies it, maps the
   * account to an invited principal and issues a grant. OGC never inspects the token.
   */
  /** No orgId → IIOS picks the account's organization, or asks to choose (OGC-ADR-052). */
  signInGoogle?(idToken: string, orgId?: string): Promise<SignInOutcome>;
  /**
   * Trial sign-up (OGC-ADR-057): IIOS verifies a Google ID token and says whose it is. Nothing is
   * issued. "refused" = not a valid token; null = IIOS unreachable.
   */
  verifySignup?(idToken: string): Promise<{ sub: string; email: string; name: string | null } | "refused" | null>;
  /** Sign-out (A2b-3): IIOS revokes the grant. true when IIOS confirmed. */
  revoke?(grant: string): Promise<boolean>;
  /**
   * Sign-in with Zalo (OGC-ADR-059): IIOS exchanges Zalo's PKCE code (or opens its own ticket
   * when the person picks an organization), links with a center's one-time code, and issues.
   */
  signInZalo?(b: { code?: string; codeVerifier?: string; accessToken?: string; invite?: string; orgId?: string; ticket?: string }): Promise<ZaloSignInOutcome>;
  /**
   * SI-1 (OGC-ADR-086): sign in with Microsoft 365 (a PKCE code, or a ticket after choosing) or with
   * an e-mail code (or a ticket); IIOS decides. Same outcomes as Zalo's.
   */
  signInVia?(kind: "microsoft" | "email", b: Record<string, string>): Promise<ZaloSignInOutcome>;
  /** SI-1: ask IIOS to send a sign-in code (always the same answer); null when IIOS is down. */
  emailStart?(email: string): Promise<boolean | null>;
  /** SI-1: the Microsoft 365 tenants of the org (org admin's grant): list, add a domain, remove a tenant. */
  msTenants?(grant: string, orgId: string, op: { add?: string; remove?: string }): Promise<{ status: number; body: unknown } | null>;
  /** A one-time code linking a Zalo account to a person (staff/admin; anyone for themselves). */
  zaloCode?(grant: string, orgId: string, principalId: string): Promise<{ status: number; body: unknown } | null>;
  /** User management (OGC-ADR-049), with the caller's grant; IIOS checks who the caller is. */
  directory?: {
    state(grant: string, orgId: string, learners?: string[]): Promise<DirectoryState | "denied" | null>;
    request(grant: string, orgId: string, kind: string, payload: Record<string, unknown>): Promise<{ status: number; body: unknown } | null>;
    verifyGuardian(grant: string, orgId: string, guardian: string, learner: string, evidence: string): Promise<{ status: number; body: unknown } | null>;
    /** The center records / withdraws a parent's consent (ADR-050); staff only, IIOS checks. */
    recordConsent?(grant: string, orgId: string, c: { learner: string; method: string; guardianName: string; note?: string }): Promise<{ status: number; body: unknown } | null>;
    revokeConsent?(grant: string, orgId: string, learner: string): Promise<{ status: number; body: unknown } | null>;
  };
  /** Guardian consent (A2b-3), with the GUARDIAN'S grant; IIOS and the kernel decide. */
  consent?: {
    status(grant: string, orgId: string, learners: string[]): Promise<ConsentStatus | "denied" | null>;
    record(
      grant: string,
      orgId: string,
      learner: string,
      version: string,
      sha256: string,
    ): Promise<{ ok: true; already?: boolean } | { ok: false; reason: string } | null>;
  };
  /** Staging only (mock IIOS): list synthetic members and issue a grant for one of them. */
  dev?: {
    members(): Promise<DevMember[] | null>;
    issue(principalId: string, orgId: string): Promise<{ grant: string; expiresAt: string } | null>;
  };
}

export interface DirectoryState {
  signIn: { principal: string; email: string; state: "linked" | "invited" }[];
  /** OGC-ADR-059: Zalo sign-in per principal — linked, or a link code waiting. */
  zalo?: { principal: string; state: "linked" | "code" }[];
  claims: { guardian: string; learner: string; claimedBy: string; verifiedAt: string | null; verifiedBy: string | null; guardianName?: string }[];
  requests: { id: string; kind: string; payload: Record<string, unknown>; requestedBy: string; state: string; error: string | null; createdAt: string; doneAt: string | null }[];
  /** Per learner asked for (ADR-050): consent the center recorded, and a parent's own consent. */
  consents?: {
    learner: string;
    parent: boolean;
    center: { guardianName: string; method: string; note: string; recordedBy: string; recordedAt: string } | null;
  }[];
  /** owner 30/12: people whose access was removed (blocked in IIOS), to restore */
  removed?: { principal: string; email: string | null; at: string }[];
}

export interface ConsentStatus {
  text: { version: string; sha256: string; body: string } | null;
  learners: { learner: string; consented: boolean }[];
}

export type SignInOutcome =
  | { kind: "ok"; grant: string; expiresAt: string; orgId?: string; principalId: string; displayName: string }
  | { kind: "choose"; orgIds: string[] }
  | { kind: "refused"; reason: "not_signed_in" | "not_invited" | "not_a_member" | "consent_required" }
  | { kind: "unavailable" };

export type ZaloSignInOutcome =
  | Exclude<SignInOutcome, { kind: "choose" } | { kind: "refused" }>
  | { kind: "choose"; orgIds: string[]; ticket: string }
  | { kind: "refused"; status: number; reason: string };
const VIA_REFUSALS = new Set(["not_signed_in", "not_invited", "not_a_member", "consent_required", "code_invalid", "tenant_not_registered"]);
const ZALO_REFUSALS = new Set(["not_signed_in", "not_linked", "not_a_member", "consent_required", "invite_invalid", "invite_expired", "invite_used", "zalo_taken"]);

export function httpIiosClient(opts: {
  baseUrl: string;
  clientSecret: string;
  timeoutMs?: number;
}): IiosClient {
  const call = async (method: "GET" | "POST", path: string, body?: unknown) => {
    try {
      const res = await fetch(`${opts.baseUrl}${path}`, {
        method,
        headers: {
          ...(body ? { "content-type": "application/json" } : {}),
          authorization: `Bearer ${opts.clientSecret}`,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 2000),
      });
      return res.status === 200 ? ((await res.json()) as unknown) : null;
    } catch {
      return null;
    }
  };
  // POST to IIOS with the client secret; null when IIOS cannot be reached.
  const post = async (path: string, body: unknown, timeoutMs?: number): Promise<{ status: number; body: unknown } | null> => {
    try {
      const res = await fetch(`${opts.baseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${opts.clientSecret}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs ?? opts.timeoutMs ?? 2000),
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    } catch {
      return null;
    }
  };
  return {
    async policyAdmin(path, grant, orgId, body) {
      const url =
        path === "attach"
          ? "/v1/admin/attach"
          : path === "role-policy"
            ? "/v1/admin/role-policy"
            : `/v1/admin/policies/${path}`;
      let res: Response;
      try {
        res = await fetch(`${opts.baseUrl}${url}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${opts.clientSecret}`,
          },
          body: JSON.stringify({ ...body, grant, orgId }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 2000),
        });
      } catch {
        return { kind: "unavailable" };
      }
      if (res.status === 401) return { kind: "denied" };
      if (res.status === 403) return { kind: "not_admin" };
      if (res.status !== 200) return { kind: "unavailable" };
      const b = (await res.json().catch(() => null)) as unknown;
      return b && typeof b === "object" ? { kind: "ok", body: b } : { kind: "unavailable" };
    },
    async signInGoogle(idToken, orgId) {
      let res: Response;
      try {
        res = await fetch(`${opts.baseUrl}/v1/signin/google`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${opts.clientSecret}`,
          },
          body: JSON.stringify(orgId ? { idToken, orgId } : { idToken }),
          // Google's JWKS may need fetching on the IIOS side: allow more than a resolve.
          signal: AbortSignal.timeout(Math.max(opts.timeoutMs ?? 2000, 8000)),
        });
      } catch {
        return { kind: "unavailable" };
      }
      const b = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.status === 200 && b && Array.isArray(b.choose)) {
        const orgIds = b.choose.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 20);
        return orgIds.length ? { kind: "choose", orgIds } : { kind: "unavailable" };
      }
      if (res.status === 200 && b) {
        const { grant, expiresAt, principalId, displayName } = b;
        if (
          typeof grant === "string" &&
          typeof expiresAt === "string" &&
          typeof principalId === "string"
        )
          return {
            kind: "ok",
            grant,
            expiresAt,
            ...(typeof b.orgId === "string" ? { orgId: b.orgId } : {}),
            principalId,
            displayName: typeof displayName === "string" ? displayName : principalId,
          };
        return { kind: "unavailable" };
      }
      const e = b?.error;
      if (res.status === 401) return { kind: "refused", reason: "not_signed_in" };
      if (res.status === 403 && (e === "not_invited" || e === "not_a_member" || e === "consent_required"))
        return { kind: "refused", reason: e };
      return { kind: "unavailable" };
    },
    async signInZalo(body) {
      let res: Response;
      try {
        res = await fetch(`${opts.baseUrl}/v1/signin/zalo`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${opts.clientSecret}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(Math.max(opts.timeoutMs ?? 2000, 15000)), // IIOS calls Zalo twice
        });
      } catch {
        return { kind: "unavailable" };
      }
      const b = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.status === 200 && b && Array.isArray(b.choose) && typeof b.ticket === "string") {
        const orgIds = b.choose.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 20);
        return orgIds.length ? { kind: "choose", orgIds, ticket: b.ticket } : { kind: "unavailable" };
      }
      if (res.status === 200 && b && typeof b.grant === "string" && typeof b.expiresAt === "string" && typeof b.principalId === "string")
        return {
          kind: "ok",
          grant: b.grant,
          expiresAt: b.expiresAt,
          ...(typeof b.orgId === "string" ? { orgId: b.orgId } : {}),
          principalId: b.principalId,
          displayName: typeof b.displayName === "string" ? b.displayName : "",
        };
      const e = typeof b?.error === "string" ? b.error : "";
      if ((res.status === 401 || res.status === 403) && ZALO_REFUSALS.has(e)) return { kind: "refused", status: res.status, reason: e };
      return { kind: "unavailable" };
    },
    async signInVia(kind, body) {
      const r = await post(kind === "microsoft" ? "/v1/signin/microsoft" : "/v1/signin/email/verify", body, Math.max(opts.timeoutMs ?? 2000, 15000));
      if (!r) return { kind: "unavailable" };
      const b = (r.body ?? null) as Record<string, unknown> | null;
      if (r.status === 200 && b && Array.isArray(b.choose) && typeof b.ticket === "string") {
        const orgIds = b.choose.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 20);
        return orgIds.length ? { kind: "choose", orgIds, ticket: b.ticket } : { kind: "unavailable" };
      }
      if (r.status === 200 && b && typeof b.grant === "string" && typeof b.expiresAt === "string" && typeof b.principalId === "string")
        return {
          kind: "ok",
          grant: b.grant,
          expiresAt: b.expiresAt,
          ...(typeof b.orgId === "string" ? { orgId: b.orgId } : {}),
          principalId: b.principalId,
          displayName: typeof b.displayName === "string" ? b.displayName : "",
        };
      const e = typeof b?.error === "string" ? b.error : "";
      if ((r.status === 401 || r.status === 403) && VIA_REFUSALS.has(e)) return { kind: "refused", status: r.status, reason: e };
      return { kind: "unavailable" };
    },
    async emailStart(email) {
      const r = await post("/v1/signin/email/start", { email }, Math.max(opts.timeoutMs ?? 2000, 12000));
      if (!r) return null;
      return r.status === 200 ? true : r.status === 400 ? false : null;
    },
    async msTenants(grant, orgId, op) {
      return post("/v1/identity/microsoft-tenants", { grant, orgId, ...op }, 8000);
    },
    async zaloCode(grant, orgId, principalId) {
      try {
        const res = await fetch(`${opts.baseUrl}/v1/identity/zalo-code`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${opts.clientSecret}` },
          body: JSON.stringify({ grant, orgId, principalId }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 2000),
        });
        return { status: res.status, body: await res.json().catch(() => null) };
      } catch {
        return null;
      }
    },
    async verifySignup(idToken) {
      const r = await post("/v1/signup/google", { idToken }, 8000);
      if (!r) return null;
      if (r.status === 401) return "refused";
      const b = r.body as { sub?: unknown; email?: unknown; name?: unknown } | null;
      if (r.status !== 200 || typeof b?.sub !== "string" || typeof b.email !== "string") return null;
      return { sub: b.sub, email: b.email.toLowerCase(), name: typeof b.name === "string" ? b.name : null };
    },
    async revoke(grant) {
      const r = (await call("POST", "/v1/grants/revoke", { grant })) as { ok?: unknown } | null;
      return r?.ok === true;
    },
    directory: {
      async state(grant, orgId, learners) {
        const r = await post("/v1/directory/state", { grant, orgId, ...(learners ? { learners } : {}) });
        if (!r) return null;
        if (r.status === 403) return "denied";
        return r.status === 200 ? (r.body as DirectoryState) : null;
      },
      async request(grant, orgId, kind, payload) {
        return post("/v1/directory/request", { grant, orgId, kind, payload });
      },
      async verifyGuardian(grant, orgId, guardian, learner, evidence) {
        return post("/v1/directory/verify-guardian", { grant, orgId, guardian, learner, evidence }, 8000);
      },
      async recordConsent(grant, orgId, c) {
        return post("/v1/directory/consent", { grant, orgId, ...c }, 8000);
      },
      async revokeConsent(grant, orgId, learner) {
        return post("/v1/directory/consent-revoke", { grant, orgId, learner });
      },
    },
    consent: {
      async status(grant, orgId, learners) {
        let res: Response;
        try {
          res = await fetch(`${opts.baseUrl}/v1/consent/status`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${opts.clientSecret}` },
            body: JSON.stringify({ grant, orgId, learners }),
            signal: AbortSignal.timeout(opts.timeoutMs ?? 2000),
          });
        } catch {
          return null;
        }
        if (res.status === 403) return "denied";
        if (res.status !== 200) return null;
        const b = (await res.json().catch(() => null)) as ConsentStatus | null;
        return b && Array.isArray(b.learners) ? b : null;
      },
      async record(grant, orgId, learner, version, sha256) {
        let res: Response;
        try {
          res = await fetch(`${opts.baseUrl}/v1/consent/record`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${opts.clientSecret}` },
            body: JSON.stringify({ grant, orgId, learner, version, sha256 }),
            // binding + record_consent on the kernel
            signal: AbortSignal.timeout(Math.max(opts.timeoutMs ?? 2000, 5000)),
          });
        } catch {
          return null;
        }
        const b = (await res.json().catch(() => null)) as { ok?: unknown; already?: unknown; reason?: unknown } | null;
        if (res.status === 200 && b?.ok === true) return { ok: true, ...(b.already === true ? { already: true } : {}) };
        if ((res.status === 403 || res.status === 409) && b && typeof b.reason === "string")
          return { ok: false, reason: b.reason };
        if (res.status === 403) return { ok: false, reason: "not_a_guardian" };
        return null;
      },
    },
    async status() {
      const r = (await call("GET", "/v1/status")) as { directory?: unknown; orgs?: unknown } | null;
      if (!r || (r.directory !== "kernel" && r.directory !== "seed")) return null;
      return {
        directory: r.directory,
        orgs: Array.isArray(r.orgs) ? r.orgs.filter((x): x is string => typeof x === "string") : [],
      };
    },
    dev: {
      async members() {
        const r = await call("GET", "/v1/dev/members");
        return Array.isArray(r) ? (r as DevMember[]) : null;
      },
      async issue(principalId, orgId) {
        const r = (await call("POST", "/v1/dev/grants", { principalId, orgId })) as {
          grant?: unknown;
          expiresAt?: unknown;
        } | null;
        return r && typeof r.grant === "string" && typeof r.expiresAt === "string"
          ? { grant: r.grant, expiresAt: r.expiresAt }
          : null;
      },
    },
    async resolve(grant, intendedOrgId) {
      let res: Response;
      try {
        res = await fetch(`${opts.baseUrl}/v1/grants/resolve`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${opts.clientSecret}`,
          },
          body: JSON.stringify({ grant, intendedOrgId }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 2000),
        });
      } catch (e) {
        return { kind: "unavailable", detail: (e as Error).name };
      }
      if (res.status !== 200) return { kind: "unavailable", detail: `status ${res.status}` };
      const parsed = IiosContextResolution.safeParse(await res.json().catch(() => null));
      if (!parsed.success) return { kind: "unavailable", detail: "malformed answer" };
      const r = parsed.data;
      if (r.state === "valid") {
        // A "valid" answer must carry a context for the organization we asked about.
        if (!r.context || r.context.orgId !== intendedOrgId)
          return { kind: "unavailable", detail: "valid without a matching context" };
        return { kind: "valid", context: r.context };
      }
      return { kind: "denied", state: r.state };
    },
  };
}
