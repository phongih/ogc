// OGC-ADR-057: a school signs up for a trial with Google; a super admin approves it with one click
// (IIOS queues provision_org — the worker opens the school) or rejects it.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildIiosMock } from "@ogc/iios-mock";
import { memoryDirectoryQueue } from "@ogc/iios-mock/directory";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { TERMS_VERSION } from "./domains/signup.js";
import { ADMIN_URL, freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const NOVA = "00000000-0000-4000-8000-000000000001"; // here: the OGC Platform organization
const LUMEN = "00000000-0000-4000-8000-000000000002"; // the platform as seen by `school`
const ADMIN = "iios-principal-admin-1";

describe.skipIf(!hasPg)("api — trial sign-up (ADR-057)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let api: ReturnType<typeof buildApi>;
  // the same people, but here NOVA is a school and LUMEN is the platform organization
  let school: ReturnType<typeof buildApi>;
  let su: pg.Client;
  const queue = memoryDirectoryQueue();

  beforeAll(async () => {
    t = await freshDb();
    const u = new URL(ADMIN_URL);
    u.pathname = `/${t.name}`;
    su = new pg.Client({ connectionString: u.toString() });
    await su.connect();
    ({ app: iios } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
      google: {
        async verify(tok) {
          const [k, sub, email] = tok.split(":");
          return k === "ok" && sub && email ? { sub, email, name: "Lan" } : null;
        },
      },
      kernel: {
        async resolve() {
          return { role: "staff" as const, orgAdmin: true };
        },
        roleOf: (o: string) => (o === NOVA ? "iios_app_o_platform" : "iios_app_o_alpha"),
      },
      directory: { queue },
    }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: base, clientSecret: SECRET }),
      platform: { orgId: NOVA, orgName: "OGC Platform" },
      signIn: { googleClientId: "client.apps.googleusercontent.com", orgId: NOVA, orgName: "OGC Platform" },
    });
    await api.ready();
    school = buildApi({ db: t.app, iios: httpIiosClient({ baseUrl: base, clientSecret: SECRET }), platform: { orgId: LUMEN, orgName: "OGC Platform" } });
    await school.ready();
  });
  afterAll(async () => {
    await su?.end();
    await api?.close();
    await school?.close();
    await iios?.close();
    await t?.drop();
  });

  let ip = 0;
  const signup = (body: Record<string, unknown>) =>
    api.inject({ method: "POST", url: "/v1/public/signup", payload: body, remoteAddress: `10.0.0.${++ip}` });
  const form = (who: string, extra: Record<string, unknown> = {}) => ({
    idToken: `ok:sub-${who}:${who}@example.com`,
    orgName: `Trường ${who}`,
    centerName: "Cơ sở 1",
    centerAddress: "1 Example St",
    contactName: "Lan Tran",
    phone: "0901 234 567",
    learnersHint: 12,
    terms: TERMS_VERSION,
    ...extra,
  });
  const grant = async (org = NOVA) =>
    (
      (await (
        await fetch(`${base}/v1/dev/grants`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({ principalId: ADMIN, orgId: org }),
        })
      ).json()) as { grant: string }
    ).grant;
  const as = async (who: "platform" | "school", method: "GET" | "POST", url: string, payload?: unknown) =>
    (who === "platform" ? api : school).inject({
      method,
      url,
      headers: { authorization: `Bearer ${await grant()}`, "x-ogc-org": NOVA, "idempotency-key": randomBytes(12).toString("hex") },
      ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
    });

  it("the health check says sign-up is open", async () => {
    expect((await api.inject({ method: "GET", url: "/v1/health" })).json()).toMatchObject({ signup: true });
  });

  it("a school asks with a verified Google account; one open request per account; terms and names are checked", async () => {
    expect((await signup(form("a", { idToken: "bad-token-xyz" }))).statusCode).toBe(401);
    expect((await signup(form("a", { terms: "old" }))).statusCode).toBe(400);
    expect((await signup(form("a", { orgName: "https://spam.example" }))).json()).toMatchObject({ error: "invalid", path: "orgName" });
    const ok = await signup(form("a"));
    expect(ok.json()).toEqual({ ok: true, email: "a@example.com" });
    expect((await signup(form("a"))).json()).toEqual({ error: "already_requested" });
    expect((await signup(form("a", { idToken: "ok:sub-a:other@example.com" }))).json()).toEqual({ error: "already_requested" });
    // the super admins are told
    expect((await su.query("select kind, text from staff_notice where org_id = $1", [NOVA])).rows).toEqual([
      { kind: "signup_request", text: "Đăng ký dùng thử mới: Trường a (a@example.com)" },
    ]);
  });

  it("only the platform's super admins see and decide requests", async () => {
    expect((await as("school", "GET", "/v1/platform/signups")).statusCode).toBe(403);
    const l = (await as("platform", "GET", "/v1/platform/signups")).json();
    expect(l.trial).toEqual({ days: 14, maxLearners: 15, maxCenters: 1 });
    expect(l.signups).toEqual([expect.objectContaining({ state: "pending", email: "a@example.com", orgName: "Trường a", centerName: "Cơ sở 1", learnersHint: 12 })]);
    expect((await as("school", "POST", `/v1/platform/signups/${l.signups[0].id}/approve`, {})).statusCode).toBe(403);
  });

  it("approve: one click queues provision_org with the request's details; a second click is refused", async () => {
    const [s] = (await as("platform", "GET", "/v1/platform/signups")).json().signups;
    const r = await as("platform", "POST", `/v1/platform/signups/${s.id}/approve`, {});
    expect(r.statusCode).toBe(200);
    const orgId = r.json().orgId as string;
    expect(queue.items).toEqual([
      expect.objectContaining({
        orgId: NOVA,
        kind: "provision_org",
        payload: expect.objectContaining({
          orgId,
          name: "Trường a",
          admin: { name: "Lan Tran", email: "a@example.com" },
          center: { name: "Cơ sở 1", address: "1 Example St", phone: "0901 234 567" },
          trialDays: 14,
          signupId: s.id,
        }),
      }),
    ]);
    expect((await as("platform", "POST", `/v1/platform/signups/${s.id}/approve`, {})).json()).toEqual({ error: "not_pending" });
    expect(queue.items).toHaveLength(1);
    expect((await as("platform", "GET", "/v1/platform/signups")).json().signups[0]).toMatchObject({ state: "approved", newOrgId: orgId, decidedBy: ADMIN });
    // the worker refused it → shown as failed with the reason; it may be approved again
    queue.items[0]!.state = "rejected";
    queue.items[0]!.error = "invalid: example";
    expect((await as("platform", "GET", "/v1/platform/signups")).json().signups[0]).toMatchObject({ state: "failed", error: "invalid: example" });
    // the worker marks it provisioned (as the owner role, in the platform organization)
    await su.query("update signup_request set state = 'provisioned' where id = $1", [s.id]);
    expect((await signup(form("a"))).json()).toEqual({ error: "already_has_trial" });
  });

  it("reject: with a reason; the school may ask again later", async () => {
    await signup(form("b"));
    const s = (await as("platform", "GET", "/v1/platform/signups")).json().signups.find((x: { email: string }) => x.email === "b@example.com");
    expect((await as("platform", "POST", `/v1/platform/signups/${s.id}/reject`, { reason: "Không phải trung tâm" })).json()).toEqual({ ok: true });
    expect((await as("platform", "POST", `/v1/platform/signups/${s.id}/reject`, {})).json()).toEqual({ error: "not_pending" });
    expect((await signup(form("b"))).json()).toEqual({ ok: true, email: "b@example.com" });
  });

  it("a school on a trial sees how many days are left (expiry only warns); others see none", async () => {
    expect((await as("school", "GET", "/v1/me/trial")).json()).toEqual({ trial: null });
    await su.query(`
      INSERT INTO biz_plan (org_id, code, name, price_vnd, max_learners, max_centers, updated_by) VALUES ('${LUMEN}', 'dung-thu', 'Dùng thử', 0, 15, 1, 'x') ON CONFLICT DO NOTHING;
      INSERT INTO biz_customer (org_id, customer_org, name, status, plan_code, started_on, trial_ends_on, created_by)
        VALUES ('${LUMEN}', '${NOVA}', 'Nova', 'trial', 'dung-thu', current_date, (now() at time zone 'Asia/Ho_Chi_Minh')::date + 3, 'x');`);
    expect((await as("school", "GET", "/v1/me/trial")).json()).toMatchObject({ trial: { daysLeft: 3, maxLearners: 15, maxCenters: 1 } });
    await su.query(`UPDATE biz_customer SET trial_ends_on = (now() at time zone 'Asia/Ho_Chi_Minh')::date - 2 WHERE org_id = '${LUMEN}' AND customer_org = '${NOVA}'`);
    expect((await as("school", "GET", "/v1/me/trial")).json()).toMatchObject({ trial: { daysLeft: -2 } });
    expect((await as("platform", "GET", "/v1/me/trial")).json()).toEqual({ trial: null });
  });

  it("limits sign-ups from one address", async () => {
    const one = () => api.inject({ method: "POST", url: "/v1/public/signup", payload: form("x", { idToken: "bad-token-xyz" }), remoteAddress: "10.9.9.9" });
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await one()).statusCode);
    expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
  });
});
