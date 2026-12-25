// OGC-ADR-056: the OGC Platform organization — super admins vs school admins, the read-only
// support view (counts in each school's own scope), monitoring, and moving OGC's business data.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { ADMIN_URL, freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const NOVA = "00000000-0000-4000-8000-000000000001"; // here: the OGC Platform organization
const LUMEN = "00000000-0000-4000-8000-000000000002";
const SCHOOL = "4461fc2f-a28a-5c53-8d15-ac5c7132d088";
const ADMIN = "iios-principal-admin-1";
const MOVE = fileURLToPath(new URL("../../../ops/pilot/move-business-to-platform.sql", import.meta.url));

describe.skipIf(!hasPg)("api — OGC Platform organization (ADR-056)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let platform: ReturnType<typeof buildApi>;
  let school: ReturnType<typeof buildApi>;
  let su: pg.Client;

  beforeAll(async () => {
    t = await freshDb();
    const u = new URL(ADMIN_URL);
    u.pathname = `/${t.name}`;
    su = new pg.Client({ connectionString: u.toString() });
    await su.connect();
    await su.query(`
      INSERT INTO public_org (slug, org_id, name) VALUES ('super-youth', '${SCHOOL}', 'Super Youth');
      INSERT INTO center (org_id, id, name, address) VALUES ('${SCHOOL}', 'c1', 'SY Q1', '1 Example St');
      INSERT INTO room (org_id, center_id, name, capacity) VALUES ('${SCHOOL}', 'c1', 'A', 10);
      INSERT INTO learner (org_id, id, principal_id, display_name) VALUES ('${SCHOOL}', 'l1', NULL, 'Private Name'), ('${SCHOOL}', 'l2', NULL, 'Other Name');
      INSERT INTO class (org_id, id, center_id, name) VALUES ('${SCHOOL}', 'k1', 'c1', 'Kids');`);
    ({ app: iios } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    const client = httpIiosClient({ baseUrl: base, clientSecret: SECRET });
    platform = buildApi({ db: t.app, iios: client, platform: { orgId: NOVA, orgName: "OGC Platform" } });
    // the same people, but here NOVA is a school and the platform is another organization
    school = buildApi({ db: t.app, iios: client, platform: { orgId: LUMEN, orgName: "OGC Platform" }, platformAdmins: [ADMIN] });
    await platform.ready();
    await school.ready();
  });
  afterAll(async () => {
    await su?.end();
    await platform?.close();
    await school?.close();
    await iios?.close();
    await t?.drop();
  });

  const grant = async () =>
    (
      (await (
        await fetch(`${base}/v1/dev/grants`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({ principalId: ADMIN, orgId: NOVA }),
        })
      ).json()) as { grant: string }
    ).grant;
  const get = async (a: typeof platform, url: string) =>
    a.inject({ method: "GET", url, headers: { authorization: `Bearer ${await grant()}`, "x-ogc-org": NOVA } });

  it("a super admin is an org admin OF the platform organization; a school admin is not one", async () => {
    expect((await get(platform, "/v1/me/access")).json()).toMatchObject({ platformAdmin: true, platformOrg: true, iiosConsole: true });
    // OGC_PLATFORM_ADMINS no longer makes a school admin a platform admin once the platform org exists
    expect((await get(school, "/v1/me/access")).json()).toMatchObject({ orgAdmin: true, platformAdmin: false, platformOrg: false, iiosConsole: false });
    expect((await get(school, "/v1/iios/status")).statusCode).toBe(403);
    expect((await get(school, "/v1/business")).statusCode).toBe(403);
    expect((await get(school, "/v1/platform/orgs")).statusCode).toBe(403);
    expect((await get(school, "/v1/setup")).json().platformAdmin).toBe(false);
    expect((await get(platform, "/v1/iios/status")).statusCode).toBe(200);
  });

  it("support view: every known school as counts, never a learner's name; the platform itself is not listed", async () => {
    const r = await get(platform, "/v1/platform/orgs");
    expect(r.statusCode).toBe(200);
    const orgs = r.json().orgs as { orgId: string; name: string; overview: Record<string, unknown> }[];
    expect(orgs.map((o) => o.orgId)).toEqual([SCHOOL]);
    expect(orgs[0]).toMatchObject({ name: "Super Youth", overview: { centers: 1, classes: 1, learners: 2, teachers: 0, bankAccount: false, sepay: false } });
    expect(JSON.stringify(r.json())).not.toContain("Private Name");
    const one = (await get(platform, `/v1/platform/orgs/${SCHOOL}`)).json();
    expect(one.centers).toEqual([{ id: "c1", name: "SY Q1", address: "1 Example St", hours: "", openedAt: null, classes: 1, rooms: 1 }]);
    expect((await get(platform, `/v1/platform/orgs/${LUMEN}`)).statusCode).toBe(404);
  });

  it("PK-0: a super admin sets a school's packages; the school reads its own (default Language School)", async () => {
    const put = async (a: typeof platform, org: string, body: unknown) =>
      a.inject({
        method: "PUT",
        url: `/v1/platform/orgs/${org}/packages`,
        headers: {
          authorization: `Bearer ${await grant()}`,
          "x-ogc-org": NOVA,
          "content-type": "application/json",
          "idempotency-key": randomUUID(),
        },
        payload: JSON.stringify(body),
      });
    expect((await get(platform, `/v1/platform/orgs/${SCHOOL}`)).json().packages).toEqual(["language_school"]);
    expect((await put(platform, SCHOOL, { packages: ["k12", "nope"] })).json().reason).toBe("invalid");
    expect((await put(platform, SCHOOL, { packages: [] })).json().reason).toBe("invalid");
    expect((await put(platform, NOVA, { packages: ["k12"] })).json().reason).toBe("invalid"); // not the platform itself
    expect((await put(platform, SCHOOL, { packages: ["language_school", "k12"] })).json()).toEqual({
      ok: true,
      packages: ["language_school", "k12"],
    });
    expect((await get(platform, `/v1/platform/orgs/${SCHOOL}`)).json().packages).toEqual(["language_school", "k12"]);
    // a school admin cannot set packages; a school reads its own row from the platform's record
    expect((await put(school, LUMEN, { packages: ["k12"] })).json().reason).toBe("not_platform_admin");
    expect((await get(platform, "/v1/me/packages")).json()).toEqual({ packages: ["language_school"], maxLearners: null });
    await su.query(
      `INSERT INTO org_package (org_id, customer_org, packages, updated_by, updated_at) VALUES ('${LUMEN}', '${NOVA}', '{k12}', 'test', now())`,
    );
    expect((await get(school, "/v1/me/packages")).json()).toEqual({ packages: ["k12"], maxLearners: null });
    // K12-MB-3a: the school's own learner limit; packages alone keep it; null clears it
    expect((await put(platform, SCHOOL, { packages: ["k12"], maxLearners: 0 })).json().reason).toBe("invalid");
    expect((await put(platform, SCHOOL, { packages: ["k12"], maxLearners: 1300 })).json()).toEqual({
      ok: true,
      packages: ["k12"],
      maxLearners: 1300,
    });
    await put(platform, SCHOOL, { packages: ["k12", "language_school"] });
    expect((await get(platform, `/v1/platform/orgs/${SCHOOL}`)).json().maxLearners).toBe(1300);
    await put(platform, SCHOOL, { packages: ["k12"], maxLearners: null });
    expect((await get(platform, `/v1/platform/orgs/${SCHOOL}`)).json().maxLearners).toBeNull();
  });

  it("monitoring: environment, IIOS, database, payments", async () => {
    const s = (await get(platform, "/v1/platform/system")).json();
    expect(s).toMatchObject({ environment: "staging", backend: "mock", platformOrg: { orgId: NOVA, name: "OGC Platform" }, sepay: { ogcInvoices: false, toCheck: 0 } });
    expect(typeof s.databaseMs).toBe("number");
  });

  it("moves OGC's business data from the school to the platform organization, once", async () => {
    const F = "11111111-1111-4111-8111-111111111111";
    const T = "22222222-2222-4222-8222-222222222222";
    await su.query(`
      INSERT INTO biz_plan (org_id, code, name, price_vnd, max_learners, max_centers, updated_by) VALUES ('${F}', 'basic', 'Cơ bản', 990000, 100, 1, 'x');
      INSERT INTO biz_customer (org_id, customer_org, name, status, plan_code, started_on, created_by) VALUES ('${F}', '${SCHOOL}', 'Super Youth', 'active', 'basic', '2026-12-01', 'x');
      INSERT INTO biz_invoice (org_id, id, number, customer_org, period, plan_code, plan_name, amount_vnd, issued_on, due_on, created_by)
        VALUES ('${F}', '33333333-3333-4333-8333-333333333333', 'OGC-202612-001', '${SCHOOL}', '2026-12', 'basic', 'Cơ bản', 990000, '2026-12-20', '2026-12-27', 'x');
      INSERT INTO biz_bank_txn (org_id, id, provider, provider_id, txn_at, amount_vnd, status, invoice_id)
        VALUES ('${F}', '44444444-4444-4444-8444-444444444444', 'sepay', 1, '2026-12-20 10:00', 990000, 'matched', '33333333-3333-4333-8333-333333333333');
      INSERT INTO biz_settings (org_id, updated_by) VALUES ('${F}', 'x');
      INSERT INTO setup_draft (org_id, id, kind, data, created_by) VALUES ('${F}', '55555555-5555-4555-8555-555555555555', 'org', '{}', 'x'),
                                                                         ('${F}', '66666666-6666-4666-8666-666666666666', 'center', '{}', 'x');`);
    const script = (from: string, to: string) =>
      readFileSync(MOVE, "utf8")
        .replace(/^\\set .*$/m, "")
        .replace(":'from'", `'${from}'`)
        .replace(":'to'", `'${to}'`);
    await su.query(script(F, T));
    const n = async (table: string, org: string, extra = "") => Number((await su.query(`select count(*)::int n from ${table} where org_id = '${org}' ${extra}`)).rows[0].n);
    for (const table of ["biz_plan", "biz_customer", "biz_invoice", "biz_bank_txn", "biz_settings"]) {
      expect(await n(table, T), table).toBe(1);
      expect(await n(table, F), table).toBe(0);
    }
    expect(await n("setup_draft", T, "and kind = 'org'")).toBe(1);
    expect(await n("setup_draft", F, "and kind = 'center'")).toBe(1); // center wizards stay with the school
    await expect(su.query(script(F, T))).rejects.toThrow(/already has business data/);
  });
});
