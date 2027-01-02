/*
 * PTC-2 (owner 02/01/2027): the conference mail worker. A systemd timer runs it every 5 minutes as
 * root with the IIOS env (the mailbox: OGC_MAIL_* / OGC_SMTP_*, and IIOS_MOCK_DATABASE_URL, where
 * the families' sign-in e-mails are) and the owner DB role (DATABASE_URL_MIGRATE). Each run sends
 * the queued mails that are due (06:00–21:59 Viet Nam time), at most 120:
 *   invite    "book a time" to a family of invited students without a booking
 *   confirm   the booking, with its time, teacher, room or online link
 *   cancel    the booking was cancelled
 *   reminder  the day before
 *   notes     the teacher sent notes — the mail never holds the notes, only a link to read them
 * Each mail is written when sent, from what holds then: a cancelled booking gets no reminder, a
 * family who booked in the meantime no invitation, a guardian no longer linked nothing. The queue
 * keeps ids; addresses are read from IIOS at send time (linked sign-in e-mail, else the invited
 * one; none for a principal whose access was removed) and never stored or printed.
 *
 *   node dist/mailWorker.mjs              one run
 *   node dist/mailWorker.mjs status       queue counts
 *   node dist/mailWorker.mjs test ADDRESS a sample mail, to check the mailbox
 */
import { sql } from "kysely";
import { withTenant, type Db, type TenantTx } from "./db.js";
import type { Mailer } from "./mail.js";

const TZ = "Asia/Ho_Chi_Minh";
const RETRY_MIN = [10, 60, 360];
const BATCH = 120;

export interface MailDeps {
  db: Db;
  mailer: Mailer | null;
  /** principal id → e-mail, for principals of an organization (IIOS) */
  addresses: (orgId: string, pids: string[]) => Promise<Map<string, string>>;
  appUrl: string;
  now: () => number;
  log: (s: string) => void;
  /** write and count, send nothing (marks mails "skipped: dry_run") */
  dryRun?: boolean;
}

export const inMailWindow = (ms: number) => {
  const h = new Date(ms + 7 * 3_600_000).getUTCHours();
  return h >= 6 && h < 22;
};

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
const viDay = (d: Date) =>
  d.toLocaleDateString("vi-VN", {
    timeZone: TZ,
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
const enDay = (d: Date) =>
  d.toLocaleDateString("en-GB", {
    timeZone: TZ,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
const hm = (d: Date) =>
  d.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });

export interface Composed {
  subject: string;
  text: string;
  html: string;
}
/** rows of facts, in Vietnamese then English, with a button to OGC */
export function layout(o: {
  school: string | null;
  heading: [string, string];
  intro: [string, string];
  facts: [string, string, string][]; // [label vi, label en, value]
  note?: string | null;
  link: string;
  button: [string, string];
  meetingUrl?: string | null;
}): Composed {
  const subject = `${o.school ? `${o.school} · ` : ""}${o.heading[0]} / ${o.heading[1]}`;
  const text = [
    o.school ?? "",
    o.heading[0],
    o.intro[0],
    "",
    ...o.facts.map(([vi, , v]) => `${vi}: ${v}`),
    ...(o.meetingUrl ? [`Link họp online: ${o.meetingUrl}`] : []),
    ...(o.note ? ["", o.note] : []),
    "",
    `${o.button[0]}: ${o.link}`,
    "",
    "———",
    o.heading[1],
    o.intro[1],
    "",
    ...o.facts.map(([, en, v]) => `${en}: ${v}`),
    ...(o.meetingUrl ? [`Online meeting link: ${o.meetingUrl}`] : []),
    "",
    `${o.button[1]}: ${o.link}`,
    "",
    "E-mail tự động từ OGC, vui lòng không trả lời. / An automatic e-mail from OGC; please do not reply.",
  ]
    .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
    .join("\n");
  const rows = o.facts
    .map(
      ([vi, en, v]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#64748b;vertical-align:top">${esc(vi)}<br><span style="font-size:12px">${esc(en)}</span></td><td style="padding:4px 0;font-weight:600">${esc(v)}</td></tr>`,
    )
    .join("");
  const html = `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:560px;margin:auto;padding:24px;color:#0f172a">
${o.school ? `<p style="margin:0 0 4px;color:#64748b;font-size:13px">${esc(o.school)}</p>` : ""}
<h1 style="margin:0 0 4px;font-size:20px">${esc(o.heading[0])}</h1>
<p style="margin:0 0 16px;color:#64748b;font-size:14px">${esc(o.heading[1])}</p>
<p style="margin:0 0 4px">${esc(o.intro[0])}</p>
<p style="margin:0 0 16px;color:#64748b;font-size:13px">${esc(o.intro[1])}</p>
<table style="border-collapse:collapse;margin:0 0 16px;font-size:14px">${rows}</table>
${o.meetingUrl ? `<p style="margin:0 0 16px"><a href="${esc(o.meetingUrl)}" style="color:#2f5bff">Link họp online / Online meeting link</a></p>` : ""}
${o.note ? `<p style="margin:0 0 16px;padding:12px;background:#f1f5f9;border-radius:8px;white-space:pre-line">${esc(o.note)}</p>` : ""}
<p style="margin:0 0 24px"><a href="${esc(o.link)}" style="display:inline-block;background:#2f5bff;color:#fff;text-decoration:none;font-weight:600;padding:10px 20px;border-radius:999px">${esc(o.button[0])} / ${esc(o.button[1])}</a></p>
<p style="margin:0;font-size:12px;color:#94a3b8">E-mail tự động từ OGC, vui lòng không trả lời. · An automatic e-mail from OGC; please do not reply.</p>
</div>`;
  return { subject, text, html };
}

type Mail = {
  org_id: string;
  id: string;
  conference_id: string;
  booking_id: string | null;
  kind: "invite" | "confirm" | "cancel" | "reminder" | "notes";
  guardian_pid: string;
  learner_ids: string[];
  attempts: number;
};

/** the mail to send now, or why none is sent */
export async function composeMail(
  tx: TenantTx,
  m: Mail,
  appUrl: string,
  now: number,
): Promise<Composed | { skip: string }> {
  const school =
    (
      await sql<{
        name: string;
      }>`select name from public_org where org_id = ${m.org_id}::uuid`.execute(tx)
    ).rows[0]?.name ?? null;
  const link = `${appUrl.replace(/\/$/, "")}/conferences`;
  const c = (
    await sql<{
      name: string;
      kind: string;
      state: string;
      notify_email: boolean;
      windows: { start: string; end: string }[] | string;
      closes_at: Date | null;
      note: string | null;
    }>`select name, kind, state, notify_email, windows, closes_at, note from k12_conference where id = ${m.conference_id}::uuid`.execute(
      tx,
    )
  ).rows[0];
  if (!c) return { skip: "gone" };
  if (!c.notify_email) return { skip: "off" };
  const linked = await sql<{ learner_id: string }>`
    select learner_id from guardian_link where guardian_principal_id = ${m.guardian_pid}
       and learner_id = any(${m.learner_ids}::text[])`.execute(tx);
  const mine = new Set(linked.rows.map((r) => r.learner_id));
  if (!mine.size) return { skip: "not_guardian" };
  const kindVi =
    c.kind === "three_way" ? "Họp ba bên (học sinh cùng dự)" : "Họp phụ huynh – giáo viên";
  const kindEn = c.kind === "three_way" ? "Three-way (your child joins)" : "Parent–teacher";

  if (m.kind === "invite") {
    if (c.state !== "open") return { skip: "closed" };
    if (c.closes_at && c.closes_at.getTime() <= now) return { skip: "closed" };
    const kids = (
      await sql<{ id: string; name: string }>`
        select l.id, l.display_name as name from learner l
         where l.id = any(${[...mine]}::text[])
           and not exists (select 1 from k12_conference_booking b where b.conference_id = ${m.conference_id}::uuid
                             and b.learner_id = l.id and b.state <> 'cancelled')
         order by l.display_name`.execute(tx)
    ).rows;
    if (!kids.length) return { skip: "booked" };
    const ws = (typeof c.windows === "string" ? JSON.parse(c.windows) : c.windows) as {
      start: string;
      end: string;
    }[];
    const days = [...ws]
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((w) => `${viDay(new Date(w.start))} ${hm(new Date(w.start))}–${hm(new Date(w.end))}`)
      .join("; ");
    return layout({
      school,
      heading: ["Mời đặt lịch họp phụ huynh", "Book a parent–teacher conference"],
      intro: [
        `Nhà trường mời quý phụ huynh chọn giờ gặp giáo viên của con trong đợt "${c.name}".`,
        `You are invited to choose times with your child's teachers for "${c.name}".`,
      ],
      facts: [
        ["Đợt họp", "Conference", c.name],
        ["Loại", "Kind", `${kindVi} / ${kindEn}`],
        ["Học sinh", "Student", kids.map((k) => k.name).join(", ")],
        ["Ngày giờ", "Dates", days],
        ...(c.closes_at
          ? ([["Hạn đặt lịch", "Book by", `${viDay(c.closes_at)} ${hm(c.closes_at)}`]] as [
              string,
              string,
              string,
            ][])
          : []),
      ],
      note: c.note,
      link,
      button: ["Chọn giờ", "Choose a time"],
    });
  }

  const b = (
    await sql<{
      state: string;
      mode: string;
      learner_name: string;
      teacher_name: string;
      starts_at: Date;
      ends_at: Date;
      room: string | null;
      meeting_url: string | null;
      booked_by_role: string;
      shared_at: Date | null;
    }>`
      select b.state, b.mode, l.display_name as learner_name, t.name as teacher_name, s.starts_at, s.ends_at,
             ct.room, ct.meeting_url, b.booked_by_role, b.shared_at
        from k12_conference_booking b
        join k12_conference_slot s on s.id = b.slot_id
        join learner l on l.id = b.learner_id
        join teacher t on t.id = b.teacher_id
        left join k12_conference_teacher ct on ct.conference_id = b.conference_id and ct.teacher_id = b.teacher_id
       where b.id = ${m.booking_id}::uuid`.execute(tx)
  ).rows[0];
  if (!b) return { skip: "gone" };
  const live = b.state === "booked" || b.state === "checked_in";
  if ((m.kind === "confirm" || m.kind === "reminder") && (!live || c.state === "cancelled"))
    return { skip: "cancelled" };
  if (m.kind === "reminder" && b.starts_at.getTime() <= now) return { skip: "past" };
  if (m.kind === "cancel" && b.state !== "cancelled") return { skip: "not_cancelled" };
  if (m.kind === "notes" && !b.shared_at) return { skip: "not_shared" };
  const when = `${viDay(b.starts_at)} · ${hm(b.starts_at)}–${hm(b.ends_at)}`;
  const whenEn = `${enDay(b.starts_at)} · ${hm(b.starts_at)}–${hm(b.ends_at)}`;
  const online = b.mode === "online";
  const place = online ? "Online" : b.room ? `Phòng / Room ${b.room}` : "Tại trường / At school";
  const facts: [string, string, string][] = [
    ["Đợt họp", "Conference", c.name],
    ["Học sinh", "Student", b.learner_name],
    ["Giáo viên", "Teacher", b.teacher_name],
    ["Thời gian", "Time", `${when} (${whenEn})`],
    ["Địa điểm", "Place", place],
  ];
  const url = online && live ? b.meeting_url : null;
  if (m.kind === "confirm")
    return layout({
      school,
      heading: ["Đã đặt lịch họp phụ huynh", "Your conference is booked"],
      intro: [
        b.booked_by_role === "guardian"
          ? "Lịch họp của quý phụ huynh đã được ghi nhận."
          : "Nhà trường đã đặt lịch họp giúp quý phụ huynh.",
        b.booked_by_role === "guardian"
          ? "Your booking is confirmed."
          : "The school has booked this time for you.",
      ],
      facts: [...facts, ["Loại", "Kind", `${kindVi} / ${kindEn}`]],
      note: c.note,
      meetingUrl: url,
      link,
      button: ["Xem lịch đã đặt", "See your bookings"],
    });
  if (m.kind === "reminder")
    return layout({
      school,
      heading: ["Nhắc lịch họp phụ huynh ngày mai", "Reminder: your conference is tomorrow"],
      intro: [
        "Quý phụ huynh có lịch họp với giáo viên vào ngày mai.",
        "You meet your child's teacher tomorrow.",
      ],
      facts,
      note: c.note,
      meetingUrl: url,
      link,
      button: ["Xem lịch đã đặt", "See your bookings"],
    });
  if (m.kind === "cancel")
    return layout({
      school,
      heading: ["Lịch họp phụ huynh đã huỷ", "Your conference was cancelled"],
      intro: [
        c.state === "open"
          ? "Lịch họp dưới đây đã được huỷ. Quý phụ huynh có thể chọn giờ khác trên OGC."
          : "Lịch họp dưới đây đã được huỷ. Vui lòng liên hệ nhà trường nếu cần.",
        c.state === "open"
          ? "The booking below was cancelled. You can choose another time in OGC."
          : "The booking below was cancelled. Please contact the school if needed.",
      ],
      facts,
      link,
      button: ["Mở OGC", "Open OGC"],
    });
  return layout({
    school,
    heading: ["Giáo viên đã gửi ghi chú buổi họp", "The teacher sent notes from your conference"],
    intro: [
      "Giáo viên đã gửi ghi chú và việc cần làm sau buổi họp. Vui lòng mở OGC để xem.",
      "The teacher sent notes and actions from your conference. Open OGC to read them.",
    ],
    facts: facts.slice(0, 4),
    link,
    button: ["Xem ghi chú", "Read the notes"],
  });
}

export async function runConferenceMail(
  d: MailDeps,
): Promise<{ sent: number; skipped: number; failed: number; retried: number }> {
  const now = d.now();
  const res = { sent: 0, skipped: 0, failed: 0, retried: 0 };
  const got = await sql<{
    ok: boolean;
  }>`select pg_try_advisory_lock(hashtext('ogc-conference-mail')) as ok`.execute(d.db);
  if (!got.rows[0]?.ok) return res;
  try {
    // too late to be useful
    const stale = await sql`update k12_conference_mail set state = 'skipped', reason = 'expired'
       where state = 'queued' and next_at < ${new Date(now - 2 * 86_400_000)}`.execute(d.db);
    res.skipped += Number(stale.numAffectedRows ?? 0);
    if (!inMailWindow(now)) return res;
    const due = (
      await sql<Mail>`
        select org_id::text, id::text, conference_id::text, booking_id::text, kind, guardian_pid,
               learner_ids, attempts
          from k12_conference_mail where state = 'queued' and next_at <= ${new Date(now)}
         order by next_at, id limit ${BATCH}`.execute(d.db)
    ).rows;
    const mark = (m: Mail, state: string, reason: string | null, next?: Date) =>
      sql`update k12_conference_mail set state = ${state}, reason = ${reason}, attempts = attempts + 1,
            sent_at = ${state === "sent" ? new Date(now) : null}, next_at = ${next ?? new Date(now)}
           where org_id = ${m.org_id}::uuid and id = ${m.id}::uuid`.execute(d.db);
    const byOrg = new Map<string, Mail[]>();
    for (const m of due) byOrg.set(m.org_id, [...(byOrg.get(m.org_id) ?? []), m]);
    for (const [org, list] of byOrg) {
      const addr = await d.addresses(org, [...new Set(list.map((m) => m.guardian_pid))]);
      const out = await withTenant(
        d.db,
        { orgId: org, principalId: "ogc-conference-mail", requestId: `mail-${now}` },
        async (tx) => {
          const r: [Mail, Composed | { skip: string }][] = [];
          for (const m of list) r.push([m, await composeMail(tx, m, d.appUrl, now)]);
          return r;
        },
      );
      for (const [m, c] of out) {
        if ("skip" in c) {
          await mark(m, "skipped", c.skip);
          res.skipped++;
          continue;
        }
        const to = addr.get(m.guardian_pid);
        if (!to) {
          await mark(m, "skipped", "no_address");
          res.skipped++;
          continue;
        }
        if (d.dryRun || !d.mailer) {
          await mark(m, "skipped", d.dryRun ? "dry_run" : "no_mailer");
          res.skipped++;
          continue;
        }
        if (await d.mailer.send(to, c.subject, c.text, c.html)) {
          await mark(m, "sent", null);
          res.sent++;
          continue;
        }
        const wait = RETRY_MIN[m.attempts];
        if (wait === undefined) {
          await mark(m, "failed", "send_failed");
          res.failed++;
        } else {
          await mark(m, "queued", "send_failed", new Date(now + wait * 60_000));
          res.retried++;
        }
      }
    }
    return res;
  } finally {
    await sql`select pg_advisory_unlock(hashtext('ogc-conference-mail'))`.execute(d.db);
  }
}
