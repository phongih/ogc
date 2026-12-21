/*
 * Z-1 (OGC-ADR-067): the notify worker. A systemd timer runs it every few minutes as root, with the
 * IIOS env (the Zalo app id and secret, and the relay in Viet Nam) and the owner DB role
 * (DATABASE_URL_MIGRATE), like the directory worker. Each run:
 *   1. per organization with contacts: queues the day's due reminders (courses, tuition);
 *   2. sends queued messages as ZBS template messages by phone (06:00–22:00 Viet Nam time),
 *      from OGC's Official Account; retries 3 times, then marks them failed.
 * OA tokens and template ids live in a root-only file (OGC_ZALO_OA_FILE, default
 * /etc/ogc/zalo-oa.json). Zalo replaces the refresh token on every refresh, so the file is
 * rewritten at once (write + rename). Nothing here prints a token, the app secret or a phone.
 *
 *   node dist/notifyWorker.mjs              one run
 *   node dist/notifyWorker.mjs connect      print the link that grants OGC's app access to the OA
 *   node dist/notifyWorker.mjs connect CODE exchange the code from that link for tokens
 *   node dist/notifyWorker.mjs status       tokens' expiry, templates, queue counts
 */
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { sql } from "kysely";
import { connect, withTenant, type Db, type NotifyEvent } from "./db.js";
import { scanDue } from "./notify.js";
import { relayFetch } from "./relay.js";

export interface OaFile {
  templates: Partial<Record<NotifyEvent, string>>;
  tokens?: { access_token: string; refresh_token: string; expires_at: number };
  /** queue and log, but send nothing (marks messages "skipped") */
  dry_run?: boolean;
  /** PKCE verifier between "connect" and "connect CODE" */
  pending_verifier?: string;
}

const OAUTH = "https://oauth.zaloapp.com/v4/oa";
const SEND = "https://business.openapi.zalo.me/message/template";
export const REDIRECT = "https://app.ogc.eduos.vn/zalo-oa";
const RETRY_MIN = [10, 60, 360]; // minutes before attempts 2, 3, 4
const STALE_MS = 3 * 86_400_000;

export function readOa(path: string): OaFile {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as OaFile) : { templates: {} };
}
export function writeOa(path: string, f: OaFile): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(f, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** Within 06:00–21:59 in Viet Nam (ZBS sends only 6–22h). */
export const inWindow = (ms: number) => {
  const h = new Date(ms + 7 * 3_600_000).getUTCHours();
  return h >= 6 && h < 22;
};

type Fetch = typeof fetch;

async function tokenCall(f: Fetch, appId: string, secret: string, form: Record<string, string>) {
  const r = await f(`${OAUTH}/access_token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", secret_key: secret },
    body: new URLSearchParams({ app_id: appId, ...form }).toString(),
  });
  const j = (await r.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: string | number;
    error?: number;
    error_name?: string;
    message?: string;
  };
  if (!j.access_token || !j.refresh_token)
    throw new Error(`zalo oauth: ${j.error ?? r.status} ${j.error_name ?? j.message ?? ""}`.trim());
  return {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_in: Number(j.expires_in ?? 90_000),
  };
}

export interface Deps {
  db: Db;
  fetch: Fetch;
  oaPath: string;
  appId: string;
  appSecret: string;
  now: () => number;
  log: (s: string) => void;
}

/** A valid access token, refreshing (and saving the new refresh token) when it is near expiry. */
async function accessToken(d: Deps): Promise<string | null> {
  const f = readOa(d.oaPath);
  if (!f.tokens) return null;
  if (f.tokens.expires_at - d.now() > 10 * 60_000) return f.tokens.access_token;
  const t = await tokenCall(d.fetch, d.appId, d.appSecret, {
    grant_type: "refresh_token",
    refresh_token: f.tokens.refresh_token,
  });
  writeOa(d.oaPath, {
    ...f,
    tokens: {
      access_token: t.access_token,
      refresh_token: t.refresh_token,
      expires_at: d.now() + t.expires_in * 1000,
    },
  });
  d.log("notify: OA access token refreshed");
  return t.access_token;
}

export async function runOnce(
  d: Deps,
): Promise<{ queued: number; sent: number; failed: number; skipped: number }> {
  const now = d.now();
  const res = { queued: 0, sent: 0, failed: 0, skipped: 0 };
  // one run at a time
  const got = await sql<{
    ok: boolean;
  }>`select pg_try_advisory_lock(hashtext('ogc-notify-worker')) as ok`.execute(d.db);
  if (!got.rows[0]?.ok) return res;
  try {
    const orgs = await sql<{
      org_id: string;
    }>`select distinct org_id::text from notify_contact where opted_out_at is null`.execute(d.db);
    for (const o of orgs.rows)
      res.queued += await withTenant(
        d.db,
        { orgId: o.org_id, principalId: "ogc-notify-worker", requestId: `notify-${now}` },
        (tx) => scanDue(tx, new Date(now)),
      );

    const f = readOa(d.oaPath);
    // too old to be useful: drop
    const stale =
      await sql`update notify_outbox set status = 'skipped', last_error = 'expired' where status = 'queued' and created_at < ${new Date(now - STALE_MS)}`.execute(
        d.db,
      );
    res.skipped += Number(stale.numAffectedRows ?? 0);
    if (!inWindow(now)) return res;
    const due = await sql<{
      org_id: string;
      id: string;
      phone: string;
      event: NotifyEvent;
      data: Record<string, string>;
      attempts: number;
    }>`
      select org_id::text, id::text, phone, event, data, attempts from notify_outbox
       where status = 'queued' and next_try_at <= ${new Date(now)} order by id limit 200`.execute(
      d.db,
    );
    if (!due.rows.length) return res;
    const token = f.dry_run ? null : await accessToken(d);
    for (const m of due.rows) {
      const tpl = f.templates[m.event];
      const mark = (status: string, extra: Record<string, unknown> = {}) =>
        sql`update notify_outbox set status = ${status}, attempts = attempts + 1, last_error = ${(extra.err as string) ?? null},
              zalo_msg_id = ${(extra.msg as string) ?? null}, sent_at = ${status === "sent" ? new Date(now) : null},
              next_try_at = ${(extra.next as Date) ?? new Date(now)}
             where org_id = ${m.org_id}::uuid and id = ${m.id}::bigint`.execute(d.db);
      if (f.dry_run || !tpl || !token) {
        await mark("skipped", {
          err: f.dry_run ? "dry run" : !token ? "OA not connected" : `no template for ${m.event}`,
        });
        res.skipped++;
        continue;
      }
      let err: string;
      try {
        const r = await d.fetch(SEND, {
          method: "POST",
          headers: { "content-type": "application/json", access_token: token },
          body: JSON.stringify({
            phone: m.phone,
            template_id: tpl,
            template_data: m.data,
            tracking_id: `${m.org_id.slice(0, 8)}-${m.id}`,
          }),
        });
        const j = (await r.json().catch(() => ({}))) as {
          error?: number;
          message?: string;
          data?: { msg_id?: string };
        };
        if (r.ok && j.error === 0) {
          await mark("sent", { msg: j.data?.msg_id ?? null });
          res.sent++;
          continue;
        }
        err = `${j.error ?? r.status}: ${(j.message ?? "").slice(0, 160)}`;
      } catch (e) {
        err = `network: ${(e as Error).message.slice(0, 160)}`;
      }
      const wait = RETRY_MIN[m.attempts];
      if (wait === undefined) {
        await mark("failed", { err });
        res.failed++;
      } else await mark("queued", { err, next: new Date(now + wait * 60_000) });
    }
    return res;
  } finally {
    await sql`select pg_advisory_unlock(hashtext('ogc-notify-worker'))`.execute(d.db);
  }
}

const b64url = (b: Buffer) =>
  b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function connectLink(oaPath: string, appId: string): string {
  const verifier = b64url(randomBytes(32));
  const f = readOa(oaPath);
  writeOa(oaPath, { ...f, pending_verifier: verifier });
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  return `${OAUTH}/permission?${new URLSearchParams({ app_id: appId, redirect_uri: REDIRECT, code_challenge: challenge, state: "ogc" })}`;
}

export async function connectCode(d: Omit<Deps, "db" | "log">, code: string): Promise<void> {
  const f = readOa(d.oaPath);
  if (!f.pending_verifier) throw new Error("run `connect` first");
  const t = await tokenCall(d.fetch, d.appId, d.appSecret, {
    grant_type: "authorization_code",
    code,
    code_verifier: f.pending_verifier,
  });
  writeOa(d.oaPath, {
    templates: f.templates ?? {},
    ...(f.dry_run ? { dry_run: true } : {}),
    tokens: {
      access_token: t.access_token,
      refresh_token: t.refresh_token,
      expires_at: d.now() + t.expires_in * 1000,
    },
  });
}

async function main() {
  const oaPath = process.env.OGC_ZALO_OA_FILE ?? "/etc/ogc/zalo-oa.json";
  const appId = process.env.OGC_ZALO_APP_ID ?? "";
  const appSecret = process.env.OGC_ZALO_APP_SECRET ?? "";
  const relay = process.env.OGC_ZALO_RELAY;
  const f = relay ? relayFetch(relay, { timeoutMs: 20_000 }) : fetch;
  const [cmd, arg] = process.argv.slice(2);
  if (!appId || !appSecret)
    throw new Error(
      "notify: OGC_ZALO_APP_ID / OGC_ZALO_APP_SECRET not set (use the IIOS env file)",
    );
  if (cmd === "connect" && !arg) {
    console.log(
      `Open this link signed in as an admin of OGC's Official Account, allow, then copy "code" from the address bar:\n\n${connectLink(oaPath, appId)}\n`,
    );
    return;
  }
  if (cmd === "connect") {
    await connectCode({ fetch: f, oaPath, appId, appSecret, now: Date.now }, arg!);
    console.log(`notify: OA connected; tokens saved in ${oaPath}`);
    return;
  }
  const url = process.env.DATABASE_URL_MIGRATE;
  if (!url) throw new Error("notify: DATABASE_URL_MIGRATE is required (the owner role)");
  const db = connect(url, 2);
  try {
    if (cmd === "status") {
      const o = readOa(oaPath);
      const q = await sql<{
        status: string;
        n: string;
      }>`select status, count(*)::text as n from notify_outbox group by status`.execute(db);
      console.log(
        JSON.stringify(
          {
            oa: o.tokens
              ? `connected; access token valid until ${new Date(o.tokens.expires_at).toISOString()}`
              : "not connected",
            dry_run: !!o.dry_run,
            templates: o.templates,
            relay: relay ? new URL(relay).host : "direct",
            outbox: Object.fromEntries(q.rows.map((r) => [r.status, Number(r.n)])),
          },
          null,
          2,
        ),
      );
      return;
    }
    const r = await runOnce({
      db,
      fetch: f,
      oaPath,
      appId,
      appSecret,
      now: Date.now,
      log: console.log,
    });
    console.log(
      `notify: queued ${r.queued}, sent ${r.sent}, failed ${r.failed}, skipped ${r.skipped}`,
    );
  } finally {
    await db.destroy();
  }
}

if (process.argv[1] && /notifyWorker\.(mjs|ts)$/.test(process.argv[1]))
  main().catch((e: Error) => {
    console.error(`notify: ${e.message}`);
    process.exit(1);
  });
