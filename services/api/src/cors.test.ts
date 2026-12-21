// OGC-ADR-060: the Zalo Mini App (https://h5.zdn.vn) calls the API across origins; other origins get no CORS headers.
import { describe, expect, it } from "vitest";
import { buildApi } from "./server.js";
import type { Db } from "./db.js";
import type { IiosClient } from "./iios.js";

const iios = { async resolve() { return { kind: "denied", state: "missing" } as const; } } as unknown as IiosClient;
const api = (corsOrigins?: string[]) => buildApi({ db: {} as Db, iios, ...(corsOrigins ? { corsOrigins } : {}) });

describe("CORS for listed origins", () => {
  it("answers the preflight and marks responses for the Mini App's origin only", async () => {
    const a = api(["https://h5.zdn.vn"]);
    const pre = await a.inject({ method: "OPTIONS", url: "/v1/auth/zalo", headers: { origin: "https://h5.zdn.vn", "access-control-request-method": "POST" } });
    expect(pre.statusCode).toBe(204);
    expect(pre.headers["access-control-allow-origin"]).toBe("https://h5.zdn.vn");
    expect(String(pre.headers["access-control-allow-headers"])).toContain("authorization");
    const h = await a.inject({ method: "GET", url: "/v1/health", headers: { origin: "https://h5.zdn.vn" } });
    expect(h.headers["access-control-allow-origin"]).toBe("https://h5.zdn.vn");
    const other = await a.inject({ method: "GET", url: "/v1/health", headers: { origin: "https://evil.example" } });
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
    expect((await a.inject({ method: "OPTIONS", url: "/v1/auth/zalo", headers: { origin: "https://evil.example" } })).statusCode).toBe(403);
  });

  it("without listed origins there are no CORS headers at all", async () => {
    const h = await api().inject({ method: "GET", url: "/v1/health", headers: { origin: "https://h5.zdn.vn" } });
    expect(h.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
