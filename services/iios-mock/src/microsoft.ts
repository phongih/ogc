/*
 * SI-1 (owner 24/12, OGC-ADR-086): sign in with Microsoft 365 (Entra ID, OpenID Connect).
 *
 * The browser does the authorization-code flow with PKCE against the "organizations" endpoint (work
 * and school accounts only); IIOS redeems the code with the app's client secret (never in the
 * browser) and checks the ID token it gets back: RS256 signature with a key from Microsoft's JWKS,
 * `aud` = our client id, `iss` = https://login.microsoftonline.com/<tid>/v2.0, `exp` / `iat` (60 s
 * skew), `tid` and `oid` present, not a personal Microsoft account. The account is `tid:oid`.
 *
 * The e-mail (`preferred_username`, the user principal name) is trusted ONLY for a tenant that the
 * organization registered (`iios_ms_tenant`): another tenant can set any e-mail on its users
 * ("nOAuth"). The organization registers its tenant by its domain; IIOS reads the tenant id from
 * Microsoft's own OpenID configuration for that domain. Tokens are never stored or logged.
 */
import { createPublicKey, verify as rsaVerify, type JsonWebKey, type KeyObject } from "node:crypto";
import type pg from "pg";

export const MS_LOGIN = "https://login.microsoftonline.com";
const PERSONAL_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad"; // consumer Microsoft accounts
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKEW_S = 60;
const REFRESH_MIN_MS = 60_000;

export interface MicrosoftIdentity {
  tid: string;
  oid: string;
  /** the user principal name, lower-cased (an e-mail address of the tenant's domain) */
  email: string;
  name: string | null;
}

export interface MicrosoftVerifier {
  /** Redeem a PKCE code; null when Microsoft refuses it or the token fails a check. Throws when unreachable. */
  exchange(code: string, codeVerifier: string): Promise<MicrosoftIdentity | null>;
  /** The tenant id of a domain (Microsoft's OpenID configuration), or null. */
  tenantOf(domain: string): Promise<string | null>;
}

const b64json = (s: string): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** Check a Microsoft v2.0 ID token (exported for tests). */
export function checkIdToken(
  token: string,
  keyFor: (kid: string) => KeyObject | undefined,
  clientId: string,
  nowS: number,
): MicrosoftIdentity | null {
  const parts = token.split(".");
  if (parts.length !== 3 || token.length > 16384) return null;
  const [h, p, sig] = parts as [string, string, string];
  const header = b64json(h);
  const claims = b64json(p);
  if (!header || !claims || header.alg !== "RS256" || typeof header.kid !== "string") return null;
  const key = keyFor(header.kid);
  if (!key) return null;
  if (!rsaVerify("RSA-SHA256", Buffer.from(`${h}.${p}`), key, Buffer.from(sig, "base64url"))) return null;
  const { tid, oid, aud, iss, exp, iat } = claims;
  if (typeof tid !== "string" || !UUID.test(tid) || tid.toLowerCase() === PERSONAL_TENANT) return null;
  if (typeof oid !== "string" || !UUID.test(oid)) return null;
  if (aud !== clientId || iss !== `${MS_LOGIN}/${tid}/v2.0`) return null;
  if (typeof exp !== "number" || exp + SKEW_S < nowS) return null;
  if (typeof iat !== "number" || iat - SKEW_S > nowS) return null;
  const upn =
    typeof claims.preferred_username === "string"
      ? claims.preferred_username
      : typeof claims.email === "string"
        ? claims.email
        : "";
  const email = upn.trim().toLowerCase();
  if (!/^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return null;
  return {
    tid: tid.toLowerCase(),
    oid: oid.toLowerCase(),
    email,
    name: typeof claims.name === "string" ? claims.name.slice(0, 120) : null,
  };
}

export function httpMicrosoftVerifier(opts: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): MicrosoftVerifier {
  const f = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  let keys = new Map<string, KeyObject>();
  let fetchedAt = -Infinity;
  const refresh = async () => {
    if (now() - fetchedAt < REFRESH_MIN_MS) return;
    fetchedAt = now();
    const r = await f(`${MS_LOGIN}/common/discovery/v2.0/keys`, { signal: AbortSignal.timeout(5000) });
    const body = (await r.json().catch(() => ({}))) as { keys?: unknown };
    const next = new Map<string, KeyObject>();
    for (const k of Array.isArray(body.keys) ? body.keys : []) {
      const j = k as JsonWebKey & { kid?: unknown; use?: unknown };
      if (typeof j.kid !== "string" || j.kty !== "RSA" || (j.use !== undefined && j.use !== "sig")) continue;
      try {
        next.set(j.kid, createPublicKey({ key: { kty: j.kty, n: j.n, e: j.e }, format: "jwk" }));
      } catch {
        // malformed key: skip
      }
    }
    if (next.size) keys = next;
  };
  return {
    async exchange(code, codeVerifier) {
      const r = await f(`${MS_LOGIN}/organizations/oauth2/v2.0/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: opts.clientId,
          client_secret: opts.clientSecret,
          grant_type: "authorization_code",
          code,
          code_verifier: codeVerifier,
          redirect_uri: opts.redirectUri,
          scope: "openid profile email",
        }).toString(),
        signal: AbortSignal.timeout(8000),
      });
      const b = (await r.json().catch(() => null)) as { id_token?: unknown; error?: unknown; error_codes?: unknown } | null;
      const idToken = typeof b?.id_token === "string" ? b.id_token : "";
      if (!idToken) {
        // Microsoft's error name and codes only (never the code, token or secret)
        console.warn(`iios: Microsoft token refused (HTTP ${r.status}, ${String(b?.error ?? "?")} ${JSON.stringify(b?.error_codes ?? [])})`);
        return null;
      }
      const kid = b64json(idToken.split(".")[0] ?? "")?.kid;
      if (typeof kid === "string" && !keys.has(kid)) await refresh();
      return checkIdToken(idToken, (k) => keys.get(k), opts.clientId, Math.floor(now() / 1000));
    },
    async tenantOf(domain) {
      const r = await f(`${MS_LOGIN}/${encodeURIComponent(domain)}/v2.0/.well-known/openid-configuration`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) return null;
      const b = (await r.json().catch(() => null)) as { issuer?: unknown } | null;
      const m = typeof b?.issuer === "string" ? /^https:\/\/login\.microsoftonline\.com\/([0-9a-f-]{36})\/v2\.0$/i.exec(b.issuer) : null;
      const tid = m?.[1]?.toLowerCase() ?? null;
      return tid && tid !== PERSONAL_TENANT ? tid : null;
    },
  };
}

// ── the tenants an organization accepts ───────────────────────────────────────────────────────
export interface MsTenant {
  tenantId: string;
  domain: string;
  addedAt: string;
}
export interface MsTenantStore {
  list(orgId: string): Promise<MsTenant[]>;
  allows(orgId: string, tenantId: string): Promise<boolean>;
  /** the organizations that registered this tenant */
  orgsOf(tenantId: string): Promise<string[]>;
  add(orgId: string, tenantId: string, domain: string, by: string): Promise<void>;
  remove(orgId: string, tenantId: string): Promise<void>;
}

export function memoryMsTenants(): MsTenantStore & { rows: (MsTenant & { orgId: string })[] } {
  const rows: (MsTenant & { orgId: string })[] = [];
  return {
    rows,
    async list(orgId) {
      return rows.filter((r) => r.orgId === orgId).map(({ tenantId, domain, addedAt }) => ({ tenantId, domain, addedAt }));
    },
    async allows(orgId, tenantId) {
      return rows.some((r) => r.orgId === orgId && r.tenantId === tenantId);
    },
    async orgsOf(tenantId) {
      return [...new Set(rows.filter((r) => r.tenantId === tenantId).map((r) => r.orgId))];
    },
    async add(orgId, tenantId, domain) {
      if (!rows.some((r) => r.orgId === orgId && r.tenantId === tenantId))
        rows.push({ orgId, tenantId, domain, addedAt: new Date().toISOString() });
    },
    async remove(orgId, tenantId) {
      const i = rows.findIndex((r) => r.orgId === orgId && r.tenantId === tenantId);
      if (i >= 0) rows.splice(i, 1);
    },
  };
}

export function pgMsTenants(pool: pg.Pool): MsTenantStore {
  return {
    async list(orgId) {
      const r = await pool.query<{ tenant_id: string; domain: string; added_at: Date }>(
        "select tenant_id, domain, added_at from iios_ms_tenant where org_id = $1 order by added_at",
        [orgId],
      );
      return r.rows.map((x) => ({ tenantId: x.tenant_id, domain: x.domain, addedAt: x.added_at.toISOString() }));
    },
    async allows(orgId, tenantId) {
      const r = await pool.query("select 1 from iios_ms_tenant where org_id = $1 and tenant_id = $2", [orgId, tenantId]);
      return (r.rowCount ?? 0) > 0;
    },
    async orgsOf(tenantId) {
      const r = await pool.query<{ org_id: string }>("select org_id from iios_ms_tenant where tenant_id = $1", [tenantId]);
      return r.rows.map((x) => x.org_id);
    },
    async add(orgId, tenantId, domain, by) {
      await pool.query(
        `insert into iios_ms_tenant (org_id, tenant_id, domain, added_by) values ($1, $2, $3, $4)
         on conflict (org_id, tenant_id) do update set domain = excluded.domain`,
        [orgId, tenantId, domain, by],
      );
    },
    async remove(orgId, tenantId) {
      await pool.query("delete from iios_ms_tenant where org_id = $1 and tenant_id = $2", [orgId, tenantId]);
    },
  };
}
