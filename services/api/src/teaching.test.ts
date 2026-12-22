// T-1 (OGC-ADR-069): the teacher home overview — teachers only, their own classes.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TeachingOverview } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "teaching-test-secret-0123456789ab";
const NOW = Date.parse("2026-12-21T05:00:00Z");
const SAM = "iios-principal-staff-1";
const TARA = "iios-principal-teacher-1";
const BEN = "iios-principal-teacher-2";

describe.skipIf(!hasPg)("api — teacher overview (T-1)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let iiosUrl = "";
  let api: ReturnType<typeof buildApi>;
  beforeAll(async () => {
    ({ app: iios } = buildIiosMock({
      key: randomBytes(32),
      clientId: "ogc",
      clientSecret: SECRET,
    }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    iiosUrl = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    t = await freshDb();
    await seedDev(t.ownerUrl, NOW);
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }),
      now: () => NOW,
    });
    await api.ready();
  });
  afterAll(async () => {
    await api?.close();
    await iios?.close();
    await t?.drop();
  });
  const as = async (principalId: string) => {
    const r = await fetch(`${iiosUrl}/v1/dev/grants`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ principalId, orgId: NOVA }),
    });
    const g = ((await r.json()) as { grant: string }).grant;
    return (url: string) =>
      api.inject({
        method: "GET",
        url,
        headers: { authorization: `Bearer ${g}`, "x-ogc-org": NOVA },
      });
  };

  it("teachers see their own classes and sessions; staff are refused", async () => {
    expect((await (await as(SAM))("/v1/teaching/overview")).statusCode).toBe(403);
    const r = await (await as(TARA))("/v1/teaching/overview");
    const v = r.json() as TeachingOverview;
    expect(r.statusCode).toBe(200);
    expect(v.teacherName).toBe("Tara");
    expect(v.sessions.map((x) => x.id)).toEqual(["k1-m1", "k2-p1", "k1-p1", "k2-p2", "k1-p2"]);
    expect(v.classes.map((k) => [k.name, k.learners, k.attendancePct])).toEqual([
      ["A2 Morning — Mon/Wed", 3, 83.3],
      ["B1 Evening — Tue/Thu", 2, 50],
    ]);
    expect(v.attendance).toHaveLength(30);
    expect(v.reviews).toEqual({ speaking: 1, missions: 0, selfStudy: 0 });
    const ben = (await (await as(BEN))("/v1/teaching/overview")).json() as TeachingOverview;
    expect(ben.classes.map((k) => k.name)).toEqual(["A2 Evening — Tue/Thu"]);
    expect(ben.sessions.every((x) => x.className === "A2 Evening — Tue/Thu")).toBe(true);
  });
});
