// OGC-ADR-050: the center records a parent's consent (paper, Zalo, in person, phone) so the parent
// needs no account. A learner signs in with that record or with a consent the parent gave from
// their own account; withdrawing the record closes sign-in again.
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { buildIiosMock } from "./server.js";
import { memoryIdentityStore } from "./identity.js";
import { memoryCenterConsents, memoryConsentTexts } from "./consent.js";
import { memoryDirectoryQueue } from "./directoryQueue.js";
import type { GoogleIdentity, GoogleVerifier } from "./google.js";

const SECRET = "test-client-secret-0123456789";
const auth = { authorization: `Bearer ${SECRET}` };
const ORG = "cb17585d-6935-447a-8a81-c2b820fc5826";
const google: GoogleVerifier = {
  async verify(t): Promise<GoogleIdentity | null> {
    const [k, sub, email] = t.split(":");
    return k === "ok" && sub && email ? { sub, email } : null;
  },
};
const ROLES: Record<string, { role: "staff" | "teacher" | "learner"; orgAdmin: boolean }> = {
  "adm-1": { role: "staff", orgAdmin: true },
  "tch-1": { role: "teacher", orgAdmin: false },
  "lrn-1": { role: "learner", orgAdmin: false },
};
const kernel = {
  async resolve(_o: string, sub: string) {
    return ROLES[sub] ?? null;
  },
  async holds(_o: string, sub: string, type: string) {
    return ROLES[sub]?.role === type;
  },
};
let parentConsented = false;
const consentKernel = {
  async hasConsent() {
    return parentConsented;
  },
  async recordConsent() {
    return false;
  },
};

let center: ReturnType<typeof memoryCenterConsents>;
let app: ReturnType<typeof buildIiosMock>["app"];
beforeEach(async () => {
  parentConsented = false;
  center = memoryCenterConsents();
  const ids = memoryIdentityStore();
  for (const p of ["adm-1", "tch-1", "lrn-1"]) await ids.invite({ orgId: ORG, principalId: p, email: `${p}@x.vn`, invitedBy: "t" });
  ({ app } = buildIiosMock({
    key: randomBytes(32),
    clientId: "ogc",
    clientSecret: SECRET,
    google,
    identities: ids,
    kernel,
    consent: {
      kernel: consentKernel,
      texts: memoryConsentTexts([{ orgId: ORG, purpose: "ogc.platform", version: "2026-12-v1", body: "text" }]),
      center,
    },
    directory: { queue: memoryDirectoryQueue() },
  }));
});

const post = async (url: string, payload: Record<string, unknown>) => {
  const r = await app.inject({ method: "POST", url, headers: auth, payload });
  return { status: r.statusCode, body: r.json() as Record<string, unknown> };
};
const signIn = (who: string) => post("/v1/signin/google", { idToken: `ok:sub-${who}:${who}@x.vn`, orgId: ORG });
const grantOf = async (who: string) => (await signIn(who)).body.grant as string;

describe("consent recorded by the center (ADR-050)", () => {
  it("a learner is refused until a staff member records the parent's consent, then signs in", async () => {
    expect((await signIn("lrn-1")).body).toEqual({ error: "consent_required" });
    const admin = await grantOf("adm-1");
    const r = await post("/v1/directory/consent", {
      grant: admin, orgId: ORG, learner: "lrn-1", method: "paper", guardianName: "Mẹ của An", note: "phiếu số 12",
    });
    expect(r).toEqual({ status: 200, body: { ok: true } });
    expect(center.rows[0]).toMatchObject({ learner: "lrn-1", method: "paper", recordedBy: "adm-1", textVersion: "2026-12-v1" });
    expect((await signIn("lrn-1")).status).toBe(200);
  });

  it("a parent's own consent (kernel) still lets the learner in", async () => {
    parentConsented = true;
    expect((await signIn("lrn-1")).status).toBe(200);
  });

  it("only staff record; the learner must be a learner of the org; method and parent name are required", async () => {
    const teacher = await grantOf("tch-1");
    expect((await post("/v1/directory/consent", { grant: teacher, orgId: ORG, learner: "lrn-1", method: "zalo", guardianName: "X" })).status).toBe(403);
    const admin = await grantOf("adm-1");
    expect((await post("/v1/directory/consent", { grant: admin, orgId: ORG, learner: "tch-1", method: "zalo", guardianName: "X" })).body).toEqual({ error: "unknown_learner" });
    expect((await post("/v1/directory/consent", { grant: admin, orgId: ORG, learner: "lrn-1", method: "email", guardianName: "X" })).status).toBe(400);
    expect((await post("/v1/directory/consent", { grant: admin, orgId: ORG, learner: "lrn-1", method: "zalo", guardianName: " " })).body).toEqual({ error: "guardian_name_required" });
    expect(center.rows).toEqual([]);
  });

  it("withdrawing closes the learner's sign-in again; the state shows both kinds of consent", async () => {
    const admin = await grantOf("adm-1");
    await post("/v1/directory/consent", { grant: admin, orgId: ORG, learner: "lrn-1", method: "zalo", guardianName: "Bố" });
    const s = await post("/v1/directory/state", { grant: admin, orgId: ORG, learners: ["lrn-1"] });
    expect(s.body.consents).toEqual([
      { learner: "lrn-1", parent: false, center: expect.objectContaining({ method: "zalo", guardianName: "Bố", recordedBy: "adm-1" }) },
    ]);
    expect((await post("/v1/directory/consent-revoke", { grant: admin, orgId: ORG, learner: "lrn-1" })).body).toEqual({ ok: true });
    expect((await signIn("lrn-1")).body).toEqual({ error: "consent_required" });
    expect((await post("/v1/directory/consent-revoke", { grant: admin, orgId: ORG, learner: "lrn-1" })).status).toBe(404);
  });

  it("the state answers for a whole school's roll, not 50 learners", async () => {
    const admin = await grantOf("adm-1");
    const many = Array.from({ length: 340 }, (_, i) => `lrn-${i + 1}`);
    const s = await post("/v1/directory/state", { grant: admin, orgId: ORG, learners: many });
    expect(s.body.consents).toHaveLength(340);
  });
});

describe("the nightly ManageBac sync as a system actor (K12-MB-sync)", () => {
  const svc = { grant: "service:managebac-sync", orgId: ORG };
  it("reads the state, records consent from the school's records, queues the sync's kinds only", async () => {
    expect((await post("/v1/directory/state", svc)).status).toBe(200);
    expect(
      (await post("/v1/directory/consent", { ...svc, learner: "lrn-1", method: "other", guardianName: "Mẹ" })).body,
    ).toEqual({ ok: true });
    expect(center.rows[0]).toMatchObject({ learner: "lrn-1", recordedBy: "svc-managebac" });
    expect((await post("/v1/directory/request", { ...svc, kind: "add_class", payload: { name: "X", center: "c1" } })).status).toBe(200);
    expect((await post("/v1/directory/request", { ...svc, kind: "open_center", payload: {} })).body).toEqual({ error: "not_for_service" });
    expect(
      (await post("/v1/directory/request", { ...svc, kind: "add_person", payload: { role: "staff", name: "S", email: "s@x.vn" } })).body,
    ).toEqual({ error: "not_for_service" });
    // only a student leaves through the sync
    expect((await post("/v1/directory/request", { ...svc, kind: "deactivate_person", payload: { id: "tch-1" } })).body).toEqual({ error: "not_for_service" });
    expect((await post("/v1/directory/request", { ...svc, kind: "deactivate_person", payload: { id: "lrn-1" } })).status).toBe(200);
    // never a parent's verification, never another route
    expect((await post("/v1/directory/verify-guardian", { ...svc, guardian: "g", learner: "lrn-1", evidence: "x" })).status).toBe(403);
    expect((await post("/v1/identity/zalo-code", { ...svc, principalId: "lrn-1" })).status).not.toBe(200);
    expect((await post("/v1/directory/state", { ...svc, orgId: "not-a-uuid" })).status).toBe(403);
  });
});
