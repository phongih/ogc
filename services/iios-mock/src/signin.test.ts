// OGC-ADR-047: real sign-in — invite-first identity link, membership from the directory, a grant
// that resolves like any other. The Google verifier is stubbed here (google.test.ts covers it).
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { buildIiosMock } from "./server.js";
import { memoryIdentityStore } from "./identity.js";
import type { GoogleIdentity, GoogleVerifier } from "./google.js";
import { ORG_LUMEN, ORG_NOVA } from "./seed.js";

const SECRET = "test-client-secret-0123456789";
const auth = { authorization: `Bearer ${SECRET}` };
// Stub: a "token" is `ok:<sub>:<email>`; anything else fails verification.
const stub: GoogleVerifier = {
  async verify(t): Promise<GoogleIdentity | null> {
    const [k, sub, email] = t.split(":");
    return k === "ok" && sub && email ? { sub, email: email.toLowerCase() } : null;
  },
};

let ids: ReturnType<typeof memoryIdentityStore>;
let app: ReturnType<typeof buildIiosMock>["app"];
beforeEach(() => {
  ids = memoryIdentityStore();
  ({ app } = buildIiosMock({
    key: randomBytes(32),
    clientId: "ogc",
    clientSecret: SECRET,
    google: stub,
    identities: ids,
  }));
});

const signIn = async (idToken: string, orgId = ORG_NOVA) => {
  const r = await app.inject({
    method: "POST",
    url: "/v1/signin/google",
    headers: auth,
    payload: { idToken, orgId },
  });
  return { status: r.statusCode, body: r.json() as { grant?: string; error?: string; principalId?: string } };
};
const resolve = async (grant: string, intendedOrgId = ORG_NOVA) =>
  (
    await app.inject({
      method: "POST",
      url: "/v1/grants/resolve",
      headers: auth,
      payload: { grant, intendedOrgId },
    })
  ).json();

describe("Google sign-in (OGC-ADR-047)", () => {
  it("needs the client secret like every IIOS endpoint", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/signin/google", payload: {} });
    expect(r.statusCode).toBe(401);
  });

  it("refuses an unverifiable token (401) and a bad org (400)", async () => {
    expect((await signIn("forged")).status).toBe(401);
    expect((await signIn("ok:s1:a@x.vn", "not-a-uuid")).status).toBe(400);
  });

  it("no invite → 403 not_invited; there is no self-registration", async () => {
    const r = await signIn("ok:s1:parent@x.vn");
    expect(r).toEqual({ status: 403, body: { error: "not_invited" } });
    expect(ids.links).toEqual([]);
  });

  it("an invited e-mail signs in, binds the Google sub, and the grant resolves to that principal", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-guardian-1", email: "Parent@X.vn", invitedBy: "t" });
    const r = await signIn("ok:sub-parent:parent@x.vn");
    expect(r.status).toBe(200);
    expect(r.body.principalId).toBe("iios-principal-guardian-1");
    const d = await resolve(r.body.grant!);
    expect(d.state).toBe("valid");
    expect(d.context.principalId).toBe("iios-principal-guardian-1");
    expect(d.context.role).toBe("guardian");
    // the invite is consumed; the link is by sub from now on
    expect(ids.invites[0]!.consumed).toBe(true);
    expect((await signIn("ok:sub-parent:new-address@x.vn")).status).toBe(200); // e-mail changed
    expect((await signIn("ok:sub-other:parent@x.vn")).status).toBe(403); // same e-mail, other account
  });

  it("a link is per organization: the same account is not a member elsewhere", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-staff-1", email: "s@x.vn", invitedBy: "t" });
    expect((await signIn("ok:sub-s:s@x.vn")).status).toBe(200);
    expect((await signIn("ok:sub-s:s@x.vn", ORG_LUMEN)).body).toEqual({ error: "not_invited" });
  });

  it("an invite for a principal the directory does not know → 403 not_a_member", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-nobody", email: "n@x.vn", invitedBy: "t" });
    expect((await signIn("ok:sub-n:n@x.vn")).body).toEqual({ error: "not_a_member" });
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-norole-1", email: "r@x.vn", invitedBy: "t" });
    expect((await signIn("ok:sub-r:r@x.vn")).body).toEqual({ error: "not_a_member" });
  });

  it("a principal already linked cannot be invited again", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-learner-1", email: "l@x.vn", invitedBy: "t" });
    expect((await signIn("ok:sub-l:l@x.vn")).status).toBe(200);
    expect(
      await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-learner-1", email: "l2@x.vn", invitedBy: "t" }),
    ).toEqual({ ok: false, reason: "already_linked" });
  });

  it("is not served when sign-in is not configured", async () => {
    const { app: plain } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET });
    const r = await plain.inject({ method: "POST", url: "/v1/signin/google", headers: auth, payload: {} });
    expect(r.statusCode).toBe(404);
  });
});

describe("sign-in without naming an organization (OGC-ADR-052)", () => {
  const signInAny = async (idToken: string) => {
    const r = await app.inject({ method: "POST", url: "/v1/signin/google", headers: auth, payload: { idToken } });
    return { status: r.statusCode, body: r.json() as { grant?: string; error?: string; orgId?: string; choose?: string[] } };
  };

  it("one organization: signs in there and says which", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-staff-1", email: "s@x.vn", invitedBy: "t" });
    const r = await signInAny("ok:sub-s:s@x.vn");
    expect(r.status).toBe(200);
    expect(r.body.orgId).toBe(ORG_NOVA);
    expect((await resolve(r.body.grant!)).context.principalId).toBe("iios-principal-staff-1");
  });

  it("several organizations: the caller chooses; nothing is issued or consumed yet", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-staff-1", email: "s@x.vn", invitedBy: "t" });
    expect((await signIn("ok:sub-s:s@x.vn")).status).toBe(200); // linked in Nova
    await ids.invite({ orgId: ORG_LUMEN, principalId: "iios-principal-lumen-admin", email: "S@x.vn", invitedBy: "t" });
    const r = await signInAny("ok:sub-s:s@x.vn");
    expect(r).toEqual({ status: 200, body: { choose: [ORG_NOVA, ORG_LUMEN].sort() } });
    expect(ids.invites.filter((v) => !v.consumed)).toHaveLength(1);
    // then with the chosen organization, as before
    expect((await signIn("ok:sub-s:s@x.vn", ORG_NOVA)).status).toBe(200);
  });

  it("no organization → not_invited; another account's links are not listed", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-staff-1", email: "s@x.vn", invitedBy: "t" });
    expect(await signInAny("ok:sub-x:x@x.vn")).toEqual({ status: 403, body: { error: "not_invited" } });
  });

  it("with a kernel, only the organizations it serves are offered", async () => {
    const kids = memoryIdentityStore();
    const { app: kapp } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
      google: stub,
      identities: kids,
      kernel: {
        async resolve(org: string, sub: string) {
          return org === ORG_NOVA && sub === "p1" ? { role: "staff" as const, orgAdmin: true } : null;
        },
        orgIds: () => [ORG_NOVA],
      },
    });
    await kids.invite({ orgId: ORG_NOVA, principalId: "p1", email: "a@x.vn", invitedBy: "t" });
    await kids.invite({ orgId: ORG_LUMEN, principalId: "p2", email: "a@x.vn", invitedBy: "t" });
    const r = await kapp.inject({ method: "POST", url: "/v1/signin/google", headers: auth, payload: { idToken: "ok:sub-a:a@x.vn" } });
    expect(r.statusCode).toBe(200);
    expect(r.json().orgId).toBe(ORG_NOVA);
  });
});

describe("a teacher not yet on any class (OGC-ADR-049)", () => {
  // The kernel derives "teacher" from class assignments; a teacher just added from the Members page
  // has none. Stub kernel: resolve() finds no role, holds() says the kernel has the teacher principal.
  const kernel = {
    async resolve() {
      return null;
    },
    async holds(_o: string, sub: string, type: string) {
      return sub === "tch-new" && type === "teacher";
    },
  };
  let kids: ReturnType<typeof memoryIdentityStore>;
  let kapp: ReturnType<typeof buildIiosMock>["app"];
  beforeEach(() => {
    kids = memoryIdentityStore();
    ({ app: kapp } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
      google: stub,
      identities: kids,
      kernel,
    }));
  });
  const kSignIn = async (idToken: string) => {
    const r = await kapp.inject({ method: "POST", url: "/v1/signin/google", headers: auth, payload: { idToken, orgId: ORG_NOVA } });
    return { status: r.statusCode, body: r.json() as { grant?: string; error?: string } };
  };
  const kResolve = async (grant: string) =>
    (await kapp.inject({ method: "POST", url: "/v1/grants/resolve", headers: auth, payload: { grant, intendedOrgId: ORG_NOVA } })).json();

  it("signs in as a teacher, and loses access once deactivated (the link is deleted)", async () => {
    await kids.invite({ orgId: ORG_NOVA, principalId: "tch-new", email: "t@x.vn", invitedBy: "t" });
    const r = await kSignIn("ok:sub-t:t@x.vn");
    expect(r.status).toBe(200);
    const d = await kResolve(r.body.grant!);
    expect(d.state).toBe("valid");
    expect(d.context.role).toBe("teacher");
    expect(d.context.orgAdmin).toBe(false);
    kids.links.splice(0); // what deactivate_person does to the identity link
    expect((await kResolve(r.body.grant!)).state).toBe("revoked");
  });

  it("is only for a principal the kernel holds as a teacher", async () => {
    await kids.invite({ orgId: ORG_NOVA, principalId: "someone-else", email: "o@x.vn", invitedBy: "t" });
    expect((await kSignIn("ok:sub-o:o@x.vn")).body).toEqual({ error: "not_a_member" });
  });
});
