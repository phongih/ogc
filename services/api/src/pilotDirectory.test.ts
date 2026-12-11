// The pilot directory in the OGC database (ops/pilot/directory.mjs → OGC SQL, applied as the owner
// role on a fresh migrated database, like the pilot's new database). The application role then
// sees the organization's reference data under RLS — and nothing from another organization.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { sql } from "kysely";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";
// @ts-expect-error — plain .mjs tool (no types)
import { ogcSql, validate } from "../../../ops/pilot/directory.mjs";

const EXAMPLE = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../ops/pilot/example-directory.json", import.meta.url)), "utf8"),
);

describe.skipIf(!hasPg)("pilot directory in the OGC database", () => {
  let t: TestDb;
  let owner: pg.Client;
  beforeAll(async () => {
    t = await freshDb();
    owner = new pg.Client({ connectionString: t.ownerUrl });
    await owner.connect();
    expect(validate(EXAMPLE)).toEqual([]);
    await owner.query(ogcSql(EXAMPLE));
  });
  afterAll(async () => {
    await owner?.end().catch(() => {});
    await t?.drop();
  });

  const asApp = async <T>(orgId: string, q: string): Promise<T[]> =>
    t.app.transaction().execute(async (tx) => {
      await sql`select set_config('app.org_id', ${orgId}, true)`.execute(tx);
      return (await sql.raw<T>(q).execute(tx)).rows;
    });

  it("the app role sees the org's center, class, roster, staff, teacher and guardian link", async () => {
    const O = EXAMPLE.org.id;
    expect(await asApp(O, "select id, name from center")).toEqual([{ id: "c1", name: "Example English — Branch 1" }]);
    expect(await asApp(O, "select id, teacher_id, course_id from class")).toEqual([
      { id: "kids-a1-sat", teacher_id: "teacher-1", course_id: "course-kids-a1" },
    ]);
    expect(await asApp(O, "select class_id, learner_id from roster")).toEqual([{ class_id: "kids-a1-sat", learner_id: "learner-1" }]);
    expect(await asApp(O, "select principal_id, role from staff_member order by principal_id")).toEqual([
      { principal_id: "assistant", role: "staff" },
      { principal_id: "owner", role: "admin" },
    ]);
    expect(await asApp(O, "select id, principal_id from teacher")).toEqual([{ id: "teacher-1", principal_id: "teacher-1" }]);
    expect(await asApp(O, "select id, principal_id from learner")).toEqual([{ id: "learner-1", principal_id: null }]);
    expect(await asApp(O, "select guardian_principal_id, learner_id from guardian_link")).toEqual([
      { guardian_principal_id: "owner-parent", learner_id: "learner-1" },
    ]);
  });

  it("another organization sees none of it", async () => {
    expect(await asApp("00000000-0000-4000-8000-000000000001", "select id from learner")).toEqual([]);
  });

  it("is idempotent", async () => {
    await owner.query(ogcSql(EXAMPLE));
    expect(await asApp(EXAMPLE.org.id, "select count(*)::int n from roster")).toEqual([{ n: 1 }]);
  });
});
