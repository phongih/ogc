/*
 * K12-4b (owner 28/12): conduct ("rèn luyện") of a K-12 school.
 *  - GDPT conduct rating (TT 22/2021): per learner, a term's and the year's rating Tốt / Khá /
 *    Đạt / Chưa đạt with a comment; the homeroom teacher, the programme's coordinator or the
 *    school's administrators rate a homeroom on one screen. GDPT programmes only.
 *  - Behaviour records: positive, concern (open until resolved, with a follow-up), or an IB
 *    learner profile recognition. Written by the school side of the contact book (the learner's
 *    teachers, homeroom teacher, advisers, coordinators, administrators); the author or an
 *    administrator / coordinator resolves, shares, hides. Guardians see the shared records and the
 *    ratings; learners see none of it.
 */
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import {
  BEHAVIOUR_CATEGORIES,
  CONDUCT_RATINGS,
  LEARNER_PROFILE,
  type BehaviourRecord,
  type ConductOverview,
  type ConductRating,
  type ConductRatingsView,
  type LearnerConductView,
} from "@ogc/contracts";
import type { TenantTx } from "../db.js";
import type { Api, Caller } from "../server.js";
import { academicScope } from "./academicScope.js";
import { schoolLearners, sideFor, whoAmI, type Me } from "./contactBook.js";

const VN = 7 * 3600_000;
const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const dateOnly = (d: Date | string) =>
  typeof d === "string"
    ? d.slice(0, 10)
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

type Row = {
  id: string;
  learner_id: string;
  learner_name: string;
  kind: BehaviourRecord["kind"];
  category: string;
  on_date: Date | string;
  body: string;
  follow_up: string | null;
  state: "open" | "resolved" | null;
  shared: boolean;
  author_pid: string;
  author_name: string;
  created_at: Date;
};
const view = (r: Row, me: string): BehaviourRecord => ({
  id: r.id,
  learnerId: r.learner_id,
  learnerName: r.learner_name,
  kind: r.kind,
  category: r.category,
  onDate: dateOnly(r.on_date),
  body: r.body,
  followUp: r.follow_up,
  state: r.state,
  shared: r.shared,
  authorName: r.author_name,
  mine: r.author_pid === me,
  createdAt: new Date(r.created_at).toISOString(),
});
const rows = (tx: TenantTx) =>
  tx
    .selectFrom("k12_behaviour as b")
    .innerJoin("learner as l", "l.id", "b.learner_id")
    .select([
      "b.id",
      "b.learner_id",
      "l.display_name as learner_name",
      "b.kind",
      "b.category",
      "b.on_date",
      "b.body",
      "b.follow_up",
      "b.state",
      "b.shared",
      "b.author_pid",
      "b.author_name",
      "b.created_at",
    ])
    .where("b.hidden_at", "is", null);

/** the homerooms (current years) the caller rates */
async function homeroomsOf(tx: TenantTx, c: Caller, me: Me) {
  const sc = await academicScope(tx, c);
  return (
    await sql<{ id: string; name: string; year_id: string; programme_id: string; preset: string }>`
      select h.id, h.name, h.year_id, y.programme_id, g.preset
        from k12_homeroom h join k12_year y on y.id = h.year_id and y.is_current
        join k12_programme g on g.id = y.programme_id
       where ${sc.all} or h.teacher_id = ${me.teacherId ?? "-"}
          or y.programme_id = any(${sc.programmes.size ? [...sc.programmes] : ["00000000-0000-0000-0000-000000000000"]}::uuid[])
       order by h.name`.execute(tx)
  ).rows;
}

export function registerConduct(app: Api, isK12: (c: Caller) => Promise<boolean>): void {
  const gate = async (c: Caller) =>
    ["teacher", "staff", "guardian"].includes(c.ctx.role) && (await isK12(c));

  // ── overview: recent records (school side), homerooms to rate, or the children ─────────────
  app.secured("GET", "/v1/conduct", async (caller, _req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ error: "not_found" });
    const out = await caller.tenant(async (tx): Promise<ConductOverview | null> => {
      const me = await whoAmI(tx, caller);
      if (!me) return null;
      if (me.role === "guardian")
        return {
          records: [],
          homerooms: [],
          children: (
            await tx
              .selectFrom("guardian_link as g")
              .innerJoin("learner as l", "l.id", "g.learner_id")
              .select(["l.id", "l.display_name as name"])
              .where("g.guardian_principal_id", "=", me.pid)
              .orderBy("l.display_name")
              .execute()
          ).map((x) => ({ id: x.id, name: x.name })),
        };
      const reach = await schoolLearners(tx, caller, me);
      let q = rows(tx);
      if (reach !== null) q = q.where("b.learner_id", "in", reach.size ? [...reach] : ["-"]);
      const recent = await q
        .orderBy(sql`case when b.state = 'open' then 0 else 1 end`)
        .orderBy("b.on_date", "desc")
        .orderBy("b.created_at", "desc")
        .limit(200)
        .execute();
      return {
        records: recent.map((r) => view(r as Row, me.pid)),
        homerooms: (await homeroomsOf(tx, caller, me)).map((h) => ({
          id: h.id,
          name: h.name,
          gdpt: h.preset.startsWith("gdpt_"),
        })),
        children: [],
      };
    });
    return out ?? reply.code(403).send({ error: "not_allowed" });
  });

  // ── a learner's conduct: records (family: shared only) and ratings ─────────────────────────
  app.secured("GET", "/v1/conduct/learners/:learnerId", async (caller, req, reply) => {
    if (!(await gate(caller))) return reply.code(404).send({ error: "not_found" });
    const learnerId = String((req.params as { learnerId: string }).learnerId);
    const out = await caller.tenant(async (tx): Promise<LearnerConductView | null> => {
      const me = await whoAmI(tx, caller);
      const side = me && (await sideFor(tx, caller, me, learnerId));
      if (!me || !side) return null;
      const l = await tx
        .selectFrom("learner")
        .select(["id", "display_name"])
        .where("id", "=", learnerId)
        .executeTakeFirstOrThrow();
      let q = rows(tx).where("b.learner_id", "=", learnerId);
      if (side === "family") q = q.where("b.shared", "=", true);
      const recs = await q.orderBy("b.on_date", "desc").orderBy("b.created_at", "desc").execute();
      const ratings = (
        await sql<{
          term_id: string | null;
          term: string | null;
          year: string;
          rating: ConductRating;
          comment: string | null;
        }>`
          select c.term_id, t.label as term, y.label as year, c.rating, c.comment
            from k12_conduct c join k12_year y on y.id = c.year_id
            left join k12_term t on t.id = c.term_id
           where c.learner_id = ${learnerId}
           order by y.starts_on desc, t.starts_on nulls last`.execute(tx)
      ).rows;
      const hr = (
        await sql<{ name: string }>`
          select h.name from k12_homeroom_member m join k12_homeroom h on h.id = m.homeroom_id
            join k12_year y on y.id = m.year_id and y.is_current
           where m.learner_id = ${learnerId} limit 1`.execute(tx)
      ).rows[0];
      return {
        learner: { id: l.id, name: l.display_name, homeroom: hr?.name ?? null },
        family: side === "family",
        canWrite: side === "school",
        records: recs.map((r) => view(r as Row, me.pid)),
        ratings: ratings.map((r) => ({
          term: r.term_id,
          termLabel: r.term ? `${r.term} · ${r.year}` : r.year,
          rating: r.rating,
          comment: r.comment,
        })),
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });

  // ── a record ────────────────────────────────────────────────────────────────────────────────
  const RecordBody = z
    .object({
      kind: z.enum(["positive", "concern", "profile"]),
      category: z.string().trim().min(1).max(60),
      onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      body: z.string().trim().min(1).max(2000),
      followUp: z.string().trim().max(2000).optional(),
      shared: z.boolean(),
    })
    .strict();
  app.secured("POST", "/v1/conduct/learners/:learnerId/records", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send({ ok: false, reason: "not_found" });
    const learnerId = String((req.params as { learnerId: string }).learnerId);
    const B = RecordBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/conduct/learners/${learnerId}/records`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "behaviour", learner: learnerId, kind: b.kind },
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
      if (!me || side !== "school") return no("not_found", 404);
      const known =
        b.kind === "profile"
          ? (LEARNER_PROFILE as readonly string[]).includes(b.category)
          : (BEHAVIOUR_CATEGORIES as readonly string[]).includes(b.category);
      if (!known) return no("unknown_category");
      if (b.onDate > vnDay(caller.now())) return no("future_date");
      const id = randomUUID();
      const now = new Date(caller.now());
      await tx
        .insertInto("k12_behaviour")
        .values({
          org_id: caller.ctx.orgId,
          id,
          learner_id: learnerId,
          kind: b.kind,
          category: b.category,
          on_date: b.onDate,
          body: b.body,
          follow_up: b.followUp || null,
          state: b.kind === "concern" ? "open" : null,
          shared: b.shared,
          author_pid: me.pid,
          author_name: me.name.slice(0, 120),
          created_at: now,
          updated_at: now,
          hidden_at: null,
        })
        .execute();
      return { status: 200, body: { ok: true, id }, audit: audit("allowed", { after: { id } }) };
    });
  });
  const ActBody = z
    .object({
      action: z.enum(["resolve", "reopen", "share", "unshare", "hide", "follow_up"]),
      followUp: z.string().trim().max(2000).optional(),
    })
    .strict();
  app.secured("POST", "/v1/conduct/records/:id", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send({ ok: false, reason: "not_found" });
    const id = String((req.params as { id: string }).id);
    const B = ActBody.safeParse(req.body);
    if (!B.success || !z.string().uuid().safeParse(id).success)
      return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>(`POST /v1/conduct/records/${id}`, b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "behaviour", record: id, do: b.action },
        outcome,
        ...extra,
      });
      const no = (reason: string, status = 422) => ({
        status,
        body: { ok: false, reason },
        audit: audit("denied", { reason }),
      });
      const me = await whoAmI(tx, caller);
      const r = await tx
        .selectFrom("k12_behaviour")
        .select(["learner_id", "kind", "author_pid", "hidden_at"])
        .where("id", "=", id)
        .executeTakeFirst();
      const side = me && r && !r.hidden_at && (await sideFor(tx, caller, me, r.learner_id));
      if (!me || !r || side !== "school") return no("not_found", 404);
      // the author, or a coordinator of the learner's programme / an administrator
      const sc = await academicScope(tx, caller);
      const reach =
        sc.all || sc.programmes.size
          ? await schoolLearners(tx, caller, { ...me, teacherId: null })
          : new Set<string>();
      const lead = sc.all || (reach !== null && reach.has(r.learner_id));
      if (r.author_pid !== me.pid && !lead) return no("not_allowed", 403);
      if ((b.action === "resolve" || b.action === "reopen") && r.kind !== "concern")
        return no("not_a_concern");
      const now = new Date(caller.now());
      const set =
        b.action === "resolve"
          ? { state: "resolved" as const, ...(b.followUp ? { follow_up: b.followUp } : {}) }
          : b.action === "reopen"
            ? { state: "open" as const }
            : b.action === "share"
              ? { shared: true }
              : b.action === "unshare"
                ? { shared: false }
                : b.action === "hide"
                  ? { hidden_at: now }
                  : { follow_up: b.followUp || null };
      await tx
        .updateTable("k12_behaviour")
        .set({ ...set, updated_at: now })
        .where("id", "=", id)
        .execute();
      return { status: 200, body: { ok: true }, audit: audit("allowed") };
    });
  });

  // ── GDPT conduct ratings of a homeroom ─────────────────────────────────────────────────────
  app.secured("GET", "/v1/conduct/ratings", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send({ error: "not_found" });
    const q = (req.query ?? {}) as { homeroom?: string; term?: string };
    const out = await caller.tenant(async (tx): Promise<ConductRatingsView | null> => {
      const me = await whoAmI(tx, caller);
      if (!me) return null;
      const h = (await homeroomsOf(tx, caller, me)).find((x) => x.id === q.homeroom);
      if (!h) return null;
      const terms = (
        await sql<{ id: string; label: string }>`
          select id, label from k12_term where year_id = ${h.year_id} order by starts_on, ends_on desc`.execute(
          tx,
        )
      ).rows;
      const term = terms.find((t) => t.id === q.term)?.id ?? null;
      const list = (
        await sql<{
          id: string;
          name: string;
          rating: ConductRating | null;
          comment: string | null;
        }>`
          select l.id, l.display_name as name, c.rating, c.comment
            from k12_homeroom_member m join learner l on l.id = m.learner_id
            left join k12_conduct c on c.learner_id = l.id and c.year_id = ${h.year_id}
                 and c.term_id is not distinct from ${term}::uuid
           where m.homeroom_id = ${h.id}
           order by l.display_name`.execute(tx)
      ).rows;
      return {
        homeroom: { id: h.id, name: h.name },
        gdpt: h.preset.startsWith("gdpt_"),
        terms,
        term,
        learners: list,
      };
    });
    return out ?? reply.code(404).send({ error: "not_found" });
  });
  const RatingsBody = z
    .object({
      homeroomId: z.string().uuid(),
      term: z.string().uuid().nullable(),
      rows: z
        .array(
          z
            .object({
              learnerId: z.string().min(1).max(64),
              rating: z.enum(CONDUCT_RATINGS).nullable(),
              comment: z.string().trim().max(2000).optional(),
            })
            .strict(),
        )
        .max(80),
    })
    .strict();
  app.secured("POST", "/v1/conduct/ratings", async (caller, req, reply) => {
    if (!(await gate(caller)) || caller.ctx.role === "guardian")
      return reply.code(404).send({ ok: false, reason: "not_found" });
    const B = RatingsBody.safeParse(req.body);
    if (!B.success) return reply.code(400).send({ ok: false, reason: "invalid" });
    const b = B.data;
    await caller.write<unknown>("POST /v1/conduct/ratings", b, async (tx) => {
      const audit = (outcome: "allowed" | "denied", extra: object = {}) => ({
        action: "students:view",
        resource: { step: "conduct-rating", homeroom: b.homeroomId, term: b.term },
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
      const h = (await homeroomsOf(tx, caller, me)).find((x) => x.id === b.homeroomId);
      if (!h) return no("not_allowed", 403);
      if (!h.preset.startsWith("gdpt_")) return no("not_gdpt");
      if (b.term) {
        const t = await tx
          .selectFrom("k12_term")
          .select("id")
          .where("id", "=", b.term)
          .where("year_id", "=", h.year_id)
          .executeTakeFirst();
        if (!t) return no("not_found", 404);
      }
      const members = new Set(
        (
          await tx
            .selectFrom("k12_homeroom_member")
            .select("learner_id")
            .where("homeroom_id", "=", h.id)
            .execute()
        ).map((m) => m.learner_id),
      );
      if (b.rows.some((r) => !members.has(r.learnerId))) return no("not_in_homeroom");
      const now = new Date(caller.now());
      let saved = 0;
      for (const r of b.rows) {
        await sql`
          delete from k12_conduct where learner_id = ${r.learnerId} and year_id = ${h.year_id}
             and term_id is not distinct from ${b.term}::uuid`.execute(tx);
        if (!r.rating) continue;
        await tx
          .insertInto("k12_conduct")
          .values({
            org_id: caller.ctx.orgId,
            id: randomUUID(),
            learner_id: r.learnerId,
            year_id: h.year_id,
            term_id: b.term,
            rating: r.rating,
            comment: r.comment || null,
            set_by: me.pid,
            set_at: now,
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
}
