// IIOS operator status (GET /v1/iios/status) — admin-only, read-only. No PostgreSQL needed: the
// route reads the resolved context and the deployment's declared IIOS backend, and touches no
// tenant data. A fake IIOS client decides the grant so the secured pipeline runs end to end.
import { describe, expect, it } from "vitest";
import type { IiosGrantedContext } from "@ogc/contracts";
import type { IiosClient, ResolveOutcome } from "./iios.js";
import { buildApi, type ApiDeps } from "./server.js";

const NOVA = "00000000-0000-4000-8000-000000000001";

const ctx = (orgAdmin: boolean): IiosGrantedContext => ({
  clientId: "ogc",
  orgId: NOVA,
  principalId: "iios-principal-olivia",
  role: "staff",
  purpose: "ogc.platform",
  orgAdmin,
  requestId: "r",
  grantRef: "g",
  expiresAt: "2099-01-01T00:00:00Z",
});

// A grant string of "admin" resolves to an org admin; anything else to a plain staff principal.
// `dir` lets a test give IIOS a status() answer (the true directory), or omit it entirely.
const mkIios = (dir?: { directory: "kernel" | "seed"; orgs: string[] }): IiosClient => ({
  async resolve(grant): Promise<ResolveOutcome> {
    return { kind: "valid", context: ctx(grant === "admin") };
  },
  ...(dir ? { status: async () => dir } : {}),
});

const build = (backend?: ApiDeps["iiosBackend"], dir?: { directory: "kernel" | "seed"; orgs: string[] }) =>
  buildApi({ db: {} as unknown as ApiDeps["db"], iios: mkIios(dir), iiosBackend: backend });

const status = (grant: string, app: ReturnType<typeof build>) =>
  app.inject({
    method: "GET",
    url: "/v1/iios/status",
    headers: { authorization: `Bearer ${grant}`, "x-ogc-org": NOVA },
  });

describe("GET /v1/iios/status", () => {
  it("an org admin sees the backend, dev-login flag and their resolved context", async () => {
    const app = build("mock");
    const res = await status("admin", app);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      backend: "mock",
      devLogin: false,
      resolve: "ok",
      orgId: NOVA,
      principalId: "iios-principal-olivia",
      role: "staff",
      orgAdmin: true,
    });
    await app.close();
  });

  it("reports the real kernel when the deployment is bound to it", async () => {
    const app = build("kernel");
    const res = await status("admin", app);
    expect(res.statusCode).toBe(200);
    expect(res.json().backend).toBe("kernel");
    await app.close();
  });

  it("reports the TRUE directory IIOS resolves from, plus kernel orgs", async () => {
    const app = build("mock", { directory: "kernel", orgs: ["nova", "lumen"] });
    const res = await status("admin", app);
    expect(res.json()).toMatchObject({ directory: "kernel", kernelOrgs: ["nova", "lumen"] });
    await app.close();
  });

  it("directory is 'unknown' when IIOS does not expose a status", async () => {
    const app = build("mock"); // mkIios without status()
    const res = await status("admin", app);
    expect(res.json()).toMatchObject({ directory: "unknown", kernelOrgs: [] });
    await app.close();
  });

  it("defaults the backend to mock when the deployment declares none", async () => {
    const app = build(undefined);
    const res = await status("admin", app);
    expect(res.json().backend).toBe("mock");
    await app.close();
  });

  it("refuses a non-admin caller (403), leaking no status", async () => {
    const app = build("mock");
    const res = await status("staff", app);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "not_admin" });
    await app.close();
  });

  it("refuses with no grant (401), before any status is formed", async () => {
    const app = build("mock");
    const res = await app.inject({
      method: "GET",
      url: "/v1/iios/status",
      headers: { "x-ogc-org": NOVA },
    });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});
