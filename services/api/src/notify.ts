/*
 * Z-1 (OGC-ADR-067): reminders by Zalo. The API only queues them (notify_outbox, in the same
 * transaction as the change they report); the notify worker sends them from OGC's Official Account
 * as ZBS template messages by phone number, between 06:00 and 22:00 Viet Nam time.
 *  - Recipients of an event about a learner: their linked guardians and the learner (16+ only),
 *    each with a phone on record, consent, the event switched on and not opted out.
 *  - Template data are short strings: no letter text, no amounts beyond the invoice total.
 */
import { sql } from "kysely";
import type { NotifyEvent, TenantTx } from "./db.js";
import { learnerCourses } from "./domains/classCourses.js";

export const EVENTS: NotifyEvent[] = [
  "letter",
  "course_due",
  "tuition_due",
  "schedule_change",
  "class_report",
];

/** "0912 345 678", "+84 912345678", "84912345678" → "84912345678"; null if not a VN mobile. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let d = raw.replace(/[\s.\-()]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  if (d.startsWith("0")) d = `84${d.slice(1)}`;
  return /^84[35789][0-9]{8}$/.test(d) ? d : null;
}

/** "84912345678" → "09•• ••• 678" */
export const maskPhone = (p: string) => `0${p.slice(2, 3)}•• ••• ${p.slice(-3)}`;

const VN = 7 * 3_600_000;
const pad = (n: number) => String(n).padStart(2, "0");
const DOW = ["CN", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
/** YYYY-MM-DD of `ms` in Viet Nam. */
export const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
/** "23/12/2026" from YYYY-MM-DD */
export const vnDate = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`;
/** "18:00 Thứ 3, 23/12/2026" */
export function vnTime(at: Date): string {
  const d = new Date(at.getTime() + VN);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} ${DOW[d.getUTCDay()]}, ${vnDate(d.toISOString().slice(0, 10))}`;
}
const addDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const short = (s: string, n = 30) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN").replace(/,/g, ".")}đ`;

export async function schoolName(tx: TenantTx): Promise<string> {
  const p = await tx
    .selectFrom("public_org")
    .select("name")
    .where(sql<boolean>`org_id = ogc_current_org()`)
    .executeTakeFirst();
  if (p?.name) return p.name;
  const c = await tx.selectFrom("center").select("name").orderBy("name").executeTakeFirst();
  return c?.name ?? "OGC";
}

/** Who gets an event about `learnerId` (contacts in force, the event on). */
async function recipientsOf(
  tx: TenantTx,
  learnerId: string,
  event: NotifyEvent,
  extraPids: string[] = [],
) {
  const l = await tx
    .selectFrom("learner")
    .select(["display_name", "principal_id"])
    .where("id", "=", learnerId)
    .executeTakeFirst();
  if (!l) return { learnerName: "", list: [] };
  const guardians = (
    await tx
      .selectFrom("guardian_link")
      .select("guardian_principal_id")
      .where("learner_id", "=", learnerId)
      .execute()
  ).map((g) => g.guardian_principal_id);
  const pids = [
    ...new Set([...guardians, ...(l.principal_id ? [l.principal_id] : []), ...extraPids]),
  ];
  if (!pids.length) return { learnerName: l.display_name, list: [] };
  const list = await tx
    .selectFrom("notify_contact")
    .select(["principal_id", "phone", "role", "age16_by"])
    .where("principal_id", "in", pids)
    .where("opted_out_at", "is", null)
    .where(sql<boolean>`${event} = any(events)`)
    .orderBy("role")
    .orderBy("principal_id")
    .execute();
  // a learner's contact counts only for that learner, and only once staff confirmed 16+
  return {
    learnerName: l.display_name,
    list: list.filter(
      (c) => c.role === "guardian" || (c.principal_id === l.principal_id && c.age16_by),
    ),
  };
}

/**
 * Queue `event` about `learnerId` for everyone who should get it. `dedupe` makes it idempotent
 * per person (a second call with the same key does nothing). `except` skips one principal
 * (e.g. the guardian who wrote the letter).
 */
export async function notifyLearner(
  tx: TenantTx,
  now: Date,
  learnerId: string,
  event: NotifyEvent,
  dedupe: string,
  data: (learnerName: string, school: string) => Record<string, string>,
  opts: { except?: string; alsoPids?: string[] } = {},
): Promise<number> {
  const r = await recipientsOf(tx, learnerId, event, opts.alsoPids);
  const to = r.list.filter((c) => c.principal_id !== opts.except);
  if (!to.length) return 0;
  const d = data(short(r.learnerName), short(await schoolName(tx)));
  for (const k of Object.keys(d)) d[k] = short(d[k]!, k === "time" ? 40 : 30);
  let n = 0;
  for (const c of to) {
    const res = await tx
      .insertInto("notify_outbox")
      .values({
        org_id: sql`ogc_current_org()`,
        principal_id: c.principal_id,
        phone: c.phone,
        event,
        data: JSON.stringify(d),
        dedupe,
        next_try_at: now,
        created_at: now,
      } as never)
      .onConflict((oc) => oc.columns(["org_id", "principal_id", "dedupe"]).doNothing())
      .returning("id")
      .executeTakeFirst();
    if (res) n++;
  }
  return n;
}

const SENDER: Record<string, string> = {
  teacher: "Thầy cô",
  guardian: "Gia đình",
  staff: "Trung tâm",
};
export const letterNotice = (
  tx: TenantTx,
  now: Date,
  learnerId: string,
  fromRole: string,
  fromPid: string,
) =>
  notifyLearner(
    tx,
    now,
    learnerId,
    "letter",
    `letter:${learnerId}:${vnDay(now.getTime())}`,
    (name, school) => ({ learner_name: name, sender: SENDER[fromRole] ?? "Trung tâm", school }),
    {
      except: fromPid,
    },
  );

export async function sessionNotice(
  tx: TenantTx,
  now: Date,
  learnerIds: string[],
  sessionId: string,
  change: "Đổi lịch" | "Học bù",
) {
  const s = await tx
    .selectFrom("session as s")
    .innerJoin("class as c", "c.id", "s.class_id")
    .select(["s.at", "c.name"])
    .where("s.id", "=", sessionId)
    .executeTakeFirst();
  if (!s) return 0;
  let n = 0;
  for (const l of learnerIds)
    n += await notifyLearner(
      tx,
      now,
      l,
      "schedule_change",
      `sched:${sessionId}:${l}`,
      (name, school) => ({
        learner_name: name,
        class_name: s.name,
        change,
        time: vnTime(s.at),
        school,
      }),
    );
  return n;
}

/**
 * Daily reminders, run by the worker for one organization: courses given with a due date (3 days
 * before, and once when overdue, up to a week late) and tuition (unpaid, due within 3 days).
 */
export async function scanDue(tx: TenantTx, now: Date): Promise<number> {
  const today = vnDay(now.getTime());
  let n = 0;
  const assigned = await tx
    .selectFrom("course_assignment")
    .select([
      "id",
      "learner_id",
      "course_ref",
      sql<string>`to_char(due_on, 'YYYY-MM-DD')`.as("due"),
    ])
    .where("revoked_at", "is", null)
    .where("due_on", "is not", null)
    .where(sql<boolean>`due_on between ${addDays(today, -7)}::date and ${addDays(today, 3)}::date`)
    .execute();
  const courses = new Map<string, Awaited<ReturnType<typeof learnerCourses>>>();
  for (const a of assigned) {
    if (!courses.has(a.learner_id))
      courses.set(a.learner_id, await learnerCourses(tx, a.learner_id));
    const c = courses.get(a.learner_id)!.find((x) => x.ref === a.course_ref);
    if (!c || c.pct >= 100) continue;
    const over = a.due < today;
    n += await notifyLearner(
      tx,
      now,
      a.learner_id,
      "course_due",
      `due:${a.id}:${over ? "over" : "soon"}`,
      (name, school) => ({
        learner_name: name,
        course_name: c.title,
        status: over ? "đã quá hạn" : "sắp đến hạn",
        due_date: vnDate(a.due),
        school,
      }),
    );
  }
  const invoices = await sql<{
    id: string;
    no: string;
    learner_id: string | null;
    payer: string | null;
    due: string;
    owed: string;
  }>`
    select i.id, i.no, i.learner_id, i.payer_principal_id as payer, to_char(i.due_date, 'YYYY-MM-DD') as due,
           (i.subtotal_vnd - i.credit_applied_vnd - coalesce((select sum(p.amount_vnd) from payment p where p.invoice_id = i.id), 0))::text as owed
      from invoice i
     where i.voided_at is null and i.learner_id is not null
       and i.due_date between ${today}::date and ${addDays(today, 3)}::date`.execute(tx);
  for (const i of invoices.rows) {
    if (Number(i.owed) <= 0) continue;
    n += await notifyLearner(
      tx,
      now,
      i.learner_id!,
      "tuition_due",
      `tuition:${i.id}`,
      (name, school) => ({
        learner_name: name,
        invoice_no: i.no,
        amount: vnd(Number(i.owed)),
        due_date: vnDate(i.due),
        school,
      }),
      { alsoPids: i.payer ? [i.payer] : [] },
    );
  }
  return n;
}
