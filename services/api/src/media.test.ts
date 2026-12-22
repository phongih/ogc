// C-1 (owner 21/12): course covers — the school's image library and Unsplash (guidelines: hotlink,
// credit with utm, report the download, key on the server, safety filter).
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuthoredCourseDetail, AuthoredCourseSummary } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";
import { unsplashClient } from "./unsplash.js";

const SECRET = "media-test-secret-0123456789abcd";
const NOW = Date.parse("2026-12-21T05:00:00Z");
const SAM = "iios-principal-staff-1";
const TARA = "iios-principal-teacher-1";
const BEN = "iios-principal-teacher-2";
const LINH = "iios-principal-learner-1";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const png = `data:image/png;base64,${PNG.toString("base64")}`;

const photo = (id: string, host = "images.unsplash.com") => ({
  id,
  color: "#a0b0c0",
  alt_description: "a desert ruin",
  urls: { raw: `https://${host}/photo-${id}?ixid=x`, regular: `https://${host}/photo-${id}?w=1080`, small: `https://${host}/photo-${id}?w=400` },
  links: { html: `https://unsplash.com/photos/${id}`, download_location: `https://api.unsplash.com/photos/${id}/download?ixid=x` },
  user: { name: "Efe Kekikciler", links: { html: "https://unsplash.com/@efe" } },
});

/** A fake api.unsplash.com: records every call. */
function fakeUnsplash() {
  const calls: { url: string; auth: string | null }[] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
    const u = new URL(url);
    if (u.pathname === "/search/photos")
      return Response.json({ total_pages: 3, results: [photo("abcDEF123"), photo("evil99999", "evil.example")] });
    if (u.pathname === "/photos/abcDEF123") return Response.json(photo("abcDEF123"));
    if (u.pathname === "/photos/abcDEF123/download") return Response.json({ url: "x" });
    if (u.pathname === "/photos/busyBUSY1") return new Response("", { status: 403 });
    return new Response("", { status: 404 });
  }) as typeof fetch;
  return { calls, impl };
}

describe("unsplash client", () => {
  it("searches with the key on the server, the safety filter on, and caches for an hour", async () => {
    const f = fakeUnsplash();
    let now = 0;
    const u = unsplashClient({ accessKey: "k".repeat(43), appName: "ogc_learning" }, f.impl, () => now);
    const r = await u.search("  history ", 1);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0]!.auth).toBe(`Client-ID ${"k".repeat(43)}`);
    expect(f.calls[0]!.url).toContain("content_filter=high");
    expect(f.calls[0]!.url).toContain("query=history");
    // a result that is not on Unsplash's hosts is dropped
    expect(r.results.map((x) => x.id)).toEqual(["abcDEF123"]);
    expect(r.results[0]!.author.profileUrl).toBe("https://unsplash.com/@efe?utm_source=ogc_learning&utm_medium=referral");
    await u.search("History", 1);
    expect(f.calls).toHaveLength(1); // cached
    now = 3_600_001;
    await u.search("history", 1);
    expect(f.calls).toHaveLength(2);
  });

  it("choosing a photo reports the download and gives a hotlinked cover with the credit", async () => {
    const f = fakeUnsplash();
    const u = unsplashClient({ accessKey: "k".repeat(43), appName: "ogc_learning" }, f.impl);
    const c = await u.choose("abcDEF123");
    expect(f.calls.map((x) => new URL(x.url).pathname)).toEqual(["/photos/abcDEF123", "/photos/abcDEF123/download"]);
    expect(c).toMatchObject({
      kind: "unsplash",
      photoId: "abcDEF123",
      url: "https://images.unsplash.com/photo-abcDEF123?w=1080",
      author: { name: "Efe Kekikciler", profileUrl: "https://unsplash.com/@efe?utm_source=ogc_learning&utm_medium=referral" },
      photoUrl: "https://unsplash.com/photos/abcDEF123?utm_source=ogc_learning&utm_medium=referral",
    });
    await expect(u.choose("../../me")).rejects.toThrow();
    await expect(u.choose("busyBUSY1")).rejects.toMatchObject({ code: "rate_limited" });
  });
});

describe.skipIf(!hasPg)("api — course covers and the school's image library", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let iiosUrl = "";
  let api: ReturnType<typeof buildApi>;
  let fake: ReturnType<typeof fakeUnsplash>;
  let seq = 0;

  beforeAll(async () => {
    ({ app: iios } = buildIiosMock({ key: randomBytes(32), clientId: "ogc", clientSecret: SECRET }));
    await iios.listen({ host: "127.0.0.1", port: 0 });
    iiosUrl = `http://127.0.0.1:${(iios.server.address() as AddressInfo).port}`;
  });
  beforeEach(async () => {
    await api?.close();
    await t?.drop();
    t = await freshDb();
    await seedDev(t.ownerUrl, NOW);
    fake = fakeUnsplash();
    api = buildApi({
      db: t.app,
      iios: httpIiosClient({ baseUrl: iiosUrl, clientSecret: SECRET }),
      now: () => NOW,
      unsplash: unsplashClient({ accessKey: "k".repeat(43), appName: "ogc_learning" }, fake.impl),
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
    return (method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown) =>
      api.inject({
        method,
        url,
        headers: { authorization: `Bearer ${g}`, "x-ogc-org": NOVA, ...(method !== "GET" ? { "idempotency-key": `media-${++seq}-key` } : {}) },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
  };
  type Call = Awaited<ReturnType<typeof as>>;
  const courses = async (c: Call) => ((await c("GET", "/v1/courses")).json() as { courses: AuthoredCourseSummary[] }).courses;
  const taraOwn = async (tara: Call) => (await courses(tara)).find((x) => x.canEdit)!.ref;

  it("AV-1 avatars: learners pick a character only; adults may upload a photo; parents' photos stay with family and staff", async () => {
    const MAI = "iios-principal-guardian-1";
    const MINH = "iios-principal-learner-2";
    const linh = await as(LINH);
    const minh = await as(MINH);
    const mai = await as(MAI);
    const sam = await as(SAM);
    const tara = await as(TARA);
    expect((await linh("GET", "/v1/avatars")).json()).toEqual({ avatars: {}, me: { photoAllowed: false } });
    // learners: no photo, a known character only
    expect((await linh("PUT", "/v1/me/avatar", { dataUrl: png })).statusCode).toBe(403);
    expect((await linh("PUT", "/v1/me/avatar", { preset: "dragon" })).statusCode).toBe(400);
    expect((await linh("PUT", "/v1/me/avatar", { preset: "fox" })).statusCode).toBe(200);
    // adults: a photo, checked by its bytes and size
    expect((await mai("PUT", "/v1/me/avatar", { dataUrl: `data:image/png;base64,${Buffer.from("<svg/>").toString("base64")}` })).statusCode).toBe(400);
    expect((await mai("PUT", "/v1/me/avatar", { dataUrl: `data:image/png;base64,${Buffer.concat([PNG, Buffer.alloc(66_000)]).toString("base64")}` })).statusCode).toBe(413);
    expect((await mai("PUT", "/v1/me/avatar", { dataUrl: png })).statusCode).toBe(200);
    expect((await tara("PUT", "/v1/me/avatar", { dataUrl: png })).statusCode).toBe(200);
    // staff see everyone; keyed by principal, and by learner / teacher id too
    const all = (await sam("GET", "/v1/avatars")).json();
    expect(all.avatars[LINH]).toEqual({ principal: LINH, preset: "fox" });
    expect(Object.values(all.avatars).filter((a) => (a as { principal: string }).principal === LINH)).toHaveLength(2);
    expect(all.avatars[MAI].photo).toMatch(/^[0-9a-z]+$/);
    expect(all.avatars[TARA].photo).toBeTruthy();
    expect((await sam("GET", `/v1/avatars/${MAI}/photo`)).headers["content-type"]).toBe("image/png");
    // Linh sees her mother's photo; Minh (another family) sees the teacher's, not Mai's
    expect((await linh("GET", "/v1/avatars")).json().avatars[MAI].photo).toBeTruthy();
    const other = (await minh("GET", "/v1/avatars")).json();
    expect(other.avatars[MAI]).toBeUndefined();
    expect(other.avatars[TARA].photo).toBeTruthy();
    expect((await minh("GET", `/v1/avatars/${MAI}/photo`)).statusCode).toBe(404);
    expect((await minh("GET", `/v1/avatars/${TARA}/photo`)).statusCode).toBe(200);
    expect((await mai("GET", "/v1/avatars")).json().me).toMatchObject({ photoAllowed: true, photo: expect.any(String) });
    // removing it brings back the initials
    expect((await mai("DELETE", "/v1/me/avatar")).statusCode).toBe(200);
    expect((await sam("GET", "/v1/avatars")).json().avatars[MAI]).toBeUndefined();
  });

  it("library: authors add images (bytes checked), every member sees them; the uploader or staff delete", async () => {
    const tara = await as(TARA);
    const ben = await as(BEN);
    const sam = await as(SAM);
    const linh = await as(LINH);
    expect((await linh("GET", "/v1/media/images")).statusCode).toBe(403);
    expect((await linh("POST", "/v1/media/images", { dataUrl: png })).statusCode).toBe(403);
    expect((await tara("POST", "/v1/media/images", { dataUrl: `data:image/png;base64,${Buffer.from("<svg/>").toString("base64")}` })).statusCode).toBe(400);
    const up = await tara("POST", "/v1/media/images", { dataUrl: png });
    expect(up.statusCode).toBe(201);
    const id = up.json().id as string;
    const l = (await ben("GET", "/v1/media/images")).json();
    expect(l).toMatchObject({ unsplash: true, images: [{ id, mine: false, canDelete: false }] });
    const got = await linh("GET", `/v1/media/images/${id}`);
    expect([got.statusCode, got.headers["content-type"], got.headers["x-content-type-options"]]).toEqual([200, "image/png", "nosniff"]);
    expect((await ben("DELETE", `/v1/media/images/${id}`)).statusCode).toBe(403);
    expect((await sam("DELETE", `/v1/media/images/${id}`)).statusCode).toBe(200);
    expect((await linh("GET", `/v1/media/images/${id}`)).statusCode).toBe(404);
  });

  it("covers: an editor sets a library image or an Unsplash photo — no new revision; others may not", async () => {
    const tara = await as(TARA);
    const ben = await as(BEN);
    const ref = await taraOwn(tara);
    const before = (await tara("GET", `/v1/courses/${ref}`)).json() as AuthoredCourseDetail;
    expect(before.cover ?? null).toBeNull();
    const id = (await tara("POST", "/v1/media/images", { dataUrl: png })).json().id as string;
    expect((await ben("POST", `/v1/courses/${ref}/cover`, { cover: { kind: "image", imageId: id } })).statusCode).toBe(403);
    expect((await tara("POST", `/v1/courses/${ref}/cover`, { cover: { kind: "image", imageId: "00000000-0000-4000-8000-000000000099" } })).statusCode).toBe(422);
    expect((await tara("POST", `/v1/courses/${ref}/cover`, { cover: { kind: "url", url: "https://evil.example/x.png" } })).statusCode).toBe(422);
    expect((await tara("POST", `/v1/courses/${ref}/cover`, { cover: { kind: "image", imageId: id } })).statusCode).toBe(200);
    let d = (await tara("GET", `/v1/courses/${ref}`)).json() as AuthoredCourseDetail;
    expect(d.cover).toEqual({ kind: "image", imageId: id });
    expect(d.draftRevision).toBe(before.draftRevision);
    expect(d.status).toBe(before.status);

    // Unsplash: the server looks the photo up itself (a client cannot pass a URL) and reports it
    const u = await tara("POST", `/v1/courses/${ref}/cover`, { cover: { kind: "unsplash", photoId: "abcDEF123" } });
    expect(u.statusCode).toBe(200);
    expect(fake.calls.some((c) => c.url.includes("/photos/abcDEF123/download"))).toBe(true);
    d = (await tara("GET", `/v1/courses/${ref}`)).json() as AuthoredCourseDetail;
    expect(d.cover).toMatchObject({ kind: "unsplash", url: "https://images.unsplash.com/photo-abcDEF123?w=1080", author: { name: "Efe Kekikciler" } });
    expect((await courses(tara)).find((c) => c.ref === ref)?.cover).toMatchObject({ kind: "unsplash" });
    expect((await tara("POST", `/v1/courses/${ref}/cover`, { cover: { kind: "unsplash", photoId: "busyBUSY1" } })).statusCode).toBe(422);

    // a deleted library image takes the cover with it
    await tara("POST", `/v1/courses/${ref}/cover`, { cover: { kind: "image", imageId: id } });
    expect((await tara("DELETE", `/v1/media/images/${id}`)).statusCode).toBe(200);
    expect(((await tara("GET", `/v1/courses/${ref}`)).json() as AuthoredCourseDetail).cover).toBeNull();
    expect((await tara("POST", `/v1/courses/${ref}/cover`, { cover: null })).statusCode).toBe(200);
  });

  it("Unsplash search goes through the API for authors only", async () => {
    const tara = await as(TARA);
    const linh = await as(LINH);
    expect((await linh("GET", "/v1/media/unsplash?q=history")).statusCode).toBe(403);
    expect((await tara("GET", "/v1/media/unsplash")).statusCode).toBe(400);
    const r = await tara("GET", "/v1/media/unsplash?q=history&page=1");
    expect(r.statusCode).toBe(200);
    expect(r.json().results.map((x: { id: string }) => x.id)).toEqual(["abcDEF123"]);
  });

  it("the school's mascot: staff with brand:manage set it, every member reads it; learners see course covers", async () => {
    const sam = await as(SAM);
    const tara = await as(TARA);
    const linh = await as(LINH);
    expect((await linh("GET", "/v1/mascot")).json()).toEqual({ name: "", imageId: null, moods: {}, canManage: false });
    const id = (await tara("POST", "/v1/media/images", { dataUrl: png })).json().id as string;
    expect((await tara("PUT", "/v1/mascot", { name: "Cú Mèo", imageId: id })).statusCode).toBe(403);
    expect((await sam("PUT", "/v1/mascot", { name: "Cú Mèo", imageId: "00000000-0000-4000-8000-000000000099" })).statusCode).toBe(404);
    expect((await sam("PUT", "/v1/mascot", { name: "Cú Mèo", imageId: id })).statusCode).toBe(200);
    expect((await linh("GET", "/v1/mascot")).json()).toMatchObject({ name: "Cú Mèo", imageId: id });
    expect((await linh("GET", `/v1/media/images/${id}`)).statusCode).toBe(200);
    // BR-1: moods (a picture and up to 4 lines each); unknown moods and long lines refused
    const moods = { welcome: { imageId: id, lines: ["Xin chào!", "Sẵn sàng chưa?"] }, celebrating: { imageId: null, lines: ["Giỏi quá!"] } };
    expect((await sam("PUT", "/v1/mascot", { name: "Cú Mèo", imageId: id, moods: { sleepy: { imageId: null, lines: [] } } })).statusCode).toBe(400);
    expect((await sam("PUT", "/v1/mascot", { name: "Cú Mèo", imageId: id, moods: { welcome: { imageId: null, lines: ["x".repeat(121)] } } })).statusCode).toBe(400);
    expect((await sam("PUT", "/v1/mascot", { name: "Cú Mèo", imageId: id, moods })).statusCode).toBe(200);
    expect((await linh("GET", "/v1/mascot")).json().moods).toEqual(moods);
    // BR-1: the logo, read by every member; public at the school's page
    expect((await tara("POST", "/v1/brand/logo", { imageId: id })).statusCode).toBe(403);
    expect((await sam("POST", "/v1/brand/logo", { imageId: id })).json()).toEqual({ ok: true });
    expect((await linh("GET", "/v1/branding")).json()).toMatchObject({ logoImageId: id });
    const pub = await api.inject({ method: "GET", url: "/v1/public/showcase/nova-learning/logo" });
    expect(pub.statusCode).toBe(200);
    expect(pub.headers["content-type"]).toMatch(/^image\//);
    // the image leaves the library: the mascot keeps its name, loses its picture (and the moods' and the logo)
    expect((await sam("DELETE", `/v1/media/images/${id}`)).statusCode).toBe(200);
    expect((await linh("GET", "/v1/mascot")).json()).toMatchObject({ name: "Cú Mèo", imageId: null });
    expect((await linh("GET", "/v1/mascot")).json().moods.welcome.imageId).toBeNull();
    expect((await linh("GET", "/v1/branding")).json().logoImageId).toBeNull();
    expect((await api.inject({ method: "GET", url: "/v1/public/showcase/nova-learning/logo" })).statusCode).toBe(404);
    expect((await sam("PUT", "/v1/mascot", null)).statusCode).toBe(200);
    expect((await linh("GET", "/v1/mascot")).json().name).toBe("");

    // a cover set on the class course reaches the learner's My Learning
    await sam("POST", "/v1/courses/CS-A2-EVERYDAY/cover", { cover: { kind: "unsplash", photoId: "abcDEF123" } });
    const mine = (await linh("GET", "/v1/me/class-courses")).json() as { ref: string; cover?: { kind: string } }[];
    expect(mine.find((c) => c.ref === "CS-A2-EVERYDAY")?.cover).toMatchObject({ kind: "unsplash" });
  });
});
