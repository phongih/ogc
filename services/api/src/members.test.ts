// OGC-ADR-049 (U2): user management through the API — members view, queued changes, guardian
// verification relayed to IIOS. Real mock-IIOS over HTTP with an in-memory queue; the worker and
// the kernel path are tested in services/iios-mock.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildIiosMock } from "@ogc/iios-mock";
import { memoryDirectoryQueue } from "@ogc/iios-mock/directory";
import { memoryCenterConsents, memoryConsentTexts } from "@ogc/iios-mock/consent";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const NOVA = "00000000-0000-4000-8000-000000000001";

describe.skipIf(!hasPg)("api — user management (ADR-049)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let api: ReturnType<typeof buildApi>;
  const queue = memoryDirectoryQueue();
  const center = memoryCenterConsents();
  let verdict = "ok";
  const verified: string[] = [];

  beforeAll(async () => {
    t = await freshDb();
    const o = new pg.Client({ connectionString: t.ownerUrl });
    await o.connect();
    await o.query(`BEGIN; SELECT set_config('app.org_id', '${NOVA}', true);
      INSERT INTO center (org_id, id, name) VALUES ('${NOVA}', 'c1', 'Branch 1');
      INSERT INTO staff_member (org_id, principal_id, display_name, role) VALUES ('${NOVA}', 'iios-principal-admin-1', 'Olivia', 'admin');
      INSERT INTO teacher (org_id, id, principal_id, name) VALUES ('${NOVA}', 't1', 'iios-principal-teacher-1', 'Tara');
      INSERT INTO learner (org_id, id, principal_id, display_name) VALUES ('${NOVA}', 'kid-1', NULL, 'Kid One');
      INSERT INTO class (org_id, id, center_id, name, teacher_id) VALUES ('${NOVA}', 'k1', 'c1', 'Kids 1', 't1');
      INSERT INTO roster (org_id, class_id, learner_id) VALUES ('${NOVA}', 'k1', 'kid-1');
      COMMIT;`);
    await o.end();
    queue.claimRows.push({
      orgId: NOVA,
      guardian: "gdn-mai",
      learner: "kid-1",
      claimedBy: "x",
      verifiedAt: null,
      verifiedBy: null,
      guardianName: "Mai Tran",
    });
    ({ app: iios } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
      identities: {
        async invite() {
          return { ok: true as const };
        },
        async signIn() {
          return null;
        },
        async states() {
          return [
            { principal: "iios-principal-admin-1", email: "olivia@x.vn", state: "linked" as const },
          ];
        },
      },
      consent: {
        kernel: {
          async hasConsent() {
            return false;
          },
          async recordConsent() {
            return false;
          },
        },
        texts: memoryConsentTexts([
          { orgId: NOVA, purpose: "ogc.platform", version: "v1", body: "text" },
        ]),
        center,
      },
      directory: {
        queue,
        verifier: {
          async verifyGuardianLink(_o, staff, guardian, learner) {
            if (verdict === "ok") verified.push(`${staff}:${guardian}:${learner}`);
            return verdict;
          },
        },
      },
    }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    api = buildApi({ db: t.app, iios: httpIiosClient({ baseUrl: base, clientSecret: SECRET }) });
    await api.ready();
  });
  afterAll(async () => {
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
  const as = (grant: string, method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
    api.inject({
      method,
      url,
      headers: {
        authorization: `Bearer ${grant}`,
        "x-ogc-org": NOVA,
        "idempotency-key": crypto.randomUUID(),
      },
      ...(payload ? { payload } : {}),
    });

  it("the admin sees members (with sign-in state and classes), classes and centers", async () => {
    const r = await as(await grantFor("iios-principal-admin-1"), "GET", "/v1/admin/members");
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.centers).toEqual([{ id: "c1", name: "Branch 1" }]);
    expect(b.members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "iios-principal-admin-1",
          role: "admin",
          email: "olivia@x.vn",
          signIn: "linked",
        }),
        expect.objectContaining({ id: "t1", role: "teacher", classes: ["k1"], signIn: "none" }),
        expect.objectContaining({ id: "kid-1", role: "learner", classes: ["k1"] }),
        expect.objectContaining({
          id: "gdn-mai",
          name: "Mai Tran",
          role: "guardian",
          children: [{ learner: "kid-1", name: "Kid One", verified: false }],
        }),
      ]),
    );
    expect(b.classes).toEqual([
      { id: "k1", name: "Kids 1", center: "c1", teacher: "t1", learners: ["kid-1"] },
    ]);
  });

  it("changes are validated, then queued with a server-chosen id and the admin as requester", async () => {
    const g = await grantFor("iios-principal-admin-1");
    const r = await as(g, "POST", "/v1/admin/directory", {
      kind: "add_person",
      payload: { role: "teacher", name: "Ann", email: "ann@x.vn" },
    });
    expect(r.statusCode).toBe(202);
    expect(r.json()).toMatchObject({ ok: true, id: expect.stringMatching(/^tch-[0-9a-f]{8}$/) });
    expect(queue.items.at(-1)).toMatchObject({
      kind: "add_person",
      requestedBy: "iios-principal-admin-1",
      state: "pending",
    });
    for (const bad of [
      { kind: "add_person", payload: { role: "root", name: "X" } },
      { kind: "add_person", payload: { role: "teacher", name: "", email: "a@x.vn" } },
      { kind: "add_person", payload: { role: "teacher", name: "X", email: "not-an-email" } },
      { kind: "link_guardian_ogc", payload: { guardian: "g", learner: "l" } },
      { kind: "add_to_class", payload: { class: "K1 ; drop", learner: "kid-1" } },
    ])
      expect(
        (await as(g, "POST", "/v1/admin/directory", bad)).statusCode,
        JSON.stringify(bad),
      ).toBe(400);
    const c = await as(g, "POST", "/v1/admin/directory", {
      kind: "add_class",
      payload: { name: "Kids 2", center: "c1" },
    });
    expect(c.json().id).toMatch(/^cls-[0-9a-f]{8}$/);
  });

  it("AR-2: a new staff member is queued with the Basic policy and starts with no role", async () => {
    const g = await grantFor("iios-principal-admin-1");
    const r = await as(g, "POST", "/v1/admin/directory", {
      kind: "add_person",
      payload: { role: "staff", name: "Sue", email: "sue@x.vn", center: "c1" },
    });
    expect(r.statusCode).toBe(202);
    const id = r.json().id as string;
    expect(queue.items.at(-1)).toMatchObject({
      kind: "add_person",
      payload: { role: "staff", policy: { name: "Basic (no staff access)", rules: [] } },
    });
    const o = new pg.Client({ connectionString: t.ownerUrl });
    await o.connect();
    await o.query(`BEGIN; SELECT set_config('app.org_id', '${NOVA}', true)`);
    const rows = (
      await o.query("select roles, centers from staff_access where principal_id = $1", [id])
    ).rows;
    await o.query("COMMIT");
    await o.end();
    expect(rows).toEqual([{ roles: [], centers: [] }]);
    // a teacher gets no policy
    await as(g, "POST", "/v1/admin/directory", {
      kind: "add_person",
      payload: { role: "teacher", name: "Tom", email: "tom@x.vn" },
    });
    expect((queue.items.at(-1)!.payload as Record<string, unknown>).policy).toBeUndefined();
  });

  it("owner 02/01: a parent's mobile, typed when adding the parent or on their card", async () => {
    const g = await grantFor("iios-principal-admin-1");
    const phones = async () => {
      const o = new pg.Client({ connectionString: t.ownerUrl });
      await o.connect();
      await o.query(`BEGIN; SELECT set_config('app.org_id', '${NOVA}', true)`);
      const rows = (
        await o.query("select guardian, phone, source from k12_guardian_phone order by guardian")
      ).rows;
      const audits = (
        await o.query("select resource::text as r from audit_event where action = 'phone:set'")
      ).rows;
      await o.query("COMMIT");
      await o.end();
      return { rows, audits: audits.map((x) => x.r as string) };
    };
    const bad = await as(g, "POST", "/v1/admin/directory", {
      kind: "add_person",
      payload: {
        role: "guardian",
        name: "Mai",
        email: "mai2@x.vn",
        learners: ["l1"],
        phone: "call me",
      },
    });
    expect(bad.json()).toEqual({ error: "bad_phone" });
    expect(
      (
        await as(g, "POST", "/v1/admin/directory", {
          kind: "add_person",
          payload: { role: "teacher", name: "Tim", email: "tim@x.vn", phone: "0912345678" },
        })
      ).statusCode,
    ).toBe(400);
    const r = await as(g, "POST", "/v1/admin/directory", {
      kind: "add_person",
      payload: {
        role: "guardian",
        name: "Mai",
        email: "mai2@x.vn",
        learners: ["l1"],
        phone: "+84 912-345-678",
      },
    });
    expect(r.statusCode).toBe(202);
    const id = r.json().id as string;
    // IIOS never gets the number
    expect(queue.items.at(-1)!.payload).not.toHaveProperty("phone");
    let p = await phones();
    expect(p.rows).toContainEqual({ guardian: id, phone: "+84912345678", source: "manual" });
    expect(p.audits.join()).not.toContain("912");
    // on the card: change, then remove
    expect(
      (await as(g, "PUT", `/v1/admin/guardians/${id}/phone`, { phone: "0987 654 321" })).json(),
    ).toEqual({
      ok: true,
      phoneMasked: expect.stringContaining("321"),
    });
    p = await phones();
    expect(p.rows.find((x) => x.guardian === id)?.phone).toBe("0987654321");
    expect(
      (await as(g, "PUT", `/v1/admin/guardians/${id}/phone`, { phone: "12" })).statusCode,
    ).toBe(400);
    expect(
      (await as(g, "PUT", `/v1/admin/guardians/${id}/phone`, { phone: null })).statusCode,
    ).toBe(200);
    expect((await phones()).rows.find((x) => x.guardian === id)).toBeUndefined();
    // only the org admin
    const staff = await grantFor("iios-principal-staff-1");
    expect(
      (await as(staff, "PUT", `/v1/admin/guardians/${id}/phone`, { phone: "0912345678" }))
        .statusCode,
    ).toBe(403);
  });

  it("a person whose access was removed is no longer listed (their rows stay)", async () => {
    const g = await grantFor("iios-principal-admin-1");
    const before = (await as(g, "GET", "/v1/admin/members")).json() as {
      members: { id: string }[];
    };
    expect(before.members.map((m) => m.id)).toContain("t1");
    const o = new pg.Client({ connectionString: t.ownerUrl });
    await o.connect();
    await o.query(`begin; select set_config('app.org_id', '${NOVA}', true);
      insert into member_removed (org_id, principal_id) values ('${NOVA}', 'iios-principal-teacher-1'); commit;`);
    const after = (await as(g, "GET", "/v1/admin/members")).json() as {
      members: { id: string }[];
      classes: { teacher: string }[];
    };
    expect(after.members.map((m) => m.id)).not.toContain("t1");
    expect(after.classes[0]!.teacher).toBe("t1"); // the class keeps its history
    await o.query(
      `begin; select set_config('app.org_id', '${NOVA}', true); delete from member_removed; commit;`,
    );
    await o.end();
    // owner 30/12: "Restore access" goes to the queue like the removal
    expect(
      (
        await as(g, "POST", "/v1/admin/directory", {
          kind: "reactivate_person",
          payload: { id: "t1" },
        })
      ).statusCode,
    ).toBe(202);
    expect(queue.items.at(-1)).toMatchObject({ kind: "reactivate_person", payload: { id: "t1" } });
  });

  it("non-admins cannot see or change members", async () => {
    const s = await grantFor("iios-principal-teacher-1");
    expect((await as(s, "GET", "/v1/admin/members")).statusCode).toBe(403);
    expect(
      (
        await as(s, "POST", "/v1/admin/directory", {
          kind: "deactivate_person",
          payload: { id: "t1" },
        })
      ).statusCode,
    ).toBe(403);
  });

  it("guardian verification: staff only; the kernel's refusal comes back; success mirrors into OGC via the queue", async () => {
    const teacher = await grantFor("iios-principal-teacher-1");
    expect(
      (
        await as(teacher, "POST", "/v1/admin/guardians/verify", {
          guardian: "gdn-mai",
          learner: "kid-1",
          evidence: "met in person",
        })
      ).statusCode,
    ).toBe(403);
    const staff = await grantFor("iios-principal-staff-1");
    verdict = "AZ_SELF_VERIFY";
    const self = await as(staff, "POST", "/v1/admin/guardians/verify", {
      guardian: "gdn-mai",
      learner: "kid-1",
      evidence: "met in person",
    });
    expect([self.statusCode, self.json()]).toEqual([
      403,
      { error: "self_verify", code: "AZ_SELF_VERIFY" },
    ]);
    verdict = "ok";
    const ok = await as(staff, "POST", "/v1/admin/guardians/verify", {
      guardian: "gdn-mai",
      learner: "kid-1",
      evidence: "met in person",
    });
    expect(ok.json()).toEqual({ ok: true });
    expect(verified).toEqual(["iios-principal-staff-1:gdn-mai:kid-1"]);
    expect(queue.claimRows[0]!.verifiedBy).toBe("iios-principal-staff-1");
    expect(queue.items.at(-1)).toMatchObject({
      kind: "link_guardian_ogc",
      payload: { guardian: "gdn-mai", learner: "kid-1" },
    });
  });

  it("staff record a parent's consent for a learner (no parent account); it shows on the member and can be withdrawn (ADR-050)", async () => {
    const admin = await grantFor("iios-principal-admin-1");
    const teacher = await grantFor("iios-principal-teacher-1");
    const body = {
      learner: "kid-1",
      method: "zalo",
      guardianName: "Mẹ của Kid",
      note: "tin nhắn 18/12",
    };
    expect((await as(teacher, "POST", "/v1/admin/consents", body)).statusCode).toBe(403);
    expect(
      (await as(admin, "POST", "/v1/admin/consents", { ...body, method: "email" })).statusCode,
    ).toBe(400);
    const r = await as(admin, "POST", "/v1/admin/consents", body);
    expect(r.statusCode).toBe(200);
    expect(center.rows).toEqual([
      expect.objectContaining({
        learner: "kid-1",
        method: "zalo",
        recordedBy: "iios-principal-admin-1",
      }),
    ]);
    const m = (await as(admin, "GET", "/v1/admin/members")).json();
    expect(m.members.find((x: { id: string }) => x.id === "kid-1").consent).toEqual({
      parent: false,
      center: expect.objectContaining({ method: "zalo", guardianName: "Mẹ của Kid" }),
    });
    expect(
      (await as(admin, "POST", "/v1/admin/consents/revoke", { learner: "kid-1" })).statusCode,
    ).toBe(200);
    expect(
      (await as(admin, "POST", "/v1/admin/consents/revoke", { learner: "kid-1" })).statusCode,
    ).toBe(404);
  });
});
