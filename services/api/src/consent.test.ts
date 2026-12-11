// A2b-3 on the API: guardian consent relayed to IIOS (kernel stubbed inside the mock IIOS), and
// sign-out revoking the grant at IIOS.
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const NOVA = "00000000-0000-4000-8000-000000000001";
const BODY = "Consent text for the API test — ".padEnd(240, "y");
const SHA = createHash("sha256").update(BODY, "utf8").digest("hex");

describe.skipIf(!hasPg)("api — guardian consent + sign-out (A2b-3)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let api: ReturnType<typeof buildApi>;
  const recorded: string[] = [];

  beforeAll(async () => {
    t = await freshDb();
    const o = new pg.Client({ connectionString: t.ownerUrl });
    await o.connect();
    await o.query(`BEGIN; SELECT set_config('app.org_id', '${NOVA}', true);
      INSERT INTO learner (org_id, id, principal_id, display_name) VALUES ('${NOVA}', 'kid-1', 'iios-principal-learner-1', 'Kid One'), ('${NOVA}', 'kid-2', NULL, 'Kid Two');
      INSERT INTO guardian_link (org_id, guardian_principal_id, learner_id, guardian_name) VALUES ('${NOVA}', 'iios-principal-guardian-1', 'kid-1', 'Mai');
      COMMIT;`);
    await o.end();
    ({ app: iios } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
      consent: {
        kernel: {
          async hasConsent(_o, learner) {
            return recorded.includes(learner);
          },
          async recordConsent(_o, guardian, learner, c) {
            if (guardian !== "iios-principal-guardian-1" || c.sha256 !== SHA) return false;
            recorded.push(learner);
            return true;
          },
        },
        texts: {
          async current(orgId) {
            return orgId === NOVA ? { version: "v1", sha256: SHA, body: BODY } : null;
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
  const as = (grant: string, method: "GET" | "POST", url: string, payload?: object) =>
    api.inject({
      method,
      url,
      headers: { authorization: `Bearer ${grant}`, "x-ogc-org": NOVA, "idempotency-key": crypto.randomUUID() },
      ...(payload ? { payload } : {}),
    });

  it("a guardian sees the exact text and only their own children", async () => {
    const g = await grantFor("iios-principal-guardian-1");
    const r = await as(g, "GET", "/v1/consent");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({
      text: { version: "v1", sha256: SHA, body: BODY },
      learners: [{ id: "kid-1", name: "Kid One", consented: false }],
    });
  });

  it("consenting needs the shown text's hash; only for a linked child; then it shows as given", async () => {
    const g = await grantFor("iios-principal-guardian-1");
    expect((await as(g, "POST", "/v1/consent", { learnerId: "kid-1", version: "v1", sha256: "0".repeat(64) })).statusCode).toBe(409);
    expect((await as(g, "POST", "/v1/consent", { learnerId: "kid-2", version: "v1", sha256: SHA })).statusCode).toBe(404);
    expect((await as(g, "POST", "/v1/consent", { learnerId: "kid-1", version: "v1" })).statusCode).toBe(400);
    const ok = await as(g, "POST", "/v1/consent", { learnerId: "kid-1", version: "v1", sha256: SHA });
    expect(ok.json()).toEqual({ ok: true });
    expect((await as(g, "GET", "/v1/consent")).json().learners).toEqual([{ id: "kid-1", name: "Kid One", consented: true }]);
  });

  it("non-guardians get 403", async () => {
    const s = await grantFor("iios-principal-staff-1");
    expect((await as(s, "GET", "/v1/consent")).statusCode).toBe(403);
    expect((await as(s, "POST", "/v1/consent", { learnerId: "kid-1", version: "v1", sha256: SHA })).statusCode).toBe(403);
  });

  it("sign-out revokes the grant at IIOS: the next call is refused", async () => {
    const g = await grantFor("iios-principal-staff-1");
    expect((await as(g, "GET", "/v1/me/access")).statusCode).toBe(200);
    const out = await api.inject({ method: "POST", url: "/v1/auth/signout", headers: { authorization: `Bearer ${g}` } });
    expect(out.json()).toEqual({ ok: true });
    const after = await as(g, "GET", "/v1/me/access");
    expect([after.statusCode, after.json()]).toEqual([401, { error: "iios_denied", state: "revoked" }]);
    expect((await api.inject({ method: "POST", url: "/v1/auth/signout" })).json()).toEqual({ ok: false });
  });
});
