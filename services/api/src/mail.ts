/*
 * PTC-2: OGC's mailers for the conference mail worker — a copy of services/iios-mock/src/smtpMail.ts
 * (SI-1b: an SMTP mailbox such as ogc@eduos.vn on Google Workspace, implicit TLS) and httpMailer of
 * emailCode.ts (Resend / Brevo), like relay.ts. The worker runs with the IIOS env, so the same
 * OGC_MAIL_* settings send these mails; the password is never logged.
 */
import { randomBytes } from "node:crypto";
import tls from "node:tls";
import type { Duplex } from "node:stream";

export interface Mailer {
  send(to: string, subject: string, text: string, html: string): Promise<boolean>;
}
/** OGC's sending service: Resend or Brevo, by their HTTPS APIs. */
export function httpMailer(
  provider: "resend" | "brevo",
  apiKey: string,
  from: string,
  fetchImpl: typeof fetch = fetch,
): Mailer {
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
                body: JSON.stringify({
                  from: `${fromName} <${fromEmail}>`,
                  to: [to],
                  subject,
                  text,
                  html,
                }),
                signal: AbortSignal.timeout(8000),
              })
            : await fetchImpl("https://api.brevo.com/v3/smtp/email", {
                method: "POST",
                headers: { "content-type": "application/json", "api-key": apiKey },
                body: JSON.stringify({
                  sender: { name: fromName, email: fromEmail },
                  to: [{ email: to }],
                  subject,
                  textContent: text,
                  htmlContent: html,
                }),
                signal: AbortSignal.timeout(8000),
              });
        if (!r.ok) console.warn(`mail: ${provider} refused a mail (HTTP ${r.status})`);
        return r.ok;
      } catch {
        console.warn(`mail: ${provider} unreachable`);
        return false;
      }
    },
  };
}

export interface SmtpOptions {
  host: string;
  port: number;
  user: string;
  pass: string;
  /** "Name <address>" or an address */
  from: string;
  /** tests replace the TLS connection */
  connect?: () => Duplex;
  timeoutMs?: number;
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const wrap = (s: string) => s.replace(/.{1,76}/g, "$&\r\n");
/** a header value in UTF-8 (RFC 2047) */
const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

/** The message as sent (exported for tests). */
export function smtpMessage(o: {
  fromName: string;
  fromAddr: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  date: Date;
  id: string;
}): string {
  const boundary = `ogc-${o.id}`;
  return [
    `From: ${word(o.fromName)} <${o.fromAddr}>`,
    `To: <${o.to}>`,
    `Subject: ${word(o.subject)}`,
    `Date: ${o.date.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${o.id}@${o.fromAddr.split("@")[1]}>`,
    "MIME-Version: 1.0",
    "Auto-Submitted: auto-generated",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(o.text)).trimEnd(),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(o.html)).trimEnd(),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

export function smtpMailer(opts: SmtpOptions): Mailer {
  const m = /^(.*)<([^>]+)>\s*$/.exec(opts.from);
  const fromName = (m?.[1] ?? "").trim() || "OGC";
  const fromAddr = (m?.[2] ?? opts.from).trim();
  const SAFE = /^[^\s<>@"]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/; // no CR/LF, no angle brackets
  if (!SAFE.test(fromAddr)) throw new Error("mail: OGC_MAIL_FROM must hold one e-mail address");

  const talk = (to: string, data: string) =>
    new Promise<void>((resolve, reject) => {
      const sock: Duplex = opts.connect
        ? opts.connect()
        : tls.connect({ host: opts.host, port: opts.port, servername: opts.host });
      const timer = setTimeout(() => fail(new Error("smtp timeout")), opts.timeoutMs ?? 15000);
      let buf = "";
      let step = 0;
      const steps: { send: string | null; want: number }[] = [
        { send: null, want: 220 }, // greeting
        { send: `EHLO ogc.local`, want: 250 },
        { send: `AUTH PLAIN ${b64(`\u0000${opts.user}\u0000${opts.pass}`)}`, want: 235 },
        { send: `MAIL FROM:<${fromAddr}>`, want: 250 },
        { send: `RCPT TO:<${to}>`, want: 250 },
        { send: "DATA", want: 354 },
        { send: `${data.replace(/\r\n\./g, "\r\n..")}\r\n.`, want: 250 },
        { send: "QUIT", want: 221 },
      ];
      const done = (e?: Error) => {
        clearTimeout(timer);
        sock.removeAllListeners("data");
        sock.destroy();
        if (e) reject(e);
        else resolve();
      };
      const fail = (e: Error) => done(e);
      const next = () => {
        step++;
        const s = steps[step];
        if (!s) return done();
        sock.write(`${s.send}\r\n`);
      };
      sock.on("error", (e: Error) => fail(e));
      sock.on("data", (chunk: Buffer) => {
        buf += chunk.toString("utf8");
        // a reply ends with a line "NNN text" (no dash after the code)
        const lines = buf.split("\r\n");
        const last = lines.length >= 2 ? lines[lines.length - 2]! : "";
        if (!/^\d{3} /.test(last) && !/^\d{3}$/.test(last)) return;
        const code = Number(last.slice(0, 3));
        buf = "";
        const want = steps[step]!.want;
        if (code !== want) {
          // QUIT may be cut short; anything else is a failure (the reply code only)
          if (step === steps.length - 1) return done();
          return fail(new Error(`smtp ${code} at step ${step}`));
        }
        next();
      });
    });

  return {
    async send(to, subject, text, html) {
      if (!SAFE.test(to)) return false;
      const data = smtpMessage({
        fromName,
        fromAddr,
        to,
        subject,
        text,
        html,
        date: new Date(),
        id: randomBytes(12).toString("hex"),
      });
      try {
        await talk(to, data);
        return true;
      } catch (e) {
        console.warn(`mail: SMTP refused a mail (${(e as Error).message})`);
        return false;
      }
    },
  };
}

/** The mailer the IIOS env describes (OGC_MAIL_PROVIDER resend | brevo | smtp), or null. */
export function mailerFromEnv(env: NodeJS.ProcessEnv): Mailer | null {
  const provider = env.OGC_MAIL_PROVIDER;
  const from = env.OGC_MAIL_FROM;
  if (!provider || !from) return null;
  if ((provider === "resend" || provider === "brevo") && env.OGC_MAIL_API_KEY)
    return httpMailer(provider, env.OGC_MAIL_API_KEY, from);
  if (provider === "smtp" && env.OGC_SMTP_PASSWORD)
    return smtpMailer({
      host: env.OGC_SMTP_HOST ?? "smtp.gmail.com",
      port: Number(env.OGC_SMTP_PORT ?? 465),
      user: env.OGC_SMTP_USER ?? (/<([^>]+)>/.exec(from)?.[1] ?? from).trim(),
      pass: env.OGC_SMTP_PASSWORD.replace(/\s+/g, ""),
      from,
    });
  return null;
}
