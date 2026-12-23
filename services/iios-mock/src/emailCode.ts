/*
 * SI-1 (owner 24/12, OGC-ADR-086): sign in with a one-time code sent by e-mail — for people with
 * no Google or Microsoft account of the school (a parent with any mailbox).
 *
 *  - A code is sent only to an e-mail that an organization invited or already linked; every other
 *    address gets the same answer and no mail (no way to learn who is a member).
 *  - 6 digits, 10 minutes, 5 tries; IIOS keeps HMAC-SHA256(key, e-mail + code) only. A new code
 *    replaces the old one; at most one mail a minute and 5 an hour per address, and a cap per hour
 *    for all addresses together (a bound on cost and abuse).
 *  - Mail goes through OGC's sending service (Resend or Brevo, OGC_MAIL_*): the text names no
 *    organization and holds nothing but the code.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type pg from "pg";

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_TRIES = 5;
const RESEND_GAP_MS = 60_000;
const PER_HOUR = 5;

const mac = (key: Buffer, email: string, code: string) =>
  createHmac("sha256", key).update(`email-code.${email}.${code}`).digest("hex");

export interface CodeRow {
  email: string;
  code_mac: string;
  expires_at: Date;
  attempts: number;
  sent_at: Date;
  window_start: Date;
  sends: number;
}
export interface EmailCodeStore {
  get(email: string): Promise<CodeRow | null>;
  put(row: CodeRow): Promise<void>;
  tried(email: string): Promise<void>;
  drop(email: string): Promise<void>;
}

export function memoryEmailCodes(): EmailCodeStore & { rows: Map<string, CodeRow> } {
  const rows = new Map<string, CodeRow>();
  return {
    rows,
    async get(e) {
      return rows.get(e) ?? null;
    },
    async put(r) {
      rows.set(r.email, { ...r });
    },
    async tried(e) {
      const r = rows.get(e);
      if (r) r.attempts++;
    },
    async drop(e) {
      rows.delete(e);
    },
  };
}

export function pgEmailCodes(pool: pg.Pool): EmailCodeStore {
  return {
    async get(e) {
      const r = await pool.query<CodeRow>("select * from iios_email_code where email = $1", [e]);
      return r.rows[0] ?? null;
    },
    async put(r) {
      await pool.query(
        `insert into iios_email_code (email, code_mac, expires_at, attempts, sent_at, window_start, sends)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (email) do update set code_mac = excluded.code_mac, expires_at = excluded.expires_at,
           attempts = excluded.attempts, sent_at = excluded.sent_at, window_start = excluded.window_start, sends = excluded.sends`,
        [r.email, r.code_mac, r.expires_at, r.attempts, r.sent_at, r.window_start, r.sends],
      );
    },
    async tried(e) {
      await pool.query("update iios_email_code set attempts = attempts + 1 where email = $1", [e]);
    },
    async drop(e) {
      await pool.query("delete from iios_email_code where email = $1", [e]);
    },
  };
}

// ── sending ───────────────────────────────────────────────────────────────────────────────────
export interface Mailer {
  send(to: string, subject: string, text: string, html: string): Promise<boolean>;
}
/** OGC's sending service: Resend or Brevo, by their HTTPS APIs. */
export function httpMailer(provider: "resend" | "brevo", apiKey: string, from: string, fetchImpl: typeof fetch = fetch): Mailer {
  const m = /^(.*)<([^>]+)>\s*$/.exec(from);
  const fromName = (m?.[1] ?? "").trim() || "OGC";
  const fromEmail = (m?.[2] ?? from).trim();
  return {
    async send(to, subject, text, html) {
      try {
        const r =
          provider === "resend"
            ? await fetchImpl("https://api.resend.com/emails", {
                method: "POST",
                headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
                body: JSON.stringify({ from: `${fromName} <${fromEmail}>`, to: [to], subject, text, html }),
                signal: AbortSignal.timeout(8000),
              })
            : await fetchImpl("https://api.brevo.com/v3/smtp/email", {
                method: "POST",
                headers: { "content-type": "application/json", "api-key": apiKey },
                body: JSON.stringify({ sender: { name: fromName, email: fromEmail }, to: [{ email: to }], subject, textContent: text, htmlContent: html }),
                signal: AbortSignal.timeout(8000),
              });
        if (!r.ok) console.warn(`iios: ${provider} refused a sign-in mail (HTTP ${r.status})`);
        return r.ok;
      } catch {
        console.warn(`iios: ${provider} unreachable for a sign-in mail`);
        return false;
      }
    },
  };
}

export function codeMail(code: string): { subject: string; text: string; html: string } {
  const subject = `Mã đăng nhập OGC: ${code}`;
  const text = [
    `Mã đăng nhập OGC của bạn là: ${code}`,
    "Mã có hiệu lực trong 10 phút và chỉ dùng được một lần.",
    "Nếu bạn không yêu cầu mã này, hãy bỏ qua e-mail.",
    "",
    `Your OGC sign-in code is ${code}. It is valid for 10 minutes. If you did not ask for it, ignore this e-mail.`,
  ].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px;color:#0f172a">
<p style="margin:0 0 12px">Mã đăng nhập OGC của bạn:</p>
<p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:0 0 16px">${code}</p>
<p style="margin:0 0 8px;color:#475569">Mã có hiệu lực trong 10 phút và chỉ dùng được một lần. Nếu bạn không yêu cầu mã này, hãy bỏ qua e-mail.</p>
<p style="margin:16px 0 0;font-size:12px;color:#94a3b8">Your OGC sign-in code. Valid for 10 minutes. If you did not ask for it, ignore this e-mail.</p>
</div>`;
  return { subject, text, html };
}

// ── the flow ──────────────────────────────────────────────────────────────────────────────────
export function emailCodes(opts: {
  key: Buffer;
  store: EmailCodeStore;
  mailer: Mailer;
  now: () => number;
  /** may this address receive a code? (an open invite or a link somewhere) */
  known: (email: string) => Promise<boolean>;
  /** all addresses together, per hour */
  hourlyCap?: number;
}) {
  let hourStart = 0;
  let hourSends = 0;
  return {
    /** Always "sent" to the caller; a mail goes out only when the address is known and limits allow. */
    async start(email: string): Promise<"sent" | "wait"> {
      const t = opts.now();
      const row = await opts.store.get(email);
      if (row && t - row.sent_at.getTime() < RESEND_GAP_MS) return "wait";
      if (!(await opts.known(email))) return "sent";
      const inWindow = row && t - row.window_start.getTime() < 3600_000;
      if (inWindow && row.sends >= PER_HOUR) return "wait";
      if (t - hourStart >= 3600_000) {
        hourStart = t;
        hourSends = 0;
      }
      if (hourSends >= (opts.hourlyCap ?? 300)) return "wait";
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      await opts.store.put({
        email,
        code_mac: mac(opts.key, email, code),
        expires_at: new Date(t + CODE_TTL_MS),
        attempts: 0,
        sent_at: new Date(t),
        window_start: inWindow ? row.window_start : new Date(t),
        sends: inWindow ? row.sends + 1 : 1,
      });
      hourSends++;
      const m = codeMail(code);
      await opts.mailer.send(email, m.subject, m.text, m.html);
      return "sent";
    },
    /** true once, for the right code within its time and tries */
    async check(email: string, code: string): Promise<boolean> {
      if (!/^[0-9]{6}$/.test(code)) return false;
      const row = await opts.store.get(email);
      if (!row || row.expires_at.getTime() <= opts.now() || row.attempts >= MAX_TRIES) return false;
      const want = Buffer.from(row.code_mac, "hex");
      const got = Buffer.from(mac(opts.key, email, code), "hex");
      if (!timingSafeEqual(want, got)) {
        await opts.store.tried(email);
        return false;
      }
      // used once: keep the row's send counters, make the code unusable
      await opts.store.put({ ...row, code_mac: "0".repeat(64), expires_at: new Date(0), attempts: MAX_TRIES });
      return true;
    },
  };
}

/** A short sealed proof that this e-mail just passed a code (to choose among organizations). */
export function emailTicket(key: Buffer, email: string, nowMs: number, ttlMs = 5 * 60_000): string {
  const body = Buffer.from(JSON.stringify({ email, exp: nowMs + ttlMs })).toString("base64url");
  return `${body}.${createHmac("sha256", key).update(`email-ticket.${body}`).digest("base64url")}`;
}
export function openEmailTicket(key: Buffer, ticket: string, nowMs: number): string | null {
  const [body = "", sig = ""] = ticket.split(".");
  const want = createHmac("sha256", key).update(`email-ticket.${body}`).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const v = JSON.parse(Buffer.from(body, "base64url").toString()) as { email?: unknown; exp?: unknown };
    return typeof v.email === "string" && typeof v.exp === "number" && v.exp > nowMs ? v.email : null;
  } catch {
    return null;
  }
}
