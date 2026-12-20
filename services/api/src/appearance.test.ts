// Appearance (owner 20/12): org default + per-member background and theme, uploaded images.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildIiosMock } from "@ogc/iios-mock";
import { sniffImage, sniffVideo } from "./domains/appearance.js";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "test-client-secret-0123456789";
const NOVA = "00000000-0000-4000-8000-000000000001";
// 1×1 PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const png = `data:image/png;base64,${PNG.toString("base64")}`;
// the first bytes of an MP4 ("ftyp" box) — enough for the byte check
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(64, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]);

describe("sniffImage", () => {
  it("recognises JPEG, PNG and WebP by their bytes only", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe("image/jpeg");
    expect(sniffImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "latin1"))).toBe("image/webp");
    expect(sniffImage(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
  });
});

describe("sniffVideo", () => {
  it("recognises MP4 and WebM by their bytes only", () => {
    expect(sniffVideo(MP4)).toBe("video/mp4");
    expect(sniffVideo(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2]))).toBe("video/webm");
    expect(sniffVideo(Buffer.from("<html>not a video</html>"))).toBeNull();
  });
});

describe.skipIf(!hasPg)("api — appearance", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let base: string;
  let api: ReturnType<typeof buildApi>;

  beforeAll(async () => {
    t = await freshDb();
    ({ app: iios } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    base = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
    api = buildApi({ db: t.app, iios: httpIiosClient({ baseUrl: base, clientSecret: SECRET }) });
    await api.ready();
  });
  afterAll(async () => {
    await api?.close();
    await iios?.close();
    await t?.drop();
  });

  const grantFor = async (principalId: string) =>
    (
      (await (
        await fetch(`${base}/v1/dev/grants`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
          body: JSON.stringify({ principalId, orgId: NOVA }),
        })
      ).json()) as { grant: string }
    ).grant;
  const as = (grant: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
    api.inject({
      method,
      url,
      headers: { authorization: `Bearer ${grant}`, "x-ogc-org": NOVA, "idempotency-key": crypto.randomUUID() },
      ...(payload ? { payload } : {}),
    });

  it("defaults: nothing set, theme follows the system; only an org admin may edit the org default", async () => {
    const r = await as(await grantFor("iios-principal-teacher-1"), "GET", "/v1/appearance");
    expect(r.json()).toEqual({
      org: { background: null },
      mine: { background: null, theme: "system", motion: "auto" },
      videos: [],
      images: [],
      canEditOrg: false,
    });
    expect((await as(await grantFor("iios-principal-admin-1"), "GET", "/v1/appearance")).json().canEditOrg).toBe(true);
  });

  it("the org default applies to everyone; a member's own choice is kept separately and per account", async () => {
    const admin = await grantFor("iios-principal-admin-1");
    const teacher = await grantFor("iios-principal-teacher-1");
    expect((await as(teacher, "PUT", "/v1/appearance/org", { background: { kind: "preset", id: "sky" } })).statusCode).toBe(403);
    expect((await as(admin, "PUT", "/v1/appearance/org", { background: { kind: "preset", id: "sky" } })).statusCode).toBe(200);
    expect((await as(teacher, "PUT", "/v1/appearance/mine", { background: { kind: "preset", id: "dusk" }, theme: "dark" })).statusCode).toBe(200);
    expect((await as(teacher, "PUT", "/v1/appearance/mine", { theme: "light" })).json()).toMatchObject({ background: { kind: "preset", id: "dusk" }, theme: "light" });
    const v = (await as(await grantFor("iios-principal-teacher-1"), "GET", "/v1/appearance")).json();
    expect(v.org).toEqual({ background: { kind: "preset", id: "sky" } });
    expect(v.mine).toEqual({ background: { kind: "preset", id: "dusk" }, theme: "light", motion: "auto" });
    // another member still inherits
    expect((await as(await grantFor("iios-principal-staff-1"), "GET", "/v1/appearance")).json().mine.background).toBeNull();
    for (const bad of [{}, { theme: "neon" }, { background: { kind: "preset", id: "NOT OK" } }, { background: { kind: "url", url: "x" } }])
      expect((await as(teacher, "PUT", "/v1/appearance/mine", bad)).statusCode).toBe(400);
  });

  it("images: bytes are checked, only the owner (or everyone for org images) sees them, deleting resets a background", async () => {
    const admin = await grantFor("iios-principal-admin-1");
    const teacher = await grantFor("iios-principal-teacher-1");
    const staff = await grantFor("iios-principal-staff-1");
    expect((await as(teacher, "POST", "/v1/appearance/images", { scope: "mine", dataUrl: `data:image/png;base64,${Buffer.from("<svg/>").toString("base64")}` })).statusCode).toBe(400);
    expect((await as(teacher, "POST", "/v1/appearance/images", { scope: "org", dataUrl: png })).statusCode).toBe(403);
    const mine = await as(teacher, "POST", "/v1/appearance/images", { scope: "mine", dataUrl: png });
    expect(mine.statusCode).toBe(201);
    const id = mine.json().id as string;
    const got = await as(teacher, "GET", `/v1/appearance/images/${id}`);
    expect([got.statusCode, got.headers["content-type"], got.headers["x-content-type-options"]]).toEqual([200, "image/png", "nosniff"]);
    expect(Buffer.from(got.rawPayload).equals(PNG)).toBe(true);
    // someone else's own image: invisible, unusable
    expect((await as(staff, "GET", `/v1/appearance/images/${id}`)).statusCode).toBe(404);
    expect((await as(staff, "PUT", "/v1/appearance/mine", { background: { kind: "image", imageId: id } })).statusCode).toBe(404);
    // the org default may not use a member's image
    expect((await as(admin, "PUT", "/v1/appearance/org", { background: { kind: "image", imageId: id } })).statusCode).toBe(404);
    expect((await as(teacher, "PUT", "/v1/appearance/mine", { background: { kind: "image", imageId: id } })).statusCode).toBe(200);
    expect((await as(staff, "DELETE", `/v1/appearance/images/${id}`)).statusCode).toBe(404);
    expect((await as(teacher, "DELETE", `/v1/appearance/images/${id}`)).statusCode).toBe(200);
    expect((await as(teacher, "GET", "/v1/appearance")).json().mine.background).toBeNull();
    // an org image: everyone sees it; only an admin deletes it
    const org = (await as(admin, "POST", "/v1/appearance/images", { scope: "org", dataUrl: png })).json().id as string;
    expect((await as(staff, "GET", `/v1/appearance/images/${org}`)).statusCode).toBe(200);
    expect((await as(admin, "PUT", "/v1/appearance/org", { background: { kind: "image", imageId: org } })).statusCode).toBe(200);
    expect((await as(teacher, "DELETE", `/v1/appearance/images/${org}`)).statusCode).toBe(403);
  });

  it("at most 6 images per member", async () => {
    const g = await grantFor("iios-principal-guardian-1");
    for (let i = 0; i < 6; i++) expect((await as(g, "POST", "/v1/appearance/images", { scope: "mine", dataUrl: png })).statusCode).toBe(201);
    expect((await as(g, "POST", "/v1/appearance/images", { scope: "mine", dataUrl: png })).json()).toEqual({ error: "too_many_images" });
  });

  const raw = (grant: string, method: "POST" | "PUT", url: string, type: string, body: Buffer) =>
    api.inject({
      method,
      url,
      headers: { authorization: `Bearer ${grant}`, "x-ogc-org": NOVA, "idempotency-key": crypto.randomUUID(), "content-type": type },
      payload: body,
    });

  it("videos: raw MP4/WebM upload, poster, visibility, motion setting, deleting resets the background", async () => {
    const admin = await grantFor("iios-principal-admin-1");
    const teacher = await grantFor("iios-principal-teacher-1");
    const staff = await grantFor("iios-principal-staff-1");
    expect((await raw(teacher, "POST", "/v1/appearance/videos?scope=mine", "video/mp4", Buffer.from("<html>"))).statusCode).toBe(400);
    expect((await raw(teacher, "POST", "/v1/appearance/videos?scope=org", "video/mp4", MP4)).statusCode).toBe(403);
    const up = await raw(teacher, "POST", "/v1/appearance/videos?scope=mine", "video/mp4", MP4);
    expect(up.statusCode).toBe(201);
    const id = up.json().id as string;
    expect((await raw(teacher, "PUT", `/v1/appearance/videos/${id}/poster`, "image/jpeg", PNG)).statusCode).toBe(400);
    expect((await raw(teacher, "PUT", `/v1/appearance/videos/${id}/poster`, "image/jpeg", JPEG)).statusCode).toBe(200);
    const got = await as(teacher, "GET", `/v1/appearance/videos/${id}`);
    expect([got.statusCode, got.headers["content-type"]]).toEqual([200, "video/mp4"]);
    expect(Buffer.from(got.rawPayload).equals(MP4)).toBe(true);
    expect((await as(teacher, "GET", `/v1/appearance/videos/${id}/poster`)).headers["content-type"]).toBe("image/jpeg");
    expect((await as(staff, "GET", `/v1/appearance/videos/${id}`)).statusCode).toBe(404);
    expect((await as(admin, "PUT", "/v1/appearance/org", { background: { kind: "video", videoId: id } })).statusCode).toBe(404);
    expect((await as(teacher, "PUT", "/v1/appearance/mine", { background: { kind: "video", videoId: id }, motion: "off" })).statusCode).toBe(200);
    const v = (await as(teacher, "GET", "/v1/appearance")).json();
    expect(v.mine).toMatchObject({ background: { kind: "video", videoId: id }, motion: "off" });
    expect(v.videos).toEqual([expect.objectContaining({ id, scope: "mine", contentType: "video/mp4", hasPoster: true })]);
    expect((await as(teacher, "PUT", "/v1/appearance/mine", { motion: "fast" })).statusCode).toBe(400);
    expect((await raw(teacher, "POST", "/v1/appearance/videos?scope=mine", "video/mp4", MP4)).statusCode).toBe(201);
    expect((await raw(teacher, "POST", "/v1/appearance/videos?scope=mine", "video/mp4", MP4)).json()).toEqual({ error: "too_many_videos" });
    expect((await as(teacher, "DELETE", `/v1/appearance/videos/${id}`)).statusCode).toBe(200);
    expect((await as(teacher, "GET", "/v1/appearance")).json().mine.background).toBeNull();
  });
});
