import { describe, expect, it } from "vitest";
import { Kysely, PostgresDialect } from "kysely";
import pg from "pg";
import { buildApi } from "./server.js";
import { httpIiosClient } from "./iios.js";
import { routeNeed } from "./routeAccess.js";

describe("AR-0: the staff access table", () => {
  it("gives every secured route a requirement (a new route must say what it asks of staff)", async () => {
    const db = new Kysely<never>({
      dialect: new PostgresDialect({
        pool: new pg.Pool({ connectionString: "postgres://x@127.0.0.1:1/x" }),
      }),
    });
    const api = buildApi({
      db: db as never,
      iios: httpIiosClient({ baseUrl: "http://127.0.0.1:1", clientSecret: "x" }),
      platform: { orgId: "00000000-0000-4000-8000-000000000001", orgName: "P" },
    } as never);
    await api.ready();
    const routes = api.securedRoutes();
    expect(routes.length).toBeGreaterThan(300);
    const unlisted = routes.filter((r) => {
      const [m, u] = r.split(" ");
      return routeNeed(m!, u!) === null;
    });
    expect(unlisted).toEqual([]);
    await api.close();
    await db.destroy();
  });
  it("asks for the right thing", () => {
    expect(routeNeed("GET", "/v1/me/access")).toBe("basic");
    expect(routeNeed("POST", "/v1/me/subscription/checkout")).toEqual(["school:manage"]);
    expect(routeNeed("GET", "/v1/students")).toEqual(["students:view"]);
    expect(routeNeed("GET", "/v1/billing/invoices")).toEqual(["billing:manage"]);
    expect(routeNeed("GET", "/v1/school/qa/compliance")).toBe("academic");
    expect(routeNeed("POST", "/v1/school/managebac/units")).toEqual(["school:manage"]);
    expect(routeNeed("PUT", "/v1/appearance/org")).toEqual(["brand:manage"]);
    expect(routeNeed("GET", "/v1/nothing-like-this")).toBeNull();
  });
});
