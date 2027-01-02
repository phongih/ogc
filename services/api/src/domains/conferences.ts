/*
 * PTC-1 (owner 02/01/2027): parent–teacher conferences of a K-12 school (design:
 * claude/OGC_PTC_thiet_ke.md; EduOS ConferenceOS read for reference).
 *  - Managers (school:manage, the academic manager; a coordinator for their programmes) open a
 *    conference: kind, invited programmes, time windows, slot length and buffer, booking window,
 *    a cap per learner; choose the taking-part teachers (room, online link) and generate slots —
 *    a teacher's lessons (and their slots of other conferences) are skipped.
 *  - A verified guardian (a guardian_link exists only once another staff member verified it,
 *    D-14) books one of their child's teachers this year (homeroom or subject teacher) who takes
 *    part; the front desk (other staff) and the teacher book for a family. No two bookings of a
 *    family overlap; one booking per learner and teacher.
 *  - The teacher (or the front desk) checks the family in; the teacher completes or marks a
 *    no-show, writes notes, the parent's view and actions, and sends the ones marked shared to the
 *    family. The front desk sees names and times, never the notes or the family's question.
 *  - Learners see none of it. Audits keep ids only.
 */
import { randomUUID } from "node:crypto";
import { sql, type RawBuilder, type Updateable } from "kysely";
import { z } from "zod";
import type {
  ConferenceAnalytics,
  ConferenceBooking,
  ConferenceBookingState,
  ConferenceDetail,
  ConferenceEligible,
  ConferenceEntry,
  ConferenceSlot,
  ConferenceSummary,
  ConferencesOverview,
  ConferenceWindow,
  FamilyConference,
  FamilyConferences,
} from "@ogc/contracts";
import type { K12ConferenceBookingTable, TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope, type AcademicScope } from "./academicScope.js";
import { whoAmI, type Me } from "./contactBook.js";

const MIN = 60_000;
/** a teacher's slots in one conference, at most */
export const MAX_SLOTS = 400;
const LESSON_MIN = 45;

const iso = (d: Date | string) => new Date(d).toISOString();
const dateOnly = (d: Date | string) =>
  typeof d === "string"
    ? d.slice(0, 10)
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** the slot grid of a conference's windows: [start, end) in ms, a buffer between slots */
export function slotGrid(
  windows: ConferenceWindow[],
  slotMin: number,
  bufferMin: number,
): [number, number][] {
  const out: [number, number][] = [];
  for (const w of [...windows].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    const end = Date.parse(w.end);
    for (let t = Date.parse(w.start); t + slotMin * MIN <= end; t += (slotMin + bufferMin) * MIN)
      out.push([t, t + slotMin * MIN]);
  }
  return out;
}
const overlaps = (a: [number, number], b: [number, number]) => a[0] < b[1] && b[0] < a[1];

type ConfRow = {
  id: string;
  name: string;
  kind: "parent_teacher" | "three_way";
  programme_ids: string[];
  windows: unknown;
  slot_min: number;
  buffer_min: number;
  opens_at: Date | null;
  closes_at: Date | null;
  max_per_learner: number | null;
  respect_timetable: boolean;
  note: string | null;
  notify_email: boolean;
  invited_at: Date | null;
  state: "draft" | "open" | "closed" | "completed" | "cancelled";
};
const windowsOf = (c: { windows: unknown }) =>
  (typeof c.windows === "string" ? JSON.parse(c.windows) : c.windows) as ConferenceWindow[];

async function confById(tx: TenantTx, id: string): Promise<ConfRow | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  return (
    ((await tx.selectFrom("k12_conference").selectAll().where("id", "=", id).executeTakeFirst()) as
      ConfRow | undefined) ?? null
  );
}

/** may the caller manage conferences of these programmes ([] = every programme)? */
const manages = (sc: AcademicScope, programmeIds: string[]) =>
  sc.all || (programmeIds.length > 0 && programmeIds.every((p) => sc.programmes.has(p)));

type Access = { me: Me; manage: boolean; desk: boolean; teacherId: string | null };
async function accessTo(tx: TenantTx, c: Caller, conf: ConfRow): Promise<Access | null> {
  const me = await whoAmI(tx, c);
  if (!me || me.role === "guardian") return null;
  const sc = await academicScope(tx, c);
  const manage = manages(sc, conf.programme_ids);
  const desk = !manage && c.ctx.role === "staff";
  let teacherId: string | null = null;
  if (me.teacherId) {
    const p = await tx
      .selectFrom("k12_conference_teacher")
      .select("teacher_id")
      .where("conference_id", "=", conf.id)
      .where("teacher_id", "=", me.teacherId)
      .executeTakeFirst();
    if (p) teacherId = me.teacherId;
  }
  if (!manage && !desk && !teacherId) return null;
  return { me, manage, desk, teacherId };
}

/** the invited learners' teachers this year: subject (main or co-) teachers and homeroom teachers */
async function learnerTeachers(
  tx: TenantTx,
  programmeIds: string[],
  learnerIds: string[] | null,
): Promise<{ learner_id: string; teacher_id: string; what: string }[]> {
  const only = learnerIds ?? [];
  return (
    await sql<{ learner_id: string; teacher_id: string; what: string }>`
      with ls as (
        select e.learner_id from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
         where (cardinality(${programmeIds}::uuid[]) = 0 or y.programme_id = any(${programmeIds}::uuid[]))
           and (${learnerIds === null} or e.learner_id = any(${only}::text[]))
      )
      select r.learner_id, c.teacher_id, s.name as what
        from roster r join ls on ls.learner_id = r.learner_id
        join k12_class k on k.class_id = r.class_id
        join k12_year y on y.id = k.year_id and y.is_current
        join k12_subject s on s.id = k.subject_id
        join class c on c.id = r.class_id
       where c.teacher_id is not null
      union
      select r.learner_id, x.teacher_id, s.name as what
        from roster r join ls on ls.learner_id = r.learner_id
        join k12_class k on k.class_id = r.class_id
        join k12_year y on y.id = k.year_id and y.is_current
        join k12_subject s on s.id = k.subject_id
        join k12_class_teacher x on x.class_id = r.class_id and x.role = 'co_teacher'
      union
      select m.learner_id, h.teacher_id, 'Homeroom ' || h.name as what
        from k12_homeroom_member m join ls on ls.learner_id = m.learner_id
        join k12_homeroom h on h.id = m.homeroom_id
        join k12_year y on y.id = m.year_id and y.is_current
       where h.teacher_id is not null`.execute(tx)
  ).rows;
}

async function invitedLearners(tx: TenantTx, programmeIds: string[]) {
  return (
    await sql<{ id: string; name: string; homeroom: string | null }>`
      select distinct on (l.id) l.id, l.display_name as name, h.name as homeroom
        from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
        join learner l on l.id = e.learner_id
        left join k12_homeroom_member m on m.learner_id = e.learner_id and m.year_id = e.year_id
        left join k12_homeroom h on h.id = m.homeroom_id
       where cardinality(${programmeIds}::uuid[]) = 0 or y.programme_id = any(${programmeIds}::uuid[])
       order by l.id`.execute(tx)
  ).rows;
}

async function homeroomsOf(tx: TenantTx, learnerIds: string[]) {
  if (!learnerIds.length) return new Map<string, string>();
  const rows = (
    await sql<{ learner_id: string; name: string }>`
      select m.learner_id, h.name from k12_homeroom_member m
        join k12_homeroom h on h.id = m.homeroom_id
        join k12_year y on y.id = m.year_id and y.is_current
       where m.learner_id = any(${learnerIds}::text[])`.execute(tx)
  ).rows;
  return new Map(rows.map((r) => [r.learner_id, r.name]));
}

type BookingRow = {
  id: string;
  conference_id: string;
  conf_name: string;
  kind: "parent_teacher" | "three_way";
  conf_state: ConfRow["state"];
  closes_at: Date | null;
  slot_id: string;
  teacher_id: string;
  teacher_name: string;
  learner_id: string;
  learner_name: string;
  starts_at: Date;
  ends_at: Date;
  state: ConferenceBookingState;
  mode: "in_person" | "online";
  question: string | null;
  booked_by_name: string;
  booked_by_role: "guardian" | "staff" | "teacher";
  channel: "web" | "miniapp" | "staff";
  room: string | null;
  meeting_url: string | null;
  checked_in_at: Date | null;
  shared_at: Date | null;
};
async function bookingRows(tx: TenantTx, where: RawBuilder<unknown>) {
  return (
    await sql<BookingRow>`
      select b.id, b.conference_id, k.name as conf_name, k.kind, k.state as conf_state, k.closes_at,
             b.slot_id, b.teacher_id, t.name as teacher_name, b.learner_id,
             l.display_name as learner_name, s.starts_at, s.ends_at, b.state, b.mode, b.question,
             b.booked_by_name, b.booked_by_role, b.channel, ct.room, ct.meeting_url,
             b.checked_in_at, b.shared_at
        from k12_conference_booking b
        join k12_conference k on k.id = b.conference_id
        join k12_conference_slot s on s.id = b.slot_id
        join teacher t on t.id = b.teacher_id
        join learner l on l.id = b.learner_id
        left join k12_conference_teacher ct on ct.conference_id = b.conference_id and ct.teacher_id = b.teacher_id
       where ${where}
       order by s.starts_at, t.name`.execute(tx)
  ).rows;
}

async function entriesOf(tx: TenantTx, bookingIds: string[], pid: string, familyOnly: boolean) {
  const out = new Map<string, ConferenceEntry[]>();
  if (!bookingIds.length) return out;
  let q = tx
    .selectFrom("k12_conference_entry")
    .selectAll()
    .where("booking_id", "in", bookingIds)
    .where("hidden_at", "is", null);
  if (familyOnly) q = q.where("shared", "=", true);
  for (const e of await q.orderBy("created_at").execute()) {
    const list = out.get(e.booking_id) ?? [];
    list.push({
      id: e.id,
      kind: e.kind,
      body: e.body,
      shared: e.shared,
      owner: e.owner,
      dueOn: e.due_on ? dateOnly(e.due_on) : null,
      doneAt: e.done_at ? iso(e.done_at) : null,
      authorName: e.author_name,
      at: iso(e.created_at),
      mine: e.author_pid === pid,
    });
    out.set(e.booking_id, list);
  }
  return out;
}

/** who sees what of a booking */
type Lens = "manage" | "teacher" | "desk" | "family";
function bookingView(
  r: BookingRow,
  lens: Lens,
  homeroom: string | null,
  entries: ConferenceEntry[] | null,
  canCancel: boolean,
): ConferenceBooking {
  const full = lens !== "desk";
  return {
    id: r.id,
    conferenceId: r.conference_id,
    conferenceName: r.conf_name,
    kind: r.kind,
    slotId: r.slot_id,
    teacherId: r.teacher_id,
    teacherName: r.teacher_name,
    learnerId: r.learner_id,
    learnerName: r.learner_name,
    homeroom,
    start: iso(r.starts_at),
    end: iso(r.ends_at),
    state: r.state,
    mode: r.mode,
    question: full ? r.question : null,
    bookedBy: r.booked_by_name,
    bookedByRole: r.booked_by_role,
    channel: r.channel,
    room: r.room,
    meetingUrl: full && r.mode === "online" ? r.meeting_url : null,
    checkedInAt: r.checked_in_at ? iso(r.checked_in_at) : null,
    sharedAt: r.shared_at ? iso(r.shared_at) : null,
    entries: full ? (entries ?? []) : null,
    canCancel,
  };
}

const ACTIVE = sql`b.state <> 'cancelled'`;

const DAY = 86_400_000;
/**
 * PTC-2: queue an e-mail for each verified guardian of a booking's learner (ids only; the worker
 * looks the addresses up in IIOS when sending). Nothing when the conference sends no e-mail.
 */
export async function queueBookingMail(
  tx: TenantTx,
  orgId: string,
  conf: { id: string; notify_email: boolean },
  booking: { id: string; learner_id: string; starts_at?: Date },
  kind: "confirm" | "cancel" | "reminder" | "notes",
  now: number,
): Promise<number> {
  if (!conf.notify_email) return 0;
  let at = now;
  if (kind === "reminder") {
    // the day before; none when the meeting is less than a day and a bit away
    if (!booking.starts_at || booking.starts_at.getTime() - DAY < now + 2 * 3_600_000) return 0;
    at = booking.starts_at.getTime() - DAY;
  }
  const gs = await tx
    .selectFrom("guardian_link")
    .select("guardian_principal_id")
    .where("learner_id", "=", booking.learner_id)
    .execute();
  if (!gs.length) return 0;
  const r = await tx
    .insertInto("k12_conference_mail")
    .values(
      gs.map((g) => ({
        org_id: orgId,
        id: randomUUID(),
        conference_id: conf.id,
        booking_id: booking.id,
        kind,
        guardian_pid: g.guardian_principal_id,
        learner_ids: [booking.learner_id],
        state: "queued" as const,
        reason: null,
        attempts: 0,
        next_at: new Date(at),
        created_at: new Date(now),
        sent_at: null,
      })),
    )
    .onConflict((oc) => oc.doNothing())
    .executeTakeFirst();
  return Number(r.numInsertedOrUpdatedRows ?? 0);
}

async function summaries(tx: TenantTx, ids: string[], myTeacherId: string | null) {
  if (!ids.length) return [];
  const confs = (await tx
    .selectFrom("k12_conference")
    .selectAll()
    .where("id", "in", ids)
    .orderBy("created_at", "desc")
    .execute()) as unknown as (ConfRow & { created_at: Date })[];
  const counts = (
    await sql<{ id: string; teachers: number; slots: number; booked: number; mine: boolean }>`
      select k.id,
             (select count(*)::int from k12_conference_teacher ct where ct.conference_id = k.id) as teachers,
             (select count(*)::int from k12_conference_slot s where s.conference_id = k.id
                and (s.state = 'open' or exists (select 1 from k12_conference_booking b
                      where b.slot_id = s.id and ${ACTIVE}))) as slots,
             (select count(*)::int from k12_conference_booking b where b.conference_id = k.id and ${ACTIVE}) as booked,
             exists (select 1 from k12_conference_teacher ct where ct.conference_id = k.id
                      and ct.teacher_id = ${myTeacherId}) as mine
        from k12_conference k where k.id = any(${ids}::uuid[])`.execute(tx)
  ).rows;
  const by = new Map(counts.map((r) => [r.id, r]));
  return confs.map((c): ConferenceSummary => ({
    id: c.id,
    name: c.name,
    kind: c.kind,
    state: c.state,
    windows: windowsOf(c),
    slotMin: c.slot_min,
    bufferMin: c.buffer_min,
    opensAt: c.opens_at ? iso(c.opens_at) : null,
    closesAt: c.closes_at ? iso(c.closes_at) : null,
    programmeIds: c.programme_ids,
    teachers: by.get(c.id)?.teachers ?? 0,
    slots: by.get(c.id)?.slots ?? 0,
    booked: by.get(c.id)?.booked ?? 0,
    mine: by.get(c.id)?.mine ?? false,
  }));
}

/** the caller's family: the learners of the guardians of these learners (siblings included) */
async function familyOf(tx: TenantTx, learnerId: string, guardianPid: string | null) {
  const rows = guardianPid
    ? await tx
        .selectFrom("guardian_link")
        .select("learner_id")
        .where("guardian_principal_id", "=", guardianPid)
        .execute()
    : (
        await sql<{ learner_id: string }>`
          select distinct g2.learner_id from guardian_link g1
            join guardian_link g2 on g2.guardian_principal_id = g1.guardian_principal_id
           where g1.learner_id = ${learnerId}`.execute(tx)
      ).rows;
  return [...new Set([learnerId, ...rows.map((r) => r.learner_id)])];
}

const WindowZ = z
  .object({ start: z.string().datetime(), end: z.string().datetime() })
  .strict()
  .refine((w) => Date.parse(w.end) > Date.parse(w.start), "end")
  .refine((w) => Date.parse(w.end) - Date.parse(w.start) <= 16 * 60 * MIN, "long");
const SettingsBody = z
  .object({
    name: z.string().trim().min(2).max(120),
    kind: z.enum(["parent_teacher", "three_way"]),
    programmeIds: z.array(z.string().uuid()).max(20),
    windows: z.array(WindowZ).min(1).max(10),
    slotMin: z.number().int().min(5).max(60),
    bufferMin: z.number().int().min(0).max(30),
    opensAt: z.string().datetime().nullable(),
    closesAt: z.string().datetime().nullable(),
    maxPerLearner: z.number().int().min(1).max(20).nullable(),
    respectTimetable: z.boolean(),
    notifyEmail: z.boolean().default(true),
    note: z.string().trim().max(1000).nullable(),
  })
  .strict();
type Settings = z.infer<typeof SettingsBody>;
function settingsProblem(b: Settings): string | null {
  if (b.opensAt && b.closesAt && Date.parse(b.closesAt) <= Date.parse(b.opensAt))
    return "closes_before_opens";
  const ws = [...b.windows].sort((x, y) => Date.parse(x.start) - Date.parse(y.start));
  for (let i = 1; i < ws.length; i++)
    if (Date.parse(ws[i]!.start) < Date.parse(ws[i - 1]!.end)) return "windows_overlap";
  if (slotGrid(b.windows, b.slotMin, b.bufferMin).length === 0) return "no_slots";
  if (slotGrid(b.windows, b.slotMin, b.bufferMin).length > MAX_SLOTS) return "too_many_slots";
  return null;
}

export function registerConferences(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const gate = async (c: Caller) =>
    ["teacher", "staff", "guardian"].includes(c.ctx.role) && (await isK12(c));
  const notFound = { ok: false, reason: "not_found" };

  // ── overview (school side) ───────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/conferences", async (caller, _req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const out = await caller.tenant(async (tx): Promise<ConferencesOverview | null> => {
      const me = await whoAmI(tx, caller);
      if (!me) return null;
      const sc = await academicScope(tx, caller);
      const all = (await tx
        .selectFrom("k12_conference")
        .select(["id", "programme_ids"])
        .execute()) as { id: string; programme_ids: string[] }[];
      const mine = me.teacherId
        ? new Set(
            (
              await tx
                .selectFrom("k12_conference_teacher")
                .select("conference_id")
                .where("teacher_id", "=", me.teacherId)
                .execute()
            ).map((r) => r.conference_id),
          )
        : new Set<string>();
      const ids = all
        .filter(
          (c) => caller.ctx.role === "staff" || manages(sc, c.programme_ids) || mine.has(c.id),
        )
        .map((c) => c.id);
      const conferences = await summaries(tx, ids, me.teacherId);
      const progs = await tx
        .selectFrom("k12_programme")
        .select(["id", "name"])
        .orderBy("sort")
        .orderBy("name")
        .execute();
      const live = conferences.filter((c) => c.state !== "cancelled" && c.state !== "draft");
      const slots = live.reduce((n, c) => n + c.slots, 0);
      const booked = live.reduce((n, c) => n + c.booked, 0);
      return {
        canCreate: sc.all || sc.programmes.size > 0,
        programmes: progs.filter((p) => sc.all || sc.programmes.has(p.id)),
        conferences,
        stats: {
          openNow: conferences.filter((c) => c.state === "open").length,
          slots,
          booked,
          filledPct: slots ? Math.round((booked / slots) * 100) : 0,
        },
      };
    });
    if (!out) return reply.code(404).send(notFound);
    return out;
  });

  // ── the family's view ────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/conferences/family", async (caller, _req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role !== "guardian")
      return reply.code(404).send(notFound);
    return caller.tenant(async (tx): Promise<FamilyConferences> => {
      const pid = caller.ctx.principalId;
      const kids = await sql<{ id: string; name: string }>`
        select l.id, l.display_name as name from guardian_link g join learner l on l.id = g.learner_id
         where g.guardian_principal_id = ${pid} order by l.display_name`.execute(tx);
      const kidIds = kids.rows.map((k) => k.id);
      const now = caller.now();
      const confs = (await tx
        .selectFrom("k12_conference")
        .selectAll()
        .where("state", "in", ["open", "closed", "completed"])
        .orderBy("created_at", "desc")
        .execute()) as unknown as ConfRow[];
      const bookings = kidIds.length
        ? await bookingRows(tx, sql`b.learner_id = any(${kidIds}::text[]) and ${ACTIVE}`)
        : [];
      const out: FamilyConference[] = [];
      for (const c of confs) {
        const lt = await learnerTeachers(tx, c.programme_ids, kidIds);
        if (!lt.length) continue;
        const parts = await tx
          .selectFrom("k12_conference_teacher as ct")
          .innerJoin("teacher as t", "t.id", "ct.teacher_id")
          .select(["ct.teacher_id", "t.name", "ct.room", "ct.meeting_url"])
          .where("ct.conference_id", "=", c.id)
          .execute();
        const part = new Map(parts.map((p) => [p.teacher_id, p]));
        const free =
          c.state === "open"
            ? (
                await sql<{ id: string; teacher_id: string; starts_at: Date; ends_at: Date }>`
                  select s.id, s.teacher_id, s.starts_at, s.ends_at from k12_conference_slot s
                   where s.conference_id = ${c.id} and s.state = 'open' and s.starts_at > ${new Date(now)}
                     and not exists (select 1 from k12_conference_booking b where b.slot_id = s.id and ${ACTIVE})
                   order by s.starts_at`.execute(tx)
              ).rows
            : [];
        const children = kids.rows
          .map((k) => {
            const mine = new Map<string, string[]>();
            for (const r of lt)
              if (r.learner_id === k.id && part.has(r.teacher_id)) {
                const w = mine.get(r.teacher_id) ?? [];
                if (!w.includes(r.what)) w.push(r.what);
                mine.set(r.teacher_id, w);
              }
            return {
              learnerId: k.id,
              name: k.name,
              teachers: [...mine.entries()]
                .map(([tid, what]) => {
                  const p = part.get(tid)!;
                  return {
                    teacherId: tid,
                    name: p.name,
                    what: what.join(", "),
                    room: p.room,
                    online: !!p.meeting_url,
                    bookingId:
                      bookings.find(
                        (b) =>
                          b.conference_id === c.id && b.learner_id === k.id && b.teacher_id === tid,
                      )?.id ?? null,
                    free: free
                      .filter((s) => s.teacher_id === tid)
                      .map((s) => ({ slotId: s.id, start: iso(s.starts_at), end: iso(s.ends_at) })),
                  };
                })
                .sort((a, b) => a.name.localeCompare(b.name)),
            };
          })
          .filter((k) => k.teachers.length > 0);
        if (!children.length) continue;
        out.push({
          id: c.id,
          name: c.name,
          kind: c.kind,
          state: c.state,
          windows: windowsOf(c),
          note: c.note,
          opensAt: c.opens_at ? iso(c.opens_at) : null,
          closesAt: c.closes_at ? iso(c.closes_at) : null,
          maxPerLearner: c.max_per_learner,
          bookable:
            c.state === "open" &&
            (!c.opens_at || c.opens_at.getTime() <= now) &&
            (!c.closes_at || c.closes_at.getTime() > now),
          children,
        });
      }
      const homes = await homeroomsOf(tx, kidIds);
      const shownIds = bookings.filter((b) => b.shared_at).map((b) => b.id);
      const entries = await entriesOf(tx, shownIds, pid, true);
      return {
        conferences: out,
        bookings: bookings.map((b) =>
          bookingView(
            b,
            "family",
            homes.get(b.learner_id) ?? null,
            b.shared_at ? (entries.get(b.id) ?? []) : [],
            b.state === "booked" && familyMayCancel(b, now),
          ),
        ),
      };
    });
  });
  const familyMayCancel = (
    b: { conf_state: ConfRow["state"]; closes_at: Date | null; starts_at: Date },
    now: number,
  ) =>
    b.conf_state === "open" &&
    (!b.closes_at || b.closes_at.getTime() > now) &&
    b.starts_at.getTime() > now;

  // ── one conference (school side) ─────────────────────────────────────────────────────────
  app.secured("GET", "/v1/conferences/:id", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const out = await caller.tenant(async (tx): Promise<ConferenceDetail | null> => {
      const c = await confById(tx, id);
      const a = c && (await accessTo(tx, caller, c));
      if (!c || !a) return null;
      const [summary] = await summaries(tx, [c.id], a.me.teacherId);
      const teachers = (
        await sql<{
          teacher_id: string;
          name: string;
          room: string | null;
          meeting_url: string | null;
          slots: number;
          booked: number;
          blocked: number;
        }>`
          select ct.teacher_id, t.name, ct.room, ct.meeting_url,
                 (select count(*)::int from k12_conference_slot s where s.conference_id = ct.conference_id
                    and s.teacher_id = ct.teacher_id) as slots,
                 (select count(*)::int from k12_conference_booking b where b.conference_id = ct.conference_id
                    and b.teacher_id = ct.teacher_id and ${ACTIVE}) as booked,
                 (select count(*)::int from k12_conference_slot s where s.conference_id = ct.conference_id
                    and s.teacher_id = ct.teacher_id and s.state = 'blocked') as blocked
            from k12_conference_teacher ct join teacher t on t.id = ct.teacher_id
           where ct.conference_id = ${c.id} order by t.name`.execute(tx)
      ).rows;
      const onlyMine = !a.manage && !a.desk;
      const slotRows = await tx
        .selectFrom("k12_conference_slot")
        .selectAll()
        .where("conference_id", "=", c.id)
        .$if(onlyMine, (q) => q.where("teacher_id", "=", a.teacherId!))
        .orderBy("starts_at")
        .execute();
      const bRows = await bookingRows(
        tx,
        onlyMine
          ? sql`b.conference_id = ${c.id} and b.teacher_id = ${a.teacherId} and ${ACTIVE}`
          : sql`b.conference_id = ${c.id} and ${ACTIVE}`,
      );
      const homes = await homeroomsOf(
        tx,
        bRows.map((b) => b.learner_id),
      );
      const readable = bRows.filter((b) => a.manage || b.teacher_id === a.teacherId);
      const entries = await entriesOf(
        tx,
        readable.map((b) => b.id),
        a.me.pid,
        false,
      );
      const bySlot = new Map(
        bRows.map((b) => {
          const lens: Lens = a.manage
            ? "manage"
            : b.teacher_id === a.teacherId
              ? "teacher"
              : "desk";
          return [
            b.slot_id,
            bookingView(
              b,
              lens,
              homes.get(b.learner_id) ?? null,
              lens === "desk" ? null : (entries.get(b.id) ?? []),
              b.state === "booked",
            ),
          ];
        }),
      );
      const slots: ConferenceSlot[] = slotRows.map((s) => ({
        id: s.id,
        teacherId: s.teacher_id,
        start: iso(s.starts_at),
        end: iso(s.ends_at),
        state: s.state,
        blockedReason: s.blocked_reason,
        source: s.source,
        booking: bySlot.get(s.id) ?? null,
      }));
      let candidates: ConferenceDetail["candidates"] = [];
      let analytics: ConferenceAnalytics | null = null;
      const progs = await tx
        .selectFrom("k12_programme")
        .select(["id", "name"])
        .orderBy("sort")
        .orderBy("name")
        .execute();
      let mail: ConferenceDetail["mail"] = null;
      if (a.manage) {
        const m = { queued: 0, sent: 0, failed: 0, skipped: 0, noAddress: 0, invitesQueued: 0 };
        for (const r of await tx
          .selectFrom("k12_conference_mail")
          .select(["state", "reason", "kind"])
          .where("conference_id", "=", c.id)
          .execute()) {
          m[r.state]++;
          if (r.reason === "no_address") m.noAddress++;
          if (r.kind === "invite" && r.state === "queued") m.invitesQueued++;
        }
        mail = m;
        const lt = await learnerTeachers(tx, c.programme_ids, null);
        const names = new Map(
          (await tx.selectFrom("teacher").select(["id", "name"]).execute()).map((t) => [
            t.id,
            t.name,
          ]),
        );
        const whats = new Map<string, Set<string>>();
        for (const r of lt) {
          const w = whats.get(r.teacher_id) ?? new Set<string>();
          w.add(r.what.startsWith("Homeroom ") ? "Homeroom" : r.what);
          whats.set(r.teacher_id, w);
        }
        const taking = new Set(teachers.map((t) => t.teacher_id));
        candidates = [...names.entries()]
          .filter(([tid]) => !taking.has(tid))
          .map(([tid, name]) => ({ id: tid, name, what: [...(whats.get(tid) ?? [])].join(", ") }))
          .sort((x, y) => Number(!x.what) - Number(!y.what) || x.name.localeCompare(y.name));
        const invited = await invitedLearners(tx, c.programme_ids);
        const withB = new Set(bRows.map((b) => b.learner_id));
        const byState = { booked: 0, checked_in: 0, completed: 0, no_show: 0, cancelled: 0 };
        const all = await tx
          .selectFrom("k12_conference_booking")
          .select(["state", "channel"])
          .where("conference_id", "=", c.id)
          .execute();
        const byChannel = { web: 0, miniapp: 0, staff: 0 };
        for (const b of all) {
          byState[b.state]++;
          if (b.state !== "cancelled") byChannel[b.channel]++;
        }
        const hr = new Map<string | null, { learners: number; withBooking: number }>();
        for (const l of invited) {
          const k = l.homeroom;
          const x = hr.get(k) ?? { learners: 0, withBooking: 0 };
          x.learners++;
          if (withB.has(l.id)) x.withBooking++;
          hr.set(k, x);
        }
        analytics = {
          learners: invited.length,
          withBooking: invited.filter((l) => withB.has(l.id)).length,
          byState,
          byChannel,
          byHomeroom: [...hr.entries()]
            .map(([homeroom, x]) => ({ homeroom, ...x }))
            .sort(
              (x, y) =>
                Number(x.homeroom === null) - Number(y.homeroom === null) ||
                (x.homeroom ?? "").localeCompare(y.homeroom ?? "", undefined, { numeric: true }),
            ),
          notBooked: invited
            .filter((l) => !withB.has(l.id))
            .map((l) => ({ learnerId: l.id, name: l.name, homeroom: l.homeroom }))
            .sort(
              (x, y) =>
                (x.homeroom ?? "").localeCompare(y.homeroom ?? "", undefined, { numeric: true }) ||
                x.name.localeCompare(y.name),
            ),
        };
      }
      return {
        conference: {
          ...summary!,
          note: c.note,
          maxPerLearner: c.max_per_learner,
          respectTimetable: c.respect_timetable,
          notifyEmail: c.notify_email,
          invitedAt: c.invited_at ? iso(c.invited_at) : null,
          locked: summary!.booked > 0,
        },
        access: { manage: a.manage, desk: a.desk, teacherId: a.teacherId },
        teachers: teachers.map((t) => ({
          teacherId: t.teacher_id,
          name: t.name,
          room: t.room,
          meetingUrl: t.meeting_url,
          slots: t.slots,
          booked: t.booked,
          blocked: t.blocked,
        })),
        slots,
        candidates,
        programmes: progs,
        analytics,
        mail,
      };
    });
    if (!out) return reply.code(404).send(notFound);
    return out;
  });

  // ── learners the school may book for a teacher ───────────────────────────────────────────
  app.secured("GET", "/v1/conferences/:id/eligible", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const q = (req.query ?? {}) as { teacher?: string; q?: string };
    const out = await caller.tenant(async (tx): Promise<ConferenceEligible[] | null> => {
      const c = await confById(tx, id);
      const a = c && (await accessTo(tx, caller, c));
      if (!c || !a || !q.teacher) return null;
      if (!a.manage && !a.desk && q.teacher !== a.teacherId) return null;
      const lt = (await learnerTeachers(tx, c.programme_ids, null)).filter(
        (r) => r.teacher_id === q.teacher,
      );
      const ids = [...new Set(lt.map((r) => r.learner_id))];
      if (!ids.length) return [];
      const names = await tx
        .selectFrom("learner")
        .select(["id", "display_name"])
        .where("id", "in", ids)
        .execute();
      const homes = await homeroomsOf(tx, ids);
      const booked = new Set(
        (
          await tx
            .selectFrom("k12_conference_booking")
            .select("learner_id")
            .where("conference_id", "=", c.id)
            .where("teacher_id", "=", q.teacher)
            .where("state", "<>", "cancelled")
            .execute()
        ).map((r) => r.learner_id),
      );
      const needle = (q.q ?? "").trim().toLowerCase();
      return names
        .filter(
          (n) =>
            !needle ||
            n.display_name.toLowerCase().includes(needle) ||
            (homes.get(n.id) ?? "").toLowerCase().includes(needle),
        )
        .map((n) => ({
          learnerId: n.id,
          name: n.display_name,
          homeroom: homes.get(n.id) ?? null,
          booked: booked.has(n.id),
        }))
        .sort(
          (x, y) =>
            (x.homeroom ?? "").localeCompare(y.homeroom ?? "", undefined, { numeric: true }) ||
            x.name.localeCompare(y.name),
        )
        .slice(0, 200);
    });
    if (!out) return reply.code(404).send(notFound);
    return out;
  });

  // a write's plumbing: audit with ids only
  type Work = (
    tx: TenantTx,
    no: (reason: string, status?: number) => { status: number; body: unknown; audit: object },
    ok: (body?: object, after?: object) => { status: number; body: unknown; audit: object },
  ) => Promise<{ status: number; body: unknown; audit: object }>;
  const write = (
    caller: Caller,
    route: string,
    body: unknown,
    resource: Record<string, unknown>,
    work: Work,
  ) =>
    caller.write<unknown>(route, body, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view" as const,
        resource: { step: "conference", ...resource },
        outcome,
        ...extra,
      });
      const r = await work(
        tx,
        (reason, status = 422) => ({
          status,
          body: { ok: false, reason },
          audit: audit("denied", { reason }),
        }),
        (b = {}, after) => ({
          status: 200,
          body: { ok: true, ...b },
          audit: audit("allowed", after ? { after } : {}),
        }),
      );
      return r as { status: number; body: unknown; audit: ReturnType<typeof audit> };
    });
  const bad = (reply: { code: (n: number) => { send: (b: unknown) => unknown } }) =>
    reply.code(400).send({ ok: false, reason: "invalid" });

  // ── create, change ───────────────────────────────────────────────────────────────────────
  app.secured("POST", "/v1/conferences", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const B = SettingsBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(caller, "POST /v1/conferences", b, { do: "create" }, async (tx, no, ok) => {
      const sc = await academicScope(tx, caller);
      if (!manages(sc, b.programmeIds)) return no("not_allowed", 403);
      const p = settingsProblem(b);
      if (p) return no(p);
      const id = randomUUID();
      const now = new Date(caller.now());
      await tx
        .insertInto("k12_conference")
        .values({
          org_id: caller.ctx.orgId,
          id,
          name: b.name,
          kind: b.kind,
          programme_ids: b.programmeIds,
          windows: JSON.stringify(b.windows),
          slot_min: b.slotMin,
          buffer_min: b.bufferMin,
          opens_at: b.opensAt ? new Date(b.opensAt) : null,
          closes_at: b.closesAt ? new Date(b.closesAt) : null,
          max_per_learner: b.maxPerLearner,
          respect_timetable: b.respectTimetable,
          note: b.note || null,
          notify_email: b.notifyEmail,
          invited_at: null,
          state: "draft",
          created_by: caller.ctx.principalId,
          created_at: now,
          updated_at: now,
        })
        .execute();
      return ok({ id }, { id });
    });
  });

  app.secured("POST", "/v1/conferences/:id", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = SettingsBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/conferences/${id}`,
      b,
      { conference: id, do: "settings" },
      async (tx, no, ok) => {
        const c = await confById(tx, id);
        const a = c && (await accessTo(tx, caller, c));
        if (!c || !a) return no("not_found", 404);
        const sc = await academicScope(tx, caller);
        if (!a.manage || !manages(sc, b.programmeIds)) return no("not_allowed", 403);
        if (c.state === "completed" || c.state === "cancelled") return no("closed");
        const p = settingsProblem(b);
        if (p) return no(p);
        const used = await tx
          .selectFrom("k12_conference_booking")
          .select("id")
          .where("conference_id", "=", id)
          .where("state", "<>", "cancelled")
          .executeTakeFirst();
        const same = (x: string[], y: string[]) =>
          x.length === y.length && [...x].sort().join() === [...y].sort().join();
        if (
          used &&
          (b.kind !== c.kind ||
            b.slotMin !== c.slot_min ||
            b.bufferMin !== c.buffer_min ||
            !same(b.programmeIds, c.programme_ids))
        )
          return no("locked");
        await tx
          .updateTable("k12_conference")
          .set({
            name: b.name,
            kind: b.kind,
            programme_ids: b.programmeIds,
            windows: JSON.stringify(b.windows),
            slot_min: b.slotMin,
            buffer_min: b.bufferMin,
            opens_at: b.opensAt ? new Date(b.opensAt) : null,
            closes_at: b.closesAt ? new Date(b.closesAt) : null,
            max_per_learner: b.maxPerLearner,
            respect_timetable: b.respectTimetable,
            note: b.note || null,
            notify_email: b.notifyEmail,
            updated_at: new Date(caller.now()),
          })
          .where("id", "=", id)
          .execute();
        return ok();
      },
    );
  });

  const StateBody = z
    .object({ state: z.enum(["draft", "open", "closed", "completed", "cancelled"]) })
    .strict();
  const MOVES: Record<string, string[]> = {
    draft: ["open", "cancelled"],
    open: ["closed", "completed", "cancelled"],
    closed: ["open", "completed", "cancelled"],
    completed: [],
    cancelled: [],
  };
  app.secured("POST", "/v1/conferences/:id/state", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = StateBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const to = B.data.state;
    await write(
      caller,
      `POST /v1/conferences/${id}/state`,
      B.data,
      { conference: id, do: to },
      async (tx, no, ok) => {
        const c = await confById(tx, id);
        const a = c && (await accessTo(tx, caller, c));
        if (!c || !a) return no("not_found", 404);
        if (!a.manage) return no("not_allowed", 403);
        if (!MOVES[c.state]!.includes(to)) return no("bad_move");
        const now = new Date(caller.now());
        if (to === "open") {
          const s = await tx
            .selectFrom("k12_conference_slot")
            .select("id")
            .where("conference_id", "=", id)
            .where("state", "=", "open")
            .executeTakeFirst();
          if (!s) return no("no_slots");
        }
        if (to === "cancelled") {
          const gone = await tx
            .updateTable("k12_conference_booking")
            .set({
              state: "cancelled",
              cancelled_at: now,
              cancelled_by: a.me.pid,
              cancel_reason: "The conference was cancelled",
            })
            .where("conference_id", "=", id)
            .where("state", "in", ["booked", "checked_in"])
            .returning(["id", "learner_id"])
            .execute();
          for (const g of gone)
            await queueBookingMail(tx, caller.ctx.orgId, c, g, "cancel", now.getTime());
        }
        await tx
          .updateTable("k12_conference")
          .set({ state: to, updated_at: now })
          .where("id", "=", id)
          .execute();
        return ok();
      },
    );
  });

  // ── PTC-2: invite the families of invited students without a booking, by e-mail ──────────
  /** why families cannot be invited now, or null */
  const inviteBlocked = (c: ConfRow, now: number): string | null =>
    c.state !== "open"
      ? "not_open"
      : !c.notify_email
        ? "email_off"
        : c.invited_at && now - c.invited_at.getTime() < 12 * 3_600_000
          ? "invited_recently"
          : c.closes_at && c.closes_at.getTime() <= now
            ? "booking_closed"
            : null;
  /** the verified guardians of invited students without a booking (who have a teacher taking part) */
  async function inviteTargets(tx: TenantTx, c: ConfRow) {
    const part = new Set(
      (
        await tx
          .selectFrom("k12_conference_teacher")
          .select("teacher_id")
          .where("conference_id", "=", c.id)
          .execute()
      ).map((r) => r.teacher_id),
    );
    const booked = new Set(
      (
        await tx
          .selectFrom("k12_conference_booking")
          .select("learner_id")
          .where("conference_id", "=", c.id)
          .where("state", "<>", "cancelled")
          .execute()
      ).map((r) => r.learner_id),
    );
    const lt = await learnerTeachers(tx, c.programme_ids, null);
    const learners = [
      ...new Set(
        lt
          .filter((r) => part.has(r.teacher_id) && !booked.has(r.learner_id))
          .map((r) => r.learner_id),
      ),
    ];
    const links = learners.length
      ? await tx
          .selectFrom("guardian_link")
          .select(["guardian_principal_id", "learner_id"])
          .where("learner_id", "in", learners)
          .execute()
      : [];
    const fam = new Map<string, string[]>();
    for (const l of links) {
      const x = fam.get(l.guardian_principal_id) ?? [];
      x.push(l.learner_id);
      fam.set(l.guardian_principal_id, x);
    }
    return { fam, links, learners };
  }

  // PTC-2b: what "E-mail families" would do, for the confirmation before sending
  app.secured("GET", "/v1/conferences/:id/invite", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const out = await caller.tenant(async (tx) => {
      const c = await confById(tx, id);
      const a = c && (await accessTo(tx, caller, c));
      if (!c || !a?.manage) return null;
      const { fam, links, learners } = await inviteTargets(tx, c);
      const withParent = new Set(links.map((l) => l.learner_id));
      return {
        blocked: inviteBlocked(c, caller.now()),
        families: fam.size,
        learners: withParent.size,
        /** students without a booking and without a linked parent: nobody to write to */
        noParent: learners.filter((l) => !withParent.has(l)).length,
      };
    });
    if (!out) return reply.code(404).send(notFound);
    return out;
  });

  // PTC-2b: take back the invitations not sent yet (pressed by mistake)
  app.secured("POST", "/v1/conferences/:id/invite/cancel", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    await write(
      caller,
      `POST /v1/conferences/${id}/invite/cancel`,
      {},
      { conference: id, do: "invite-cancel" },
      async (tx, no, ok) => {
        const c = await confById(tx, id);
        const a = c && (await accessTo(tx, caller, c));
        if (!c || !a) return no("not_found", 404);
        if (!a.manage) return no("not_allowed", 403);
        const r = await tx
          .updateTable("k12_conference_mail")
          .set({ state: "skipped", reason: "cancelled_by_school" })
          .where("conference_id", "=", id)
          .where("kind", "=", "invite")
          .where("state", "=", "queued")
          .executeTakeFirst();
        const cancelled = Number(r.numUpdatedRows ?? 0);
        // nothing of the last round went out: inviting again need not wait 12 hours
        const sent = c.invited_at
          ? await tx
              .selectFrom("k12_conference_mail")
              .select("id")
              .where("conference_id", "=", id)
              .where("kind", "=", "invite")
              .where("state", "=", "sent")
              .where("created_at", ">=", c.invited_at)
              .executeTakeFirst()
          : undefined;
        if (cancelled && !sent)
          await tx
            .updateTable("k12_conference")
            .set({ invited_at: null })
            .where("id", "=", id)
            .execute();
        return ok({ cancelled }, { cancelled });
      },
    );
  });

  app.secured("POST", "/v1/conferences/:id/invite", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    await write(
      caller,
      `POST /v1/conferences/${id}/invite`,
      {},
      { conference: id, do: "invite" },
      async (tx, no, ok) => {
        const c = await confById(tx, id);
        const a = c && (await accessTo(tx, caller, c));
        if (!c || !a) return no("not_found", 404);
        if (!a.manage) return no("not_allowed", 403);
        if (c.state !== "open") return no("not_open");
        if (!c.notify_email) return no("email_off");
        const now = caller.now();
        const why = inviteBlocked(c, now);
        if (why) return no(why);
        const { fam, links } = await inviteTargets(tx, c);
        if (!fam.size) return no("nobody_to_invite");
        const r = await tx
          .insertInto("k12_conference_mail")
          .values(
            [...fam.entries()].map(([pid, ls]) => ({
              org_id: caller.ctx.orgId,
              id: randomUUID(),
              conference_id: id,
              booking_id: null,
              kind: "invite" as const,
              guardian_pid: pid,
              learner_ids: ls,
              state: "queued" as const,
              reason: null,
              attempts: 0,
              next_at: new Date(now),
              created_at: new Date(now),
              sent_at: null,
            })),
          )
          .onConflict((oc) => oc.doNothing())
          .executeTakeFirst();
        await tx
          .updateTable("k12_conference")
          .set({ invited_at: new Date(now) })
          .where("id", "=", id)
          .execute();
        return ok(
          {
            families: Number(r.numInsertedOrUpdatedRows ?? 0),
            learners: new Set(links.map((l) => l.learner_id)).size,
          },
          { families: fam.size },
        );
      },
    );
  });

  // ── teachers ─────────────────────────────────────────────────────────────────────────────
  const TeachersBody = z
    .object({
      add: z.array(z.string().min(1).max(64)).max(300).default([]),
      remove: z.array(z.string().min(1).max(64)).max(300).default([]),
    })
    .strict();
  app.secured("POST", "/v1/conferences/:id/teachers", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = TeachersBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/conferences/${id}/teachers`,
      b,
      { conference: id, do: "teachers" },
      async (tx, no, ok) => {
        const c = await confById(tx, id);
        const a = c && (await accessTo(tx, caller, c));
        if (!c || !a) return no("not_found", 404);
        if (!a.manage) return no("not_allowed", 403);
        if (c.state === "completed" || c.state === "cancelled") return no("closed");
        if (b.add.length) {
          const known = await tx
            .selectFrom("teacher")
            .select("id")
            .where("id", "in", b.add)
            .execute();
          if (known.length !== new Set(b.add).size) return no("unknown_teacher");
          await tx
            .insertInto("k12_conference_teacher")
            .values(
              [...new Set(b.add)].map((t) => ({
                org_id: caller.ctx.orgId,
                conference_id: id,
                teacher_id: t,
                room: null,
                meeting_url: null,
              })),
            )
            .onConflict((oc) => oc.doNothing())
            .execute();
        }
        if (b.remove.length) {
          const used = await tx
            .selectFrom("k12_conference_booking")
            .select("teacher_id")
            .where("conference_id", "=", id)
            .where("teacher_id", "in", b.remove)
            .executeTakeFirst();
          if (used) return no("has_bookings");
          await tx
            .deleteFrom("k12_conference_slot")
            .where("conference_id", "=", id)
            .where("teacher_id", "in", b.remove)
            .execute();
          await tx
            .deleteFrom("k12_conference_teacher")
            .where("conference_id", "=", id)
            .where("teacher_id", "in", b.remove)
            .execute();
        }
        return ok();
      },
    );
  });

  const PlaceBody = z
    .object({
      room: z.string().trim().max(80).nullable(),
      meetingUrl: z
        .string()
        .trim()
        .max(500)
        .url()
        .refine((u) => u.startsWith("https://"), "https")
        .nullable(),
    })
    .strict();
  app.secured("POST", "/v1/conferences/:id/teachers/:teacherId", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const { id, teacherId } = req.params as { id: string; teacherId: string };
    const B = PlaceBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/conferences/${id}/teachers/${teacherId}`,
      b,
      { conference: id, teacher: teacherId, do: "place" },
      async (tx, no, ok) => {
        const c = await confById(tx, id);
        const a = c && (await accessTo(tx, caller, c));
        if (!c || !a) return no("not_found", 404);
        if (!a.manage && a.teacherId !== teacherId) return no("not_allowed", 403);
        const r = await tx
          .updateTable("k12_conference_teacher")
          .set({ room: b.room || null, meeting_url: b.meetingUrl || null })
          .where("conference_id", "=", id)
          .where("teacher_id", "=", teacherId)
          .executeTakeFirst();
        if (!Number(r.numUpdatedRows)) return no("not_found", 404);
        return ok();
      },
    );
  });

  // ── slots ────────────────────────────────────────────────────────────────────────────────
  const GenerateBody = z
    .object({ teacherIds: z.array(z.string().min(1).max(64)).max(300).optional() })
    .strict();
  app.secured("POST", "/v1/conferences/:id/generate", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = GenerateBody.safeParse(req.body ?? {});
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/conferences/${id}/generate`,
      b,
      { conference: id, do: "generate" },
      async (tx, no, ok) => {
        const c = await confById(tx, id);
        const a = c && (await accessTo(tx, caller, c));
        if (!c || !a) return no("not_found", 404);
        if (!a.manage) return no("not_allowed", 403);
        if (c.state === "completed" || c.state === "cancelled") return no("closed");
        const part = (
          await tx
            .selectFrom("k12_conference_teacher")
            .select("teacher_id")
            .where("conference_id", "=", id)
            .execute()
        ).map((r) => r.teacher_id);
        const tids = b.teacherIds ? part.filter((t) => b.teacherIds!.includes(t)) : part;
        if (!tids.length) return no("no_teachers");
        const grid = slotGrid(windowsOf(c), c.slot_min, c.buffer_min);
        const from = new Date(grid[0]![0]);
        const to = new Date(grid[grid.length - 1]![1]);
        // busy: the teacher's scheduled lessons (main, co- or substitute teacher) and their slots of
        // other conferences that are not cancelled
        const lessons = c.respect_timetable
          ? (
              await sql<{ teacher_id: string; at: Date; dur: number }>`
              select x.teacher_id, s.at, coalesce(s.duration_min, ${LESSON_MIN}) as dur
                from session s join class c on c.id = s.class_id
                cross join lateral (
                  select c.teacher_id where s.substitute_id is null or s.substitute_id = c.teacher_id
                  union select s.substitute_id where s.substitute_id is not null
                  union select kt.teacher_id from k12_class_teacher kt
                   where kt.class_id = s.class_id and kt.role = 'co_teacher'
                ) x(teacher_id)
               where s.state = 'scheduled' and x.teacher_id = any(${tids}::text[])
                 and s.at < ${to} and s.at > ${new Date(from.getTime() - 600 * MIN)}`.execute(tx)
            ).rows
          : [];
        const others = (
          await sql<{ teacher_id: string; starts_at: Date; ends_at: Date }>`
          select s.teacher_id, s.starts_at, s.ends_at from k12_conference_slot s
            join k12_conference k on k.id = s.conference_id
           where k.id <> ${id} and k.state <> 'cancelled' and s.teacher_id = any(${tids}::text[])
             and s.starts_at < ${to} and s.ends_at > ${from}`.execute(tx)
        ).rows;
        const existing = await sql<{
          id: string;
          teacher_id: string;
          starts_at: Date;
          ends_at: Date;
          source: string;
          used: boolean;
        }>`
        select s.id, s.teacher_id, s.starts_at, s.ends_at, s.source,
               exists (select 1 from k12_conference_booking b where b.slot_id = s.id) as used
          from k12_conference_slot s
         where s.conference_id = ${id} and s.teacher_id = any(${tids}::text[])`.execute(tx);
        let created = 0;
        let removed = 0;
        let busy = 0;
        for (const t of tids) {
          const blocks: [number, number][] = [
            ...lessons
              .filter((l) => l.teacher_id === t)
              .map((l): [number, number] => [l.at.getTime(), l.at.getTime() + l.dur * MIN]),
            ...others
              .filter((o) => o.teacher_id === t)
              .map((o): [number, number] => [o.starts_at.getTime(), o.ends_at.getTime()]),
          ];
          const want = grid.filter((g) => !blocks.some((x) => overlaps(g, x)));
          busy += grid.length - want.length;
          const mine = existing.rows.filter((e) => e.teacher_id === t);
          const wantAt = new Set(want.map((g) => g[0]));
          // unbooked generated slots no longer in the grid go; booked and manual ones stay
          const drop = mine.filter(
            (e) => e.source === "generated" && !e.used && !wantAt.has(e.starts_at.getTime()),
          );
          if (drop.length) {
            await tx
              .deleteFrom("k12_conference_slot")
              .where(
                "id",
                "in",
                drop.map((d) => d.id),
              )
              .execute();
            removed += drop.length;
          }
          const kept = mine
            .filter((e) => !drop.includes(e))
            .map((e): [number, number] => [e.starts_at.getTime(), e.ends_at.getTime()]);
          const add = want.filter(
            (g) => !kept.some((k) => k[0] === g[0]) && !kept.some((k) => overlaps(k, g)),
          );
          if (add.length) {
            const r = await tx
              .insertInto("k12_conference_slot")
              .values(
                add.map(([s, e]) => ({
                  org_id: caller.ctx.orgId,
                  id: randomUUID(),
                  conference_id: id,
                  teacher_id: t,
                  starts_at: new Date(s),
                  ends_at: new Date(e),
                  state: "open" as const,
                  blocked_reason: null,
                  source: "generated" as const,
                })),
              )
              .onConflict((oc) => oc.doNothing())
              .executeTakeFirst();
            created += Number(r.numInsertedOrUpdatedRows ?? 0);
          }
        }
        return ok({ created, removed, busy });
      },
    );
  });

  const SlotBody = z.discriminatedUnion("action", [
    z
      .object({ action: z.literal("block"), reason: z.string().trim().max(200).optional() })
      .strict(),
    z.object({ action: z.literal("open") }).strict(),
  ]);
  app.secured("POST", "/v1/conferences/slots/:slotId", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const slotId = String((req.params as { slotId: string }).slotId);
    const B = SlotBody.safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(slotId).success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/conferences/slots/${slotId}`,
      b,
      { slot: slotId, do: b.action },
      async (tx, no, ok) => {
        const s = await tx
          .selectFrom("k12_conference_slot")
          .select(["conference_id", "teacher_id"])
          .where("id", "=", slotId)
          .executeTakeFirst();
        const c = s && (await confById(tx, s.conference_id));
        const a = c && (await accessTo(tx, caller, c));
        if (!s || !c || !a) return no("not_found", 404);
        if (!a.manage && a.teacherId !== s.teacher_id) return no("not_allowed", 403);
        if (b.action === "block") {
          const used = await tx
            .selectFrom("k12_conference_booking")
            .select("id")
            .where("slot_id", "=", slotId)
            .where("state", "<>", "cancelled")
            .executeTakeFirst();
          if (used) return no("booked");
        }
        await tx
          .updateTable("k12_conference_slot")
          .set(
            b.action === "block"
              ? { state: "blocked", blocked_reason: b.reason || null }
              : { state: "open", blocked_reason: null },
          )
          .where("id", "=", slotId)
          .execute();
        return ok();
      },
    );
  });

  const AddSlotBody = z
    .object({ teacherId: z.string().min(1).max(64), start: z.string().datetime() })
    .strict();
  app.secured("POST", "/v1/conferences/:id/slots", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = AddSlotBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/conferences/${id}/slots`,
      b,
      { conference: id, do: "add-slot" },
      async (tx, no, ok) => {
        const c = await confById(tx, id);
        const a = c && (await accessTo(tx, caller, c));
        if (!c || !a) return no("not_found", 404);
        if (!a.manage) return no("not_allowed", 403);
        if (c.state === "completed" || c.state === "cancelled") return no("closed");
        const part = await tx
          .selectFrom("k12_conference_teacher")
          .select("teacher_id")
          .where("conference_id", "=", id)
          .where("teacher_id", "=", b.teacherId)
          .executeTakeFirst();
        if (!part) return no("not_taking_part");
        const s = Date.parse(b.start);
        const span: [number, number] = [s, s + c.slot_min * MIN];
        const clash = await sql<{ id: string }>`
        select s.id from k12_conference_slot s join k12_conference k on k.id = s.conference_id
         where k.state <> 'cancelled' and s.teacher_id = ${b.teacherId}
           and s.starts_at < ${new Date(span[1])} and s.ends_at > ${new Date(span[0])} limit 1`.execute(
          tx,
        );
        if (clash.rows.length) return no("overlap");
        const sid = randomUUID();
        await tx
          .insertInto("k12_conference_slot")
          .values({
            org_id: caller.ctx.orgId,
            id: sid,
            conference_id: id,
            teacher_id: b.teacherId,
            starts_at: new Date(span[0]),
            ends_at: new Date(span[1]),
            state: "open",
            blocked_reason: null,
            source: "manual",
          })
          .execute();
        return ok({ id: sid }, { id: sid });
      },
    );
  });

  // ── booking ──────────────────────────────────────────────────────────────────────────────
  const BookBody = z
    .object({
      slotId: z.string().uuid(),
      learnerId: z.string().min(1).max(64),
      mode: z.enum(["in_person", "online"]),
      question: z.string().trim().max(1000).nullable().optional(),
      channel: z.enum(["web", "miniapp"]).optional(),
    })
    .strict();
  app.secured("POST", "/v1/conferences/:id/book", async (caller, req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = BookBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/conferences/${id}/book`,
      b,
      { conference: id, slot: b.slotId, learner: b.learnerId, do: "book" },
      async (tx, no, ok) => {
        const c = await confById(tx, id);
        if (!c) return no("not_found", 404);
        const now = caller.now();
        const family = caller.ctx.role === "guardian";
        let me: Me | null;
        if (family) {
          me = await whoAmI(tx, caller);
          const link = await tx
            .selectFrom("guardian_link")
            .select("learner_id")
            .where("guardian_principal_id", "=", caller.ctx.principalId)
            .where("learner_id", "=", b.learnerId)
            .executeTakeFirst();
          if (!me || !link) return no("not_found", 404);
          if (c.state !== "open") return no("not_open");
          if (c.opens_at && c.opens_at.getTime() > now) return no("not_open_yet");
          if (c.closes_at && c.closes_at.getTime() <= now) return no("booking_closed");
        } else {
          const a = await accessTo(tx, caller, c);
          if (!a) return no("not_found", 404);
          me = a.me;
          if (c.state !== "open" && c.state !== "closed") return no("not_open");
          // a teacher books their own slots only
          if (!a.manage && !a.desk) {
            const s = await tx
              .selectFrom("k12_conference_slot")
              .select("teacher_id")
              .where("id", "=", b.slotId)
              .executeTakeFirst();
            if (s?.teacher_id !== a.teacherId) return no("not_allowed", 403);
          }
        }
        // one booking of a slot at a time: lock it
        const slot = (
          await sql<{
            id: string;
            conference_id: string;
            teacher_id: string;
            state: string;
            starts_at: Date;
            ends_at: Date;
          }>`
          select id, conference_id, teacher_id, state, starts_at, ends_at from k12_conference_slot
           where id = ${b.slotId} for update`.execute(tx)
        ).rows[0];
        if (!slot || slot.conference_id !== id) return no("not_found", 404);
        if (slot.state !== "open") return no("slot_blocked");
        if (slot.starts_at.getTime() <= now) return no("slot_past");
        const taken = await tx
          .selectFrom("k12_conference_booking")
          .select("id")
          .where("slot_id", "=", slot.id)
          .where("state", "<>", "cancelled")
          .executeTakeFirst();
        if (taken) return no("slot_taken");
        // the learner is invited and the teacher is theirs (homeroom or subject teacher)
        const lt = await learnerTeachers(tx, c.programme_ids, [b.learnerId]);
        if (!lt.length) return no("not_invited");
        if (!lt.some((r) => r.teacher_id === slot.teacher_id))
          return no("not_a_teacher_of_learner");
        await sql`select pg_advisory_xact_lock(hashtext(${`${id}|${b.learnerId}`}))`.execute(tx);
        const kids = await familyOf(tx, b.learnerId, family ? caller.ctx.principalId : null);
        const active = await sql<{
          learner_id: string;
          teacher_id: string;
          starts_at: Date;
          ends_at: Date;
        }>`
        select b.learner_id, b.teacher_id, s.starts_at, s.ends_at from k12_conference_booking b
          join k12_conference_slot s on s.id = b.slot_id
         where b.conference_id = ${id} and ${ACTIVE} and b.learner_id = any(${kids}::text[])`.execute(
          tx,
        );
        const own = active.rows.filter((r) => r.learner_id === b.learnerId);
        if (own.some((r) => r.teacher_id === slot.teacher_id)) return no("already_booked");
        if (c.max_per_learner && own.length >= c.max_per_learner) return no("limit_reached");
        const span: [number, number] = [slot.starts_at.getTime(), slot.ends_at.getTime()];
        if (active.rows.some((r) => overlaps(span, [r.starts_at.getTime(), r.ends_at.getTime()])))
          return no("overlap");
        if (b.mode === "online") {
          const p = await tx
            .selectFrom("k12_conference_teacher")
            .select("meeting_url")
            .where("conference_id", "=", id)
            .where("teacher_id", "=", slot.teacher_id)
            .executeTakeFirst();
          if (!p?.meeting_url) return no("no_online");
        }
        const bid = randomUUID();
        await tx
          .insertInto("k12_conference_booking")
          .values({
            org_id: caller.ctx.orgId,
            id: bid,
            conference_id: id,
            slot_id: slot.id,
            teacher_id: slot.teacher_id,
            learner_id: b.learnerId,
            booked_by_pid: caller.ctx.principalId,
            booked_by_role: family ? "guardian" : me.role === "teacher" ? "teacher" : "staff",
            booked_by_name: me.name.slice(0, 120),
            channel: family ? (b.channel ?? "web") : "staff",
            mode: b.mode,
            question: b.question || null,
            state: "booked",
            cancel_reason: null,
            cancelled_by: null,
            created_at: new Date(now),
            checked_in_at: null,
            completed_at: null,
            cancelled_at: null,
            shared_at: null,
            shared_by: null,
          })
          .execute();
        await queueBookingMail(
          tx,
          caller.ctx.orgId,
          c,
          { id: bid, learner_id: b.learnerId, starts_at: slot.starts_at },
          "confirm",
          now,
        );
        await queueBookingMail(
          tx,
          caller.ctx.orgId,
          c,
          { id: bid, learner_id: b.learnerId, starts_at: slot.starts_at },
          "reminder",
          now,
        );
        return ok({ id: bid }, { id: bid });
      },
    );
  });

  /** a booking and what the caller is to it */
  async function bookingFor(tx: TenantTx, caller: Caller, id: string) {
    if (!z.string().uuid().safeParse(id).success) return null;
    const [b] = await bookingRows(tx, sql`b.id = ${id}`);
    if (!b) return null;
    if (caller.ctx.role === "guardian") {
      const link = await tx
        .selectFrom("guardian_link")
        .select("learner_id")
        .where("guardian_principal_id", "=", caller.ctx.principalId)
        .where("learner_id", "=", b.learner_id)
        .executeTakeFirst();
      if (!link) return null;
      const me = await whoAmI(tx, caller);
      return me ? { b, me, lens: "family" as const } : null;
    }
    const c = await confById(tx, b.conference_id);
    const a = c && (await accessTo(tx, caller, c));
    if (!a) return null;
    if (!a.manage && !a.desk && a.teacherId !== b.teacher_id) return null;
    const lens: Lens = a.manage ? "manage" : a.teacherId === b.teacher_id ? "teacher" : "desk";
    return { b, me: a.me, lens };
  }

  const ActBody = z
    .object({
      action: z.enum(["cancel", "check_in", "complete", "no_show", "reopen"]),
      reason: z.string().trim().max(300).optional(),
    })
    .strict();
  app.secured("POST", "/v1/conferences/bookings/:id", async (caller, req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = ActBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/conferences/bookings/${id}`,
      b,
      { booking: id, do: b.action },
      async (tx, no, ok) => {
        const f = await bookingFor(tx, caller, id);
        if (!f) return no("not_found", 404);
        const { b: bk, me, lens } = f;
        const now = new Date(caller.now());
        if (bk.state === "cancelled") return no("cancelled");
        if (bk.conf_state === "cancelled") return no("closed");
        const set = (v: Updateable<K12ConferenceBookingTable>) =>
          tx.updateTable("k12_conference_booking").set(v).where("id", "=", id).execute();
        if (b.action === "cancel") {
          if (bk.state !== "booked") return no("not_booked");
          if (lens === "family" && !familyMayCancel(bk, now.getTime())) return no("too_late");
          await set({
            state: "cancelled",
            cancelled_at: now,
            cancelled_by: me.pid,
            cancel_reason: b.reason || null,
          });
          const c = await confById(tx, bk.conference_id);
          if (c) await queueBookingMail(tx, caller.ctx.orgId, c, bk, "cancel", now.getTime());
          return ok();
        }
        if (lens === "family") return no("not_allowed", 403);
        if (b.action === "check_in") {
          if (bk.state !== "booked") return no("not_booked");
          await set({ state: "checked_in", checked_in_at: now });
          return ok();
        }
        // completing, a no-show and undoing them: the teacher or a manager
        if (lens === "desk") return no("not_allowed", 403);
        if (b.action === "complete") {
          if (bk.state !== "booked" && bk.state !== "checked_in") return no("bad_move");
          await set({ state: "completed", completed_at: now });
        } else if (b.action === "no_show") {
          if (bk.state !== "booked") return no("bad_move");
          await set({ state: "no_show" });
        } else {
          if (bk.state === "booked") return no("bad_move");
          await set({ state: "booked", checked_in_at: null, completed_at: null });
        }
        return ok();
      },
    );
  });

  // ── notes, the parent's view, actions ────────────────────────────────────────────────────
  const EntryBody = z
    .object({
      kind: z.enum(["note", "parent_view", "action"]),
      body: z.string().trim().min(1).max(4000),
      shared: z.boolean(),
      owner: z.enum(["school", "family", "learner"]).nullable().optional(),
      dueOn: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable()
        .optional(),
    })
    .strict();
  app.secured("POST", "/v1/conferences/bookings/:id/entries", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = EntryBody.safeParse(req.body);
    if (!B.success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/conferences/bookings/${id}/entries`,
      b,
      { booking: id, do: "entry" },
      async (tx, no, ok) => {
        const f = await bookingFor(tx, caller, id);
        if (!f || f.lens === "desk") return no("not_found", 404);
        if (f.b.state === "cancelled") return no("cancelled");
        const action = b.kind === "action";
        const eid = randomUUID();
        const now = new Date(caller.now());
        await tx
          .insertInto("k12_conference_entry")
          .values({
            org_id: caller.ctx.orgId,
            id: eid,
            booking_id: id,
            kind: b.kind,
            body: b.body,
            shared: b.shared,
            owner: action ? (b.owner ?? "school") : null,
            due_on: action ? (b.dueOn ?? null) : null,
            done_at: null,
            author_pid: f.me.pid,
            author_name: f.me.name.slice(0, 120),
            created_at: now,
            updated_at: now,
            hidden_at: null,
          })
          .execute();
        return ok({ id: eid }, { id: eid });
      },
    );
  });

  const EditBody = z
    .object({
      body: z.string().trim().min(1).max(4000).optional(),
      shared: z.boolean().optional(),
      done: z.boolean().optional(),
      hide: z.literal(true).optional(),
    })
    .strict();
  app.secured("POST", "/v1/conferences/entries/:id", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    const B = EditBody.safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(id).success) return bad(reply);
    const b = B.data;
    await write(
      caller,
      `POST /v1/conferences/entries/${id}`,
      b,
      { entry: id, do: "edit" },
      async (tx, no, ok) => {
        const e = await tx
          .selectFrom("k12_conference_entry")
          .select(["booking_id", "kind", "author_pid", "hidden_at"])
          .where("id", "=", id)
          .executeTakeFirst();
        const f = e && (await bookingFor(tx, caller, e.booking_id));
        if (!e || !f || f.lens === "desk" || e.hidden_at) return no("not_found", 404);
        // the author edits their words; the teacher of the booking and managers mark actions done
        if ((b.body !== undefined || b.hide) && e.author_pid !== f.me.pid && f.lens !== "manage")
          return no("not_allowed", 403);
        if (b.done !== undefined && e.kind !== "action") return no("not_an_action");
        const now = new Date(caller.now());
        await tx
          .updateTable("k12_conference_entry")
          .set({
            ...(b.body !== undefined ? { body: b.body } : {}),
            ...(b.shared !== undefined ? { shared: b.shared } : {}),
            ...(b.done !== undefined ? { done_at: b.done ? now : null } : {}),
            ...(b.hide ? { hidden_at: now } : {}),
            updated_at: now,
          })
          .where("id", "=", id)
          .execute();
        return ok();
      },
    );
  });

  app.secured("POST", "/v1/conferences/bookings/:id/share", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send(notFound);
    const id = String((req.params as { id: string }).id);
    await write(
      caller,
      `POST /v1/conferences/bookings/${id}/share`,
      {},
      { booking: id, do: "share" },
      async (tx, no, ok) => {
        const f = await bookingFor(tx, caller, id);
        if (!f || f.lens === "desk") return no("not_found", 404);
        if (f.b.state === "cancelled") return no("cancelled");
        const shared = await tx
          .selectFrom("k12_conference_entry")
          .select("id")
          .where("booking_id", "=", id)
          .where("shared", "=", true)
          .where("hidden_at", "is", null)
          .executeTakeFirst();
        if (!shared) return no("nothing_shared");
        await tx
          .updateTable("k12_conference_booking")
          .set({ shared_at: new Date(caller.now()), shared_by: f.me.pid })
          .where("id", "=", id)
          .execute();
        const c = await confById(tx, f.b.conference_id);
        if (c) await queueBookingMail(tx, caller.ctx.orgId, c, f.b, "notes", caller.now());
        return ok();
      },
    );
  });
}
