// SI-1 (OGC-ADR-086): sign in through the API with Microsoft 365 (a tenant the org registered) and
// with a code by e-mail; the health check tells the web what is on; the org admin registers tenants.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildIiosMock } from "@ogc/iios-mock";
import { memoryDirectoryQueue } from "@ogc/iios-mock/directory";
import { memoryEmailCodes, memoryIdentityStore, memoryMsTenants } from "@ogc/iios-mock/signin";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const NOVA = "00000000-0000-4000-8000-000000000001";
const VERIFIER = "v".repeat(43);
const TID = "11111111-1111-4111-8111-111111111111";
const MS_APP = "44444444-4444-4444-8444-444444444444";

describe.skipIf(!hasPg)("api — sign in with Microsoft 365 and e-mail codes (ADR-086)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let api: ReturnType<typeof buildApi>;
  const ids = memoryIdentityStore();
  const mails: string[] = [];

  beforeAll(async () => {
    t = await freshDb();
    ({ app: iios } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
      identities: ids,
      microsoft: {
        verifier: {
          async exchange(code, v) {
            const [k, tid, oid, email] = code.split(":");
            return v === VERIFIER && k === "code" && tid && oid && email ? { tid, oid, email, name: "Microsoft Name" } : null;
          },
          async tenantOf(domain) {
            return domain === "sna.edu.vn" ? TID : null;
          },
        },
        tenants: memoryMsTenants(),
      },
      emailCode: {
        store: memoryEmailCodes(),
        mailer: {
          async send(_to, _s, text) {
            mails.push(text);
            return true;
          },
        },
      },
      directory: { queue: memoryDirectoryQueue() },
    }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: base, clientSecret: SECRET }),
      signIn: { googleClientId: "client.apps.googleusercontent.com", orgId: NOVA, orgName: "Nova Learning", microsoftClientId: MS_APP, emailCode: true },
    });
    await api.ready();
  });
  afterAll(async () => {
    await api?.close();
    await iios?.close();
    await t?.drop();
  });

  const grant = async (principalId: string, orgId = NOVA) =>
    (
      (await (
        await fetch(`${base}/v1/dev/grants`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({ principalId, orgId }),
        })
      ).json()) as { grant: string }
    ).grant;
  const post = (url: string, payload: Record<string, unknown>) => api.inject({ method: "POST", url, payload });

  it("the health check tells the web that Microsoft and e-mail codes are on", async () => {
    expect((await api.inject({ method: "GET", url: "/v1/health" })).json().signIn).toMatchObject({ microsoft: MS_APP, emailCode: true });
  });

  it("the org admin registers the school's tenant; an invited teacher signs in with Microsoft", async () => {
    const tenants = (by: string, payload: Record<string, unknown>) =>
      grant(by).then((g) =>
        api.inject({
          method: "POST",
          url: "/v1/identity/microsoft-tenants",
          headers: { authorization: `Bearer ${g}`, "x-ogc-org": NOVA, "idempotency-key": randomBytes(8).toString("hex") },
          payload,
        }),
      );
    expect((await tenants("iios-principal-staff-1", { add: "sna.edu.vn" })).statusCode).toBe(403);
    expect((await tenants("iios-principal-admin-1", { add: "sna.edu.vn" })).json()).toMatchObject({ tenants: [{ tenantId: TID, domain: "sna.edu.vn" }] });
    expect((await tenants("iios-principal-admin-1", { add: "nowhere.example" })).statusCode).toBe(404);
    await ids.invite({ orgId: NOVA, principalId: "iios-principal-teacher-1", email: "thao@sna.edu.vn", invitedBy: "t" });
    const r = await post("/v1/auth/microsoft", { code: `code:${TID}:55555555-5555-4555-8555-555555555555:thao@sna.edu.vn`, codeVerifier: VERIFIER });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ orgId: NOVA, orgName: "Nova Learning", principalId: "iios-principal-teacher-1", role: "teacher" });
    // a code without its verifier never reaches IIOS
    expect((await post("/v1/auth/microsoft", { code: "abcdefghij" })).statusCode).toBe(400);
  });

  it("an invited parent asks for a code by e-mail and signs in with it", async () => {
    await ids.invite({ orgId: NOVA, principalId: "iios-principal-guardian-1", email: "me@yahoo.com", invitedBy: "t" });
    expect((await post("/v1/auth/email/start", { email: "nobody@example.com" })).json()).toEqual({ sent: true });
    expect(mails).toHaveLength(0);
    expect((await post("/v1/auth/email/start", { email: "Me@Yahoo.com" })).json()).toEqual({ sent: true });
    const code = /là: (\d{6})/.exec(mails[0] ?? "")?.[1] ?? "";
    expect((await post("/v1/auth/email/verify", { email: "me@yahoo.com", code: code === "000000" ? "111111" : "000000" })).json()).toEqual({ error: "code_invalid" });
    const ok = await post("/v1/auth/email/verify", { email: "me@yahoo.com", code });
    expect(ok.json()).toMatchObject({ orgId: NOVA, principalId: "iios-principal-guardian-1", role: "guardian" });
  });
});
