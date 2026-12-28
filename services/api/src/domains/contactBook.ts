/*
 * K12-4a (owner 28/12): the contact book of a K-12 school.
 *  - Who: the school side — the learner's teachers this year (main or co-teacher of a class the
 *    learner is in), homeroom teacher and advisers, the coordinators of the learner's programmes,
 *    the school's administrators and academic manager; the family side — the learner's guardians.
 *    Learners neither see nor write here (no messaging with children).
 *  - Notes and replies both ways; a guardian at most 30 a day. Opening the book marks what the
 *    other side wrote as seen ("đã xem"). An author (or an administrator) hides an entry.
 *  - Daily notes: the homeroom teacher (or the coordinator) writes the day's note for each learner
 *    of a homeroom on one screen; one per learner, day and author (a second save replaces it).
 *  - Meetings: a guardian asks one of the learner's teachers (up to three times offered), or a
 *    teacher asks the family; the other side confirms one time (with a place) or declines; the
 *    asker cancels.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import type {
  ContactAuthorRole,
  ContactBookView,
  ContactDailyView,
  ContactEntry,
  ContactInbox,
  ContactMeeting,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";

const VN = 7 * 3600_000;
const PER_DAY = 30;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);

export type Me = { pid: string; role: ContactAuthorRole; name: string; teacherId: string | null };

export async function whoAmI(tx: TenantTx, c: Caller): Promise<Me | null> {
  const pid = c.ctx.principalId;
  if (c.ctx.role === "teacher") {
    const t = await tx
      .selectFrom("teacher")
      .select(["id", "name"])
      .where("principal_id", "=", pid)
      .executeTakeFirst();
    return t ? { pid, role: "teacher", name: t.name, teacherId: t.id } : null;
  }
  if (c.ctx.role === "staff") {
    const s = await tx
      .selectFrom("staff_member")
      .select("display_name")
      .where("principal_id", "=", pid)
      .executeTakeFirst();
    return { pid, role: "staff", name: s?.display_name ?? "School staff", teacherId: null };
  }
  if (c.ctx.role === "guardian") {
    const g = await tx
      .selectFrom("guardian_link")
      .select("guardian_name")
      .where("guardian_principal_id", "=", pid)
      .executeTakeFirst();
    return { pid, role: "guardian", name: g?.guardian_name ?? "Parent", teacherId: null };
  }
  return null;
}

/** the learners the school-side caller reaches (null: every learner of the school) */
export async function schoolLearners(tx: TenantTx, c: Caller, me: Me): Promise<Set<string> | null> {
  const sc = await academicScope(tx, c);
  if (sc.all) return null;
  const out = new Set<string>();
  if (sc.programmes.size)
    for (const r of (
      await sql<{ learner_id: string }>`
        select e.learner_id from k12_enrolment e join k12_year y on y.id = e.year_id
         where y.is_current and y.programme_id = any(${[...sc.programmes]}::uuid[])`.execute(tx)
    ).rows)
      out.add(r.learner_id);
  if (me.teacherId)
    for (const r of (
      await sql<{ learner_id: string }>`
        select r.learner_id from roster r
          join k12_class k on k.class_id = r.class_id
          join k12_year y on y.id = k.year_id and y.is_current
          join class c on c.id = r.class_id
         where c.teacher_id = ${me.teacherId}
            or exists (select 1 from k12_class_teacher x where x.class_id = r.class_id
                        and x.teacher_id = ${me.teacherId} and x.role = 'co_teacher')
        union
        select m.learner_id from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
          join k12_year y on y.id = m.year_id and y.is_current
         where h.teacher_id = ${me.teacherId}
        union
        select a.learner_id from k12_advisor a join k12_year y on y.id = a.year_id and y.is_current
         where a.teacher_id = ${me.teacherId}`.execute(tx)
    ).rows)
      out.add(r.learner_id);
  return out;
}

/** the caller's side for a learner: "family", "school" or no access */
export async function sideFor(
  tx: TenantTx,
  c: Caller,
  me: Me,
  learnerId: string,
): Promise<"family" | "school" | null> {
  if (me.role === "guardian") {
    const g = await tx
      .selectFrom("guardian_link")
      .select("learner_id")
      .where("guardian_principal_id", "=", me.pid)
      .where("learner_id", "=", learnerId)
      .executeTakeFirst();
    return g ? "family" : null;
  }
  const reach = await schoolLearners(tx, c, me);
  if (reach === null) {
    const l = await tx
      .selectFrom("learner")
      .select("id")
      .where("id", "=", learnerId)
      .executeTakeFirst();
    return l ? "school" : null;
  }
  return reach.has(learnerId) ? "school" : null;
}

/** the learner's teachers this year: of their classes, homeroom, advisers */
async function teachersOf(tx: TenantTx, learnerId: string) {
  const rows = (
    await sql<{ id: string; name: string; what: string }>`
      select t.id, t.name, s.name as what
        from roster r join k12_class k on k.class_id = r.class_id
        join k12_year y on y.id = k.year_id and y.is_current
        join k12_subject s on s.id = k.subject_id
        join class c on c.id = r.class_id
        join teacher t on t.id = c.teacher_id or t.id in (
          select x.teacher_id from k12_class_teacher x where x.class_id = r.class_id and x.role = 'co_teacher')
       where r.learner_id = ${learnerId}
      union all
      select t.id, t.name, 'Homeroom ' || h.name as what
        from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
        join k12_year y on y.id = m.year_id and y.is_current
        join teacher t on t.id = h.teacher_id
       where m.learner_id = ${learnerId}
      union all
      select t.id, t.name, 'Adviser (' || a.role || ')' as what
        from k12_advisor a join k12_year y on y.id = a.year_id and y.is_current
        join teacher t on t.id = a.teacher_id
       where a.learner_id = ${learnerId}`.execute(tx)
  ).rows;
  const out = new Map<string, { id: string; name: string; what: string }>();
  for (const r of rows) {
    const x = out.get(r.id);
    if (x) {
      if (!x.what.split(", ").includes(r.what)) x.what = `${x.what}, ${r.what}`;
    } else out.set(r.id, { ...r });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function homeroomOf(tx: TenantTx, learnerId: string) {
  return (
    (
      await sql<{ name: string }>`
        select h.name from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
          join k12_year y on y.id = m.year_id and y.is_current
         where m.learner_id = ${learnerId} limit 1`.execute(tx)
    ).rows[0]?.name ?? null
  );
}

const iso = (d: Date | string) => new Date(d).toISOString();
/** a date column (pg gives a local-midnight Date) as YYYY-MM-DD */
const dateOnly = (d: Date | string) =>
  typeof d === "string"
    ? d.slice(0, 10)
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function registerContactBook(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const gate = async (c: Caller) =>
    ["teacher", "staff", "guardian"].includes(c.ctx.role) && (await isK12(c));

  // ── the inbox: learners with entries or meetings the caller reaches, unread first ──────────
  app.secured("GET", "/v1/contact-book", async (caller, _req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<ContactInbox | null> => {
      const me = await whoAmI(tx, caller);
      if (!me) return null;
      let ids: string[] | null;
      if (me.role === "guardian")
        ids = (
          await tx
            .selectFrom("guardian_link")
            .select("learner_id")
            .where("guardian_principal_id", "=", me.pid)
            .execute()
        ).map((r) => r.learner_id);
      else {
        const reach = await schoolLearners(tx, caller, me);
        ids = reach === null ? null : [...reach];
      }
      const any = ids === null;
      const list = ids ?? [];
      const rows = (
        await sql<{
          id: string;
          name: string;
          unread: number;
          last_at: Date | null;
          open_meetings: number;
        }>`
          select l.id, l.display_name as name,
                 (select count(*)::int from k12_contact_entry e
                   where e.learner_id = l.id and e.hidden_at is null and e.author_pid <> ${me.pid}
                     and ((${me.role} = 'guardian') = (e.author_role <> 'guardian'))
                     and not exists (select 1 from k12_contact_read r where r.entry_id = e.id and r.principal_id = ${me.pid})) as unread,
                 (select max(e.created_at) from k12_contact_entry e where e.learner_id = l.id and e.hidden_at is null) as last_at,
                 (select count(*)::int from k12_contact_meeting m where m.learner_id = l.id and m.state = 'requested') as open_meetings
            from learner l
           where (${any} or l.id = any(${list.length ? list : ["-"]}::text[]))
             and (${me.role} = 'guardian'
                  or exists (select 1 from k12_contact_entry e where e.learner_id = l.id and e.hidden_at is null)
                  or exists (select 1 from k12_contact_meeting m where m.learner_id = l.id))
           order by 3 desc, 4 desc nulls last, l.display_name
           limit 300`.execute(tx)
      ).rows;
      const homes = new Map(
        (
          await sql<{ learner_id: string; name: string }>`
            select m.learner_id, h.name from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
              join k12_year y on y.id = m.year_id and y.is_current`.execute(tx)
        ).rows.map((r) => [r.learner_id, r.name]),
      );
      const sc = me.role === "guardian" ? null : await academicScope(tx, caller);
      const homerooms =
        me.role === "guardian"
          ? []
          : (
              await sql<{ id: string; name: string }>`
                select h.id, h.name from k12_homeroom h join k12_year y on y.id = h.year_id and y.is_current
                 where ${sc!.all} or h.teacher_id = ${me.teacherId ?? "-"}
                    or y.programme_id = any(${sc!.programmes.size ? [...sc!.programmes] : ["00000000-0000-0000-0000-000000000000"]}::uuid[])
                 order by h.name`.execute(tx)
            ).rows;
      return {
        learners: rows.map((r) => ({
          id: r.id,
          name: r.name,
          homeroom: homes.get(r.id) ?? null,
          unread: r.unread,
          lastAt: r.last_at ? iso(r.last_at) : null,
          openMeetings: r.open_meetings,
        })),
        homerooms,
      };
    });
    return out ?? reply.code(403).send({ error: "not_allowed" });
  });

  // ── search a learner to write to (school side) ─────────────────────────────────────────────
  app.secured("GET", "/v1/contact-book/learners", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send({ error: "not_found" });
    const q = String((req.query as { q?: string }).q ?? "").trim();
    const out = await caller.tenant(async (tx) => {
      const me = await whoAmI(tx, caller);
      if (!me) return null;
      const reach = await schoolLearners(tx, caller, me);
      const list = reach ? [...reach] : [];
      return (
        await sql<{ id: string; name: string }>`
          select l.id, l.display_name as name from learner l
           where (${reach === null} or l.id = any(${list.length ? list : ["-"]}::text[]))
             and l.display_name ilike ${"%" + q.replace(/[%_]/g, "") + "%"}
             and exists (select 1 from k12_enrolment e join k12_year y on y.id = e.year_id and y.is_current
                          where e.learner_id = l.id)
           order by l.display_name limit 20`.execute(tx)
      ).rows;
    });
    return out ?? reply.code(403).send({ error: "not_allowed" });
  });

  // ── a learner's book ────────────────────────────────────────────────────────────────────────
  app.secured("GET", "/v1/contact-book/:learnerId", async (caller, req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ error: "not_found" });
    const learnerId = String((req.params as { learnerId: string }).learnerId);
    const out = await caller.tenant(async (tx): Promise<ContactBookView | null> => {
      const me = await whoAmI(tx, caller);
      if (!me) return null;
      const side = await sideFor(tx, caller, me, learnerId);
      if (!side) return null;
      const l = await tx
        .selectFrom("learner")
        .select(["id", "display_name"])
        .where("id", "=", learnerId)
        .executeTakeFirstOrThrow();
      const entries = await tx
        .selectFrom("k12_contact_entry")
        .selectAll()
        .where("learner_id", "=", learnerId)
        .where("hidden_at", "is", null)
        .orderBy("created_at", "asc")
        .execute();
      const ids = entries.map((e) => e.id);
      const reads = ids.length
        ? await tx
            .selectFrom("k12_contact_read")
            .select(["entry_id", "principal_id"])
            .where("entry_id", "in", ids)
            .execute()
        : [];
      const guardians = new Set(
        (
          await tx
            .selectFrom("guardian_link")
            .select("guardian_principal_id")
            .where("learner_id", "=", learnerId)
            .execute()
        ).map((g) => g.guardian_principal_id),
      );
      const toView = (e: (typeof entries)[number]): ContactEntry => {
        const readers = reads.filter((r) => r.entry_id === e.id).map((r) => r.principal_id);
        const fromFamily = e.author_role === "guardian";
        return {
          id: e.id,
          kind: e.kind,
          parentId: e.parent_id,
          authorName: e.author_name,
          authorRole: e.author_role,
          mine: e.author_pid === me.pid,
          body: e.body,
          onDate: e.on_date ? dateOnly(e.on_date) : null,
          at: iso(e.created_at),
          seen: fromFamily
            ? readers.some((p) => !guardians.has(p))
            : readers.some((p) => guardians.has(p)),
          unread:
            e.author_pid !== me.pid &&
            (side === "family") === !fromFamily &&
            !readers.includes(me.pid),
        };
      };
      const views = entries.map(toView);
      const roots = views.filter((e) => !e.parentId).reverse();
      const meetings = await sql<{
        id: string;
        teacher_id: string;
        teacher: string;
        teacher_pid: string | null;
        requested_by_pid: string;
        requested_by_role: "teacher" | "guardian";
        requested_by_name: string;
        topic: string;
        options: Date[];
        state: ContactMeeting["state"];
        chosen_at: Date | null;
        place: string | null;
        note: string | null;
        created_at: Date;
      }>`
        select m.*, t.name as teacher, t.principal_id as teacher_pid
          from k12_contact_meeting m join teacher t on t.id = m.teacher_id
         where m.learner_id = ${learnerId}
         order by m.created_at desc`.execute(tx);
      return {
        learner: { id: l.id, name: l.display_name, homeroom: await homeroomOf(tx, learnerId) },
        threads: roots.map((r) => ({
          entry: r,
          replies: views.filter((x) => x.parentId === r.id),
        })),
        meetings: meetings.rows.map((m) => ({
          id: m.id,
          teacherId: m.teacher_id,
          teacherName: m.teacher,
          requestedBy: m.requested_by_name,
          requestedByRole: m.requested_by_role,
          topic: m.topic,
          options: (m.options ?? []).map(iso),
          state: m.state,
          at: m.chosen_at ? iso(m.chosen_at) : null,
          place: m.place,
          note: m.note,
          createdAt: iso(m.created_at),
          mine: m.requested_by_pid === me.pid,
          canDecide:
            m.state === "requested" &&
            (m.requested_by_role === "guardian" ? m.teacher_pid === me.pid : side === "family"),
        })),
        family: side === "family",
        meTeacherId: me.teacherId,
        teachers: await teachersOf(tx, learnerId),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // ── marks what the other side wrote as seen ────────────────────────────────────────────────
  app.secured("POST", "/v1/contact-book/:learnerId/seen", async (caller, req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const learnerId = String((req.params as { learnerId: string }).learnerId);
    await caller.write<unknown>(`POST /v1/contact-book/${learnerId}/seen`, {}, async (tx) => {
      const audit = (outcome: "allowed" | "denied") => ({
        action: "students:view",
        resource: { step: "contact-seen", learner: learnerId },
        outcome,
      });
      const me = await whoAmI(tx, caller);
      const side = me && (await sideFor(tx, caller, me, learnerId));
      if (!me || !side)
        return { status: 404, body: { ok: false, reason: "not_found" }, audit: audit("denied") };
      const r = await sql`
        insert into k12_contact_read (org_id, entry_id, principal_id, read_at)
        select e.org_id, e.id, ${me.pid}, ${new Date(caller.now())}
          from k12_contact_entry e
         where e.learner_id = ${learnerId} and e.hidden_at is null and e.author_pid <> ${me.pid}
           and ((${side} = 'family') = (e.author_role <> 'guardian'))
        on conflict do nothing`.execute(tx);
      return {
        status: 200,
        body: { ok: true, seen: Number(r.numAffectedRows ?? 0) },
        audit: audit("allowed"),
      };
    });
  });

  // ── a note or a reply ──────────────────────────────────────────────────────────────────────
  const EntryBody = z
    .object({ body: z.string().trim().min(1).max(4000), parentId: z.string().uuid().optional() })
    .strict();
  app.secured("POST", "/v1/contact-book/:learnerId/entries", async (caller, req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const learnerId = String((req.params as { learnerId: string }).learnerId);
    const B = EntryBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/contact-book/${learnerId}/entries`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "contact-entry", learner: learnerId },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      const me = await whoAmI(tx, caller);
      const side = me && (await sideFor(tx, caller, me, learnerId));
      if (!me || !side) return no("not_found", 404);
      if (b.parentId) {
        const p = await tx
          .selectFrom("k12_contact_entry")
          .select(["learner_id", "kind", "hidden_at"])
          .where("id", "=", b.parentId)
          .executeTakeFirst();
        if (!p || p.learner_id !== learnerId || p.kind === "reply" || p.hidden_at)
          return no("not_found", 404);
      }
      if (me.role === "guardian") {
        const today = (
          await sql<{ n: number }>`
            select count(*)::int as n from k12_contact_entry
             where author_pid = ${me.pid} and created_at > ${new Date(caller.now() - 86_400_000)}`.execute(
            tx,
          )
        ).rows[0]!.n;
        if (today >= PER_DAY) return no("too_many");
      }
      const id = randomUUID();
      await tx
        .insertInto("k12_contact_entry")
        .values({
          org_id: caller.ctx.orgId,
          id,
          learner_id: learnerId,
          kind: b.parentId ? "reply" : "note",
          parent_id: b.parentId ?? null,
          author_pid: me.pid,
          author_role: me.role,
          author_name: me.name.slice(0, 120),
          body: b.body,
          on_date: null,
          created_at: new Date(caller.now()),
          hidden_at: null,
          hidden_by: null,
        })
        .execute();
      return { status: 200, body: { ok: true, id }, audit: audit("allowed", { after: { id } }) };
    });
  });

  // ── hide an entry: its author, or the school's administrators ─────────────────────────────
  app.secured("POST", "/v1/contact-book/entries/:id/hide", async (caller, req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const id = String((req.params as { id: string }).id);
    if (!z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    await caller.write<unknown>(`POST /v1/contact-book/entries/${id}/hide`, {}, async (tx) => {
      const audit = (outcome: "allowed" | "denied") => ({
        action: "students:view",
        resource: { step: "contact-hide", entry: id },
        outcome,
      });
      const e = await tx
        .selectFrom("k12_contact_entry")
        .select(["author_pid", "hidden_at"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!e)
        return { status: 404, body: { ok: false, reason: "not_found" }, audit: audit("denied") };
      const admin = caller.ctx.role !== "guardian" && (await academicScope(tx, caller)).all;
      if (e.author_pid !== caller.ctx.principalId && !admin)
        return { status: 403, body: { ok: false, reason: "not_allowed" }, audit: audit("denied") };
      await tx
        .updateTable("k12_contact_entry")
        .set({ hidden_at: new Date(caller.now()), hidden_by: caller.ctx.principalId })
        .where("id", "=", id)
        .execute();
      return { status: 200, body: { ok: true }, audit: audit("allowed") };
    });
  });

  // ── daily notes of a homeroom ──────────────────────────────────────────────────────────────
  const mayHomeroom = async (tx: TenantTx, c: Caller, me: Me, homeroomId: string) => {
    const h = (
      await sql<{
        id: string;
        name: string;
        teacher_id: string | null;
        programme_id: string;
        year_id: string;
      }>`
        select h.id, h.name, h.teacher_id, y.programme_id, h.year_id
          from k12_homeroom h join k12_year y on y.id = h.year_id and y.is_current
         where h.id = ${homeroomId}`.execute(tx)
    ).rows[0];
    if (!h) return null;
    if (me.teacherId && h.teacher_id === me.teacherId) return h;
    const sc = await academicScope(tx, c);
    return sc.all || sc.programmes.has(h.programme_id) ? h : null;
  };
  app.secured("GET", "/v1/contact-book/daily", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send({ error: "not_found" });
    const q = (req.query ?? {}) as { homeroom?: string; date?: string };
    const today = vnDay(caller.now());
    const date = q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) && q.date <= today ? q.date : today;
    const out = await caller.tenant(async (tx): Promise<ContactDailyView | null> => {
      const me = await whoAmI(tx, caller);
      if (!me || !q.homeroom || !z.string().uuid().safeParse(q.homeroom).success) return null;
      const h = await mayHomeroom(tx, caller, me, q.homeroom);
      if (!h) return null;
      const rows = (
        await sql<{ id: string; name: string; note: string | null; entry_id: string | null }>`
          select l.id, l.display_name as name, e.body as note, e.id as entry_id
            from k12_homeroom_member m join learner l on l.id = m.learner_id
            left join k12_contact_entry e on e.learner_id = l.id and e.kind = 'daily'
                 and e.on_date = ${date}::date and e.author_pid = ${me.pid} and e.hidden_at is null
           where m.homeroom_id = ${h.id}
           order by l.display_name`.execute(tx)
      ).rows;
      const seen = new Set(
        (
          await sql<{ entry_id: string }>`
            select r.entry_id from k12_contact_read r
              join k12_contact_entry e on e.id = r.entry_id
              join guardian_link g on g.learner_id = e.learner_id and g.guardian_principal_id = r.principal_id
             where e.id = any(${rows.map((r) => r.entry_id).filter(Boolean).length ? rows.map((r) => r.entry_id).filter(Boolean) : ["00000000-0000-0000-0000-000000000000"]}::uuid[])`.execute(
            tx,
          )
        ).rows.map((r) => r.entry_id),
      );
      return {
        homeroom: { id: h.id, name: h.name },
        date,
        learners: rows.map((r) => ({
          id: r.id,
          name: r.name,
          note: r.note,
          seen: !!r.entry_id && seen.has(r.entry_id),
        })),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });
  const DailyBody = z
    .object({
      homeroomId: z.string().uuid(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      notes: z
        .array(
          z
            .object({ learnerId: z.string().min(1).max(64), body: z.string().trim().max(2000) })
            .strict(),
        )
        .max(80),
    })
    .strict();
  app.secured("POST", "/v1/contact-book/daily", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = DailyBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/contact-book/daily", b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "contact-daily", homeroom: b.homeroomId, date: b.date },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      const me = await whoAmI(tx, caller);
      if (!me) return no("not_allowed", 403);
      const h = await mayHomeroom(tx, caller, me, b.homeroomId);
      if (!h) return no("not_allowed", 403);
      if (b.date > vnDay(caller.now())) return no("future_date");
      const members = new Set(
        (
          await tx
            .selectFrom("k12_homeroom_member")
            .select("learner_id")
            .where("homeroom_id", "=", h.id)
            .execute()
        ).map((m) => m.learner_id),
      );
      if (b.notes.some((n) => !members.has(n.learnerId))) return no("not_in_homeroom");
      let saved = 0;
      const now = new Date(caller.now());
      for (const n of b.notes) {
        const prev = await tx
          .selectFrom("k12_contact_entry")
          .select(["id", "body"])
          .where("learner_id", "=", n.learnerId)
          .where("kind", "=", "daily")
          .where("on_date", "=", b.date)
          .where("author_pid", "=", me.pid)
          .executeTakeFirst();
        if (!n.body) {
          if (prev)
            await tx
              .updateTable("k12_contact_entry")
              .set({ hidden_at: now, hidden_by: me.pid })
              .where("id", "=", prev.id)
              .execute();
          continue;
        }
        if (prev) {
          if (prev.body === n.body) continue;
          await tx
            .updateTable("k12_contact_entry")
            .set({ body: n.body, created_at: now, hidden_at: null, hidden_by: null })
            .where("id", "=", prev.id)
            .execute();
        } else
          await tx
            .insertInto("k12_contact_entry")
            .values({
              org_id: caller.ctx.orgId,
              id: randomUUID(),
              learner_id: n.learnerId,
              kind: "daily",
              parent_id: null,
              author_pid: me.pid,
              author_role: me.role,
              author_name: me.name.slice(0, 120),
              body: n.body,
              on_date: b.date,
              created_at: now,
              hidden_at: null,
              hidden_by: null,
            })
            .execute();
        saved++;
      }
      return {
        status: 200,
        body: { ok: true, saved },
        audit: audit("allowed", { after: { saved } }),
      };
    });
  });

  // ── meetings ────────────────────────────────────────────────────────────────────────────────
  const MeetBody = z
    .object({
      teacherId: z.string().min(1).max(64),
      topic: z.string().trim().min(1).max(300),
      options: z.array(z.string().datetime()).min(1).max(3),
      place: z.string().trim().max(300).optional(),
    })
    .strict();
  app.secured("POST", "/v1/contact-book/:learnerId/meetings", async (caller, req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const learnerId = String((req.params as { learnerId: string }).learnerId);
    const B = MeetBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/contact-book/${learnerId}/meetings`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "contact-meeting", learner: learnerId },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      const me = await whoAmI(tx, caller);
      const side = me && (await sideFor(tx, caller, me, learnerId));
      if (!me || !side) return no("not_found", 404);
      // a guardian asks one of the learner's teachers; a teacher asks the family for themselves
      if (me.role === "staff") return no("teachers_only", 403);
      if (me.role === "teacher" && b.teacherId !== me.teacherId) return no("not_allowed", 403);
      if (!(await teachersOf(tx, learnerId)).some((t) => t.id === b.teacherId))
        return no("not_a_teacher_of_learner");
      if (b.options.some((o) => Date.parse(o) <= caller.now())) return no("option_in_past");
      const id = randomUUID();
      await tx
        .insertInto("k12_contact_meeting")
        .values({
          org_id: caller.ctx.orgId,
          id,
          learner_id: learnerId,
          teacher_id: b.teacherId,
          requested_by_pid: me.pid,
          requested_by_role: me.role === "guardian" ? "guardian" : "teacher",
          requested_by_name: me.name.slice(0, 120),
          topic: b.topic,
          options: b.options,
          state: "requested",
          chosen_at: null,
          place: b.place || null,
          note: null,
          decided_by: null,
          decided_at: null,
          created_at: new Date(caller.now()),
        })
        .execute();
      return { status: 200, body: { ok: true, id }, audit: audit("allowed", { after: { id } }) };
    });
  });
  const DecideBody = z.discriminatedUnion("action", [
    z
      .object({
        action: z.literal("confirm"),
        option: z.number().int().min(0).max(2),
        place: z.string().trim().max(300).optional(),
      })
      .strict(),
    z
      .object({ action: z.literal("decline"), note: z.string().trim().max(1000).optional() })
      .strict(),
    z
      .object({ action: z.literal("cancel"), note: z.string().trim().max(1000).optional() })
      .strict(),
  ]);
  app.secured("POST", "/v1/contact-book/meetings/:id", async (caller, req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ ok: false, reason: "not_found" });
    const id = String((req.params as { id: string }).id);
    const B = DecideBody.safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/contact-book/meetings/${id}`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "contact-meeting", meeting: id, do: b.action },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      const me = await whoAmI(tx, caller);
      const m = await tx
        .selectFrom("k12_contact_meeting as m")
        .innerJoin("teacher as t", "t.id", "m.teacher_id")
        .select([
          "m.learner_id",
          "m.state",
          "m.options",
          "m.requested_by_pid",
          "m.requested_by_role",
          "t.principal_id as teacher_pid",
        ])
        .where("m.id", "=", id)
        .executeTakeFirst();
      const side = me && m && (await sideFor(tx, caller, me, m.learner_id));
      if (!me || !m || !side) return no("not_found", 404);
      const decider =
        m.requested_by_role === "guardian" ? m.teacher_pid === me.pid : side === "family";
      const asker = m.requested_by_pid === me.pid;
      const now = new Date(caller.now());
      if (b.action === "cancel") {
        if (!asker && !decider) return no("not_allowed", 403);
        if (m.state === "declined" || m.state === "cancelled") return no("closed");
        await tx
          .updateTable("k12_contact_meeting")
          .set({
            state: "cancelled",
            chosen_at: null,
            note: b.note || null,
            decided_by: me.pid,
            decided_at: now,
          })
          .where("id", "=", id)
          .execute();
      } else {
        if (!decider) return no("not_allowed", 403);
        if (m.state !== "requested") return no("closed");
        if (b.action === "confirm") {
          const at = (m.options as (Date | string)[])[b.option];
          if (!at) return no("invalid", 400);
          await tx
            .updateTable("k12_contact_meeting")
            .set({
              state: "confirmed",
              chosen_at: new Date(at),
              ...(b.place ? { place: b.place } : {}),
              decided_by: me.pid,
              decided_at: now,
            })
            .where("id", "=", id)
            .execute();
        } else
          await tx
            .updateTable("k12_contact_meeting")
            .set({ state: "declined", note: b.note || null, decided_by: me.pid, decided_at: now })
            .where("id", "=", id)
            .execute();
      }
      return { status: 200, body: { ok: true }, audit: audit("allowed") };
    });
  });
}
