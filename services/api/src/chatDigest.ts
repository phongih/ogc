/*
 * CH-1b (owner 02/01/2027): the daily e-mail of unread chat messages, sent by the conference mail
 * worker's run (mailWorker.ts, every 5 minutes) with the same mailbox and IIOS addresses.
 *  - Once a Viet Nam day, from 16:00 to 21:59, to a person with messages from others they have not
 *    read, at least 30 minutes old and newer than their last e-mail (or the last 24 hours).
 *  - The e-mail lists the conversations and how many messages, and the announcements waiting for
 *    "I have read this" — never a message's words — with a link to the chat.
 *  - Who: people in chat_digest (written when someone posts to them), less those who turned it
 *    off in the chat. Addresses come from IIOS at send time and are never kept or printed.
 */
import { sql } from "kysely";
import { withTenant } from "./db.js";
import { layout, type MailDeps } from "./conferenceMail.js";
import { people } from "./domains/chat.js";

const BATCH = 200;
const MIN_AGE_MS = 30 * 60_000;
const vnDay = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
export const inDigestWindow = (ms: number) => {
  const h = new Date(ms + 7 * 3_600_000).getUTCHours();
  return h >= 16 && h < 22;
};

type Line = { title: string; kind: string; n: number };
export async function runChatDigest(
  d: MailDeps,
): Promise<{ sent: number; skipped: number; failed: number }> {
  const now = d.now();
  const res = { sent: 0, skipped: 0, failed: 0 };
  if (!inDigestWindow(now)) return res;
  const got = await sql<{
    ok: boolean;
  }>`select pg_try_advisory_lock(hashtext('ogc-chat-digest')) as ok`.execute(d.db);
  if (!got.rows[0]?.ok) return res;
  try {
    const today = vnDay(now);
    const due = (
      await sql<{ org_id: string; principal_id: string; sent_at: Date | null }>`
        select org_id::text, principal_id, sent_at from chat_digest
         where not off and (sent_at is null or (sent_at + interval '7 hours')::date < ${today}::date)
         order by org_id, principal_id`.execute(d.db)
    ).rows;
    const byOrg = new Map<string, typeof due>();
    for (const r of due) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), r]);
    for (const [org, list] of byOrg) {
      const composed = await withTenant(
        d.db,
        { orgId: org, principalId: "ogc-chat-digest", requestId: `digest-${now}` },
        async (tx) => {
          const everyone = await people(tx);
          const school =
            (
              await sql<{
                name: string;
              }>`select name from public_org where org_id = ${org}::uuid`.execute(tx)
            ).rows[0]?.name ?? null;
          const mine = list.filter((p) => everyone.has(p.principal_id));
          const since = new Map(
            mine.map((p) => [p.principal_id, (p.sent_at ?? new Date(now - 86_400_000)).getTime()]),
          );
          const pids = mine.map((p) => p.principal_id);
          // one query for the organization: unread messages of others, per person and conversation
          const rows = pids.length
            ? (
                await sql<{
                  pid: string;
                  kind: string;
                  title: string | null;
                  other: string | null;
                  at: Date;
                }>`
                  select m.principal_id as pid, t.kind, t.title, g.created_at as at,
                         (select x.principal_id from chat_member x where x.thread_id = t.id and t.kind = 'direct'
                            and x.principal_id <> m.principal_id limit 1) as other
                    from chat_member m
                    join chat_thread t on t.id = m.thread_id and t.archived_at is null
                    join chat_message g on g.thread_id = t.id and g.seq > m.last_read_seq
                   where m.principal_id = any(${pids}::text[]) and m.left_at is null
                     and g.author_pid <> m.principal_id and g.deleted_at is null
                     and g.created_at <= ${new Date(now - MIN_AGE_MS)}
                     and g.created_at > ${new Date(now - 8 * 86_400_000)}
                   order by g.created_at desc`.execute(tx)
              ).rows
            : [];
          const confirms = pids.length
            ? (
                await sql<{ pid: string; n: number }>`
                  select m.principal_id as pid, count(*)::int as n
                    from chat_member m
                    join chat_message g on g.thread_id = m.thread_id and g.confirm and g.deleted_at is null
                   where m.principal_id = any(${pids}::text[]) and m.left_at is null
                     and g.author_pid <> m.principal_id
                     and not exists (select 1 from chat_confirm c where c.message_id = g.id
                                       and c.principal_id = m.principal_id)
                   group by m.principal_id`.execute(tx)
              ).rows
            : [];
          const out: { pid: string; lines: Line[]; confirm: number }[] = [];
          for (const pid of pids) {
            const lines = new Map<string, Line>();
            for (const r of rows) {
              if (r.pid !== pid || new Date(r.at).getTime() <= since.get(pid)!) continue;
              const title =
                r.kind === "direct" ? (everyone.get(r.other ?? "")?.name ?? "—") : (r.title ?? "—");
              const k = `${r.kind}|${title}`;
              const l = lines.get(k) ?? { kind: r.kind, title, n: 0 };
              l.n++;
              lines.set(k, l);
            }
            if (!lines.size) continue;
            out.push({
              pid,
              lines: [...lines.values()],
              confirm: confirms.find((c) => c.pid === pid)?.n ?? 0,
            });
          }
          return { school, out };
        },
      );
      const addr = await d.addresses(
        org,
        composed.out.map((o) => o.pid),
      );
      const mark = (pid: string) =>
        sql`update chat_digest set sent_at = ${new Date(now)}
             where org_id = ${org}::uuid and principal_id = ${pid}`.execute(d.db);
      for (const o of composed.out) {
        if (res.sent + res.failed >= BATCH) break;
        const to = addr.get(o.pid);
        if (!to || d.dryRun || !d.mailer) {
          // counted once a day either way, so a missing address is not retried every 5 minutes
          await mark(o.pid);
          res.skipped++;
          continue;
        }
        const m = digestMail(composed.school, o.lines, o.confirm, d.appUrl);
        if (await d.mailer.send(to, m.subject, m.text, m.html)) {
          await mark(o.pid);
          res.sent++;
        } else res.failed++;
      }
    }
    return res;
  } finally {
    await sql`select pg_advisory_unlock(hashtext('ogc-chat-digest'))`.execute(d.db);
  }
}

/** the e-mail: conversations and counts, never the words (exported for tests) */
export function digestMail(school: string | null, lines: Line[], confirm: number, appUrl: string) {
  const total = lines.reduce((n, l) => n + l.n, 0);
  const shown = lines.slice(0, 12);
  const more = lines.length - shown.length;
  const kindVi = (k: string) => (k === "channel" ? "Kênh" : k === "group" ? "Nhóm" : "Chat");
  const kindEn = (k: string) => (k === "channel" ? "Channel" : k === "group" ? "Group" : "Chat");
  return layout({
    school,
    heading: ["Tin nhắn chưa đọc", "Unread messages"],
    intro: [
      `Bạn có ${total} tin nhắn chưa đọc trong ${lines.length} cuộc trò chuyện.` +
        (confirm ? ` ${confirm} thông báo đang chờ bạn xác nhận đã đọc.` : ""),
      `You have ${total} unread messages in ${lines.length} conversations.` +
        (confirm ? ` ${confirm} announcements are waiting for you to confirm you read them.` : ""),
    ],
    facts: [
      ...shown.map((l): [string, string, string] => [
        `${kindVi(l.kind)} · ${l.title}`,
        `${kindEn(l.kind)} · ${l.title}`,
        String(l.n),
      ]),
      ...(more > 0
        ? [[`… và ${more} cuộc khác`, `… and ${more} more`, ""] as [string, string, string]]
        : []),
    ],
    note: "Mỗi ngày tối đa một e-mail, khi có tin chưa đọc. Tắt ở Chat › ⚙ E-mail tóm tắt. · At most one e-mail a day, when there is something unread. Turn it off in Chat › ⚙ E-mail summary.",
    link: `${appUrl.replace(/\/$/, "")}/chat`,
    button: ["Mở Chat", "Open Chat"],
  });
}
