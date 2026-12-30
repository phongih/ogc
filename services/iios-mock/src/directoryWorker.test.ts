// OGC-ADR-049: the directory worker against a real kernel, a real OGC database (all API migrations)
// and a real IIOS database. Starts from the example pilot directory, then queues UI-style changes.
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { dropKernel, installKernel } from "./kernel/install.js";
import { migrate } from "./pgStore.js";
import { pgDirectoryQueue, type RequestKind } from "./directoryQueue.js";
import { processPending, type WorkerPools } from "./directoryWorker.js";
import { KernelDirectory } from "./kernel/client.js";
import { loadKernelOrgs } from "./kernel/dynamic.js";
// @ts-expect-error — plain .mjs tool (no types)
import { kernelSql, loadDirectory, ogcSql } from "../../../ops/pilot/directory.mjs";
// @ts-expect-error — plain .mjs helper (no types)
import { uuid5 } from "../../../ops/iios/gen-seed.mjs";

const ADMIN_URL = process.env.OGC_TEST_PG_ADMIN_URL ?? "";
if (!ADMIN_URL && process.env.CI) throw new Error("OGC_TEST_PG_ADMIN_URL is required in CI");
const EX = loadDirectory(fileURLToPath(new URL("../../../ops/pilot/example-directory.json", import.meta.url)));
const O: string = EX.org.id;
const MIGRATIONS = fileURLToPath(new URL("../../api/migrations/", import.meta.url));
const url = (db: string, user?: string, pw?: string) => {
  const u = new URL(ADMIN_URL);
  u.pathname = `/${db}`;
  if (user) {
    u.username = user;
    u.password = pw ?? "";
  }
  return u.toString();
};

describe.skipIf(!ADMIN_URL)("directory worker (ADR-049)", () => {
  const ogcDb = `ogc_w_${randomBytes(4).toString("hex")}`;
  const iiosDb = `iios_w_${randomBytes(4).toString("hex")}`;
  let w: WorkerPools;
  let queue: ReturnType<typeof pgDirectoryQueue>;

  beforeAll(async () => {
    await installKernel(ADMIN_URL, "dak");
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query("select pg_advisory_lock(40480098)"); // same lock as the API test harness
    try {
      for (const role of ["ogc_owner", "ogc_app"])
        if (!(await admin.query("select 1 from pg_roles where rolname = $1", [role])).rowCount)
          await admin.query(`create role ${role} login password '${role}_test_only' nosuperuser nobypassrls`);
    } finally {
      await admin.query("select pg_advisory_unlock(40480098)");
    }
    await admin.query(`create database ${ogcDb} owner ogc_owner`);
    await admin.query(`create database ${iiosDb}`);
    await admin.end();

    const kernel = new pg.Pool({ connectionString: url("dak"), max: 2 });
    await kernel.query(kernelSql(EX));
    const ogc = new pg.Pool({ connectionString: url(ogcDb, "ogc_owner", "ogc_owner_test_only"), max: 2 });
    for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort())
      await ogc.query(readFileSync(MIGRATIONS + f, "utf8"));
    await ogc.query(ogcSql(EX));
    const iios = new pg.Pool({ connectionString: url(iiosDb), max: 2 });
    await migrate(iios);
    w = { iios, kernel, ogc };
    queue = pgDirectoryQueue(iios);
  }, 180_000);

  afterAll(async () => {
    await Promise.all([w?.iios.end(), w?.kernel.end(), w?.ogc.end()].filter(Boolean));
    if (!ADMIN_URL) return;
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`drop database if exists ${ogcDb} with (force)`);
    await admin.query(`drop database if exists ${iiosDb} with (force)`);
    await admin.end();
    await dropKernel(ADMIN_URL, "dak");
  });

  const run = async (kind: RequestKind, payload: Record<string, unknown>, by = "owner") => {
    await queue.enqueue(O, kind, payload, by);
    const [r] = await processPending(w);
    return r!;
  };
  const ogcRows = async (sql: string) => {
    const c = await w.ogc.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.org_id', $1, true)", [O]);
      const r = await c.query(sql);
      await c.query("commit");
      return r.rows;
    } finally {
      c.release();
    }
  };
  const k1 = async (sql: string, args: unknown[]) => (await w.kernel.query(sql, args)).rows[0];

  it("AR-1: a staff member comes with a role policy (Basic), attached before they can sign in", async () => {
    expect(await run("add_person", {
      id: "stf-basic", role: "staff", name: "Basic Bea", email: "bea@example.com", center: "c1",
      policy: { name: "Basic (no staff access)", rules: [] },
    })).toMatchObject({ state: "applied" });
    const a = (await w.iios.query("select a.policy_ref, p.rules from iios_attachment a join iios_policy p on p.ref = a.policy_ref where a.org_id = $1 and a.principal_id = 'stf-basic'", [O])).rows[0];
    expect(a?.rules).toEqual([]);
    // a policy goes with a staff member only, and must be in the catalogue
    expect(await run("add_person", { id: "tch-pol", role: "teacher", name: "T", email: "t-pol@example.com", policy: { name: "Basic (no staff access)", rules: [] } }))
      .toMatchObject({ state: "rejected", error: "bad_policy" });
    expect(await run("add_person", { id: "stf-bad", role: "staff", name: "S", email: "s-bad@example.com", center: "c1", policy: { name: "X role", rules: [{ action: "root:all" }] } }))
      .toMatchObject({ state: "rejected", error: "bad_policy" });
    expect(await k1("select count(*)::int n from authz.principals where org_id = $1 and principal_id = $2", [O, uuid5("stf-bad")])).toEqual({ n: 0 });
  });

  it("adds a teacher: kernel principal + person, OGC teacher, an open invite", async () => {
    expect(await run("add_person", { id: "tch-ann", role: "teacher", name: "Ann", email: "Ann@Example.com" })).toMatchObject({ state: "applied" });
    expect(await k1("select principal_type, label from authz.principals where org_id = $1 and principal_id = $2", [O, uuid5("tch-ann")]))
      .toEqual({ principal_type: "teacher", label: "tch-ann" });
    expect(await ogcRows("select id, name from teacher where id = 'tch-ann'")).toEqual([{ id: "tch-ann", name: "Ann" }]);
    expect((await w.iios.query("select email from iios_identity_invite where principal_id = 'tch-ann' and consumed_at is null")).rows)
      .toEqual([{ email: "ann@example.com" }]);
  });

  it("refuses: e-mail already in use, id taken, missing e-mail, unknown center, bad role", async () => {
    expect(await run("add_person", { id: "tch-bob", role: "teacher", name: "Bob", email: "ann@example.com" })).toMatchObject({ state: "rejected", error: "email_in_use" });
    expect(await run("add_person", { id: "tch-ann", role: "teacher", name: "X", email: "x@example.com" })).toMatchObject({ error: "id_taken" });
    expect(await run("add_person", { id: "stf-x", role: "staff", name: "X" })).toMatchObject({ error: "email_required" });
    expect(await run("add_person", { id: "stf-x", role: "staff", name: "X", email: "s@example.com", center: "nope" })).toMatchObject({ error: "unknown_center" });
    expect(await run("add_person", { id: "x-1", role: "root", name: "X", email: "r@example.com" })).toMatchObject({ error: "bad_role" });
  });

  it("classes: create with a teacher, enrol a learner, move it to another teacher", async () => {
    expect(await run("add_class", { id: "kids-b", name: "Kids B", center: "c1", teacher: "tch-ann" })).toMatchObject({ state: "applied" });
    expect(await run("add_to_class", { class: "kids-b", learner: "learner-1" })).toMatchObject({ state: "applied" });
    expect(await ogcRows("select class_id, learner_id from roster where class_id = 'kids-b'")).toEqual([{ class_id: "kids-b", learner_id: "learner-1" }]);
    expect(await k1("select count(*)::int n from app.enrollments where org_id = $1 and class_id = $2", [O, uuid5(`class:${O}:kids-b`)])).toEqual({ n: 1 });
    expect(await run("set_class_teacher", { class: "kids-b", teacher: "teacher-1" })).toMatchObject({ state: "applied" });
    expect(await k1(
      "select count(*)::int n from authz.class_assignments where org_id = $1 and class_id = $2 and (valid_to is null or valid_to > now())",
      [O, uuid5(`class:${O}:kids-b`)])).toEqual({ n: 1 });
    expect(await ogcRows("select teacher_id from class where id = 'kids-b'")).toEqual([{ teacher_id: "teacher-1" }]);
    expect(await run("remove_from_class", { class: "kids-b", learner: "learner-1" })).toMatchObject({ state: "applied" });
    expect(await ogcRows("select count(*)::int n from roster where class_id = 'kids-b'")).toEqual([{ n: 0 }]);
    expect(await run("add_to_class", { class: "nope", learner: "learner-1" })).toMatchObject({ error: "unknown_class" });
    // K12-MB-3b: many learners at once, all checked first
    expect(await run("add_to_class_many", { class: "kids-b", learners: ["learner-1", "nobody"] })).toMatchObject({ error: "unknown_learner" });
    expect(await ogcRows("select count(*)::int n from roster where class_id = 'kids-b'")).toEqual([{ n: 0 }]);
    expect(await run("add_to_class_many", { class: "kids-b", learners: ["learner-1", "learner-1"] })).toMatchObject({ state: "applied" });
    expect(await ogcRows("select learner_id from roster where class_id = 'kids-b'")).toEqual([{ learner_id: "learner-1" }]);
    await run("remove_from_class", { class: "kids-b", learner: "learner-1" });
  });

  it("opens a center (ADR-051): kernel center + staff grant, OGC details, rooms, staff, courses; then a class there", async () => {
    expect(await run("open_center", {
      id: "ctr-new1", name: "Example — Branch 2", address: "1 Example St", phone: "0900 000 000", hours: "Mon–Sat 8:00–21:00",
      rooms: [{ name: "R1", capacity: 12 }, { name: "R2", capacity: 8 }],
      staff: [{ id: "assistant", duty: "manager" }, { id: "teacher-1", duty: "teacher" }],
      courses: ["course-kids-a1"],
    })).toMatchObject({ state: "applied" });
    const C = uuid5(`center:${O}:ctr-new1`);
    expect(await k1("select name from app.centers where org_id = $1 and center_id = $2", [O, C])).toEqual({ name: "Example — Branch 2" });
    expect(await k1(
      "select count(*)::int n from authz.staff_center_grants where org_id = $1 and center_id = $2 and staff_id = $3 and valid_to is null",
      [O, C, uuid5("assistant")])).toEqual({ n: 1 });
    expect(await ogcRows("select name, address, phone, hours, opened_by from center where id = 'ctr-new1'"))
      .toEqual([{ name: "Example — Branch 2", address: "1 Example St", phone: "0900 000 000", hours: "Mon–Sat 8:00–21:00", opened_by: "owner" }]);
    expect(await ogcRows("select name, capacity from room where center_id = 'ctr-new1' order by name")).toEqual([{ name: "R1", capacity: 12 }, { name: "R2", capacity: 8 }]);
    expect(await ogcRows("select principal_id, duty from center_staff where center_id = 'ctr-new1' order by principal_id"))
      .toEqual([{ principal_id: "assistant", duty: "manager" }, { principal_id: "teacher-1", duty: "teacher" }]);
    expect(await ogcRows("select course_id from center_course where center_id = 'ctr-new1'")).toEqual([{ course_id: "course-kids-a1" }]);
    // the wizard's first class, queued right after the center
    expect(await run("add_class", { id: "cls-b2", name: "Kids A1 — B2", center: "ctr-new1", teacher: "teacher-1", course: "course-kids-a1" }))
      .toMatchObject({ state: "applied" });
    expect(await ogcRows("select center_id, course_id, teacher_id from class where id = 'cls-b2'"))
      .toEqual([{ center_id: "ctr-new1", course_id: "course-kids-a1", teacher_id: "teacher-1" }]);
  });

  it("refuses a center: same name, a teacher as manager, unknown course, duplicate room, unknown class course", async () => {
    expect(await run("open_center", { id: "ctr-x1", name: "example — branch 2" })).toMatchObject({ error: "name_taken" });
    expect(await run("open_center", { id: "ctr-x2", name: "Branch 3", staff: [{ id: "teacher-1", duty: "manager" }] })).toMatchObject({ error: "unknown_person" });
    expect(await run("open_center", { id: "ctr-x3", name: "Branch 3", courses: ["nope"] })).toMatchObject({ error: "unknown_course" });
    expect(await run("open_center", { id: "ctr-x4", name: "Branch 3", rooms: [{ name: "A", capacity: 5 }, { name: "a", capacity: 5 }] })).toMatchObject({ error: "duplicate_room" });
    expect(await run("add_class", { id: "cls-x", name: "X", center: "c1", course: "nope" })).toMatchObject({ error: "unknown_course" });
    expect(await ogcRows("select count(*)::int n from center where id like 'ctr-x%'")).toEqual([{ n: 0 }]);
  });

  it("provisions an organization from an approved trial sign-up (ADR-057): kernel login, directory, OGC, trial customer, invite — and IIOS serves it without a restart", async () => {
    const NEW = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    const LOGIN = "iios_app_o_t7a1b2c3d4e5f";
    const payload = {
      orgId: NEW,
      login: LOGIN,
      name: "Sunrise English",
      admin: { name: "Lan Tran", email: "Lan@Example.com" },
      center: { name: "Sunrise — Q1", address: "1 Example St", phone: "0901 234 567" },
      trialDays: 14,
    };
    expect(await run("provision_org", payload)).toEqual({ id: expect.any(String), state: "applied" });
    expect(await k1("select org_id from iios.org_roles where role_name = $1", [LOGIN])).toEqual({ org_id: NEW });
    expect(await k1("select count(*)::int n from authz.principal_keys where org_id = $1", [NEW])).toEqual({ n: 1 });
    // OGC: the new school's center, its admin; the trial customer in the requesting (platform) organization
    const inNew = async (q: string) => {
      const c = await w.ogc.connect();
      try {
        await c.query("begin");
        await c.query("select set_config('app.org_id', $1, true)", [NEW]);
        return (await c.query(q)).rows;
      } finally {
        await c.query("commit");
        c.release();
      }
    };
    expect(await inNew("select id, name, address from center")).toEqual([{ id: "ctr-7a1b2c3d4e5f", name: "Sunrise — Q1", address: "1 Example St" }]);
    expect(await inNew("select role from staff_member")).toEqual([{ role: "admin" }]);
    expect(await ogcRows("select status, plan_code, contact_email, trial_ends_on - started_on as days from biz_customer where customer_org = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'"))
      .toEqual([{ status: "trial", plan_code: "dung-thu", contact_email: "lan@example.com", days: 14 }]);
    expect((await w.iios.query("select email from iios_identity_invite where org_id = $1 and consumed_at is null", [NEW])).rows).toEqual([{ email: "lan@example.com" }]);
    // the running IIOS picks the login up from iios_kernel_org and resolves the new admin through it
    const au = new URL(ADMIN_URL);
    const dir = new KernelDirectory({ host: au.hostname, port: Number(au.port || 5432), database: "dak", orgs: new Map() });
    try {
      expect(await loadKernelOrgs(w.iios, dir)).toEqual([NEW]);
      expect(dir.roleOf(NEW)).toBe(LOGIN);
      expect(await dir.resolve(NEW, `adm-${NEW.replace(/-/g, "").slice(0, 8)}`)).toEqual({ role: "staff", orgAdmin: true });
      expect(await loadKernelOrgs(w.iios, dir)).toEqual([]); // once
    } finally {
      await dir.close();
    }
    // running it again changes nothing
    expect(await run("provision_org", payload)).toMatchObject({ state: "applied" });
    expect(await k1("select count(*)::int n from iios.org_roles where org_id = $1", [NEW])).toEqual({ n: 1 });
    // another login may not take the organization
    expect(await run("provision_org", { ...payload, login: "iios_app_o_tother" })).toMatchObject({ state: "rejected" });
  });

  it("a guardian who is the same person as the owner: one person in the kernel, a claim waiting for D-14", async () => {
    expect(await run("add_person", {
      id: "gdn-own2", role: "guardian", name: "Owner again", email: "owner.second@example.com",
      samePersonAs: "owner", learners: ["learner-1"],
    })).toMatchObject({ state: "applied" });
    const persons = (await w.kernel.query(
      "select principal_id, person_id from authz.principal_persons where org_id = $1 and principal_id = any($2)",
      [O, [uuid5("owner"), uuid5("gdn-own2")]])).rows;
    expect(new Set(persons.map((r) => r.person_id)).size).toBe(1);
    expect((await queue.claims(O)).find((c) => c.guardian === "gdn-own2")).toMatchObject({ learner: "learner-1", verifiedAt: null });
    // no verified kernel link yet → the OGC mirror is refused; the guardian sees nothing of the child
    expect(await run("link_guardian_ogc", { guardian: "gdn-own2", learner: "learner-1" })).toMatchObject({ error: "link_not_verified" });
    expect(await ogcRows("select count(*)::int n from guardian_link where guardian_principal_id = 'gdn-own2'")).toEqual([{ n: 0 }]);
  });

  it("GU-1: an existing parent claims a sibling (a new learner); claims wait for D-14; refusals", async () => {
    expect(await run("add_person", { id: "gdn-fam", role: "guardian", name: "Mẹ Bin", email: "me.bin@example.com", learners: ["learner-1"] }))
      .toMatchObject({ state: "applied" });
    expect(await run("add_person", { id: "lrn-sib", role: "learner", name: "Bin em" })).toMatchObject({ state: "applied" });
    expect(await run("claim_guardian", { guardian: "gdn-fam", learners: ["lrn-sib", "learner-1"] })).toMatchObject({ state: "applied" });
    const mine = (await queue.claims(O)).filter((c) => c.guardian === "gdn-fam");
    expect(mine.map((c) => c.learner).sort()).toEqual(["learner-1", "lrn-sib"]);
    expect(mine.every((c) => c.verifiedAt === null)).toBe(true);
    expect(await run("claim_guardian", { guardian: "learner-1", learners: ["lrn-sib"] })).toMatchObject({ error: "unknown_guardian" });
    expect(await run("claim_guardian", { guardian: "gdn-fam", learners: ["nobody"] })).toMatchObject({ error: "unknown_learner" });
    expect(await run("claim_guardian", { guardian: "gdn-fam", learners: [] })).toMatchObject({ error: "guardian_needs_learner" });
  });

  it("at most 15 learners (ADR-046), 400 with the K-12 package (ADR-084)", async () => {
    const have = Number((await k1("select count(*)::int n from app.learners where org_id = $1", [O])).n);
    for (let i = have; i < 15; i++)
      expect(await run("add_person", { id: `lrn-${i}`, role: "learner", name: `L${i}` })).toMatchObject({ state: "applied" });
    expect(await run("add_person", { id: "lrn-16", role: "learner", name: "One too many" })).toMatchObject({ error: "learner_cap" });
    // K12-1 (ADR-084): a school with the K-12 package may have up to 400
    const c = await w.ogc.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.org_id', $1, true)", ["99999999-9999-4999-8999-999999999999"]);
      await c.query(
        "INSERT INTO org_package (org_id, customer_org, packages, updated_by, updated_at) VALUES ($1, $2, '{k12}', 'test', now())",
        ["99999999-9999-4999-8999-999999999999", O],
      );
      await c.query("COMMIT");
    } finally {
      c.release();
    }
    expect(await run("add_person", { id: "lrn-16", role: "learner", name: "Now allowed" })).toMatchObject({ state: "applied" });
    // K12-MB-3a: the school's own limit, set by a super admin, comes first
    const n = Number((await k1("select count(*)::int n from app.learners where org_id = $1", [O])).n);
    const d = await w.ogc.connect();
    try {
      await d.query("BEGIN");
      await d.query("SELECT set_config('app.org_id', $1, true)", ["99999999-9999-4999-8999-999999999999"]);
      await d.query("UPDATE org_package SET max_learners = $2 WHERE customer_org = $1", [O, n]);
      await d.query("COMMIT");
    } finally {
      d.release();
    }
    expect(await run("add_person", { id: "lrn-17", role: "learner", name: "Over the own limit" })).toMatchObject({ error: "learner_cap" });
  });

  it("deactivating ends the teacher's assignments and sign-in; nobody deactivates themself", async () => {
    expect(await run("deactivate_person", { id: "tch-ann" })).toMatchObject({ state: "applied" });
    expect(await k1(
      "select count(*)::int n from authz.class_assignments where org_id = $1 and teacher_id = $2 and (valid_to is null or valid_to > now())",
      [O, uuid5("tch-ann")])).toEqual({ n: 0 });
    expect((await w.iios.query("select count(*)::int n from iios_identity_invite where principal_id = 'tch-ann' and consumed_at is null")).rows[0].n).toBe(0);
    // owner 24/12: the removal is recorded in OGC so the Members page leaves them out
    expect(await ogcRows("select principal_id from member_removed where principal_id = 'tch-ann'")).toEqual([{ principal_id: "tch-ann" }]);
    expect(await run("deactivate_person", { id: "owner" }, "owner")).toMatchObject({ error: "cannot_deactivate_self" });
    // owner 30/12: blocked at once (grants already issued no longer resolve), with the e-mail kept
    expect((await w.iios.query("select email from iios_principal_block where principal_id = 'tch-ann'")).rows).toHaveLength(1);
  });

  it("restoring access brings the classes back, lifts the block and invites the e-mail again", async () => {
    expect(await run("reactivate_person", { id: "tch-cy" })).toMatchObject({ error: "not_removed" });
    expect(await run("reactivate_person", { id: "tch-ann" })).toMatchObject({ state: "applied" });
    expect(await k1(
      "select count(*)::int n from authz.class_assignments where org_id = $1 and teacher_id = $2 and (valid_to is null or valid_to > now())",
      [O, uuid5("tch-ann")])).not.toEqual({ n: 0 });
    expect((await w.iios.query("select count(*)::int n from iios_principal_block where principal_id = 'tch-ann'")).rows[0].n).toBe(0);
    expect(await ogcRows("select principal_id from member_removed where principal_id = 'tch-ann'")).toEqual([]);
    const inv = (await w.iios.query("select count(*)::int n from iios_identity_invite where principal_id = 'tch-ann' and consumed_at is null")).rows[0].n;
    expect(inv).toBe(1);
  });

  it("the queue keeps every request with its outcome", async () => {
    const list = await queue.list(O, 200);
    expect(list.length).toBeGreaterThan(10);
    expect(list.every((r) => r.state !== "pending")).toBe(true);
  });
});
