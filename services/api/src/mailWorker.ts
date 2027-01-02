/*
 * PTC-2: the conference mail worker's command (see conferenceMail.ts); CH-1b adds the daily
 * e-mail of unread chat messages (chatDigest.ts) to each run. Runs with the IIOS env (the
 * mailbox, IIOS_MOCK_DATABASE_URL) and DATABASE_URL_MIGRATE; prints counts only, never an address.
 *
 *   node dist/mailWorker.mjs              one run
 *   node dist/mailWorker.mjs status       queue counts
 *   node dist/mailWorker.mjs test ADDRESS a sample mail, to check the mailbox
 */
import pg from "pg";
import { sql } from "kysely";
import { connect } from "./db.js";
import { mailerFromEnv } from "./mail.js";
import { layout, runConferenceMail } from "./conferenceMail.js";
import { runChatDigest } from "./chatDigest.js";

/** sign-in e-mails of principals: the linked one, else the latest invited one; none when blocked */
export function iiosAddresses(pool: pg.Pool) {
  return async (orgId: string, pids: string[]) => {
    if (!pids.length) return new Map<string, string>();
    const r = await pool.query<{ principal_id: string; email: string }>(
      `select distinct on (x.principal_id) x.principal_id, x.email from (
         select principal_id, email, 0 as pri, linked_at as at from iios_identity_link
          where org_id = $1 and principal_id = any($2) and provider in ('google', 'microsoft', 'email')
         union all
         select principal_id, email, 1, invited_at from iios_identity_invite
          where org_id = $1 and principal_id = any($2)
       ) x
       where not exists (select 1 from iios_principal_block b where b.org_id = $1 and b.principal_id = x.principal_id)
       order by x.principal_id, x.pri, x.at desc`,
      [orgId, pids],
    );
    return new Map(r.rows.map((row) => [row.principal_id, row.email.toLowerCase()]));
  };
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  const mailer = mailerFromEnv(process.env);
  const appUrl = process.env.OGC_APP_URL ?? "https://app.ogc.eduos.vn";
  if (cmd === "test") {
    if (!mailer) throw new Error("mail: OGC_MAIL_* not set (use the IIOS env file)");
    if (!arg || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(arg)) throw new Error("mail: test ADDRESS");
    const m = layout({
      school: null,
      heading: ["Thử e-mail họp phụ huynh", "Conference e-mail test"],
      intro: ["E-mail thử từ OGC.", "A test e-mail from OGC."],
      facts: [["Thời gian", "Time", new Date().toISOString()]],
      link: `${appUrl}/conferences`,
      button: ["Mở OGC", "Open OGC"],
    });
    console.log(
      (await mailer.send(arg, m.subject, m.text, m.html)) ? "mail: sent" : "mail: not sent",
    );
    return;
  }
  const url = process.env.DATABASE_URL_MIGRATE;
  if (!url) throw new Error("mail: DATABASE_URL_MIGRATE is required (the owner role)");
  const db = connect(url, 2);
  try {
    if (cmd === "status") {
      const q = await sql<{ kind: string; state: string; reason: string | null; n: string }>`
        select kind, state, reason, count(*)::text as n from k12_conference_mail
         group by kind, state, reason order by kind, state`.execute(db);
      const dg = await sql<{ people: string; off: string; today: string }>`
        select count(*)::text as people, count(*) filter (where off)::text as off,
               count(*) filter (where (sent_at + interval '7 hours')::date = (now() + interval '7 hours')::date)::text as today
          from chat_digest`.execute(db);
      console.log(
        JSON.stringify(
          {
            chat_digest: dg.rows[0],
            mailer: mailer ? (process.env.OGC_MAIL_PROVIDER ?? "") : "not set",
            dry_run: process.env.OGC_MAIL_DRY_RUN === "1",
            queue: q.rows.map(
              (r) => `${r.kind} ${r.state}${r.reason ? ` (${r.reason})` : ""}: ${r.n}`,
            ),
          },
          null,
          2,
        ),
      );
      return;
    }
    const iiosUrl = process.env.IIOS_MOCK_DATABASE_URL;
    if (!iiosUrl)
      throw new Error("mail: IIOS_MOCK_DATABASE_URL is required (use the IIOS env file)");
    const pool = new pg.Pool({ connectionString: iiosUrl, max: 2 });
    try {
      const r = await runConferenceMail({
        db,
        mailer,
        addresses: iiosAddresses(pool),
        appUrl,
        now: Date.now,
        log: console.log,
        dryRun: process.env.OGC_MAIL_DRY_RUN === "1",
      });
      console.log(
        `mail: sent ${r.sent}, skipped ${r.skipped}, failed ${r.failed}, retry later ${r.retried}`,
      );
      const c = await runChatDigest({
        db,
        mailer,
        addresses: iiosAddresses(pool),
        appUrl,
        now: Date.now,
        log: console.log,
        dryRun: process.env.OGC_MAIL_DRY_RUN === "1",
      });
      console.log(`chat digest: sent ${c.sent}, skipped ${c.skipped}, failed ${c.failed}`);
    } finally {
      await pool.end();
    }
  } finally {
    await db.destroy();
  }
}

if (process.argv[1] && /mailWorker\.(mjs|ts)$/.test(process.argv[1]))
  main().catch((e: Error) => {
    console.error(`mail: ${e.message}`);
    process.exit(1);
  });
