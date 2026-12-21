// OGC-ADR-059: sign-in with Zalo. Zalo's code is exchanged by IIOS (secret key + appsecret_proof);
// an account is linked by a one-time code the center creates; then it signs in directly.
import { createHmac, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { buildIiosMock } from "./server.js";
import { memoryDirectoryQueue } from "./directoryQueue.js";
import { httpZaloVerifier, memoryZaloLinks, openZaloTicket, zaloTicket, type ZaloVerifier } from "./zalo.js";
import { ORG_LUMEN, ORG_NOVA } from "./seed.js";

const SECRET = "test-client-secret-0123456789";
const auth = { authorization: `Bearer ${SECRET}` };
const VERIFIER = "v".repeat(43);
// "code-<sub>" is a good code for Zalo account <sub>
const verifier: ZaloVerifier = {
  // a Mini App token "mat-<sub>" belongs to Zalo account <sub>
  async identify(token) {
    const m = /^mat-(\d+)$/.exec(token);
    return m ? { sub: m[1]!, name: null } : null;
  },
  async exchange(code, v) {
    if (v !== VERIFIER) return null;
    if (code === "code-down") throw new Error("unreachable");
    const m = /^code-(\d+)$/.exec(code);
    return m ? { sub: m[1]!, name: `Zalo ${m[1]}` } : null;
  },
};

let app: ReturnType<typeof buildIiosMock>["app"];
let links: ReturnType<typeof memoryZaloLinks>;
let t = Date.UTC(2026, 11, 21, 2, 0);
beforeEach(() => {
  t = Date.UTC(2026, 11, 21, 2, 0);
  links = memoryZaloLinks(() => t);
  ({ app } = buildIiosMock({
    key: randomBytes(32),
    clientId: "ogc",
    clientSecret: SECRET,
    now: () => t,
    zalo: { verifier, links },
    directory: { queue: memoryDirectoryQueue() },
  }));
});

const post = async (url: string, payload: Record<string, unknown>, headers: Record<string, string> = auth) => {
  const r = await app.inject({ method: "POST", url, headers, payload });
  return { status: r.statusCode, body: r.json() as Record<string, unknown> };
};
const grantOf = async (principalId: string, orgId = ORG_NOVA) => (await post("/v1/dev/grants", { principalId, orgId })).body.grant as string;
const codeFor = async (by: string, principalId: string, orgId = ORG_NOVA) =>
  post("/v1/identity/zalo-code", { grant: await grantOf(by, orgId), orgId, principalId });
const signin = (b: Record<string, unknown>) => post("/v1/signin/zalo", { codeVerifier: VERIFIER, ...b });

describe("Zalo sign-in (ADR-059)", () => {
  it("the center links a parent with a one-time code; then the parent signs in with Zalo alone", async () => {
    const c = await codeFor("iios-principal-admin-1", "iios-principal-guardian-1");
    expect(c.status).toBe(200);
    const code = c.body.code as string;
    expect(code).toMatch(/^[A-Za-z0-9_-]{24}$/);
    // not linked yet: refused
    expect(await signin({ code: "code-111" })).toEqual({ status: 403, body: { error: "not_linked" } });
    const first = await signin({ code: "code-111", invite: code });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ orgId: ORG_NOVA, principalId: "iios-principal-guardian-1", displayName: "Zalo 111" });
    expect(typeof first.body.grant).toBe("string");
    expect((await signin({ code: "code-111" })).body).toMatchObject({ principalId: "iios-principal-guardian-1" });
    // the code works once; another Zalo account cannot reuse it
    expect(await signin({ code: "code-222", invite: code })).toEqual({ status: 403, body: { error: "invite_used" } });
    // the directory shows who is linked
    const st = await post("/v1/directory/state", { grant: await grantOf("iios-principal-admin-1"), orgId: ORG_NOVA });
    expect(st.body.zalo).toEqual([{ principal: "iios-principal-guardian-1", state: "linked" }]);
  });

  it("codes expire after 7 days; a new code replaces the old one; bad codes are refused", async () => {
    const a = (await codeFor("iios-principal-staff-1", "iios-principal-learner-1")).body.code as string;
    const b = (await codeFor("iios-principal-staff-1", "iios-principal-learner-1")).body.code as string;
    expect(await signin({ code: "code-333", invite: a })).toEqual({ status: 403, body: { error: "invite_used" } });
    t += 8 * 86400_000;
    expect(await signin({ code: "code-333", invite: b })).toEqual({ status: 403, body: { error: "invite_expired" } });
    expect(await signin({ code: "code-333", invite: "x".repeat(24) })).toEqual({ status: 403, body: { error: "invite_invalid" } });
    expect(await signin({ code: "code-333", invite: "bad code!" })).toEqual({ status: 403, body: { error: "invite_invalid" } });
  });

  it("who may create a code: staff or the org admin for anyone in the directory; anyone for themselves", async () => {
    expect((await codeFor("iios-principal-teacher-1", "iios-principal-learner-1")).body).toEqual({ error: "not_staff" });
    expect((await codeFor("iios-principal-teacher-1", "iios-principal-teacher-1")).status).toBe(200);
    expect((await codeFor("iios-principal-admin-1", "nobody-here")).body).toEqual({ error: "unknown_person" });
    expect((await codeFor("iios-principal-admin-1", "iios-principal-learner-org2")).body).toEqual({ error: "unknown_person" });
    expect((await post("/v1/identity/zalo-code", { grant: "nope", orgId: ORG_NOVA, principalId: "x" })).status).toBe(403);
  });

  it("one Zalo account in two organizations: choose one with a short ticket, without signing in again", async () => {
    await signin({ code: "code-444", invite: (await codeFor("iios-principal-admin-1", "iios-principal-guardian-1")).body.code });
    await signin({ code: "code-444", invite: (await codeFor("iios-principal-staff-org2", "iios-principal-learner-org2", ORG_LUMEN)).body.code });
    const r = await signin({ code: "code-444" });
    expect(r.body.choose).toEqual([ORG_NOVA, ORG_LUMEN].sort());
    const ticket = r.body.ticket as string;
    expect((await post("/v1/signin/zalo", { ticket, orgId: ORG_LUMEN })).body).toMatchObject({ orgId: ORG_LUMEN, principalId: "iios-principal-learner-org2" });
    expect((await post("/v1/signin/zalo", { ticket: `${ticket}x`, orgId: ORG_LUMEN })).status).toBe(401);
    t += 6 * 60_000;
    expect((await post("/v1/signin/zalo", { ticket, orgId: ORG_LUMEN })).status).toBe(401);
  });

  it("the Mini App signs in with its Zalo access token: linked by a code first, then the token alone (ADR-060)", async () => {
    const code = (await codeFor("iios-principal-admin-1", "iios-principal-guardian-1")).body.code as string;
    expect(await post("/v1/signin/zalo", { accessToken: "mat-777000000" })).toEqual({ status: 403, body: { error: "not_linked" } });
    expect((await post("/v1/signin/zalo", { accessToken: "mat-777000000", invite: code })).body).toMatchObject({ principalId: "iios-principal-guardian-1", displayName: null });
    expect((await post("/v1/signin/zalo", { accessToken: "mat-777000000" })).body).toMatchObject({ principalId: "iios-principal-guardian-1" });
    expect((await post("/v1/signin/zalo", { accessToken: "not-a-zalo-token" })).status).toBe(401);
    expect((await post("/v1/signin/zalo", { accessToken: "bad token!" })).status).toBe(400);
  });

  it("refuses: a bad Zalo code, Zalo unreachable, a malformed request, no client secret", async () => {
    expect((await signin({ code: "code-abc" })).status).toBe(401);
    expect(await signin({ code: "code-down" })).toEqual({ status: 503, body: { error: "zalo_unavailable" } });
    expect((await post("/v1/signin/zalo", { code: "code-111", codeVerifier: "short" })).status).toBe(400);
    expect((await post("/v1/signin/zalo", { code: "code-111", codeVerifier: VERIFIER }, {})).status).toBe(401);
  });

  it("a Zalo account linked to one person cannot be linked to another in the same organization", async () => {
    await signin({ code: "code-555", invite: (await codeFor("iios-principal-admin-1", "iios-principal-guardian-1")).body.code });
    const other = (await codeFor("iios-principal-admin-1", "iios-principal-learner-2")).body.code;
    expect(await signin({ code: "code-555", invite: other })).toEqual({ status: 403, body: { error: "zalo_taken" } });
  });
});

describe("Zalo's API", () => {
  it("exchanges the code with the secret key, then asks /me with appsecret_proof", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.startsWith("https://oauth.zaloapp.com/v4/access_token")) return new Response(JSON.stringify({ access_token: "AT", expires_in: "3600" }));
      return new Response(JSON.stringify({ id: "8123456789", name: "Lan", error: 0 }));
    }) as unknown as typeof fetch;
    const v = httpZaloVerifier("2526114013426001270", "app-secret", fake);
    expect(await v.exchange("the-code", VERIFIER)).toEqual({ sub: "8123456789", name: "Lan" });
    expect((calls[0]!.init.headers as Record<string, string>).secret_key).toBe("app-secret");
    expect(new URLSearchParams(String(calls[0]!.init.body)).toString()).toBe(
      `app_id=2526114013426001270&grant_type=authorization_code&code=the-code&code_verifier=${VERIFIER}`,
    );
    expect(calls[1]!.url).toBe("https://graph.zalo.me/v2.0/me?fields=id,name");
    expect(calls[1]!.init.headers).toEqual({ access_token: "AT", appsecret_proof: createHmac("sha256", "app-secret").update("AT").digest("hex") });
  });

  it("outside Viet Nam Zalo withholds the name (-501): the id alone signs in", async () => {
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(url);
      if (url.startsWith("https://oauth.zaloapp.com")) return new Response(JSON.stringify({ access_token: "AT" }));
      if (url.endsWith("fields=id,name")) return new Response(JSON.stringify({ error: -501, message: "Personal information is limited due to IP address not inside Vietnam" }));
      return new Response(JSON.stringify({ id: "8123456789", error: 0 }));
    }) as unknown as typeof fetch;
    expect(await httpZaloVerifier("1", "s", fake).exchange("c", VERIFIER)).toEqual({ sub: "8123456789", name: null });
    expect(urls.slice(1)).toEqual(["https://graph.zalo.me/v2.0/me?fields=id,name", "https://graph.zalo.me/v2.0/me?fields=id"]);
  });

  it("no token, or an error from /me → not signed in", async () => {
    const noToken = (async () => new Response(JSON.stringify({ error: -14014, error_description: "invalid code" }))) as unknown as typeof fetch;
    expect(await httpZaloVerifier("1", "s", noToken).exchange("c", VERIFIER)).toBeNull();
    let n = 0;
    const meErr = (async () => new Response(JSON.stringify(n++ === 0 ? { access_token: "AT" } : { error: 452, message: "bad" }))) as unknown as typeof fetch;
    expect(await httpZaloVerifier("1", "s", meErr).exchange("c", VERIFIER)).toBeNull();
  });

  it("tickets are sealed and short-lived", () => {
    const k = randomBytes(32);
    const tk = zaloTicket(k, { sub: "1", name: "A" }, 1000);
    expect(openZaloTicket(k, tk, 2000)).toEqual({ sub: "1", name: "A" });
    expect(openZaloTicket(randomBytes(32), tk, 2000)).toBeNull();
    expect(openZaloTicket(k, tk, 1000 + 5 * 60_000)).toBeNull();
  });
});
