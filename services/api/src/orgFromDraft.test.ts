// OGC-ADR-051: an organization prepared in the wizard, provisioned with ops/pilot/org-from-draft.mjs
// (OGC SQL applied as the owner role on a migrated database). The new organization's rows are
// visible to the app role under ITS id only, the public link resolves, and the draft is done.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { sql } from "kysely";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";
// @ts-expect-error — plain .mjs tool (no types)
import { idsOf, ogcOf } from "../../../ops/pilot/org-from-draft.mjs";

const PLATFORM = "00000000-0000-4000-8000-000000000001";
const DRAFT = "5b0d3c3e-1111-4222-8333-444455556666";
const data = {
  info: { name: "Sunrise English", slug: "sunrise-english", phone: "0901 234 567", taxCode: "0312345678" },
  brand: { primaryColor: "#1a73e8", accentColor: "#f9ab00", tagline: "Learn every day", background: "dawn" },
  admin: { name: "Owner Example", email: "owner@example.com" },
  center: { info: { name: "Sunrise — Q1", address: "1 Example St", phone: "0900 000 000", hours: "T2–T7" }, rooms: [{ name: "A", capacity: 10 }] },
};
const row = { org_id: PLATFORM, id: DRAFT, kind: "org", state: "submitted", data };

describe.skipIf(!hasPg)("organization provisioned from a wizard draft", () => {
  let t: TestDb;
  let owner: pg.Client;
  const O: string = idsOf(row).orgId;
  beforeAll(async () => {
    t = await freshDb();
    owner = new pg.Client({ connectionString: t.ownerUrl });
    await owner.connect();
    await owner.query(
      `BEGIN; SELECT set_config('app.org_id', '${PLATFORM}', true);
         INSERT INTO setup_draft (org_id, id, kind, step, data, state, result, created_by, submitted_at)
         VALUES ('${PLATFORM}', '${DRAFT}', 'org', 4, '${JSON.stringify(data)}'::jsonb, 'submitted', '{"slug":"sunrise-english"}'::jsonb, 'owner', now());
         COMMIT;`,
    );
    await owner.query(ogcOf(row));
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

  it("the new organization has its center (with details and rooms), admin, brand and default background", async () => {
    const admin = idsOf(row).admin as string;
    expect(await asApp(O, "select id, name, address, phone, hours, opened_by from center")).toEqual([
      { id: "c1", name: "Sunrise — Q1", address: "1 Example St", phone: "0900 000 000", hours: "T2–T7", opened_by: "setup-wizard" },
    ]);
    expect(await asApp(O, "select name, capacity from room")).toEqual([{ name: "A", capacity: 10 }]);
    expect(await asApp(O, "select principal_id, role from staff_member")).toEqual([{ principal_id: admin, role: "admin" }]);
    expect(await asApp(O, "select principal_id, duty from center_staff")).toEqual([{ principal_id: admin, duty: "manager" }]);
    expect(await asApp(O, "select tagline, primary_color, accent_color from brand_profile")).toEqual([
      { tagline: "Learn every day", primary_color: "#1a73e8", accent_color: "#f9ab00" },
    ]);
    expect(await asApp(O, "select background from appearance_setting where principal_id = ''")).toEqual([{ background: { kind: "preset", id: "dawn" } }]);
  });

  it("the public link resolves to it; the platform organization sees none of its rows", async () => {
    expect(await asApp(PLATFORM, "select slug, org_id, name from public_org")).toEqual([{ slug: "sunrise-english", org_id: O, name: "Sunrise English" }]);
    expect(await asApp(PLATFORM, "select id from center")).toEqual([]);
  });

  it("the draft is done with the new org id; re-running changes nothing", async () => {
    const d = await asApp<{ state: string; result: { orgId: string; slug: string } }>(PLATFORM, "select state, result from setup_draft");
    expect(d).toEqual([{ state: "done", result: { slug: "sunrise-english", orgId: O } }]);
    await owner.query(ogcOf(row));
    expect(await asApp(O, "select count(*)::int n from room")).toEqual([{ n: 1 }]);
    expect(await asApp(O, "select count(*)::int n from staff_member")).toEqual([{ n: 1 }]);
  });
});
