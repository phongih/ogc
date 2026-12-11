// A2b-1b: IIOS production mode — kernel + Google only, synthetic surfaces gone, revocations kept.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildIiosMock, type RevocationStore } from "./server.js";
import { memoryIdentityStore } from "./identity.js";
import type { KernelResolver } from "./kernel/client.js";
import type { GoogleIdentity, GoogleVerifier } from "./google.js";

const SECRET = "test-client-secret-0123456789";
const auth = { authorization: `Bearer ${SECRET}` };
const ORG = "6a1e2f30-0000-4000-8000-00000000a001"; // a real-looking org, not the seed
const google: GoogleVerifier = {
  async verify(t): Promise<GoogleIdentity | null> {
    const [k, sub, email] = t.split(":");
    return k === "ok" && sub && email ? { sub, email } : null;
  },
};
const kernel: KernelResolver = {
  async resolve(orgId, p) {
    if (orgId !== ORG) return null;
    if (p === "lon-admin") return { role: "staff", orgAdmin: true };
    if (p === "lon-learner") return { role: "learner", orgAdmin: false };
    return null;
  },
  orgIds: () => [ORG],
};
const memRevocations = (): RevocationStore & { ids: Set<string> } => {
  const ids = new Set<string>();
  return { ids, add: async (j) => void ids.add(j), has: async (j) => ids.has(j) };
};

function prod(key = randomBytes(32), revocations: RevocationStore = memRevocations()) {
  const identities = memoryIdentityStore();
  const { app } = buildIiosMock({
    key,
    clientId: "ogc",
    clientSecret: SECRET,
    kernel,
    google,
    identities,
    revocations,
    production: true,
  });
  return { app, identities };
}

describe("IIOS production mode (A2b-1b)", () => {
  it("refuses to build without kernel, Google sign-in, identity links and a revocation store", () => {
    const base = { key: randomBytes(32), clientId: "ogc", clientSecret: SECRET, production: true };
    expect(() => buildIiosMock(base)).toThrow(/production mode needs/);
    expect(() => buildIiosMock({ ...base, kernel, google, identities: memoryIdentityStore() })).toThrow(
      /production mode needs/,
    );
  });

  it("the synthetic surfaces answer 404 (after the client credential)", async () => {
    const { app } = prod();
    for (const [method, url] of [
      ["POST", "/v1/dev/grants"],
      ["GET", "/v1/dev/members"],
      ["POST", "/v1/dev/grants/revoke"],
      ["POST", "/v1/admin/policies/view"],
      ["POST", "/v1/admin/attach"],
      ["GET", `/v1/orgs/${ORG}`],
      ["GET", "/v1/dev/members?x=1"],
    ] as const) {
      const r = await app.inject({ method, url, headers: auth, payload: method === "POST" ? {} : undefined });
      expect(r.statusCode, url).toBe(404);
    }
    expect((await app.inject({ method: "GET", url: "/v1/dev/members" })).statusCode).toBe(401);
  });

  it("status says production; sign-in → kernel membership → grant → resolve → sign-out → revoked", async () => {
    const rev = memRevocations();
    const key = randomBytes(32);
    const { app, identities } = prod(key, rev);
    expect((await app.inject({ method: "GET", url: "/v1/status", headers: auth })).json()).toEqual({
      mode: "production",
      directory: "kernel",
      orgs: [ORG],
    });
    await identities.invite({ orgId: ORG, principalId: "lon-admin", email: "owner@x.vn", invitedBy: "t" });
    const s = await app.inject({
      method: "POST",
      url: "/v1/signin/google",
      headers: auth,
      payload: { idToken: "ok:sub-owner:owner@x.vn", orgId: ORG },
    });
    expect(s.statusCode).toBe(200);
    const grant = s.json().grant as string;
    const resolve = async (a = app) =>
      (await a.inject({ method: "POST", url: "/v1/grants/resolve", headers: auth, payload: { grant, intendedOrgId: ORG } })).json();
    expect(await resolve()).toMatchObject({ state: "valid", context: { role: "staff", orgAdmin: true } });

    const out = await app.inject({ method: "POST", url: "/v1/grants/revoke", headers: auth, payload: { grant } });
    expect(out.json()).toEqual({ ok: true });
    expect((await resolve()).state).toBe("revoked");
    // a restarted IIOS with the same key and store still refuses it
    const { app: again } = prod(key, rev);
    expect((await resolve(again)).state).toBe("revoked");
  });

  it("a member the kernel does not know cannot sign in even when invited", async () => {
    const { app, identities } = prod();
    await identities.invite({ orgId: ORG, principalId: "lon-nobody", email: "n@x.vn", invitedBy: "t" });
    const r = await app.inject({
      method: "POST",
      url: "/v1/signin/google",
      headers: auth,
      payload: { idToken: "ok:sub-n:n@x.vn", orgId: ORG },
    });
    expect([r.statusCode, r.json()]).toEqual([403, { error: "not_a_member" }]);
  });

  it("revoke refuses a grant that does not open", async () => {
    const { app } = prod();
    const r = await app.inject({ method: "POST", url: "/v1/grants/revoke", headers: auth, payload: { grant: "x.y" } });
    expect(r.statusCode).toBe(422);
  });
});
