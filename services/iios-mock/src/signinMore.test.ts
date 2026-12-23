// SI-1 (OGC-ADR-086): sign in with Microsoft 365 (only the tenants an org registered) and with a
// one-time code by e-mail. Invite first, as for Google: no invite, no account.
import { generateKeyPairSync, randomBytes, sign as rsaSign } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { buildIiosMock } from "./server.js";
import { memoryDirectoryQueue } from "./directoryQueue.js";
import { memoryIdentityStore } from "./identity.js";
import { checkIdToken, memoryMsTenants, type MicrosoftVerifier } from "./microsoft.js";
import { memoryEmailCodes, type Mailer } from "./emailCode.js";
import { ORG_LUMEN, ORG_NOVA } from "./seed.js";

const SECRET = "test-client-secret-0123456789";
const auth = { authorization: `Bearer ${SECRET}` };
const VERIFIER = "v".repeat(43);
const TID = "11111111-1111-4111-8111-111111111111"; // the school's tenant
const EVIL = "22222222-2222-4222-8222-222222222222"; // another tenant, any e-mail on its users
const OID = "33333333-3333-4333-8333-333333333333";

// "code:<tid>:<oid>:<email>" is a good code
const verifier: MicrosoftVerifier = {
  async exchange(code, v) {
    if (v !== VERIFIER) return null;
    if (code === "down") throw new Error("unreachable");
    const [k, tid, oid, email] = code.split(":");
    return k === "code" && tid && oid && email ? { tid, oid, email, name: "Phong" } : null;
  },
  async tenantOf(domain) {
    return domain === "sna.edu.vn" ? TID : domain === "evil.example" ? EVIL : null;
  },
};

let app: ReturnType<typeof buildIiosMock>["app"];
let ids: ReturnType<typeof memoryIdentityStore>;
let tenants: ReturnType<typeof memoryMsTenants>;
let codes: ReturnType<typeof memoryEmailCodes>;
let sent: { to: string; text: string }[];
let t = Date.UTC(2026, 11, 24, 2, 0);
beforeEach(() => {
  t = Date.UTC(2026, 11, 24, 2, 0);
  ids = memoryIdentityStore();
  tenants = memoryMsTenants();
  codes = memoryEmailCodes();
  sent = [];
  const mailer: Mailer = {
    async send(to, _s, text) {
      sent.push({ to, text });
      return true;
    },
  };
  ({ app } = buildIiosMock({
    key: randomBytes(32),
    clientId: "ogc",
    clientSecret: SECRET,
    now: () => t,
    identities: ids,
    microsoft: { verifier, tenants },
    emailCode: { store: codes, mailer },
    directory: { queue: memoryDirectoryQueue() },
  }));
});

const post = async (url: string, payload: Record<string, unknown>) => {
  const r = await app.inject({ method: "POST", url, headers: auth, payload });
  return { status: r.statusCode, body: r.json() as Record<string, unknown> };
};
const grantOf = async (principalId: string, orgId = ORG_NOVA) => (await post("/v1/dev/grants", { principalId, orgId })).body.grant as string;
const ms = (b: Record<string, unknown>) => post("/v1/signin/microsoft", { codeVerifier: VERIFIER, ...b });
const register = async (domain: string, orgId = ORG_NOVA, by = "iios-principal-admin-1") =>
  post("/v1/identity/microsoft-tenants", { grant: await grantOf(by, orgId), orgId, add: domain });
const lastCode = () => /là: (\d{6})/.exec(sent[sent.length - 1]?.text ?? "")?.[1] ?? "";

describe("Microsoft 365 sign-in (ADR-086)", () => {
  it("only accounts of a tenant the org registered; the e-mail of another tenant is not trusted", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-guardian-1", email: "phong@sna.edu.vn", invitedBy: "t" });
    expect(await ms({ code: `code:${TID}:${OID}:phong@sna.edu.vn` })).toEqual({ status: 403, body: { error: "tenant_not_registered" } });
    // only the org admin registers a tenant, by its domain
    expect((await register("sna.edu.vn", ORG_NOVA, "iios-principal-teacher-1")).status).toBe(403);
    expect((await register("nowhere.example")).status).toBe(404);
    const r = await register("sna.edu.vn");
    expect(r.body).toMatchObject({ tenants: [{ tenantId: TID, domain: "sna.edu.vn" }] });
    // a tenant registered by ANOTHER org cannot claim NOVA's invite with the same e-mail (nOAuth)
    await tenants.add(ORG_LUMEN, EVIL, "evil.example", "t"); // (Lumen has no org admin in the seed)
    expect(await ms({ code: `code:${EVIL}:${OID}:phong@sna.edu.vn` })).toEqual({ status: 403, body: { error: "not_invited" } });
    const first = await ms({ code: `code:${TID}:${OID}:phong@sna.edu.vn` });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ orgId: ORG_NOVA, principalId: "iios-principal-guardian-1", displayName: "Phong" });
    // the account is now linked by tenant + object id: the invite is used
    expect(ids.links).toEqual([expect.objectContaining({ provider: "microsoft", subject: `${TID}:${OID}`, principalId: "iios-principal-guardian-1" })]);
    expect((await ms({ code: `code:${TID}:${OID}:renamed@sna.edu.vn` })).body).toMatchObject({ principalId: "iios-principal-guardian-1" });
    // the org removes its tenant: no more Microsoft sign-ins there
    await post("/v1/identity/microsoft-tenants", { grant: await grantOf("iios-principal-admin-1"), orgId: ORG_NOVA, remove: TID });
    expect((await ms({ code: `code:${TID}:${OID}:phong@sna.edu.vn` })).status).toBe(403);
  });

  it("several organizations: the browser chooses with a short ticket; Microsoft down is a 503", async () => {
    await register("sna.edu.vn");
    await tenants.add(ORG_LUMEN, TID, "sna.edu.vn", "t");
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-teacher-1", email: "t@sna.edu.vn", invitedBy: "t" });
    await ids.invite({ orgId: ORG_LUMEN, principalId: "iios-principal-staff-org2", email: "t@sna.edu.vn", invitedBy: "t" });
    const c = await ms({ code: `code:${TID}:${OID}:t@sna.edu.vn` });
    expect(c.body.choose).toEqual([ORG_NOVA, ORG_LUMEN].sort());
    const done = await post("/v1/signin/microsoft", { ticket: c.body.ticket, orgId: ORG_LUMEN });
    expect(done.body).toMatchObject({ orgId: ORG_LUMEN, principalId: "iios-principal-staff-org2" });
    t += 6 * 60_000; // the ticket lasts 5 minutes
    expect((await post("/v1/signin/microsoft", { ticket: c.body.ticket, orgId: ORG_NOVA })).status).toBe(401);
    expect(await ms({ code: "down" })).toEqual({ status: 503, body: { error: "microsoft_unavailable" } });
  });

  it("the ID token check: signature, audience, issuer of its own tenant, no personal accounts", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const now = 1_800_000_000;
    const tok = (claims: Record<string, unknown>, kid = "k1") => {
      const h = Buffer.from(JSON.stringify({ alg: "RS256", kid })).toString("base64url");
      const p = Buffer.from(JSON.stringify(claims)).toString("base64url");
      return `${h}.${p}.${rsaSign("RSA-SHA256", Buffer.from(`${h}.${p}`), privateKey).toString("base64url")}`;
    };
    const ok = { tid: TID, oid: OID, aud: "app", iss: `https://login.microsoftonline.com/${TID}/v2.0`, exp: now + 600, iat: now, preferred_username: "Phong@SNA.edu.vn", name: "Phong" };
    const key = (k: string) => (k === "k1" ? publicKey : undefined);
    expect(checkIdToken(tok(ok), key, "app", now)).toEqual({ tid: TID, oid: OID, email: "phong@sna.edu.vn", name: "Phong" });
    expect(checkIdToken(tok(ok, "k2"), key, "app", now)).toBeNull();
    expect(checkIdToken(tok({ ...ok, aud: "other" }), key, "app", now)).toBeNull();
    expect(checkIdToken(tok({ ...ok, iss: `https://login.microsoftonline.com/${EVIL}/v2.0` }), key, "app", now)).toBeNull();
    expect(checkIdToken(tok({ ...ok, exp: now - 120 }), key, "app", now)).toBeNull();
    const personal = "9188040d-6c67-4c5b-b112-36a304b66dad";
    expect(checkIdToken(tok({ ...ok, tid: personal, iss: `https://login.microsoftonline.com/${personal}/v2.0` }), key, "app", now)).toBeNull();
    const [h, p] = tok(ok).split(".");
    expect(checkIdToken(`${h}.${p}.${Buffer.from("forged").toString("base64url")}`, key, "app", now)).toBeNull();
  });
});

describe("E-mail code sign-in (ADR-086)", () => {
  it("a code goes only to an invited e-mail; the right code signs in once", async () => {
    // an unknown address: the same answer, no mail
    expect(await post("/v1/signin/email/start", { email: "who@example.com" })).toEqual({ status: 200, body: { sent: true } });
    expect(sent).toEqual([]);
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-guardian-1", email: "me@yahoo.com", invitedBy: "t" });
    expect((await post("/v1/signin/email/start", { email: " Me@Yahoo.com " })).body).toEqual({ sent: true });
    expect(sent.map((x) => x.to)).toEqual(["me@yahoo.com"]);
    const code = lastCode();
    expect(code).toMatch(/^\d{6}$/);
    expect(codes.rows.get("me@yahoo.com")!.code_mac).not.toContain(code); // only an HMAC is kept
    const wrong = code === "000000" ? "111111" : "000000";
    expect((await post("/v1/signin/email/verify", { email: "me@yahoo.com", code: wrong })).status).toBe(401);
    const ok = await post("/v1/signin/email/verify", { email: "me@yahoo.com", code });
    expect(ok.body).toMatchObject({ orgId: ORG_NOVA, principalId: "iios-principal-guardian-1" });
    expect(ids.links).toEqual([expect.objectContaining({ provider: "email", subject: "me@yahoo.com" })]);
    // used once
    expect((await post("/v1/signin/email/verify", { email: "me@yahoo.com", code })).status).toBe(401);
  });

  it("one mail a minute; five wrong tries end a code; ten minutes end it too", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-teacher-1", email: "co@yahoo.com", invitedBy: "t" });
    await post("/v1/signin/email/start", { email: "co@yahoo.com" });
    await post("/v1/signin/email/start", { email: "co@yahoo.com" });
    expect(sent).toHaveLength(1);
    const code = lastCode();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) await post("/v1/signin/email/verify", { email: "co@yahoo.com", code: wrong });
    expect((await post("/v1/signin/email/verify", { email: "co@yahoo.com", code })).status).toBe(401);
    t += 61_000;
    await post("/v1/signin/email/start", { email: "co@yahoo.com" });
    expect(sent).toHaveLength(2);
    t += 11 * 60_000;
    expect((await post("/v1/signin/email/verify", { email: "co@yahoo.com", code: lastCode() })).status).toBe(401);
  });

  it("a person already linked (Google) can also sign in with a code to that e-mail", async () => {
    await ids.invite({ orgId: ORG_NOVA, principalId: "iios-principal-admin-1", email: "boss@sna.edu.vn", invitedBy: "t" });
    expect(await ids.signIn(ORG_NOVA, "google-sub-1", "boss@sna.edu.vn")).toMatchObject({ provider: "google" });
    await post("/v1/signin/email/start", { email: "boss@sna.edu.vn" });
    const r = await post("/v1/signin/email/verify", { email: "boss@sna.edu.vn", code: lastCode() });
    expect(r.body).toMatchObject({ principalId: "iios-principal-admin-1" });
    expect(ids.links).toHaveLength(1); // no second link
  });
});
