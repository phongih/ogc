// OGC-ADR-059: sign-in with Zalo through the API — the link code from the center, the first
// sign-in that links, the next ones, and the organization chooser with IIOS's ticket.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildIiosMock } from "@ogc/iios-mock";
import { memoryDirectoryQueue } from "@ogc/iios-mock/directory";
import { memoryZaloLinks } from "@ogc/iios-mock/zalo";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const NOVA = "00000000-0000-4000-8000-000000000001";
const LUMEN = "00000000-0000-4000-8000-000000000002";
const VERIFIER = "v".repeat(43);

describe.skipIf(!hasPg)("api — sign in with Zalo (ADR-059)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let api: ReturnType<typeof buildApi>;

  beforeAll(async () => {
    t = await freshDb();
    ({ app: iios } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
      zalo: {
        verifier: {
          async exchange(code, v) {
            const m = /^code-(\d+)$/.exec(code);
            return v === VERIFIER && m ? { sub: m[1]!, name: "Phụ huynh Lan" } : null;
          },
        },
        links: memoryZaloLinks(),
      },
      directory: { queue: memoryDirectoryQueue() },
    }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: base, clientSecret: SECRET }),
      signIn: { googleClientId: "client.apps.googleusercontent.com", orgId: NOVA, orgName: "Nova Learning", zaloAppId: "2526114013426001270" },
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
  const codeFor = async (by: string, principalId: string, orgId = NOVA) =>
    api.inject({
      method: "POST",
      url: "/v1/identity/zalo-code",
      headers: { authorization: `Bearer ${await grant(by, orgId)}`, "x-ogc-org": orgId, "idempotency-key": randomBytes(8).toString("hex") },
      payload: { principalId },
    });
  const zalo = (payload: Record<string, unknown>) => api.inject({ method: "POST", url: "/v1/auth/zalo", payload });

  it("the health check gives the web the Zalo app id", async () => {
    expect((await api.inject({ method: "GET", url: "/v1/health" })).json().signIn).toMatchObject({ zalo: "2526114013426001270" });
  });

  it("a parent linked by the center's code signs in with Zalo; next time with Zalo alone", async () => {
    const c = await codeFor("iios-principal-admin-1", "iios-principal-guardian-1");
    expect(c.statusCode).toBe(200);
    const invite = c.json().code as string;
    expect((await zalo({ code: "code-1001", codeVerifier: VERIFIER })).json()).toEqual({ error: "not_linked" });
    const first = await zalo({ code: "code-1001", codeVerifier: VERIFIER, invite });
    expect(first.json()).toMatchObject({ orgId: NOVA, orgName: "Nova Learning", principalId: "iios-principal-guardian-1", displayName: "Phụ huynh Lan", role: "guardian" });
    expect((await zalo({ code: "code-1001", codeVerifier: VERIFIER })).json()).toMatchObject({ principalId: "iios-principal-guardian-1" });
    expect((await zalo({ code: "code-1002", codeVerifier: VERIFIER, invite })).json()).toEqual({ error: "invite_used" });
  });

  it("a teacher may create a link only for themselves", async () => {
    expect((await codeFor("iios-principal-teacher-1", "iios-principal-learner-1")).json()).toEqual({ error: "not_staff" });
    expect((await codeFor("iios-principal-teacher-1", "iios-principal-teacher-1")).statusCode).toBe(200);
  });

  it("two organizations: the chooser, then the ticket with the one picked", async () => {
    await zalo({ code: "code-2001", codeVerifier: VERIFIER, invite: (await codeFor("iios-principal-admin-1", "iios-principal-learner-1")).json().code });
    await zalo({ code: "code-2001", codeVerifier: VERIFIER, invite: (await codeFor("iios-principal-staff-org2", "iios-principal-learner-org2", LUMEN)).json().code });
    const r = (await zalo({ code: "code-2001", codeVerifier: VERIFIER })).json();
    expect(r.choose).toEqual(expect.arrayContaining([{ orgId: NOVA, orgName: "Nova Learning" }, { orgId: LUMEN, orgName: null }]));
    expect((await zalo({ ticket: r.ticket, orgId: LUMEN })).json()).toMatchObject({ orgId: LUMEN, principalId: "iios-principal-learner-org2" });
  });

  it("refuses malformed requests before IIOS", async () => {
    expect((await zalo({ code: "code-1" })).statusCode).toBe(400);
    expect((await zalo({ code: "code-1", codeVerifier: VERIFIER, orgId: "nope" })).statusCode).toBe(400);
    expect((await zalo({ code: "code-1", codeVerifier: VERIFIER, invite: "bad!" })).json()).toEqual({ error: "invite_invalid" });
    expect((await zalo({ code: "code-9", codeVerifier: "short" })).statusCode).toBe(400);
  });
});
