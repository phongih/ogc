// OGC-ADR-057: a trial school is opened by the directory worker after the platform's super admin
// approves it. Only the OGC Platform organization's admins may ask; IIOS chooses the new
// organization's id and kernel login. A sign-up proves its e-mail with Google first.
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { buildIiosMock } from "./server.js";
import { memoryIdentityStore } from "./identity.js";
import { memoryDirectoryQueue } from "./directoryQueue.js";
import type { GoogleIdentity, GoogleVerifier } from "./google.js";

const SECRET = "test-client-secret-0123456789";
const auth = { authorization: `Bearer ${SECRET}` };
const PLATFORM = "2addfb68-a2c9-4c62-976f-8656a628f2fa";
const SCHOOL = "cb17585d-6935-447a-8a81-c2b820fc5826";
const google: GoogleVerifier = {
  async verify(t): Promise<GoogleIdentity | null> {
    const [k, sub, email] = t.split(":");
    return k === "ok" && sub && email ? { sub, email, name: "Lan" } : null;
  },
};
const kernel = {
  async resolve() {
    return { role: "staff" as const, orgAdmin: true };
  },
  roleOf(org: string) {
    return org === PLATFORM ? "iios_app_o_platform" : org === SCHOOL ? "iios_app_o_alpha" : undefined;
  },
};

let app: ReturnType<typeof buildIiosMock>["app"];
let queue: ReturnType<typeof memoryDirectoryQueue>;
beforeEach(async () => {
  const ids = memoryIdentityStore();
  await ids.invite({ orgId: PLATFORM, principalId: "phong-super", email: "super@x.vn", invitedBy: "t" });
  await ids.invite({ orgId: SCHOOL, principalId: "phong-admin", email: "admin@x.vn", invitedBy: "t" });
  queue = memoryDirectoryQueue();
  ({ app } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET, google, identities: ids, kernel, directory: { queue } }));
});

const post = async (url: string, payload: Record<string, unknown>) => {
  const r = await app.inject({ method: "POST", url, headers: auth, payload });
  return { status: r.statusCode, body: r.json() as Record<string, unknown> };
};
const grantOf = async (who: string, orgId: string) =>
  (await post("/v1/signin/google", { idToken: `ok:sub-${who}:${who}@x.vn`, orgId })).body.grant as string;
const request = { name: "Sunrise English", admin: { name: "Lan", email: "lan@example.com" }, center: { name: "Sunrise Q1" } };

describe("provision_org (ADR-057)", () => {
  it("the platform's admin queues it; IIOS picks the organization id and its login", async () => {
    const grant = await grantOf("super", PLATFORM);
    const r = await post("/v1/directory/request", { grant, orgId: PLATFORM, kind: "provision_org", payload: { ...request, orgId: "x", login: "iios_app_o_alpha" } });
    expect(r.status).toBe(200);
    const orgId = r.body.orgId as string;
    expect(orgId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const [q] = await queue.list(PLATFORM, 10);
    expect(q).toMatchObject({ kind: "provision_org", payload: { orgId, login: `iios_app_o_t${orgId.replace(/-/g, "").slice(0, 12)}` } });
  });

  it("a school's admin may not", async () => {
    const grant = await grantOf("admin", SCHOOL);
    const r = await post("/v1/directory/request", { grant, orgId: SCHOOL, kind: "provision_org", payload: request });
    expect(r).toEqual({ status: 403, body: { error: "not_platform" } });
    expect(await queue.list(SCHOOL, 10)).toEqual([]);
  });

  it("a sign-up's Google token is verified and only who it is comes back", async () => {
    expect(await post("/v1/signup/google", { idToken: "ok:sub-9:lan@example.com" })).toEqual({
      status: 200,
      body: { sub: "sub-9", email: "lan@example.com", name: "Lan" },
    });
    expect((await post("/v1/signup/google", { idToken: "bad" })).status).toBe(401);
    expect((await app.inject({ method: "POST", url: "/v1/signup/google", payload: { idToken: "ok:a:b@c.d" } })).statusCode).toBe(401);
  });
});
