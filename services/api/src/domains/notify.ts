/*
 * Z-1 (OGC-ADR-067): who gets reminders by Zalo, and the log of what was queued and sent.
 *  - A guardian adds their own phone and agrees in OGC (consent "self"), picks the events, or
 *    turns it off. A learner gets reminders only after staff confirmed they are 16 or over; then
 *    they manage theirs the same way.
 *  - Staff record a phone for a guardian or a 16+ learner with how consent was obtained (paper,
 *    Zalo, in person, phone), like the guardian consent of ADR-050, and see the message log.
 *  - Phones are shown masked to everyone but their owner.
 */
import { sql } from "kysely";
import type {
  MyNotifyView,
  NotifyAdminView,
  NotifyCandidate,
  NotifyContact,
  NotifyMessage,
} from "@ogc/contracts";
import type { NotifyContactTable, NotifyEvent, TenantTx } from "../db.js";
import { EVENTS, maskPhone, normalizePhone } from "../notify.js";
import type { Api, Caller } from "../server.js";

const METHODS = ["paper", "zalo", "in_person", "phone"] as const;

const contactView = (c: Omit<NotifyContactTable, "org_id">): NotifyContact => ({
  principalId: c.principal_id,
  role: c.role,
  name: c.name,
  phoneMasked: maskPhone(c.phone),
  events: c.events,
  consentMethod: c.consent_method,
  consentAt: c.consent_at.toISOString(),
  optedOut: !!c.opted_out_at,
});

async function messages(tx: TenantTx, pid?: string): Promise<NotifyMessage[]> {
  let q = tx
    .selectFrom("notify_outbox as o")
    .leftJoin("notify_contact as c", "c.principal_id", "o.principal_id")
    .select(["o.id", "c.name", "o.event", "o.status", "o.created_at", "o.sent_at", "o.last_error"])
    .orderBy("o.created_at", "desc")
    .orderBy("o.id", "desc")
    .limit(pid ? 10 : 60);
  if (pid) q = q.where("o.principal_id", "=", pid);
  return (await q.execute()).map((r) => ({
    id: String(r.id),
    name: r.name ?? "",
    event: r.event,
    status: r.status,
    at: r.created_at.toISOString(),
    sentAt: r.sent_at?.toISOString() ?? null,
    error: r.last_error,
  }));
}

const eventsOf = (v: unknown): NotifyEvent[] | null =>
  Array.isArray(v) && v.every((e) => (EVENTS as unknown[]).includes(e))
    ? [...new Set(v as NotifyEvent[])]
    : null;

async function myName(tx: TenantTx, c: Caller): Promise<string | null> {
  const pid = c.ctx.principalId;
  if (c.ctx.role === "guardian")
    return (
      (
        await tx
          .selectFrom("guardian_link")
          .select("guardian_name")
          .where("guardian_principal_id", "=", pid)
          .executeTakeFirst()
      )?.guardian_name ?? "Phụ huynh"
    );
  if (c.ctx.role === "learner")
    return (
      (
        await tx
          .selectFrom("learner")
          .select("display_name")
          .where("principal_id", "=", pid)
          .executeTakeFirst()
      )?.display_name ?? null
    );
  return null;
}

export function registerNotify(app: Api): void {
  const mine = (tx: TenantTx, pid: string) =>
    tx.selectFrom("notify_contact").selectAll().where("principal_id", "=", pid).executeTakeFirst();

  app.secured("GET", "/v1/me/notify", async (caller, _req, reply) =>
    caller.tenant(async (tx) => {
      if (caller.ctx.role !== "guardian" && caller.ctx.role !== "learner")
        return reply.code(403).send({ error: "not_allowed" });
      const c = await mine(tx, caller.ctx.principalId);
      const out: MyNotifyView = {
        contact: c ? { ...contactView(c), phone: c.phone } : null,
        canSelfRegister: caller.ctx.role === "guardian" || !!c?.age16_by,
        recent: await messages(tx, caller.ctx.principalId),
      };
      return out;
    }),
  );

  type Out =
    { ok: true } | { ok: false; reason: "not_allowed" | "invalid" | "not_found"; detail?: string };
  const write = (
    url: string,
    run: (
      tx: TenantTx,
      c: Caller,
      b: Record<string, unknown>,
      p: Record<string, string>,
      now: Date,
    ) => Promise<Out>,
  ) =>
    app.secured("POST", url, async (caller, req) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const p = req.params as Record<string, string>;
      // the phone number stays out of the idempotency record and the audit log
      await caller.write<Out>(
        `POST ${url}`,
        { params: p, body: { ...b, phone: b.phone ? "•" : undefined } },
        async (tx) => {
          const r = await run(tx, caller, b, p, new Date(caller.now()));
          const status = r.ok
            ? 200
            : r.reason === "invalid"
              ? 422
              : r.reason === "not_found"
                ? 404
                : 403;
          return {
            status,
            body: r,
            audit: {
              action: "notify",
              resource: { url, ...p },
              outcome: r.ok ? ("allowed" as const) : ("denied" as const),
              ...(r.ok ? {} : { reason: r.reason }),
            },
          };
        },
      );
    });

  // Self: a guardian (or a learner staff confirmed 16+) adds or changes their phone, picks events.
  write("/v1/me/notify", async (tx, c, b, _p, now) => {
    if (c.ctx.role !== "guardian" && c.ctx.role !== "learner")
      return { ok: false, reason: "not_allowed" };
    const pid = c.ctx.principalId;
    const cur = await mine(tx, pid);
    if (c.ctx.role === "learner" && !cur?.age16_by)
      return {
        ok: false,
        reason: "not_allowed",
        detail: "ask the center to turn Zalo reminders on for you",
      };
    const events = b.events === undefined ? (cur?.events ?? EVENTS) : eventsOf(b.events);
    if (!events) return { ok: false, reason: "invalid", detail: "unknown event" };
    const phone = b.phone === undefined ? (cur?.phone ?? null) : normalizePhone(b.phone);
    if (!phone)
      return {
        ok: false,
        reason: "invalid",
        detail: "a Vietnamese mobile number, e.g. 0912 345 678",
      };
    const changed = !cur || cur.phone !== phone || !!cur.opted_out_at;
    if (changed && b.consent !== true)
      return { ok: false, reason: "invalid", detail: "consent is required" };
    const name = (await myName(tx, c)) ?? cur?.name ?? "—";
    const consent = changed
      ? { consent_at: now, consent_method: "self" as const, consent_by: pid }
      : {};
    if (cur)
      await tx
        .updateTable("notify_contact")
        .set({ phone, events, opted_out_at: null, updated_at: now, ...consent } as never)
        .where("principal_id", "=", pid)
        .execute();
    else
      await tx
        .insertInto("notify_contact")
        .values({
          org_id: sql`ogc_current_org()`,
          principal_id: pid,
          role: "guardian",
          name,
          phone,
          events,
          updated_at: now,
          ...consent,
        } as never)
        .execute();
    return { ok: true };
  });

  write("/v1/me/notify/off", async (tx, c, _b, _p, now) => {
    const r = await tx
      .updateTable("notify_contact")
      .set({ opted_out_at: now, updated_at: now })
      .where("principal_id", "=", c.ctx.principalId)
      .executeTakeFirst();
    return Number(r.numUpdatedRows) ? { ok: true } : { ok: false, reason: "not_found" };
  });

  // Staff: everyone who can get reminders, and the log.
  app.secured("GET", "/v1/notify", async (caller, _req, reply) =>
    caller.tenant(async (tx) => {
      if (caller.ctx.role !== "staff") return reply.code(403).send({ error: "not_allowed" });
      const contacts = (
        await tx.selectFrom("notify_contact").selectAll().orderBy("name").execute()
      ).map(contactView);
      const have = new Set(contacts.map((c) => c.principalId));
      const links = await tx
        .selectFrom("guardian_link as g")
        .innerJoin("learner as l", "l.id", "g.learner_id")
        .select([
          "g.guardian_principal_id as pid",
          "g.guardian_name as name",
          "l.display_name as child",
        ])
        .execute();
      const guardians = new Map<string, NotifyCandidate>();
      for (const g of links) {
        if (have.has(g.pid)) continue;
        const x = guardians.get(g.pid) ?? {
          principalId: g.pid,
          role: "guardian" as const,
          name: g.name ?? "Phụ huynh",
          detail: "",
        };
        x.detail = x.detail ? `${x.detail}, ${g.child}` : g.child;
        guardians.set(g.pid, x);
      }
      const learners = await sql<{ pid: string; name: string; classes: string | null }>`
        select l.principal_id as pid, l.display_name as name, string_agg(distinct k.name, ', ') as classes
          from learner l left join roster r on r.learner_id = l.id left join class k on k.id = r.class_id
         where l.principal_id is not null group by l.principal_id, l.display_name`.execute(tx);
      const candidates: NotifyCandidate[] = [
        ...[...guardians.values()],
        ...learners.rows
          .filter((l) => !have.has(l.pid))
          .map((l) => ({
            principalId: l.pid,
            role: "learner" as const,
            name: l.name,
            detail: l.classes ?? "",
          })),
      ].sort((a, z) => a.name.localeCompare(z.name));
      const out: NotifyAdminView = { contacts, candidates, recent: await messages(tx) };
      return out;
    }),
  );

  write("/v1/notify/contacts", async (tx, c, b, _p, now) => {
    if (c.ctx.role !== "staff") return { ok: false, reason: "not_allowed" };
    const pid = typeof b.principalId === "string" ? b.principalId : "";
    const phone = normalizePhone(b.phone);
    if (!phone)
      return {
        ok: false,
        reason: "invalid",
        detail: "a Vietnamese mobile number, e.g. 0912 345 678",
      };
    const method = (METHODS as readonly unknown[]).includes(b.method)
      ? (b.method as (typeof METHODS)[number])
      : null;
    if (!method) return { ok: false, reason: "invalid", detail: "how consent was obtained" };
    const events = b.events === undefined ? EVENTS : eventsOf(b.events);
    if (!events) return { ok: false, reason: "invalid", detail: "unknown event" };
    const g = await tx
      .selectFrom("guardian_link")
      .select("guardian_name")
      .where("guardian_principal_id", "=", pid)
      .executeTakeFirst();
    const l = g
      ? null
      : await tx
          .selectFrom("learner")
          .select("display_name")
          .where("principal_id", "=", pid)
          .executeTakeFirst();
    if (!g && !l) return { ok: false, reason: "not_found" };
    if (l && b.age16 !== true)
      return { ok: false, reason: "invalid", detail: "learners get reminders only from 16" };
    const row = {
      role: g ? ("guardian" as const) : ("learner" as const),
      name: g ? (g.guardian_name ?? "Phụ huynh") : l!.display_name,
      phone,
      events,
      consent_at: now,
      consent_method: method,
      consent_by: c.ctx.principalId,
      age16_by: l ? c.ctx.principalId : null,
      opted_out_at: null,
      updated_at: now,
    };
    await tx
      .insertInto("notify_contact")
      .values({ org_id: sql`ogc_current_org()`, principal_id: pid, ...row } as never)
      .onConflict((oc) => oc.columns(["org_id", "principal_id"]).doUpdateSet(row as never))
      .execute();
    return { ok: true };
  });

  write("/v1/notify/contacts/:pid/off", async (tx, c, _b, p, now) => {
    if (c.ctx.role !== "staff") return { ok: false, reason: "not_allowed" };
    const r = await tx
      .updateTable("notify_contact")
      .set({ opted_out_at: now, updated_at: now })
      .where("principal_id", "=", p.pid ?? "")
      .executeTakeFirst();
    return Number(r.numUpdatedRows) ? { ok: true } : { ok: false, reason: "not_found" };
  });
}
