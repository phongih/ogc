/*
 * IIOS — Google ID-token verification (OGC-ADR-047 §2). IIOS authenticates; OGC only relays.
 *
 * Checks, all required: compact JWS with three parts; header alg RS256 and a `kid` present in
 * Google's JWKS (fetched, cached, refreshed on an unknown kid at most once a minute); RSA-SHA256
 * signature; `iss` ∈ {accounts.google.com, https://accounts.google.com}; `aud` = our client id;
 * `exp` in the future and `iat` not in the future (60 s skew); `email_verified` = true; `sub` and
 * `email` present. No dependency beyond node:crypto. The token itself is never stored or logged.
 */
import { createPublicKey, verify as rsaVerify, type JsonWebKey, type KeyObject } from "node:crypto";

export const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const SKEW_S = 60;
const REFRESH_MIN_MS = 60_000;
const MAX_TOKEN = 8192;

export interface GoogleIdentity {
  sub: string; // Google's stable account id
  email: string; // verified, lower-cased
  name?: string;
}

export interface GoogleVerifier {
  verify(idToken: string): Promise<GoogleIdentity | null>;
}

export interface GoogleVerifierOptions {
  clientId: string;
  jwksUrl?: string;
  /** Injectable for tests; defaults to the global fetch. */
  fetchJwks?: (url: string) => Promise<{ keys?: unknown }>;
  now?: () => number; // ms
}

const b64json = (s: string): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export function googleVerifier(opts: GoogleVerifierOptions): GoogleVerifier {
  if (!opts.clientId) throw new Error("iios: Google client id is required");
  const url = opts.jwksUrl ?? GOOGLE_JWKS_URL;
  const now = opts.now ?? Date.now;
  const fetchJwks =
    opts.fetchJwks ??
    (async (u: string) => {
      const r = await fetch(u, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`jwks ${r.status}`);
      return (await r.json()) as { keys?: unknown };
    });

  let keys = new Map<string, KeyObject>();
  let fetchedAt = -Infinity;
  const refresh = async (): Promise<void> => {
    if (now() - fetchedAt < REFRESH_MIN_MS) return;
    fetchedAt = now();
    const body = await fetchJwks(url);
    const next = new Map<string, KeyObject>();
    for (const k of Array.isArray(body.keys) ? body.keys : []) {
      const j = k as JsonWebKey & { kid?: unknown; alg?: unknown; use?: unknown };
      if (typeof j.kid !== "string" || j.kty !== "RSA") continue;
      if (j.alg !== undefined && j.alg !== "RS256") continue;
      if (j.use !== undefined && j.use !== "sig") continue;
      try {
        next.set(j.kid, createPublicKey({ key: j, format: "jwk" }));
      } catch {
        // malformed key: skip it
      }
    }
    keys = next;
  };
  const keyFor = async (kid: string): Promise<KeyObject | undefined> => {
    if (!keys.has(kid)) {
      try {
        await refresh();
      } catch {
        return undefined; // JWKS unreachable: fail closed
      }
    }
    return keys.get(kid);
  };

  return {
    async verify(idToken) {
      if (typeof idToken !== "string" || idToken.length > MAX_TOKEN) return null;
      const parts = idToken.split(".");
      if (parts.length !== 3) return null;
      const [h, p, s] = parts as [string, string, string];
      const header = b64json(h);
      if (!header || header.alg !== "RS256" || typeof header.kid !== "string") return null;
      const key = await keyFor(header.kid);
      if (!key) return null;
      const ok = rsaVerify("RSA-SHA256", Buffer.from(`${h}.${p}`), key, Buffer.from(s, "base64url"));
      if (!ok) return null;
      const c = b64json(p);
      if (!c) return null;
      const t = Math.floor(now() / 1000);
      if (typeof c.iss !== "string" || !ISSUERS.has(c.iss)) return null;
      const aud = c.aud;
      if (!(aud === opts.clientId || (Array.isArray(aud) && aud.length === 1 && aud[0] === opts.clientId)))
        return null;
      if (typeof c.exp !== "number" || c.exp + SKEW_S <= t) return null;
      if (typeof c.iat !== "number" || c.iat - SKEW_S > t) return null;
      if (c.email_verified !== true) return null;
      if (typeof c.sub !== "string" || !c.sub || typeof c.email !== "string" || !c.email.includes("@"))
        return null;
      return {
        sub: c.sub,
        email: c.email.trim().toLowerCase(),
        ...(typeof c.name === "string" ? { name: c.name } : {}),
      };
    },
  };
}
