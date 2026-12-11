// A2b-3: guardian consent through IIOS (kernel stubbed here; the real kernel path is covered in
// pilotDirectory.test.ts) and the learner sign-in gate.
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { buildIiosMock } from "./server.js";
import { memoryIdentityStore } from "./identity.js";
import { memoryConsentTexts, sha256, type ConsentKernel } from "./consent.js";
import type { GoogleIdentity, GoogleVerifier } from "./google.js";
import { ORG_NOVA } from "./seed.js";

const SECRET = "test-client-secret-0123456789";
const auth = { authorization: `Bearer ${SECRET}` };
const BODY = "Consent text v1 — ".padEnd(240, "x");
const google: GoogleVerifier = {
  async verify(t): Promise<GoogleIdentity | null> {
    const [k, sub, email] = t.split(":");
    return k === "ok" && sub && email ? { sub, email } : null;
  },
};

let consents: { guardian: string; learner: string; sha: string }[];
let app: ReturnType<typeof buildIiosMock>["app"];
let ids: ReturnType<typeof memoryIdentityStore>;
beforeEach(() => {
  consents = [];
  const kernel: ConsentKernel = {
    async hasConsent(_o, learner, _p, guardian) {
      return consents.some((c) => c.learner === learner && (!guardian || c.guardian === guardian));
    },
    async recordConsent(_o, guardian, learner, c) {
      if (guardian !== "iios-principal-guardian-1" || c.sha256 !== sha256(BODY)) return false;
      consents.push({ guardian, learner, sha: c.sha256 });
      return true;
    },
  };
  ids = memoryIdentityStore();
  ({ app } = buildIiosMock({
    key: randomBytes(32),
    clientId: "ogc",
    clientSecret: SECRET,
    google,
    identities: ids,
    consent: {
      kernel,
      texts: memoryConsentTexts([{ orgId: ORG_NOVA, purpose: "ogc.platform", version: "v1", body: BODY }]),
    },
  }));
});

const grantFor = async (principalId: string) =>
  (
    await app.inject({ method: "POST", url: "/v1/dev/grants", headers: auth, payload: { principalId, orgId: ORG_NOVA } })
  ).json().grant as string;
const post = (url: string, payload: object) => app.inject({ method: "POST", url, headers: auth, payload });

describe("guardian consent (A2b-3)", () => {
  it("only a guardian may ask or consent", async () => {
    const staff = await grantFor("iios-principal-staff-1");
    expect((await post("/v1/consent/status", { grant: staff, orgId: ORG_NOVA, learners: [] })).statusCode).toBe(403);
    expect((await post("/v1/consent/status", { grant: "forged", orgId: ORG_NOVA })).statusCode).toBe(403);
  });

  it("status shows the exact text and hash; consenting needs that hash; then consented", async () => {
    const g = await grantFor("iios-principal-guardian-1");
    const s = (await post("/v1/consent/status", { grant: g, orgId: ORG_NOVA, learners: ["iios-principal-learner-1"] })).json();
    expect(s.text).toEqual({ version: "v1", sha256: sha256(BODY), body: BODY });
    expect(s.learners).toEqual([{ learner: "iios-principal-learner-1", consented: false }]);

    const stale = await post("/v1/consent/record", { grant: g, orgId: ORG_NOVA, learner: "iios-principal-learner-1", version: "v1", sha256: sha256("old") });
    expect([stale.statusCode, stale.json()]).toEqual([409, { ok: false, reason: "text_changed" }]);
    const ok = await post("/v1/consent/record", { grant: g, orgId: ORG_NOVA, learner: "iios-principal-learner-1", version: "v1", sha256: sha256(BODY) });
    expect(ok.json()).toEqual({ ok: true });
    const again = await post("/v1/consent/record", { grant: g, orgId: ORG_NOVA, learner: "iios-principal-learner-1", version: "v1", sha256: sha256(BODY) });
    expect(again.json()).toEqual({ ok: true, already: true });
    const s2 = (await post("/v1/consent/status", { grant: g, orgId: ORG_NOVA, learners: ["iios-principal-learner-1"] })).json();
    expect(s2.learners[0].consented).toBe(true);
  });

  it("a revoked guardian grant cannot consent", async () => {
    const g = await grantFor("iios-principal-guardian-1");
    await post("/v1/grants/revoke", { grant: g });
    expect((await post("/v1/consent/status", { grant: g, orgId: ORG_NOVA })).statusCode).toBe(403);
  });

  it("a learner signs in only after a guardian consented", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-learner-1", email: "linh@x.vn", invitedBy: "t" });
    const before = await post("/v1/signin/google", { idToken: "ok:sub-linh:linh@x.vn", orgId: ORG_NOVA });
    expect([before.statusCode, before.json()]).toEqual([403, { error: "consent_required" }]);
    consents.push({ guardian: "iios-principal-guardian-1", learner: "iios-principal-learner-1", sha: sha256(BODY) });
    expect((await post("/v1/signin/google", { idToken: "ok:sub-linh:linh@x.vn", orgId: ORG_NOVA })).statusCode).toBe(200);
  });

  it("guardians and staff are not gated by consent", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-guardian-1", email: "mai@x.vn", invitedBy: "t" });
    expect((await post("/v1/signin/google", { idToken: "ok:sub-mai:mai@x.vn", orgId: ORG_NOVA })).statusCode).toBe(200);
  });
});
