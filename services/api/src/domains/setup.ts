/*
 * Setup wizards (OGC-ADR-051, owner 20/12).
 *
 * - Center wizard (org admin): info → rooms → staff → courses & first classes. The answers are a
 *   DRAFT on the server (any device, resume later). "Open" queues ONE `open_center` directory
 *   request and then one `add_class` per planned class; the directory worker applies them in order
 *   (kernel first, then OGC) exactly like other directory changes (ADR-049). OGC never writes the
 *   center itself.
 * - Organization wizard (platform admin only — principals listed in OGC_PLATFORM_ADMINS who are
 *   also org admins): info & public link → brand → first admin → first center. The draft lives in
 *   the platform admin's own organization; "Submit" marks it ready, and the owner provisions it on
 *   the VM (a new organization needs a kernel org login: an operator step, never the web app).
 * Drafts hold no learner data. RLS keeps every row in the caller's organization.
 */
import { randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { IiosClient } from "../iios.js";
import type { Api, Caller } from "../server.js";
import type { TenantTx } from "../db.js";

const grantOf = (req: FastifyRequest) => (req.headers.authorization ?? "").slice(7).trim();
const Label = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const Phone = z.string().trim().regex(/^[0-9 +().-]{0,20}$/);
const Hex = z.string().regex(/^#[0-9a-f]{6}$/);

/** Words nobody may take as a public link: they collide with the app's own paths. */
export const RESERVED_SLUGS = new Set([
  "admin", "api", "app", "apps", "assets", "auth", "help", "icons", "join", "login", "logout",
  "mail", "manifest", "offline", "ogc", "platform", "public", "settings", "setup", "showcase",
  "signin", "signup", "static", "support", "sw", "v1", "www",
]);
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export function slugProblem(s: string): "format" | "reserved" | null {
  if (s.length < 3 || s.length > 30 || !SLUG.test(s)) return "format";
  if (RESERVED_SLUGS.has(s)) return "reserved";
  return null;
}

// ── shapes ──────────────────────────────────────────────────────────────────────────────────
const CenterInfo = z.object({
  name: z.string().trim().min(2).max(80),
  address: z.string().trim().max(200).default(""),
  phone: Phone.default(""),
  hours: z.string().trim().max(120).default(""),
});
const Room = z.object({ name: z.string().trim().min(1).max(40), capacity: z.number().int().min(1).max(200) });
const StaffPick = z.object({ id: Label, duty: z.enum(["manager", "staff", "teacher"]) });
const ClassPlan = z.object({ name: z.string().trim().min(1).max(120), course: Label.optional(), teacher: Label.optional() });

const uniqueBy = <T>(key: (t: T) => string) => (xs: T[]) => new Set(xs.map(key)).size === xs.length;

/** A center wizard ready to open. */
export const CenterPlan = z.object({
  info: CenterInfo,
  rooms: z.array(Room).max(20).default([]).refine(uniqueBy((r) => r.name.toLowerCase()), "duplicate_room"),
  staff: z.array(StaffPick).max(30).default([]).refine(uniqueBy((s) => s.id), "duplicate_staff"),
  courses: z.array(Label).max(20).default([]).refine(uniqueBy((c) => c), "duplicate_course"),
  classes: z.array(ClassPlan).max(10).default([]),
});
/** An organization wizard ready to submit. Its first center has no staff or classes yet: nobody exists. */
export const OrgPlan = z.object({
  info: z.object({
    name: z.string().trim().min(2).max(80),
    slug: z.string().refine((s) => slugProblem(s) === null, "bad_slug"),
    phone: Phone.refine((p) => p.replace(/\D/g, "").length >= 8, "phone_required"),
    taxCode: z.string().trim().regex(/^[0-9]{10}(-[0-9]{3})?$/),
  }),
  brand: z.object({
    primaryColor: Hex,
    accentColor: Hex,
    tagline: z.string().trim().max(120).default(""),
    background: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  }),
  admin: z.object({ name: z.string().trim().min(1).max(120), email: z.string().trim().toLowerCase().email().max(254) }),
  center: z.object({
    info: CenterInfo,
    rooms: z.array(Room).max(20).default([]).refine(uniqueBy((r) => r.name.toLowerCase()), "duplicate_room"),
  }),
});

/** Draft data is saved as typed, step by step: bounded, but not complete. */
const DraftData = z.record(z.unknown()).refine((d) => JSON.stringify(d).length <= 32_000, "too_large");
const Save = z.object({ step: z.number().int().min(0).max(20), data: DraftData });
const Create = z.object({ kind: z.enum(["center", "org"]) });

/** The first problem of a plan, as a stable code + the field path the UI can point at. */
function problemOf(e: z.ZodError): { error: string; path: string } {
  const i = e.issues[0]!;
  const custom = i.code === "custom" ? i.message : null;
  return { error: custom ?? "invalid", path: i.path.join(".") };
}

type DraftRow = {
  id: string;
  kind: "center" | "org";
  step: number;
  data: unknown;
  state: "draft" | "submitted" | "done" | "discarded";
  result: unknown;
  created_by: string;
  updated_at: Date;
  submitted_at: Date | null;
};

const nameOf = (d: DraftRow): string => {
  const data = (d.data ?? {}) as { info?: { name?: unknown } };
  return typeof data.info?.name === "string" ? data.info.name.slice(0, 80) : "";
};

export type PlatformRule = (ctx: { orgId: string; principalId: string; orgAdmin?: boolean }) => boolean;

export function registerSetup(app: Api, iios: IiosClient, platformRule: PlatformRule, platformOrgId?: string): void {
  const isPlatformAdmin = (c: Caller) => platformRule(c.ctx);
  const mayUse = (c: Caller, kind: "center" | "org") => (kind === "org" ? isPlatformAdmin(c) : c.ctx.orgAdmin === true);

  const readDraft = (tx: TenantTx, id: string) =>
    tx
      .selectFrom("setup_draft")
      .select(["id", "kind", "step", "data", "state", "result", "created_by", "updated_at", "submitted_at"])
      .where("id", "=", id)
      .executeTakeFirst() as Promise<DraftRow | undefined>;

  /** A submitted center draft is done once the worker has created the center. */
  async function settle(tx: TenantTx, d: DraftRow): Promise<DraftRow> {
    if (d.kind !== "center" || d.state !== "submitted") return d;
    const center = (d.result as { center?: unknown } | null)?.center;
    if (typeof center !== "string") return d;
    const row = await tx.selectFrom("center").select("id").where("id", "=", center).executeTakeFirst();
    return row ? { ...d, state: "done" } : d;
  }
  const view = (d: DraftRow) => ({
    id: d.id,
    kind: d.kind,
    step: d.step,
    state: d.state,
    name: nameOf(d),
    data: d.data ?? {},
    result: d.result ?? null,
    createdBy: d.created_by,
    updatedAt: new Date(d.updated_at).toISOString(),
    submittedAt: d.submitted_at ? new Date(d.submitted_at).toISOString() : null,
  });

  /** The draft, if it exists, is open and this caller may use its kind; otherwise the reply is sent. */
  async function ownDraft(caller: Caller, tx: TenantTx, id: string) {
    const d = await readDraft(tx, id);
    if (!d || d.state === "discarded" || !mayUse(caller, d.kind)) return null;
    return d;
  }
  const idParam = (req: FastifyRequest) => {
    const id = String((req.params as { id?: string }).id ?? "");
    return z.string().uuid().safeParse(id).success ? id : null;
  };

  // What the wizards need: who may do what, open drafts, and the organization's reference data.
  app.secured("GET", "/v1/setup", async (caller, _req, reply) => {
    if (!caller.ctx.orgAdmin) return reply.code(403).send({ error: "not_admin" });
    return caller.tenant(async (tx) => {
      const kinds: ("center" | "org")[] = isPlatformAdmin(caller) ? ["center", "org"] : ["center"];
      const rows = (await tx
        .selectFrom("setup_draft")
        .select(["id", "kind", "step", "data", "state", "result", "created_by", "updated_at", "submitted_at"])
        .where("kind", "in", kinds)
        .where("state", "in", ["draft", "submitted"])
        .orderBy("updated_at", "desc")
        .limit(20)
        .execute()) as DraftRow[];
      const drafts = await Promise.all(rows.map((r) => settle(tx, r)));
      const centers = await tx
        .selectFrom("center")
        .select(["id", "name", "address", "phone", "hours", "opened_at"])
        .orderBy("name")
        .execute();
      const rooms = await tx.selectFrom("room").select(["center_id", "name", "capacity"]).orderBy("name").execute();
      const staff = await tx.selectFrom("staff_member").select(["principal_id", "display_name", "role"]).orderBy("display_name").execute();
      const teachers = await tx
        .selectFrom("teacher")
        .select(["id", "name"])
        .where("principal_id", "is not", null)
        .orderBy("name")
        .execute();
      const courses = await tx.selectFrom("course").select(["id", "code", "name"]).orderBy("code").execute();
      // UI-6: what each center holds, for its card
      const classes = await tx.selectFrom("class").select(["id", "center_id"]).execute();
      const roster = await tx.selectFrom("roster").select(["class_id", "learner_id"]).execute();
      const countsOf = (centerId: string) => {
        const ids = new Set(classes.filter((k) => k.center_id === centerId).map((k) => k.id));
        return {
          classes: ids.size,
          learners: new Set(roster.filter((r) => ids.has(r.class_id)).map((r) => r.learner_id)).size,
        };
      };
      return {
        platformAdmin: isPlatformAdmin(caller),
        platformOrg: !!platformOrgId && caller.ctx.orgId === platformOrgId,
        drafts: drafts.map((d) => {
          const v = view(d);
          return { id: v.id, kind: v.kind, step: v.step, state: v.state, name: v.name, updatedAt: v.updatedAt, result: v.result };
        }),
        centers: centers.map((c) => ({
          id: c.id,
          name: c.name,
          address: c.address,
          phone: c.phone,
          hours: c.hours,
          openedAt: c.opened_at ? new Date(c.opened_at).toISOString() : null,
          rooms: rooms.filter((r) => r.center_id === c.id).map((r) => ({ name: r.name, capacity: r.capacity })),
          ...countsOf(c.id),
        })),
        people: [
          ...staff.map((s) => ({ id: s.principal_id, name: s.display_name, role: s.role })),
          ...teachers.map((t) => ({ id: t.id, name: t.name, role: "teacher" as const })),
        ],
        courses,
      };
    });
  });

  // Is this public link free? (format, reserved words, taken by an organization or another draft)
  app.secured("GET", "/v1/setup/slug", async (caller, req, reply) => {
    if (!isPlatformAdmin(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    const value = String((req.query as { value?: string }).value ?? "").trim().toLowerCase();
    const except = String((req.query as { draft?: string }).draft ?? "");
    const problem = slugProblem(value);
    if (problem) return { value, ok: false, reason: problem };
    const taken = await caller.tenant((tx) => slugTaken(tx, value, except));
    return { value, ok: !taken, ...(taken ? { reason: "taken" } : {}) };
  });

  async function slugTaken(tx: TenantTx, slug: string, exceptDraft: string): Promise<boolean> {
    if (await tx.selectFrom("public_org").select("slug").where("slug", "=", slug).executeTakeFirst()) return true;
    const others = await tx
      .selectFrom("setup_draft")
      .select(["id", "data"])
      .where("kind", "=", "org")
      .where("state", "in", ["draft", "submitted", "done"])
      .execute();
    return others.some((o) => o.id !== exceptDraft && (o.data as { info?: { slug?: unknown } } | null)?.info?.slug === slug);
  }

  app.secured("POST", "/v1/setup/drafts", async (caller, req, reply) => {
    const b = Create.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "bad_request" });
    if (!mayUse(caller, b.data.kind)) return reply.code(403).send({ error: b.data.kind === "org" ? "not_platform_admin" : "not_admin" });
    await caller.write<unknown>("POST /v1/setup/drafts", b.data, async (tx) => {
      const open = await tx
        .selectFrom("setup_draft")
        .select((e) => e.fn.countAll<string>().as("n"))
        .where("state", "=", "draft")
        .executeTakeFirstOrThrow();
      if (Number(open.n) >= 10)
        return { status: 409, body: { error: "too_many_drafts" }, audit: { action: "setup:draft-create", resource: { kind: b.data.kind }, outcome: "denied", reason: "too_many_drafts" } };
      const id = randomUUID();
      await tx
        .insertInto("setup_draft")
        .values({ org_id: caller.ctx.orgId, id, kind: b.data.kind, data: JSON.stringify({}), result: null, created_by: caller.ctx.principalId, submitted_at: null })
        .execute();
      return { status: 201, body: { id, kind: b.data.kind }, audit: { action: "setup:draft-create", resource: { id, kind: b.data.kind }, outcome: "allowed" } };
    });
  });

  app.secured("GET", "/v1/setup/drafts/:id", async (caller, req, reply) => {
    const id = idParam(req);
    if (!id) return reply.code(400).send({ error: "bad_request" });
    const d = await caller.tenant(async (tx) => {
      const row = await ownDraft(caller, tx, id);
      return row ? settle(tx, row) : null;
    });
    if (!d) return reply.code(404).send({ error: "unknown_draft" });
    return view(d);
  });

  app.secured("PUT", "/v1/setup/drafts/:id", async (caller, req, reply) => {
    const id = idParam(req);
    const b = Save.safeParse(req.body);
    if (!id || !b.success) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`PUT /v1/setup/drafts/${id}`, b.data, async (tx) => {
      const d = await ownDraft(caller, tx, id);
      if (!d) return { status: 404, body: { error: "unknown_draft" }, audit: { action: "setup:draft-save", resource: { id }, outcome: "denied", reason: "unknown_draft" } };
      if (d.state !== "draft")
        return { status: 409, body: { error: "not_a_draft" }, audit: { action: "setup:draft-save", resource: { id }, outcome: "denied", reason: "not_a_draft" } };
      await tx
        .updateTable("setup_draft")
        .set({ step: b.data.step, data: JSON.stringify(b.data.data), updated_at: new Date() })
        .where("id", "=", id)
        .execute();
      return { status: 200, body: { ok: true, step: b.data.step }, audit: { action: "setup:draft-save", resource: { id, kind: d.kind, step: b.data.step }, outcome: "allowed" } };
    });
  });

  app.secured("DELETE", "/v1/setup/drafts/:id", async (caller, req, reply) => {
    const id = idParam(req);
    if (!id) return reply.code(400).send({ error: "bad_request" });
    await caller.write<unknown>(`DELETE /v1/setup/drafts/${id}`, {}, async (tx) => {
      const d = await ownDraft(caller, tx, id);
      if (!d || d.state !== "draft")
        return { status: 404, body: { error: "unknown_draft" }, audit: { action: "setup:draft-discard", resource: { id }, outcome: "denied", reason: "unknown_draft" } };
      await tx.updateTable("setup_draft").set({ state: "discarded", updated_at: new Date() }).where("id", "=", id).execute();
      return { status: 200, body: { ok: true }, audit: { action: "setup:draft-discard", resource: { id, kind: d.kind }, outcome: "allowed" } };
    });
  });

  // Open a center: validate the whole plan, queue the directory changes, mark the draft submitted.
  app.secured("POST", "/v1/setup/drafts/:id/open", async (caller, req, reply) => {
    const id = idParam(req);
    if (!id) return reply.code(400).send({ error: "bad_request" });
    if (!caller.ctx.orgAdmin) return reply.code(403).send({ error: "not_admin" });
    const dir = iios.directory;
    if (!dir) return reply.code(501).send({ error: "directory_not_configured" });
    type Pre = { plan: z.infer<typeof CenterPlan> } | { plan?: undefined; status: number; error: string; path?: string };
    const pre = await caller.tenant(async (tx): Promise<Pre> => {
      const d = await ownDraft(caller, tx, id);
      if (!d || d.kind !== "center") return { error: "unknown_draft", status: 404 };
      if (d.state !== "draft") return { error: "not_a_draft", status: 409 };
      const p = CenterPlan.safeParse(d.data);
      if (!p.success) return { status: 422, ...problemOf(p.error) };
      const plan = p.data;
      const names = await tx.selectFrom("center").select("name").execute();
      if (names.some((n) => n.name.toLowerCase() === plan.info.name.toLowerCase())) return { status: 409, error: "name_taken", path: "info.name" };
      const courses = new Set((await tx.selectFrom("course").select("id").execute()).map((c) => c.id));
      const bad = plan.courses.find((c) => !courses.has(c)) ?? plan.classes.find((k) => k.course && !courses.has(k.course))?.course;
      if (bad) return { status: 422, error: "unknown_course", path: "courses" };
      return { plan };
    });
    if (!pre.plan) return reply.code(pre.status).send({ error: pre.error, ...(pre.path ? { path: pre.path } : {}) });
    const plan = pre.plan;
    const grant = grantOf(req);
    const r = await dir.request(grant, caller.ctx.orgId, "open_center", {
      name: plan.info.name,
      address: plan.info.address,
      phone: plan.info.phone,
      hours: plan.info.hours,
      rooms: plan.rooms,
      staff: plan.staff,
      courses: plan.courses,
    });
    if (!r) return reply.code(503).send({ error: "iios_unavailable" });
    const body = (r.body ?? {}) as { id?: unknown; requestId?: unknown };
    if (r.status !== 200 || typeof body.id !== "string") return reply.code(r.status === 200 ? 502 : r.status).send(r.body);
    const center = body.id;
    const requests: string[] = [String(body.requestId)];
    for (const k of plan.classes) {
      const c = await dir.request(grant, caller.ctx.orgId, "add_class", { name: k.name, center, ...(k.teacher ? { teacher: k.teacher } : {}), ...(k.course ? { course: k.course } : {}) });
      const cb = (c?.body ?? {}) as { requestId?: unknown };
      if (c?.status === 200) requests.push(String(cb.requestId));
    }
    const result = { center, requests, classesQueued: requests.length - 1, classesPlanned: plan.classes.length };
    await caller.write<unknown>(`POST /v1/setup/drafts/${id}/open`, { center }, async (tx) => {
      await tx
        .updateTable("setup_draft")
        .set({ state: "submitted", result: JSON.stringify(result), submitted_at: new Date(), updated_at: new Date() })
        .where("id", "=", id)
        .where("state", "=", "draft")
        .execute();
      return {
        status: 202,
        body: { ok: true, ...result },
        audit: { action: "setup:center-open", resource: { id, center }, outcome: "allowed", after: { rooms: plan.rooms.length, staff: plan.staff.length, courses: plan.courses.length, classes: plan.classes.length } },
      };
    });
  });

  // Submit an organization: validate, check the public link again, mark it ready for provisioning.
  app.secured("POST", "/v1/setup/drafts/:id/submit", async (caller, req, reply) => {
    const id = idParam(req);
    if (!id) return reply.code(400).send({ error: "bad_request" });
    if (!isPlatformAdmin(caller)) return reply.code(403).send({ error: "not_platform_admin" });
    await caller.write<unknown>(`POST /v1/setup/drafts/${id}/submit`, {}, async (tx) => {
      const deny = (status: number, error: string, path?: string) => ({
        status,
        body: { error, ...(path ? { path } : {}) },
        audit: { action: "setup:org-submit", resource: { id }, outcome: "denied" as const, reason: error },
      });
      const d = await ownDraft(caller, tx, id);
      if (!d || d.kind !== "org") return deny(404, "unknown_draft");
      if (d.state !== "draft") return deny(409, "not_a_draft");
      const p = OrgPlan.safeParse(d.data);
      if (!p.success) {
        const e = problemOf(p.error);
        return deny(422, e.error, e.path);
      }
      if (await slugTaken(tx, p.data.info.slug, id)) return deny(409, "slug_taken", "info.slug");
      const result = { slug: p.data.info.slug, name: p.data.info.name };
      await tx
        .updateTable("setup_draft")
        .set({ state: "submitted", data: JSON.stringify(p.data), result: JSON.stringify(result), submitted_at: new Date(), updated_at: new Date() })
        .where("id", "=", id)
        .execute();
      return { status: 202, body: { ok: true, ...result }, audit: { action: "setup:org-submit", resource: { id, slug: result.slug }, outcome: "allowed", after: result } };
    });
  });
}
