// D-1 (OGC-ADR-068): the center dashboard — staff only; the organization or one center.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DashboardView } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "dashboard-test-secret-0123456789ab";
const NOW = Date.parse("2026-12-21T05:00:00Z");
const SAM = "iios-principal-staff-1";
const TARA = "iios-principal-teacher-1";

describe.skipIf(!hasPg)("api — center dashboard (D-1)", () => {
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

  it("staff see the organization and one center; teachers are refused", async () => {
    const sam = await as(SAM);
    expect((await (await as(TARA))("/v1/dashboard")).statusCode).toBe(403);
    const r = await sam("/v1/dashboard");
    expect(r.statusCode).toBe(200);
    const v = r.json() as DashboardView;
    expect(v.kpis).toEqual({
      classes: 3,
      learners: 7,
      teachers: 2,
      sessionsMonth: 11,
      attendancePct: 80,
    });
    expect(v.today.sessions.map((s) => [s.className, s.roster, s.marked])).toEqual([
      ["A2 Morning — Mon/Wed", 3, 0],
    ]);
    expect(v.today.makeupsPending).toBe(2);
    expect(v.tuition).toMatchObject({ collectedMonth: 6_900_000, overdueCount: 3 });
    expect(v.attendance.days).toHaveLength(30);
    expect(v.attendance.days.at(-1)!.day).toBe("2026-12-21");
    expect(v.kpis.classes).toBe(v.classes.length);
    expect(v.centers.length).toBeGreaterThan(0);
    const one = (await sam(`/v1/dashboard?center=${v.centers[0]!.id}`)).json() as DashboardView;
    expect(one.center).toBe(v.centers[0]!.id);
    expect(one.kpis.classes).toBeLessThanOrEqual(v.kpis.classes);
    expect((await sam("/v1/dashboard?center=nope")).statusCode).toBe(404);
  });
});
