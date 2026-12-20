// OGC-ADR-051: setup wizards through the API — server-side drafts, opening a center (queued for the
// directory worker), and the platform admin's organization wizard. Real mock-IIOS over HTTP with an
// in-memory queue; the worker applying `open_center` is tested in services/iios-mock.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildIiosMock } from "@ogc/iios-mock";
import { memoryDirectoryQueue } from "@ogc/iios-mock/directory";
import { CenterPlan, OrgPlan, slugProblem } from "./domains/setup.js";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const NOVA = "00000000-0000-4000-8000-000000000001";
const ADMIN = "iios-principal-admin-1";

const orgPlan = {
  info: { name: "Sunrise English", slug: "sunrise-english", phone: "0901 234 567", taxCode: "0312345678" },
  brand: { primaryColor: "#1a73e8", accentColor: "#f9ab00", tagline: "Learn every day" },
  admin: { name: "Owner Example", email: "Owner@Example.com" },
  center: { info: { name: "Sunrise — Q1", address: "1 Example St", phone: "", hours: "" }, rooms: [{ name: "A", capacity: 10 }] },
};

describe("plans", () => {
  it("public links: lower-case words and dashes, 3–30 characters, no reserved words", () => {
    expect(slugProblem("anh-ngu-london")).toBeNull();
    expect(slugProblem("ab")).toBe("format");
    expect(slugProblem("Anh-Ngu")).toBe("format");
    expect(slugProblem("-x-y")).toBe("format");
    expect(slugProblem("api")).toBe("reserved");
    expect(slugProblem("setup")).toBe("reserved");
  });
  it("a center plan needs a name; rooms and staff are unique", () => {
    expect(CenterPlan.safeParse({ info: { name: "B2" } }).success).toBe(true);
    expect(CenterPlan.safeParse({ info: { name: "" } }).success).toBe(false);
    expect(CenterPlan.safeParse({ info: { name: "B2" }, rooms: [{ name: "A", capacity: 4 }, { name: "a", capacity: 4 }] }).success).toBe(false);
    expect(CenterPlan.safeParse({ info: { name: "B2" }, staff: [{ id: "x", duty: "staff" }, { id: "x", duty: "teacher" }] }).success).toBe(false);
  });
  it("an organization plan: tax code, phone, colours, an admin e-mail", () => {
    expect(OrgPlan.safeParse(orgPlan).success).toBe(true);
    expect(OrgPlan.safeParse({ ...orgPlan, info: { ...orgPlan.info, taxCode: "12" } }).success).toBe(false);
    expect(OrgPlan.safeParse({ ...orgPlan, info: { ...orgPlan.info, slug: "admin" } }).success).toBe(false);
    expect(OrgPlan.safeParse({ ...orgPlan, admin: { name: "X", email: "nope" } }).success).toBe(false);
  });
});

describe.skipIf(!hasPg)("api — setup wizards (ADR-051)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let api: ReturnType<typeof buildApi>;
  let owner: pg.Client;
  const queue = memoryDirectoryQueue();

  beforeAll(async () => {
    t = await freshDb();
    owner = new pg.Client({ connectionString: t.ownerUrl });
    await owner.connect();
    await owner.query(`BEGIN; SELECT set_config('app.org_id', '${NOVA}', true);
      INSERT INTO center (org_id, id, name) VALUES ('${NOVA}', 'c1', 'Branch 1');
      INSERT INTO staff_member (org_id, principal_id, display_name, role) VALUES ('${NOVA}', '${ADMIN}', 'Olivia', 'admin');
      INSERT INTO teacher (org_id, id, principal_id, name) VALUES ('${NOVA}', 't1', 't1', 'Tara');
      INSERT INTO course (org_id, id, code, name) VALUES ('${NOVA}', 'kids-a1', 'KIDS-A1', 'Kids A1');
      COMMIT;`);
    ({ app: iios } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET, directory: { queue } }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    api = buildApi({ db: t.app, iios: httpIiosClient({ baseUrl: base, clientSecret: SECRET }), platformAdmins: [ADMIN] });
    await api.ready();
  });
  afterAll(async () => {
    await owner?.end();
    await api?.close();
    await iios?.close();
    await t?.drop();
  });

  const grantFor = async (principalId: string) =>
    (
      (await (
        await fetch(`${base}/v1/dev/grants`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({ principalId, orgId: NOVA }),
        })
      ).json()) as { grant: string }
    ).grant;
  const as = (grant: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
    api.inject({
      method,
      url,
      headers: { authorization: `Bearer ${grant}`, "x-ogc-org": NOVA, "idempotency-key": crypto.randomUUID() },
      ...(payload ? { payload } : {}),
    });

  it("only an org admin opens centers; only a platform admin prepares organizations", async () => {
    const staff = await grantFor("iios-principal-staff-1");
    expect((await as(staff, "GET", "/v1/setup")).statusCode).toBe(403);
    expect((await as(staff, "POST", "/v1/setup/drafts", { kind: "center" })).statusCode).toBe(403);
    const admin = await grantFor(ADMIN);
    const r = await as(admin, "GET", "/v1/setup");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({
      platformAdmin: true,
      drafts: [],
      centers: [{ id: "c1", name: "Branch 1", address: "", rooms: [] }],
      people: expect.arrayContaining([{ id: ADMIN, name: "Olivia", role: "admin" }, { id: "t1", name: "Tara", role: "teacher" }]),
      courses: [{ id: "kids-a1", code: "KIDS-A1", name: "Kids A1" }],
    });
  });

  it("a center draft is saved step by step, then opened: one open_center request and one add_class per class", async () => {
    const admin = await grantFor(ADMIN);
    const c = await as(admin, "POST", "/v1/setup/drafts", { kind: "center" });
    expect(c.statusCode).toBe(201);
    const id = c.json().id as string;
    // an incomplete plan saves fine, but cannot be opened
    expect((await as(admin, "PUT", `/v1/setup/drafts/${id}`, { step: 0, data: { info: { name: "" } } })).statusCode).toBe(200);
    expect((await as(admin, "POST", `/v1/setup/drafts/${id}/open`)).json()).toEqual({ error: "invalid", path: "info.name" });
    // same name as an existing center
    await as(admin, "PUT", `/v1/setup/drafts/${id}`, { step: 0, data: { info: { name: "branch 1" } } });
    expect((await as(admin, "POST", `/v1/setup/drafts/${id}/open`)).json()).toMatchObject({ error: "name_taken" });
    const data = {
      info: { name: "Branch 2", address: "2 Example St", phone: "0900 000 000", hours: "T2–T7 8:00–21:00" },
      rooms: [{ name: "P1", capacity: 12 }],
      staff: [{ id: ADMIN, duty: "manager" }, { id: "t1", duty: "teacher" }],
      courses: ["kids-a1"],
      classes: [{ name: "Kids A1 — B2", course: "kids-a1", teacher: "t1" }],
    };
    expect((await as(admin, "PUT", `/v1/setup/drafts/${id}`, { step: 3, data })).statusCode).toBe(200);
    const g = await as(admin, "GET", `/v1/setup/drafts/${id}`);
    expect(g.json()).toMatchObject({ id, kind: "center", step: 3, state: "draft", name: "Branch 2", data });

    const o = await as(admin, "POST", `/v1/setup/drafts/${id}/open`);
    expect(o.statusCode).toBe(202);
    const center = o.json().center as string;
    expect(center).toMatch(/^ctr-[0-9a-f]{8}$/);
    expect(o.json()).toMatchObject({ classesQueued: 1, classesPlanned: 1 });
    expect(queue.items.map((r) => [r.kind, r.payload])).toEqual([
      ["open_center", { id: center, name: "Branch 2", address: "2 Example St", phone: "0900 000 000", hours: "T2–T7 8:00–21:00", rooms: data.rooms, staff: data.staff, courses: ["kids-a1"] }],
      ["add_class", { id: expect.stringMatching(/^cls-/), name: "Kids A1 — B2", center, teacher: "t1", course: "kids-a1" }],
    ]);
    // submitted: no more edits, no second open
    expect((await as(admin, "PUT", `/v1/setup/drafts/${id}`, { step: 3, data })).statusCode).toBe(409);
    expect((await as(admin, "POST", `/v1/setup/drafts/${id}/open`)).statusCode).toBe(409);
    expect((await as(admin, "GET", `/v1/setup/drafts/${id}`)).json().state).toBe("submitted");
    // the worker created the center → done
    await owner.query(`BEGIN; SELECT set_config('app.org_id', '${NOVA}', true);
      INSERT INTO center (org_id, id, name) VALUES ('${NOVA}', '${center}', 'Branch 2'); COMMIT;`);
    expect((await as(admin, "GET", `/v1/setup/drafts/${id}`)).json().state).toBe("done");
  });

  it("a draft can be discarded; it is then gone", async () => {
    const admin = await grantFor(ADMIN);
    const id = (await as(admin, "POST", "/v1/setup/drafts", { kind: "center" })).json().id as string;
    expect((await as(admin, "DELETE", `/v1/setup/drafts/${id}`)).statusCode).toBe(200);
    expect((await as(admin, "GET", `/v1/setup/drafts/${id}`)).statusCode).toBe(404);
  });

  it("organization wizard: public link check, submit once, the link is then reserved", async () => {
    const admin = await grantFor(ADMIN);
    expect((await as(admin, "GET", "/v1/setup/slug?value=api")).json()).toEqual({ value: "api", ok: false, reason: "reserved" });
    expect((await as(admin, "GET", "/v1/setup/slug?value=sunrise-english")).json()).toEqual({ value: "sunrise-english", ok: true });
    const id = (await as(admin, "POST", "/v1/setup/drafts", { kind: "org" })).json().id as string;
    await as(admin, "PUT", `/v1/setup/drafts/${id}`, { step: 0, data: { ...orgPlan, info: { ...orgPlan.info, taxCode: "1" } } });
    expect((await as(admin, "POST", `/v1/setup/drafts/${id}/submit`)).json()).toMatchObject({ error: "invalid", path: "info.taxCode" });
    await as(admin, "PUT", `/v1/setup/drafts/${id}`, { step: 3, data: orgPlan });
    const s = await as(admin, "POST", `/v1/setup/drafts/${id}/submit`);
    expect(s.statusCode).toBe(202);
    expect(s.json()).toEqual({ ok: true, slug: "sunrise-english", name: "Sunrise English" });
    // stored normalised (e-mail lower-cased)
    expect((await as(admin, "GET", `/v1/setup/drafts/${id}`)).json().data.admin.email).toBe("owner@example.com");
    expect((await as(admin, "GET", "/v1/setup/slug?value=sunrise-english")).json()).toMatchObject({ ok: false, reason: "taken" });
    // a second organization may not take the same link
    const id2 = (await as(admin, "POST", "/v1/setup/drafts", { kind: "org" })).json().id as string;
    await as(admin, "PUT", `/v1/setup/drafts/${id2}`, { step: 3, data: orgPlan });
    expect((await as(admin, "POST", `/v1/setup/drafts/${id2}/submit`)).json()).toMatchObject({ error: "slug_taken" });
    const list = (await as(admin, "GET", "/v1/setup")).json().drafts as { kind: string; state: string }[];
    expect(list.filter((d) => d.kind === "org").map((d) => d.state).sort()).toEqual(["draft", "submitted"]);
  });

  it("an org admin who is not a platform admin cannot touch organization drafts", async () => {
    const api2 = buildApi({ db: t.app, iios: httpIiosClient({ baseUrl: base, clientSecret: SECRET }) });
    await api2.ready();
    try {
      const r = await api2.inject({
        method: "POST",
        url: "/v1/setup/drafts",
        headers: { authorization: `Bearer ${await grantFor(ADMIN)}`, "x-ogc-org": NOVA, "idempotency-key": crypto.randomUUID() },
        payload: { kind: "org" },
      });
      expect(r.statusCode).toBe(403);
      const s = await api2.inject({ method: "GET", url: "/v1/setup", headers: { authorization: `Bearer ${await grantFor(ADMIN)}`, "x-ogc-org": NOVA } });
      expect(s.json().platformAdmin).toBe(false);
      expect((s.json().drafts as { kind: string }[]).every((d) => d.kind === "center")).toBe(true);
    } finally {
      await api2.close();
    }
  });
});
