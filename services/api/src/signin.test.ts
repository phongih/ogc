// OGC-ADR-047 (A2b-2): the API relays a Google ID token to IIOS and returns the grant with the
// role IIOS resolved. A real mock-IIOS process over HTTP; its Google verifier is stubbed (the
// IIOS side has its own verification tests). The API never inspects the token.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const NOVA = "00000000-0000-4000-8000-000000000001";
const LUMEN = "00000000-0000-4000-8000-000000000002";
const SIGN_IN = { googleClientId: "123-test.apps.googleusercontent.com", orgId: NOVA, orgName: "Nova Learning" };

// Stub verifier: a "token" is `ok-token:<sub>:<email>:<name>`.
const google = {
  async verify(t: string) {
    const [k, sub, email, name] = t.split(":");
    return k === "ok-token-padding-xx" && sub && email ? { sub, email, ...(name ? { name } : {}) } : null;
  },
};
// Invite-first store with one open invite (the IIOS store has its own tests).
const invites = new Map([["olivia@example.com", "iios-principal-admin-1"], ["linh@example.com", "iios-principal-learner-1"], ["ghost@example.com", "iios-principal-nobody"]]);
const links = new Map<string, string>();
// An account invited in two organizations (OGC-ADR-052): it must choose.
const MULTI = "multi@example.com";
const identities = {
  async orgsFor(sub: string, email: string) {
    if (email === MULTI) return [LUMEN, NOVA];
    return links.get(sub) || invites.get(email) ? [NOVA] : [];
  },
  async invite() {
    return { ok: true as const };
  },
  async states() {
    return [];
  },
  async signIn(orgId: string, sub: string, email: string) {
    if (orgId !== NOVA) return null;
    const p = links.get(sub) ?? (email === MULTI ? "iios-principal-staff-1" : invites.get(email));
    if (!p) return null;
    links.set(sub, p);
    return { provider: "google" as const, subject: sub, orgId, principalId: p, email };
  },
};

describe.skipIf(!hasPg)("api — Google sign-in relay (ADR-047)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let api: ReturnType<typeof buildApi>;
  let plain: ReturnType<typeof buildApi>;

  beforeAll(async () => {
    t = await freshDb();
    const o = new pg.Client({ connectionString: t.ownerUrl });
    await o.connect();
    await o.query(`BEGIN; SELECT set_config('app.org_id', '${LUMEN}', true);
      INSERT INTO public_org (slug, org_id, name) VALUES ('lumen', '${LUMEN}', 'Lumen Academy'); COMMIT;`);
    await o.end();
    ({ app: iios } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
      google,
      identities,
    }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    const client = httpIiosClient({
      baseUrl: `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`,
      clientSecret: SECRET,
    });
    api = buildApi({ db: t.app, iios: client, signIn: SIGN_IN });
    plain = buildApi({ db: t.app, iios: client });
    await api.ready();
    await plain.ready();
  });
  afterAll(async () => {
    await api?.close();
    await plain?.close();
    await iios?.close();
    await t?.drop();
  });

  const post = (idToken: unknown, a = api) =>
    a.inject({ method: "POST", url: "/v1/auth/google", payload: { idToken } });

  it("health publishes the client id and the sign-in organization (public values only)", async () => {
    expect((await api.inject({ method: "GET", url: "/v1/health" })).json()).toEqual({
      ok: true,
      environment: "staging",
      signIn: { google: SIGN_IN.googleClientId, orgId: NOVA, orgName: "Nova Learning" },
    });
  });

  it("an invited account gets a grant with the role IIOS resolved, usable on secured routes", async () => {
    const r = await post("ok-token-padding-xx:sub-olivia:olivia@example.com:Olivia Tran");
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b).toMatchObject({
      orgId: NOVA,
      orgName: "Nova Learning",
      principalId: "iios-principal-admin-1",
      displayName: "Olivia Tran",
      role: "staff",
      orgAdmin: true,
    });
    const me = await api.inject({
      method: "GET",
      url: "/v1/me/access",
      headers: { authorization: `Bearer ${b.grant}`, "x-ogc-org": NOVA },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().principalId).toBe("iios-principal-admin-1");
  });

  it("a learner signs in as a learner; no name → the e-mail is shown", async () => {
    const b = (await post("ok-token-padding-xx:sub-linh:linh@example.com")).json();
    expect(b).toMatchObject({ role: "learner", orgAdmin: false, displayName: "linh@example.com" });
  });

  it("refusals: bad body 400, unverifiable 401, not invited 403, not a member 403", async () => {
    expect((await post(42)).statusCode).toBe(400);
    expect((await post("short")).statusCode).toBe(400);
    const forged = await post("forged-token-that-is-long-enough");
    expect([forged.statusCode, forged.json()]).toEqual([401, { error: "not_signed_in" }]);
    const stranger = await post("ok-token-padding-xx:sub-x:stranger@example.com");
    expect([stranger.statusCode, stranger.json()]).toEqual([403, { error: "not_invited" }]);
    const ghost = await post("ok-token-padding-xx:sub-g:ghost@example.com");
    expect([ghost.statusCode, ghost.json()]).toEqual([403, { error: "not_a_member" }]);
  });

  it("an account in several organizations chooses; the configured one comes first; then it signs in to the pick", async () => {
    const r = await post("ok-token-padding-xx:sub-multi:multi@example.com:Mai");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({
      choose: [
        { orgId: NOVA, orgName: "Nova Learning" },
        { orgId: LUMEN, orgName: "Lumen Academy" },
      ],
    });
    expect(r.json().grant).toBeUndefined();
    const pick = await api.inject({
      method: "POST",
      url: "/v1/auth/google",
      payload: { idToken: "ok-token-padding-xx:sub-multi:multi@example.com:Mai", orgId: NOVA },
    });
    expect(pick.statusCode).toBe(200);
    expect(pick.json()).toMatchObject({ orgId: NOVA, orgName: "Nova Learning", principalId: "iios-principal-staff-1", role: "staff" });
    const bad = await api.inject({ method: "POST", url: "/v1/auth/google", payload: { idToken: "ok-token-padding-xx:sub-multi:multi@example.com", orgId: "nope" } });
    expect(bad.statusCode).toBe(400);
  });

  it("without sign-in configured there is no route and health says nothing about it", async () => {
    // unknown routes fall to the fail-closed admission (401), never to a grant
    const r = await post("ok-token-padding-xx:sub-olivia:olivia@example.com", plain);
    expect(r.statusCode).toBe(401);
    expect(r.json().grant).toBeUndefined();
    expect((await plain.inject({ method: "GET", url: "/v1/health" })).json()).toEqual({
      ok: true,
      environment: "staging",
    });
  });
});
