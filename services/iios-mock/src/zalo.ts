/*
 * Sign-in with Zalo (OGC-ADR-059). Zalo's Social API is OAuth v4 with PKCE and no OpenID token:
 * IIOS exchanges the authorization code with the app's secret key (never in the browser), then
 * asks Zalo who it is (graph.zalo.me /me, with appsecret_proof). Zalo gives an id per app and a
 * name — no e-mail — so an account is linked by a one-time code that the center sends (a link,
 * usually by Zalo itself), not by e-mail. Once linked, the account signs in with one tap.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type pg from "pg";

export interface ZaloIdentity {
  sub: string; // Zalo's user id for this app
  name: string | null;
}

export interface ZaloVerifier {
  /** Exchange a PKCE authorization code; null when Zalo refuses it. Throws when Zalo is unreachable. */
  exchange(code: string, codeVerifier: string): Promise<ZaloIdentity | null>;
  /**
   * Who holds this Zalo access token (the Mini App's, from zmp-sdk getAccessToken; ADR-060).
   * Zalo is asked — the token is never trusted on its own.
   */
  identify?(accessToken: string): Promise<ZaloIdentity | null>;
}

export function httpZaloVerifier(appId: string, secret: string, fetchImpl: typeof fetch = fetch): ZaloVerifier {
  const identify = async (token: string): Promise<ZaloIdentity | null> => {
    const proof = createHmac("sha256", secret).update(token).digest("hex");
    const ask = async (fields: string) => {
      const r = await fetchImpl(`https://graph.zalo.me/v2.0/me?fields=${fields}`, {
        headers: { access_token: token, appsecret_proof: proof },
        signal: AbortSignal.timeout(8000),
      });
      return { status: r.status, body: (await r.json().catch(() => null)) as { id?: unknown; name?: unknown; error?: unknown; message?: unknown } | null };
    };
    // Zalo withholds personal details (the name) from servers outside Viet Nam (error -501): then
    // ask for the id alone — enough to sign in; the name comes from the center's directory.
    let me = await ask("id,name");
    if (me.body?.error === -501) me = await ask("id");
    const mb = me.body;
    const id = typeof mb?.id === "string" || typeof mb?.id === "number" ? String(mb.id) : "";
    if (!/^[0-9]{1,40}$/.test(id) || (mb?.error !== undefined && mb.error !== 0)) {
      console.warn(`iios: Zalo /me refused (HTTP ${me.status}, error ${String(mb?.error ?? "?")} ${String(mb?.message ?? "")})`.trim());
      return null;
    }
    return { sub: id, name: typeof mb?.name === "string" ? mb.name.slice(0, 120) : null };
  };
  return {
    identify,
    async exchange(code, codeVerifier) {
      const t = await fetchImpl("https://oauth.zaloapp.com/v4/access_token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", secret_key: secret },
        body: new URLSearchParams({ app_id: appId, grant_type: "authorization_code", code, code_verifier: codeVerifier }).toString(),
        signal: AbortSignal.timeout(8000),
      });
      const tb = (await t.json().catch(() => null)) as { access_token?: unknown; error?: unknown; error_name?: unknown } | null;
      const token = typeof tb?.access_token === "string" ? tb.access_token : "";
      // Zalo's refusal code and name only (never the code, token or secret), so the operator can see why
      if (!token) {
        console.warn(`iios: Zalo refused the code (HTTP ${t.status}, error ${String(tb?.error ?? "?")} ${String(tb?.error_name ?? "")})`.trim());
        return null;
      }
      return identify(token);
    },
  };
}

export type Redeem =
  | { ok: true; orgId: string; principalId: string }
  | { ok: false; reason: "invite_invalid" | "invite_expired" | "invite_used" | "zalo_taken" };

/** Links between Zalo accounts and principals, and the one-time codes that make them. */
export interface ZaloLinks {
  /** A new code for this principal (an older open one stops working). The code is shown once. */
  createCode(orgId: string, principalId: string, by: string, ttlMs: number): Promise<{ code: string; expiresAt: Date }>;
  /** Spend a code: link the Zalo account to its principal. */
  redeem(code: string, who: ZaloIdentity): Promise<Redeem>;
  /** The organizations this Zalo account is linked in, and as whom. */
  links(sub: string): Promise<{ orgId: string; principalId: string }[]>;
  /** Is this principal linked to a Zalo account in this org? */
  linked(orgId: string, principalId: string): Promise<boolean>;
  /** Per principal of an org: linked, or a code waiting. */
  states(orgId: string): Promise<{ principal: string; state: "linked" | "code" }[]>;
}

const hash = (code: string) => createHash("sha256").update(code).digest("hex");
const newCode = () => randomBytes(18).toString("base64url");

export function memoryZaloLinks(now: () => number = Date.now): ZaloLinks & {
  rows: { sub: string; orgId: string; principalId: string; name: string | null }[];
} {
  const rows: { sub: string; orgId: string; principalId: string; name: string | null }[] = [];
  const codes: { hash: string; orgId: string; principalId: string; expires: number; used: boolean }[] = [];
  return {
    rows,
    async createCode(orgId, principalId, _by, ttlMs) {
      for (const c of codes) if (c.orgId === orgId && c.principalId === principalId) c.used = true;
      const code = newCode();
      codes.push({ hash: hash(code), orgId, principalId, expires: now() + ttlMs, used: false });
      return { code, expiresAt: new Date(now() + ttlMs) };
    },
    async redeem(code, who) {
      const c = codes.find((x) => x.hash === hash(code));
      if (!c) return { ok: false, reason: "invite_invalid" };
      if (c.used) return { ok: false, reason: "invite_used" };
      if (c.expires <= now()) return { ok: false, reason: "invite_expired" };
      const mine = rows.find((r) => r.orgId === c.orgId && r.sub === who.sub);
      if (mine && mine.principalId !== c.principalId) return { ok: false, reason: "zalo_taken" };
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.orgId === c.orgId && rows[i]!.principalId === c.principalId) rows.splice(i, 1);
      rows.push({ sub: who.sub, orgId: c.orgId, principalId: c.principalId, name: who.name });
      c.used = true;
      return { ok: true, orgId: c.orgId, principalId: c.principalId };
    },
    async links(sub) {
      return rows.filter((r) => r.sub === sub).map((r) => ({ orgId: r.orgId, principalId: r.principalId }));
    },
    async linked(orgId, principalId) {
      return rows.some((r) => r.orgId === orgId && r.principalId === principalId);
    },
    async states(orgId) {
      return [
        ...rows.filter((r) => r.orgId === orgId).map((r) => ({ principal: r.principalId, state: "linked" as const })),
        ...codes.filter((c) => c.orgId === orgId && !c.used && c.expires > now()).map((c) => ({ principal: c.principalId, state: "code" as const })),
      ];
    },
  };
}

/** PostgreSQL store (migration 0009_zalo.sql in the IIOS database). */
export function pgZaloLinks(pool: pg.Pool): ZaloLinks {
  return {
    async createCode(orgId, principalId, by, ttlMs) {
      const code = newCode();
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("update iios_zalo_code set consumed_at = now() where org_id = $1 and principal_id = $2 and consumed_at is null", [orgId, principalId]);
        const r = await c.query<{ expires_at: Date }>(
          `insert into iios_zalo_code (code_hash, org_id, principal_id, created_by, expires_at)
           values ($1, $2, $3, $4, now() + make_interval(secs => $5)) returning expires_at`,
          [hash(code), orgId, principalId, by, Math.round(ttlMs / 1000)],
        );
        await c.query("commit");
        return { code, expiresAt: r.rows[0]!.expires_at };
      } catch (e) {
        await c.query("rollback").catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    },
    async redeem(code, who) {
      const c = await pool.connect();
      try {
        await c.query("begin");
        const r = await c.query<{ org_id: string; principal_id: string; used: boolean; expired: boolean }>(
          `select org_id, principal_id, consumed_at is not null as used, expires_at <= now() as expired
             from iios_zalo_code where code_hash = $1 for update`,
          [hash(code)],
        );
        const row = r.rows[0];
        const fail = async (reason: "invite_invalid" | "invite_expired" | "invite_used" | "zalo_taken") => {
          await c.query("rollback");
          return { ok: false as const, reason };
        };
        if (!row) return await fail("invite_invalid");
        if (row.used) return await fail("invite_used");
        if (row.expired) return await fail("invite_expired");
        const other = await c.query<{ principal_id: string }>("select principal_id from iios_zalo_link where org_id = $1 and subject = $2", [row.org_id, who.sub]);
        if (other.rows[0] && other.rows[0].principal_id !== row.principal_id) return await fail("zalo_taken");
        // the principal's earlier Zalo account (if any) gives way to this one
        await c.query("delete from iios_zalo_link where org_id = $1 and principal_id = $2", [row.org_id, row.principal_id]);
        await c.query("insert into iios_zalo_link (subject, org_id, principal_id, name) values ($1, $2, $3, $4)", [who.sub, row.org_id, row.principal_id, who.name]);
        await c.query("update iios_zalo_code set consumed_at = now() where code_hash = $1", [hash(code)]);
        await c.query("commit");
        return { ok: true, orgId: row.org_id, principalId: row.principal_id };
      } catch (e) {
        await c.query("rollback").catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    },
    async links(sub) {
      const r = await pool.query<{ org_id: string; principal_id: string }>("select org_id, principal_id from iios_zalo_link where subject = $1", [sub]);
      return r.rows.map((x) => ({ orgId: x.org_id, principalId: x.principal_id }));
    },
    async linked(orgId, principalId) {
      const r = await pool.query("select 1 from iios_zalo_link where org_id = $1 and principal_id = $2", [orgId, principalId]);
      return (r.rowCount ?? 0) > 0;
    },
    async states(orgId) {
      const r = await pool.query<{ principal: string; state: "linked" | "code" }>(
        `select principal_id as principal, 'linked' as state from iios_zalo_link where org_id = $1
         union all
         select principal_id, 'code' from iios_zalo_code where org_id = $1 and consumed_at is null and expires_at > now()`,
        [orgId],
      );
      return r.rows;
    },
  };
}

/**
 * A short-lived ticket for a verified Zalo account, so a person in several organizations can pick
 * one without signing in to Zalo again (Zalo's code works once). Sealed with the IIOS key.
 */
export function zaloTicket(key: Buffer, who: ZaloIdentity, nowMs: number, ttlMs = 5 * 60_000): string {
  const body = Buffer.from(JSON.stringify({ sub: who.sub, name: who.name, exp: nowMs + ttlMs })).toString("base64url");
  return `${body}.${createHmac("sha256", key).update(`zalo-ticket.${body}`).digest("base64url")}`;
}
export function openZaloTicket(key: Buffer, ticket: string, nowMs: number): ZaloIdentity | null {
  const [body = "", mac = ""] = ticket.split(".");
  const want = createHmac("sha256", key).update(`zalo-ticket.${body}`).digest();
  const got = Buffer.from(mac, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const v = JSON.parse(Buffer.from(body, "base64url").toString()) as { sub?: unknown; name?: unknown; exp?: unknown };
    if (typeof v.sub !== "string" || typeof v.exp !== "number" || v.exp <= nowMs) return null;
    return { sub: v.sub, name: typeof v.name === "string" ? v.name : null };
  } catch {
    return null;
  }
}
