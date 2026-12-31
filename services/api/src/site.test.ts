// WS-1 (owner 31/12): the school website — pages of blocks, versions, the HTML visitors get.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseMarkup, type SitePage, type SiteSettings, type SiteView } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";

const SECRET = "site-test-secret-0123456789abcdef";
const NOW = Date.parse("2026-12-31T05:00:00Z");
const SAM = "iios-principal-staff-1";
const TARA = "iios-principal-teacher-1";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("light markup", () => {
  it("bold, italic, safe links only, lists", () => {
    expect(
      parseMarkup(
        "Hi **you** and *me*\n\n- one\n- [two](https://x.example)\n\n[bad](javascript:alert(1))",
      ),
    ).toEqual([
      {
        t: "p",
        inl: [
          { t: "text", s: "Hi " },
          { t: "b", s: "you" },
          { t: "text", s: " and " },
          { t: "i", s: "me" },
        ],
      },
      {
        t: "ul",
        items: [[{ t: "text", s: "one" }], [{ t: "a", s: "two", href: "https://x.example" }]],
      },
      { t: "p", inl: [{ t: "text", s: "[bad](javascript:alert(1))" }] },
    ]);
  });
});

describe.skipIf(!hasPg)("api — the school website", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let api: ReturnType<typeof buildApi>;
  let iiosUrl = "";
  let seq = 0;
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
    return (method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown) =>
      api.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${g}`,
          "x-ogc-org": NOVA,
          ...(method !== "GET" ? { "idempotency-key": `site-${++seq}-key` } : {}),
        },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
  };
  const pub = (url: string) =>
    api.inject({ method: "GET", url, headers: { host: "app.ogc.eduos.vn" } });

  it("pages of blocks: draft, publish, versions, restore; visitors see the published version only", async () => {
    const sam = await as(SAM);
    const tara = await as(TARA);
    expect((await tara("GET", "/v1/site")).statusCode).toBe(403);
    const v0 = (await sam("GET", "/v1/site")).json() as SiteView;
    expect(v0.slug).toBe("nova-learning");
    expect(v0.pages).toEqual([]);
    // an image in the library
    const img = (
      await sam("POST", "/v1/media/images", {
        dataUrl: `data:image/png;base64,${PNG.toString("base64")}`,
      })
    ).json() as { id: string };
    expect(img.id).toBeTruthy();
    // the first page becomes the home page
    const home = (
      await sam("POST", "/v1/site/pages", {
        slug: "trang-chu",
        title: { vi: "Trang chủ", en: "Home" },
      })
    ).json() as {
      id: string;
    };
    expect(
      (await sam("POST", "/v1/site/pages", { slug: "trang-chu", title: { vi: "x", en: "" } }))
        .statusCode,
    ).toBe(422);
    expect(
      (await sam("POST", "/v1/site/pages", { slug: "en", title: { vi: "x", en: "" } })).statusCode,
    ).toBe(422);
    const about = (
      await sam("POST", "/v1/site/pages", {
        slug: "gioi-thieu",
        title: { vi: "Giới thiệu", en: "About" },
      })
    ).json() as {
      id: string;
    };
    const v1 = (await sam("GET", "/v1/site")).json() as SiteView;
    expect(v1.settings.homeId).toBe(home.id);
    const page = (await sam("GET", `/v1/site/pages/${home.id}`)).json() as SitePage;
    const doc = {
      v: 1,
      blocks: [
        {
          id: "h1",
          kind: "hero",
          title: { vi: "Chào mừng <b>đến</b> Nova", en: "Welcome to Nova" },
          subtitle: { vi: "Học **vui**", en: "" },
          image: { kind: "media", id: img.id },
          buttons: [{ label: { vi: "Giới thiệu", en: "About us" }, href: "page:gioi-thieu" }],
          align: "center",
        },
        {
          id: "t1",
          kind: "text",
          text: { vi: "Đoạn **đậm** và [link](https://example.com)", en: "" },
          align: "left",
          bg: "light",
        },
        {
          id: "v1",
          kind: "video",
          url: "https://youtu.be/dQw4w9WgXcQ",
          caption: { vi: "", en: "" },
        },
        { id: "c1", kind: "courses", title: { vi: "Khoá học", en: "Courses" }, max: 3 },
      ],
    };
    // unknown kinds, unknown fields and bad links are refused
    const put = (d: unknown, rev = page.rev, extra = {}) =>
      sam("PUT", `/v1/site/pages/${home.id}`, {
        slug: "trang-chu",
        title: { vi: "Trang chủ", en: "Home" },
        description: { vi: "Trường Nova", en: "" },
        shareImage: null,
        doc: d,
        rev,
        ...extra,
      });
    expect((await put({ v: 1, blocks: [{ id: "x", kind: "script", src: "x" }] })).statusCode).toBe(
      422,
    );
    expect((await put({ v: 1, blocks: [{ ...doc.blocks[1], html: "<b>" }] })).statusCode).toBe(422);
    expect(
      (
        await put({
          v: 1,
          blocks: [
            {
              id: "b",
              kind: "button",
              button: { label: { vi: "x", en: "" }, href: "javascript:alert(1)" },
              style: "primary",
              align: "left",
            },
          ],
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await put({
          v: 1,
          blocks: [
            {
              ...doc.blocks[0],
              image: { kind: "media", id: "00000000-0000-4000-8000-000000000000" },
            },
          ],
        })
      ).statusCode,
    ).toBe(422);
    const ok = (await put(doc)).json() as { ok: boolean; rev: number };
    expect(ok).toMatchObject({ ok: true, rev: page.rev + 1 });
    // a save on an old revision is refused
    expect((await put(doc, page.rev)).statusCode).toBe(409);
    // nothing for visitors yet: the site is not live and nothing is published
    expect((await pub("/s/nova-learning")).statusCode).toBe(404);
    // a broken video stops publishing
    await put(
      {
        v: 1,
        blocks: [
          ...doc.blocks,
          { id: "v2", kind: "video", url: "https://vimeo.com/1", caption: { vi: "", en: "" } },
        ],
      },
      ok.rev,
    );
    expect((await sam("POST", `/v1/site/pages/${home.id}/publish`, {})).json()).toMatchObject({
      reason: "blocks_with_errors",
    });
    await put(doc, ok.rev + 1);
    expect((await sam("POST", `/v1/site/pages/${home.id}/publish`, {})).json()).toMatchObject({
      ok: true,
      version: 1,
    });
    expect((await sam("POST", `/v1/site/pages/${about.id}/publish`, {})).statusCode).toBe(200);
    // live, with English
    const s = (await sam("GET", "/v1/site")).json() as SiteView;
    const settings: SiteSettings = {
      ...s.settings,
      live: true,
      menu: [{ label: { vi: "Giới thiệu", en: "About" }, href: "page:gioi-thieu", children: [] }],
      contact: {
        address: { vi: "1 Lê Lợi", en: "" },
        phone: "028 0000 0000",
        email: "hello@nova.example",
        zalo: "",
      },
    };
    expect((await sam("PUT", "/v1/site", { ...settings, primary: "red" })).statusCode).toBe(400);
    expect((await sam("PUT", "/v1/site", settings)).statusCode).toBe(200);
    const r = await pub("/s/nova-learning");
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-security-policy"]).toMatch(/script-src 'nonce-/);
    const html = r.body;
    // escaped, light markup, links to pages, the image, the video, the courses, SEO tags
    expect(html).toContain("Chào mừng &lt;b&gt;đến&lt;/b&gt; Nova");
    expect(html).not.toContain("<b>đến</b>");
    expect(html).toContain("<strong>đậm</strong>");
    expect(html).toContain('href="https://example.com" target="_blank"');
    expect(html).toContain('href="/s/nova-learning/gioi-thieu"');
    expect(html).toContain(`/s/nova-learning/_img/${img.id}`);
    expect(html).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(html).toContain('href="/showcase/nova-learning/');
    expect(html).toContain(
      '<link rel="alternate" hreflang="en" href="https://app.ogc.eduos.vn/s/nova-learning/en">',
    );
    expect(html).toContain('<meta name="description" content="Trường Nova">');
    // English: the English text, Vietnamese where English is empty
    const en = (await pub("/s/nova-learning/en")).body;
    expect(en).toContain("Welcome to Nova");
    expect(en).toContain("Học <strong>vui</strong>".replace("<strong>vui</strong>", "**vui**")); // subtitle is one line, not markup
    expect((await pub("/s/nova-learning/gioi-thieu")).statusCode).toBe(200);
    // the image is served because the site uses it; another library image is not
    expect((await pub(`/s/nova-learning/_img/${img.id}`)).headers["content-type"]).toBe(
      "image/png",
    );
    const other = (
      await sam("POST", "/v1/media/images", {
        dataUrl: `data:image/png;base64,${PNG.toString("base64")}`,
      })
    ).json() as { id: string };
    expect((await pub(`/s/nova-learning/_img/${other.id}`)).statusCode).toBe(404);
    expect((await pub("/s/nova-learning/sitemap.xml")).body).toContain(
      "<loc>https://app.ogc.eduos.vn/s/nova-learning/gioi-thieu</loc>",
    );
    // a draft change does not reach visitors until published; versions; restore
    const p1 = (await sam("GET", `/v1/site/pages/${home.id}`)).json() as SitePage;
    await put({ v: 1, blocks: [doc.blocks[1]] }, p1.rev);
    expect((await sam("GET", `/v1/site/pages/${home.id}`)).json()).toMatchObject({
      status: "changed",
      version: 1,
    });
    expect((await pub("/s/nova-learning")).body).toContain(
      "Welcome to Nova".replace("Welcome to Nova", "Chào mừng"),
    );
    expect((await sam("POST", `/v1/site/pages/${home.id}/publish`, {})).json()).toMatchObject({
      version: 2,
    });
    expect(
      (await sam("POST", `/v1/site/pages/${home.id}/restore`, { version: 1 })).statusCode,
    ).toBe(200);
    const p2 = (await sam("GET", `/v1/site/pages/${home.id}`)).json() as SitePage;
    expect(p2.doc.blocks).toHaveLength(4);
    expect(p2.versions.map((v) => v.version)).toEqual([2, 1]);
    // a staff preview of the draft, through a short-lived link
    const pv = (await sam("POST", `/v1/site/pages/${about.id}/preview`, {})).json() as {
      url: string;
    };
    const prev = await pub(pv.url);
    expect(prev.statusCode).toBe(200);
    expect(prev.body).toContain("Bản xem trước");
    expect(prev.headers["x-robots-tag"]).toBe("noindex");
    // unpublished pages leave the menu and give 404; the home page cannot be deleted
    expect((await sam("POST", `/v1/site/pages/${about.id}/unpublish`, {})).statusCode).toBe(200);
    expect((await pub("/s/nova-learning/gioi-thieu")).statusCode).toBe(404);
    expect((await sam("DELETE", `/v1/site/pages/${home.id}`)).statusCode).toBe(422);
    expect((await sam("DELETE", `/v1/site/pages/${about.id}`)).statusCode).toBe(200);
  });
});
