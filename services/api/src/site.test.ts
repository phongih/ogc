// WS-1 (owner 31/12): the school website — pages of blocks, versions, the HTML visitors get.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  parseMarkup,
  type SitePage,
  type SiteRegistrations,
  type SiteSettings,
  type SiteView,
} from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";
import pg from "pg";

const SECRET = "site-test-secret-0123456789abcdef";
const NOW = Date.parse("2026-12-31T05:00:00Z");
const SAM = "iios-principal-staff-1";
const TARA = "iios-principal-teacher-1";
const OLIVIA = "iios-principal-admin-1";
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
  /** WS-5: Sam sends the draft for review, Olivia (another person) publishes it */
  const publish = async (id: string) => {
    const sub = await (await as(SAM))("POST", `/v1/site/pages/${id}/submit`, {});
    if (sub.statusCode !== 200) return sub;
    return (await as(OLIVIA))("POST", `/v1/site/pages/${id}/approve`, {});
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
        categoryId: null,
        postDate: null,
        cover: null,
        excerpt: { vi: "", en: "" },
        pinned: false,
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
    expect((await publish(home.id)).json()).toMatchObject({
      reason: "blocks_with_errors",
    });
    await put(doc, ok.rev + 1);
    expect((await publish(home.id)).json()).toMatchObject({
      ok: true,
      version: 1,
    });
    expect((await publish(about.id)).statusCode).toBe(200);
    // live, with English
    const s = (await sam("GET", "/v1/site")).json() as SiteView;
    const settings: SiteSettings = {
      ...s.settings,
      live: true,
      menu: [
        {
          label: { vi: "Giới thiệu", en: "About" },
          href: "page:gioi-thieu",
          children: [],
          style: "dropdown",
          columns: [],
          feature: null,
        },
      ],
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
    expect((await publish(home.id)).json()).toMatchObject({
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

  it("WS-2 news: categories, posts with a date, the news list, a post page, the news block, RSS", async () => {
    const sam = await as(SAM);
    expect(
      (
        await sam("PUT", "/v1/site/categories", {
          categories: [
            { id: null, slug: "su-kien", name: { vi: "Sự kiện", en: "Events" } },
            { id: null, slug: "thong-bao", name: { vi: "Thông báo", en: "Notices" } },
          ],
        })
      ).statusCode,
    ).toBe(200);
    const v = (await sam("GET", "/v1/site")).json() as SiteView;
    const ev = v.categories.find((c) => c.slug === "su-kien")!;
    expect(v.categories.map((c) => c.slug)).toEqual(["su-kien", "thong-bao"]);
    // the news addresses are the site's own
    expect(
      (
        await sam("POST", "/v1/site/pages", {
          slug: "tin-tuc",
          title: { vi: "x", en: "" },
          kind: "post",
        })
      ).statusCode,
    ).toBe(422);
    const post = (
      await sam("POST", "/v1/site/pages", {
        slug: "le-khai-giang",
        title: { vi: "Lễ khai giảng", en: "Opening day" },
        kind: "post",
      })
    ).json() as { id: string };
    const p0 = (await sam("GET", `/v1/site/pages/${post.id}`)).json() as SitePage;
    expect(p0).toMatchObject({ kind: "post", postDate: null, categoryId: null });
    const body = {
      slug: "le-khai-giang",
      title: { vi: "Lễ khai giảng", en: "Opening day" },
      description: { vi: "", en: "" },
      shareImage: null,
      categoryId: ev.id,
      postDate: null,
      cover: null,
      excerpt: { vi: "Năm học mới bắt đầu", en: "A new school year" },
      pinned: false,
      doc: {
        v: 1,
        blocks: [
          { id: "t", kind: "text", text: { vi: "Chào năm học mới", en: "" }, align: "left" },
        ],
      },
      rev: p0.rev,
    };
    expect(
      (
        await sam("PUT", `/v1/site/pages/${post.id}`, {
          ...body,
          categoryId: "00000000-0000-4000-8000-000000000000",
        })
      ).statusCode,
    ).toBe(422);
    expect((await sam("PUT", `/v1/site/pages/${post.id}`, body)).statusCode).toBe(200);
    expect((await publish(post.id)).statusCode).toBe(200);
    // the date shown is the day of the first publishing (Việt Nam)
    expect(((await sam("GET", `/v1/site/pages/${post.id}`)).json() as SitePage).postDate).toBe(
      "2026-12-31",
    );
    // a second, older post in another category
    const old = (
      await sam("POST", "/v1/site/pages", {
        slug: "thong-bao-nghi-tet",
        title: { vi: "Nghỉ Tết", en: "" },
        kind: "post",
      })
    ).json() as { id: string };
    const o0 = (await sam("GET", `/v1/site/pages/${old.id}`)).json() as SitePage;
    await sam("PUT", `/v1/site/pages/${old.id}`, {
      ...body,
      slug: "thong-bao-nghi-tet",
      title: { vi: "Nghỉ Tết", en: "" },
      categoryId: v.categories[1]!.id,
      postDate: "2026-12-20",
      excerpt: { vi: "", en: "" },
      rev: o0.rev,
    });
    await publish(old.id);
    // the site is live from the first test; the news list, newest first
    const list = await pub("/s/nova-learning/tin-tuc");
    expect(list.statusCode).toBe(200);
    expect(list.body.indexOf("Lễ khai giảng")).toBeLessThan(list.body.indexOf("Nghỉ Tết"));
    expect(list.body).toContain('href="/s/nova-learning/tin-tuc/le-khai-giang"');
    expect(list.body).toContain("31/12/2026");
    const cat = (await pub("/s/nova-learning/tin-tuc?c=thong-bao")).body;
    expect(cat).toContain("Nghỉ Tết");
    expect(cat).not.toContain("Lễ khai giảng");
    expect((await pub("/s/nova-learning/tin-tuc?c=khong-co")).statusCode).toBe(404);
    // the post page; the English one at /en/news/…; a post is not a page
    const page = (await pub("/s/nova-learning/tin-tuc/le-khai-giang")).body;
    expect(page).toContain('<meta property="og:type" content="article">');
    expect(page).toContain(">Sự kiện</a>");
    expect(page).toContain("Chào năm học mới");
    expect((await pub("/s/nova-learning/en/news/le-khai-giang")).body).toContain("Opening day");
    expect((await pub("/s/nova-learning/le-khai-giang")).statusCode).toBe(404);
    // the news block on the home page; RSS; sitemap
    const home = v.pages.find((x) => x.home)!;
    const h = (await sam("GET", `/v1/site/pages/${home.id}`)).json() as SitePage;
    await sam("PUT", `/v1/site/pages/${home.id}`, {
      ...body,
      slug: h.slug,
      title: h.title,
      categoryId: null,
      excerpt: { vi: "", en: "" },
      rev: h.rev,
      doc: {
        v: 1,
        blocks: [
          {
            id: "n",
            kind: "news",
            title: { vi: "Tin mới", en: "" },
            category: ev.id,
            max: 3,
            style: "cards",
            more: true,
          },
        ],
      },
    });
    await publish(home.id);
    const hb = (await pub("/s/nova-learning")).body;
    expect(hb).toContain("Lễ khai giảng");
    expect(hb).not.toContain("Nghỉ Tết");
    expect(hb).toContain('href="/s/nova-learning/tin-tuc?c=su-kien"');
    expect((await pub("/s/nova-learning/rss.xml")).body).toContain(
      "<link>https://app.ogc.eduos.vn/s/nova-learning/tin-tuc/le-khai-giang</link>",
    );
    expect((await pub("/s/nova-learning/sitemap.xml")).body).toContain(
      "/s/nova-learning/en/news/le-khai-giang",
    );
    // removing a category leaves its posts without one
    await sam("PUT", "/v1/site/categories", {
      categories: [{ id: ev.id, slug: "su-kien", name: ev.name }],
    });
    expect(
      ((await sam("GET", `/v1/site/pages/${old.id}`)).json() as SitePage).categoryId,
    ).toBeNull();
  });

  it("WS-3: the enquiry form lands in the pipeline; events take registrations, then a waiting list", async () => {
    const sam = await as(SAM);
    const ownerQuery = async (q: string, params: unknown[] = []) => {
      const c = new pg.Client({ connectionString: t.ownerUrl });
      await c.connect();
      try {
        await c.query("begin");
        await c.query("select set_config('app.org_id', $1, true)", [NOVA]);
        const r = await c.query(q, params);
        await c.query("commit");
        return r;
      } finally {
        await c.end();
      }
    };
    const v = (await sam("GET", "/v1/site")).json() as SiteView;
    expect(v.catalog.length).toBeGreaterThan(0);
    const course = v.catalog[0]!.code;
    const center = v.centers[0]!.id;
    const home = v.pages.find((x) => x.home)!;
    const h = (await sam("GET", `/v1/site/pages/${home.id}`)).json() as SitePage;
    const base = {
      slug: h.slug,
      title: h.title,
      description: h.description,
      shareImage: null,
      categoryId: null,
      postDate: null,
      cover: null,
      excerpt: { vi: "", en: "" },
      pinned: false,
      event: null,
    };
    expect(
      (
        await sam("PUT", `/v1/site/pages/${home.id}`, {
          ...base,
          rev: h.rev,
          doc: {
            v: 1,
            blocks: [
              {
                id: "f1",
                kind: "form",
                title: { vi: "Đăng ký tư vấn", en: "" },
                text: { vi: "", en: "" },
                interests: [{ label: { vi: "Tiếng Anh thiếu nhi", en: "" }, course }],
                askGrade: true,
                button: { vi: "Gửi", en: "" },
                thanks: { vi: "Cảm ơn", en: "" },
              },
              { id: "e1", kind: "events", title: { vi: "Sự kiện sắp tới", en: "" }, max: 3 },
            ],
          },
        })
      ).statusCode,
    ).toBe(200);
    await publish(home.id);
    const html = (await pub("/s/nova-learning")).body;
    expect(html).toContain('data-url="/v1/public/site/nova-learning/forms"');
    const form = (body: object, ip = "203.0.113.9") =>
      api.inject({
        method: "POST",
        url: "/v1/public/site/nova-learning/forms",
        remoteAddress: ip,
        payload: body,
      });
    const good = {
      block: "f1",
      learnerName: "Bé An",
      grade: "Lớp 3",
      interest: "0",
      center,
      contactName: "Chị Lan",
      contactPhone: "0912 345 678",
      note: "Gọi buổi tối",
      consent: true,
      lang: "vi",
    };
    expect((await form({ ...good, consent: false })).statusCode).toBe(422);
    expect((await form({ ...good, contactPhone: "123" })).json()).toMatchObject({ ok: false });
    expect((await form({ ...good, website: "spam" })).json()).toEqual({ ok: true });
    expect((await form(good)).json()).toEqual({ ok: true });
    const leads = await ownerQuery(
      "select source, course_code, contact_phone, note, origin from lead where learner_name = 'Bé An'",
    );
    expect(leads.rows).toHaveLength(1);
    expect(leads.rows[0]).toMatchObject({ source: "website", course_code: course });
    expect(leads.rows[0].note).toContain("Lớp 3");
    expect(leads.rows[0].origin).toContain("Website · ");
    // an event with 2 places, registrations also go to the pipeline
    const ev = (
      await sam("POST", "/v1/site/pages", {
        slug: "open-day",
        title: { vi: "Ngày hội mở cửa", en: "Open day" },
        kind: "event",
      })
    ).json() as {
      id: string;
    };
    const e0 = (await sam("GET", `/v1/site/pages/${ev.id}`)).json() as SitePage;
    expect(e0.kind).toBe("event");
    expect(e0.event).toBeTruthy();
    const event = {
      startsAt: "2027-01-09T02:00:00Z",
      endsAt: "2027-01-09T04:00:00Z",
      venue: { vi: "Hội trường A", en: "" },
      capacity: 2,
      open: true,
      closesAt: null,
      leadCourse: course,
      askGrade: true,
    };
    const put = (x: object) =>
      sam("PUT", `/v1/site/pages/${ev.id}`, {
        ...base,
        slug: "open-day",
        title: { vi: "Ngày hội mở cửa", en: "Open day" },
        doc: { v: 1, blocks: [] },
        rev: e0.rev,
        event,
        ...x,
      });
    expect((await put({ event: null })).statusCode).toBe(422);
    expect((await put({ event: { ...event, endsAt: "2027-01-08T00:00:00Z" } })).statusCode).toBe(
      400,
    );
    expect((await put({})).statusCode).toBe(200);
    await publish(ev.id);
    expect((await pub("/s/nova-learning/su-kien")).body).toContain(
      'href="/s/nova-learning/su-kien/open-day"',
    );
    expect((await pub("/s/nova-learning")).body).toContain("Ngày hội mở cửa");
    const evHtml = (await pub("/s/nova-learning/su-kien/open-day")).body;
    expect(evHtml).toContain("Còn 2 chỗ");
    expect(evHtml).toContain("Hội trường A");
    expect(evHtml).toContain("/v1/public/site/nova-learning/events/open-day/register");
    const reg = (body: object, ip: string) =>
      api.inject({
        method: "POST",
        url: "/v1/public/site/nova-learning/events/open-day/register",
        remoteAddress: ip,
        payload: body,
      });
    const r1 = {
      parentName: "Anh Minh",
      contactPhone: "0987 654 321",
      learnerName: "Bé Bình",
      grade: "Lớp 1",
      guests: "1",
      center,
      consent: true,
      lang: "vi",
    };
    expect((await reg(r1, "198.51.100.1")).json()).toEqual({ ok: true });
    expect((await reg(r1, "198.51.100.2")).json()).toMatchObject({
      ok: false,
      message: "Học sinh này đã được đăng ký.",
    });
    expect(
      (await reg({ ...r1, learnerName: "Bé Chi", guests: "0" }, "198.51.100.3")).json(),
    ).toEqual({ ok: true });
    const list = (
      await sam("GET", `/v1/site/events/${ev.id}/registrations`)
    ).json() as SiteRegistrations;
    expect(list.registrations.map((r) => [r.learnerName, r.status])).toEqual([
      ["Bé Bình", "registered"],
      ["Bé Chi", "waitlist"],
    ]);
    expect(list.registrations[0]!.leadId).toMatch(/^ADM-/);
    expect(
      (await ownerQuery("select source from lead where id = $1", [list.registrations[0]!.leadId]))
        .rows[0].source,
    ).toBe("event");
    expect((await pub("/s/nova-learning/su-kien/open-day")).body).toContain("Đã đủ chỗ");
    // staff move people; a cancelled place frees up
    expect(
      (
        await sam("PUT", `/v1/site/registrations/${list.registrations[0]!.id}`, {
          status: "cancelled",
        })
      ).statusCode,
    ).toBe(200);
    expect((await pub("/s/nova-learning/su-kien/open-day")).body).toContain("Còn 2 chỗ");
    // closed: no more registrations
    const e1 = (await sam("GET", `/v1/site/pages/${ev.id}`)).json() as SitePage;
    await put({ rev: e1.rev, event: { ...event, open: false } });
    await publish(ev.id);
    expect((await reg({ ...r1, learnerName: "Bé Dung" }, "198.51.100.4")).json()).toMatchObject({
      ok: false,
      message: "Đã đóng đăng ký.",
    });
    expect((await pub("/s/nova-learning/su-kien/open-day")).body).toContain("Đã đóng đăng ký");
  });

  it("WS-5: writers send for review; another person with site:publish publishes or asks for changes", async () => {
    const olivia = await as(OLIVIA);
    const roles = (r: string[]) =>
      olivia("PUT", `/v1/access/staff/${SAM}/roles`, { roles: r }).then((x) => x.json());
    try {
      expect(await roles(["marketing_content"])).toMatchObject({ ok: true });
      const sam = await as(SAM);
      const v = (await sam("GET", "/v1/site")).json() as SiteView;
      expect(v).toMatchObject({ canEdit: true, canPublish: false });
      // what visitors see at once is a publisher's call
      expect((await sam("PUT", "/v1/site", v.settings)).statusCode).toBe(403);
      expect((await sam("PUT", "/v1/site/categories", { categories: [] })).statusCode).toBe(403);
      const id = (
        (
          await sam("POST", "/v1/site/pages", {
            slug: "tuyen-sinh-2027",
            title: { vi: "Tuyển sinh 2027", en: "" },
          })
        ).json() as { id: string }
      ).id;
      const page = () => sam("GET", `/v1/site/pages/${id}`).then((r) => r.json() as SitePage);
      const p0 = await page();
      expect(p0).toMatchObject({ review: null, reviews: [], publishBlock: "no_permission" });
      const body = {
        slug: p0.slug,
        title: p0.title,
        description: p0.description,
        shareImage: null,
        doc: {
          v: 1,
          blocks: [
            { id: "h", kind: "heading", text: { vi: "Mở đơn", en: "" }, level: 2, align: "left" },
          ],
        },
        rev: p0.rev,
        categoryId: null,
        postDate: null,
        cover: null,
        excerpt: { vi: "", en: "" },
        pinned: false,
      };
      const saved = (await sam("PUT", `/v1/site/pages/${id}`, body)).json() as { rev: number };
      expect(
        (await sam("POST", `/v1/site/pages/${id}/submit`, { rev: saved.rev, note: "Xem giúp" }))
          .statusCode,
      ).toBe(200);
      // locked while in review
      expect(
        (await sam("PUT", `/v1/site/pages/${id}`, { ...body, rev: saved.rev })).json(),
      ).toMatchObject({ reason: "in_review" });
      expect((await sam("POST", `/v1/site/pages/${id}/approve`, {})).statusCode).toBe(403);
      expect(
        ((await sam("GET", "/v1/site")).json() as SiteView).pages.find((x) => x.id === id)?.review,
      ).toMatchObject({
        state: "review",
        note: "Xem giúp",
      });
      // the publisher sends it back with a note (required)
      const o = (await olivia("GET", `/v1/site/pages/${id}`)).json() as SitePage;
      expect(o.publishBlock).toBeNull();
      expect(
        (await olivia("POST", `/v1/site/pages/${id}/request-changes`, {})).json(),
      ).toMatchObject({ reason: "note_required" });
      expect(
        (
          await olivia("POST", `/v1/site/pages/${id}/request-changes`, {
            note: "Thêm bản tiếng Anh",
          })
        ).statusCode,
      ).toBe(200);
      expect((await page()).review).toMatchObject({ state: "changes", note: "Thêm bản tiếng Anh" });
      const r2 = (
        await sam("PUT", `/v1/site/pages/${id}`, {
          ...body,
          title: { vi: "Tuyển sinh 2027", en: "Admissions 2027" },
          rev: saved.rev,
        })
      ).json() as { rev: number };
      expect((await sam("POST", `/v1/site/pages/${id}/submit`, { rev: r2.rev })).statusCode).toBe(
        200,
      );
      expect(
        (await olivia("POST", `/v1/site/pages/${id}/approve`, { rev: r2.rev })).json(),
      ).toMatchObject({ ok: true, version: 1 });
      const p1 = await page();
      expect(p1).toMatchObject({ status: "published", review: null });
      expect(p1.reviews.map((x) => x.action)).toEqual([
        "approved",
        "submitted",
        "changes",
        "submitted",
      ]);
      // nothing new to send
      expect((await sam("POST", `/v1/site/pages/${id}/submit`, {})).json()).toMatchObject({
        reason: "nothing_to_publish",
      });
      // a live page is hidden or deleted by a publisher only
      expect((await sam("POST", `/v1/site/pages/${id}/unpublish`, {})).statusCode).toBe(403);
      expect((await sam("DELETE", `/v1/site/pages/${id}`)).statusCode).toBe(403);
      // nobody publishes what they sent themselves
      await olivia("PUT", `/v1/site/pages/${id}`, { ...body, rev: r2.rev });
      expect((await olivia("POST", `/v1/site/pages/${id}/submit`, {})).statusCode).toBe(200);
      expect(((await olivia("GET", `/v1/site/pages/${id}`)).json() as SitePage).publishBlock).toBe(
        "own_submission",
      );
      expect((await olivia("POST", `/v1/site/pages/${id}/approve`, {})).json()).toMatchObject({
        reason: "own_submission",
      });
      // withdrawn, it is a draft again
      expect((await sam("POST", `/v1/site/pages/${id}/withdraw`, {})).statusCode).toBe(200);
      expect((await page()).review).toBeNull();
      expect((await olivia("POST", `/v1/site/pages/${id}/unpublish`, {})).statusCode).toBe(200);
      expect((await page()).reviews[0]).toMatchObject({ action: "unpublished", version: 1 });
      // the history is fixed
      const su = new pg.Client({ connectionString: t.ownerUrl });
      await su.connect();
      try {
        await su.query("begin");
        await su.query("select set_config('app.org_id', $1, true)", [NOVA]);
        await expect(
          su.query("update site_page_review set note = 'x' where page_id = $1", [id]),
        ).rejects.toThrow(/fixed/);
      } finally {
        await su.query("rollback").catch(() => {});
        await su.end();
      }
      // an admissions counsellor sees an event's registrations, not the website
      const ev = (
        (
          await olivia("POST", "/v1/site/pages", {
            slug: "ngay-hoi-ws5",
            title: { vi: "Ngày hội", en: "" },
            kind: "event",
          })
        ).json() as { id: string }
      ).id;
      expect(await roles(["admissions_counselor"])).toMatchObject({ ok: true });
      const ad = await as(SAM);
      expect((await ad("GET", "/v1/site")).statusCode).toBe(403);
      expect((await ad("GET", `/v1/site/events/${ev}/registrations`)).statusCode).toBe(200);
      // the marketing manager publishes
      expect(await roles(["marketing_manager"])).toMatchObject({ ok: true });
      expect(((await (await as(SAM))("GET", "/v1/site")).json() as SiteView).canPublish).toBe(true);
    } finally {
      await roles(["school_admin"]);
    }
  });

  it("WS-6: mega menu (columns + a featured card), the floating action bar; older menus still load", async () => {
    const olivia = await as(OLIVIA);
    const v = (await olivia("GET", "/v1/site")).json() as SiteView;
    const T = (vi: string, en = "") => ({ vi, en });
    // an item saved the WS-1 way (no style) is a dropdown
    const old = {
      label: T("Liên hệ", "Contact"),
      href: "https://example.org/lien-he",
      children: [],
    };
    expect(
      (await olivia("PUT", "/v1/site", { ...v.settings, live: true, menu: [old] })).statusCode,
    ).toBe(200);
    expect(((await olivia("GET", "/v1/site")).json() as SiteView).settings.menu[0]).toMatchObject({
      style: "dropdown",
      columns: [],
      feature: null,
    });
    const settings: SiteSettings = {
      ...v.settings,
      live: true,
      menu: [
        {
          label: T("Học thuật", "Academics"),
          href: "",
          children: [],
          style: "mega",
          columns: [
            {
              title: T("Chương trình", "Programmes"),
              links: [
                { label: T("Tiểu học", "Primary"), href: "https://example.org/tieu-hoc" },
                { label: T("Trung học", "Secondary"), href: "https://example.org/trung-hoc" },
              ],
            },
            {
              title: T("Đời sống", "Student life"),
              links: [{ label: T("Câu lạc bộ", "Clubs"), href: "https://example.org/clb" }],
            },
            { title: T("Trống"), links: [{ label: T("Không link"), href: "" }] },
          ],
          feature: { kind: "news" },
        },
        {
          label: T("Tuyển sinh", "Admissions"),
          href: "",
          children: [],
          style: "mega",
          columns: [
            {
              title: T("Bắt đầu"),
              links: [{ label: T("Học phí"), href: "https://example.org/hoc-phi" }],
            },
          ],
          feature: {
            kind: "custom",
            image: null,
            title: T("Tham quan trường", "Visit us"),
            text: T("Mỗi thứ Bảy"),
            cta: { label: T("Đặt lịch", "Book"), href: "https://example.org/tham-quan" },
          },
        },
        {
          ...old,
          style: "dropdown",
          columns: [],
          feature: null,
          children: [{ label: T("Bản đồ", "Map"), href: "https://example.org/ban-do" }],
        },
      ],
      ctaBar: [
        { label: T("Tư vấn", "Enquire"), href: "https://example.org/tu-van", icon: "chat" },
        { label: T("Ứng tuyển", "Apply"), href: "https://example.org/ung-tuyen", icon: "apply" },
        { label: T("Tham quan", "Visit"), href: "", icon: "visit" },
      ],
    };
    expect((await olivia("PUT", "/v1/site", settings)).statusCode).toBe(200);
    // 5 columns is too many
    const five = Array.from({ length: 5 }, () => settings.menu[0]!.columns[0]!);
    expect(
      (
        await olivia("PUT", "/v1/site", {
          ...settings,
          menu: [{ ...settings.menu[0]!, columns: five }],
        })
      ).statusCode,
    ).toBe(400);
    const html = (await pub("/s/nova-learning/tin-tuc")).body;
    expect(html).toContain('class="has-sub mega"');
    // the column with no usable link is left out: 2 columns
    expect(html).toContain('class="mega-cols c2"');
    expect(html).toContain("Câu lạc bộ");
    expect(html).not.toContain("Không link");
    // the featured news post is the pinned (or newest) one
    expect(html).toMatch(/class="mfeat" href="\/s\/nova-learning\/tin-tuc\/[a-z0-9-]+"/);
    expect(html).toContain("Tham quan trường");
    expect(html).toContain('<ul class="sub">');
    // the bar: two buttons (one has no link), the body leaves room for it on phones
    expect(html).toMatch(/<body class="[^"]*has-cta"/);
    expect(html.match(/<div class="ctabar"[^>]*>(.*?)<\/div>/)?.[1]?.match(/<a /g)).toHaveLength(2);
    // a writer cannot change the menu (WS-5)
    expect(
      (
        await olivia("PUT", `/v1/access/staff/${SAM}/roles`, { roles: ["marketing_content"] })
      ).json(),
    ).toMatchObject({ ok: true });
    try {
      expect((await (await as(SAM))("PUT", "/v1/site", settings)).statusCode).toBe(403);
    } finally {
      await olivia("PUT", `/v1/access/staff/${SAM}/roles`, { roles: ["school_admin"] });
    }
  });

  it("WS-7: templates come in as drafts with their links; menu, buttons and style are a publisher's", async () => {
    const olivia = await as(OLIVIA);
    expect((await olivia("POST", "/v1/site/templates/nope/apply", {})).statusCode).toBe(404);
    // an address the template also uses: its page and the links to it move to -2
    await olivia("POST", "/v1/site/pages", { slug: "tuyen-sinh", title: { vi: "Cũ", en: "" } });
    const r = (
      await olivia("POST", "/v1/site/templates/k12-bilingual/apply", { menu: true, style: true })
    ).json() as { ok: boolean; pages: { id: string; slug: string }[] };
    expect(r.ok).toBe(true);
    expect(r.pages.map((p) => p.slug)).toEqual([
      "trang-chu-2",
      "gioi-thieu",
      "hoc-thuat",
      "tuyen-sinh-2",
      "doi-song",
      "lien-he",
    ]);
    const v = (await olivia("GET", "/v1/site")).json() as SiteView;
    expect(v.settings.theme).toEqual({
      preset: "modern",
      font: "geometric",
      radius: "soft",
      header: "light",
    });
    expect(v.settings.primary).toBe("#2563eb");
    expect(v.settings.menu.map((m) => m.style)).toEqual(["mega", "mega", "mega", "mega"]);
    expect(JSON.stringify(v.settings.menu)).toContain('"page:tuyen-sinh-2"');
    expect(JSON.stringify(v.settings.menu)).not.toContain('"page:tuyen-sinh"');
    expect(v.settings.ctaBar.map((x) => x.icon)).toEqual(["chat", "apply", "visit"]);
    for (const p of r.pages)
      expect(v.pages.find((x) => x.id === p.id)).toMatchObject({ status: "draft", review: null });
    // the enquiry form offers the school's courses; every page can be published as it is
    const adm = (await olivia("GET", `/v1/site/pages/${r.pages[3]!.id}`)).json() as SitePage;
    const f = adm.doc.blocks.find((b) => b.kind === "form");
    expect(f && f.kind === "form" && f.interests.length).toBeGreaterThan(0);
    for (const p of r.pages) {
      const x = await (await as(SAM))("POST", `/v1/site/pages/${p.id}/submit`, {});
      expect(x.json()).toMatchObject({ ok: true });
      expect((await olivia("POST", `/v1/site/pages/${p.id}/approve`, {})).json()).toMatchObject({
        ok: true,
      });
    }
    // the look: classes on the page, the links followed
    const html = (await pub("/s/nova-learning/tuyen-sinh-2")).body;
    expect(html).toMatch(/<body class="f-geometric hd-light/);
    expect(html).toContain("--rb:999px");
    expect(html).toContain('href="/s/nova-learning/tuyen-sinh-2"');
    // the other templates are valid too (pages only)
    for (const k of ["ib-international", "language-centre", "preschool"])
      expect((await olivia("POST", `/v1/site/templates/${k}/apply`, {})).json()).toMatchObject({
        ok: true,
      });
    // a writer adds the pages, not the menu
    expect(
      (
        await olivia("PUT", `/v1/access/staff/${SAM}/roles`, { roles: ["marketing_content"] })
      ).json(),
    ).toMatchObject({ ok: true });
    try {
      const sam = await as(SAM);
      expect(
        (await sam("POST", "/v1/site/templates/preschool/apply", { menu: true })).statusCode,
      ).toBe(403);
      expect((await sam("POST", "/v1/site/templates/preschool/apply", {})).statusCode).toBe(200);
    } finally {
      await olivia("PUT", `/v1/access/staff/${SAM}/roles`, { roles: ["school_admin"] });
    }
  });

  it("WS-10: the IB continuum template — hotline bar, a banner of slides, numbers with icons, a running band of logos", async () => {
    const olivia = await as(OLIVIA);
    const s0 = (await olivia("GET", "/v1/site")).json() as SiteView;
    const settings = {
      ...s0.settings,
      contact: { ...s0.settings.contact, phone: "0964 466 014" },
    };
    expect((await olivia("PUT", "/v1/site", settings)).statusCode).toBe(200);
    const r = (
      await olivia("POST", "/v1/site/templates/ib-continuum/apply", { menu: true, style: true })
    ).json() as { ok: boolean; pages: { id: string; slug: string }[] };
    expect(r.ok).toBe(true);
    expect(r.pages).toHaveLength(6);
    const v = (await olivia("GET", "/v1/site")).json() as SiteView;
    expect(v.settings.theme.preset).toBe("international");
    expect([v.settings.primary, v.settings.dark]).toEqual(["#b3122e", "#0a2240"]);
    expect(v.settings.menu).toHaveLength(6);
    expect(v.settings.menuCta).toBeNull();
    // the hotline is the school's phone; the links follow the pages' new addresses
    expect(v.settings.topBar?.phone).toBe("0964 466 014");
    const adm = r.pages.find((p) => p.slug.startsWith("tuyen-sinh"))!.slug;
    expect(v.settings.topBar?.links.map((l) => l.href)).toEqual([`page:${adm}`, `page:${adm}`]);
    // the home page: a banner of 3 slides, 6 numbers with icons; logos running once there are 4
    const home = r.pages[0]!;
    const page = (await olivia("GET", `/v1/site/pages/${home.id}`)).json() as SitePage;
    const png = (
      await olivia("POST", "/v1/media/images", {
        dataUrl: `data:image/png;base64,${PNG.toString("base64")}`,
      })
    ).json() as { id: string };
    const blocks = page.doc.blocks.map((b) =>
      b.kind === "logos" && b.scroll
        ? {
            ...b,
            items: ["Harvard", "Oxford", "NUS", "Toronto"].map((name) => ({
              image: { kind: "media" as const, id: png.id },
              name,
              href: "",
            })),
          }
        : b,
    );
    const put = await olivia("PUT", `/v1/site/pages/${home.id}`, {
      slug: page.slug,
      title: page.title,
      description: page.description,
      shareImage: null,
      categoryId: null,
      postDate: null,
      cover: null,
      excerpt: page.excerpt,
      pinned: false,
      rev: page.rev,
      doc: { v: 1, blocks },
    });
    expect(put.statusCode).toBe(200);
    // an icon that OGC does not draw is refused
    const bad = page.doc.blocks.map((b) =>
      b.kind === "stats"
        ? { ...b, items: [{ value: "1", label: b.items[0]!.label, icon: "x" }] }
        : b,
    );
    expect(
      (
        await olivia("PUT", `/v1/site/pages/${home.id}`, {
          slug: page.slug,
          title: page.title,
          description: page.description,
          shareImage: null,
          categoryId: null,
          postDate: null,
          cover: null,
          excerpt: page.excerpt,
          pinned: false,
          rev: (put.json() as { rev: number }).rev,
          doc: { v: 1, blocks: bad },
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (await (await as(SAM))("POST", `/v1/site/pages/${home.id}/submit`, {})).json(),
    ).toMatchObject({
      ok: true,
    });
    expect((await olivia("POST", `/v1/site/pages/${home.id}/approve`, {})).json()).toMatchObject({
      ok: true,
    });
    // the hotline links show once the page they open is published
    const admId = r.pages.find((p) => p.slug === adm)!.id;
    expect((await (await as(SAM))("POST", `/v1/site/pages/${admId}/submit`, {})).statusCode).toBe(
      200,
    );
    expect((await olivia("POST", `/v1/site/pages/${admId}/approve`, {})).statusCode).toBe(200);
    const html = (await pub(`/s/nova-learning/${home.slug}`)).body;
    expect(html).toContain('<div class="topbar">');
    expect(html).toContain('href="tel:0964466014"');
    expect(html).toContain(`href="/s/nova-learning/${adm}"`);
    expect(html).toContain("data-carousel");
    expect(html.match(/class="hero slide/g)).toHaveLength(3);
    expect(html.match(/class="hero slide[^"]*"[^>]* hidden/g)).toHaveLength(2);
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html.match(/class="car-dot"/g)).toHaveLength(3);
    expect(html.match(/<div class="stat"><i><svg/g)).toHaveLength(6);
    expect(html).toContain('<div class="logos run">');
    expect(html).toContain('<div class="run-half dup" aria-hidden="true">');
    expect(html).toMatch(/<body class="f-serif hd-dark/);
  });

  it("WS-11: coverflow photos, a video slider, the flag switcher, footer columns, the legal line", async () => {
    const olivia = await as(OLIVIA);
    const sam = await as(SAM);
    const s0 = (await olivia("GET", "/v1/site")).json() as SiteView;
    // an older client sends settings without the WS-11 fields: they keep their defaults
    const old: Record<string, unknown> = { ...s0.settings };
    delete old.footerColumns;
    delete old.legal;
    const oldSocial = { ...s0.settings.social } as Record<string, string>;
    delete oldSocial.linkedin;
    expect((await olivia("PUT", "/v1/site", { ...old, social: oldSocial })).statusCode).toBe(200);
    const s1 = (await olivia("GET", "/v1/site")).json() as SiteView;
    expect([s1.settings.footerColumns, s1.settings.legal, s1.settings.social.linkedin]).toEqual([
      [],
      null,
      "",
    ]);
    const png = (
      await olivia("POST", "/v1/media/images", {
        dataUrl: `data:image/png;base64,${PNG.toString("base64")}`,
      })
    ).json() as { id: string };
    const pic = { kind: "media" as const, id: png.id };
    const id = (
      (
        await sam("POST", "/v1/site/pages", {
          slug: "khoanh-khac",
          title: { vi: "Khoảnh khắc", en: "Moments" },
        })
      ).json() as { id: string }
    ).id;
    const page = (await sam("GET", `/v1/site/pages/${id}`)).json() as SitePage;
    const yt = ["dQw4w9WgXcQ", "aqz-KE-bpKQ", "M7lc1UVf-VE", "ScMzIvxBSi4"];
    const put = await sam("PUT", `/v1/site/pages/${id}`, {
      slug: page.slug,
      title: page.title,
      description: page.description,
      shareImage: null,
      categoryId: null,
      postDate: null,
      cover: null,
      excerpt: page.excerpt,
      pinned: false,
      rev: page.rev,
      doc: {
        v: 1,
        blocks: [
          {
            id: "g",
            kind: "gallery",
            title: { vi: "Khoảnh khắc", en: "Moments" },
            items: [1, 2, 3, 4].map((n) => ({ image: pic, caption: { vi: `Ảnh ${n}`, en: "" } })),
            layout: "coverflow",
          },
          {
            id: "v",
            kind: "video",
            url: `https://youtu.be/${yt[0]}`,
            caption: { vi: "Ngày hội", en: "" },
            layout: "slider",
            more: yt.slice(1).map((x) => ({
              url: `https://www.youtube.com/watch?v=${x}`,
              caption: { vi: "", en: "" },
            })),
          },
        ],
      },
    });
    expect(put.statusCode).toBe(200);
    expect((await sam("POST", `/v1/site/pages/${id}/submit`, {})).statusCode).toBe(200);
    expect((await olivia("POST", `/v1/site/pages/${id}/approve`, {})).statusCode).toBe(200);
    const settings = {
      ...s1.settings,
      english: true,
      social: {
        ...s1.settings.social,
        facebook: "https://facebook.com/nova",
        linkedin: "https://linkedin.com/company/nova",
      },
      footerColumns: [
        {
          title: { vi: "Thông tin", en: "Information" },
          links: [
            { label: { vi: "Khoảnh khắc", en: "Moments" }, href: "page:khoanh-khac" },
            { label: { vi: "Tin tức", en: "News" }, href: "news:" },
            { label: { vi: "Chưa có", en: "" }, href: "page:khong-co" },
          ],
        },
        { title: { vi: "Trống", en: "" }, links: [] },
      ],
      legal: {
        company: { vi: "Công ty TNHH Nova", en: "Nova Co., Ltd" },
        taxId: "0312345678",
        address: { vi: "1 Nguyễn Huệ, Quận 1", en: "" },
        hotline: "1900 1234",
      },
    };
    expect((await olivia("PUT", "/v1/site", settings)).statusCode).toBe(200);
    const r = await pub("/s/nova-learning/khoanh-khac");
    const html = r.body;
    expect(r.headers["content-security-policy"]).toContain(
      "img-src 'self' https://images.unsplash.com https://i.ytimg.com",
    );
    // coverflow: 4 photos, 4 dots
    expect(html).toContain('<div class="cf" data-cf');
    expect(html.match(/<figure class="cf-i">/g)).toHaveLength(4);
    // the video slider: thumbnails that link to YouTube until the player is asked for
    expect(html).toContain('<div class="vs" data-vs>');
    expect(html.match(/class="vs-play" href="https:\/\/www.youtube.com\/watch\?v=/g)).toHaveLength(
      4,
    );
    expect(html).toContain(`src="https://i.ytimg.com/vi/${yt[0]}/hqdefault.jpg"`);
    expect(html).not.toContain("<iframe");
    // the language switcher: flags, the current one marked
    expect(html).toContain('<details class="lang-dd"><summary aria-label="Ngôn ngữ: Tiếng Việt">');
    expect(html).toContain('hreflang="en" lang="en"><svg class="flag"');
    expect(html).toContain('hreflang="vi" lang="vi" aria-current="true">');
    // the footer: a column (links to unpublished pages and empty columns left out), the legal line, icons
    expect(html).toContain('<div class="cols fcols n1">');
    expect(html).toContain('<a href="/s/nova-learning/khoanh-khac">Khoảnh khắc</a>');
    expect(html).not.toContain("Chưa có");
    expect(html).toContain(
      '<p class="f-legal"><b>Công ty TNHH Nova</b> · MST: 0312345678 · 1 Nguyễn Huệ, Quận 1 · Hotline: <a href="tel:19001234">1900 1234</a></p>',
    );
    expect(html).toContain('aria-label="LinkedIn"');
    expect(html).toContain('aria-label="Facebook"');
    expect(html).not.toContain('aria-label="TikTok"');
    const en = (await pub("/s/nova-learning/en/khoanh-khac")).body;
    expect(en).toContain("Tax code: 0312345678");
    expect(en).toContain('<summary aria-label="Language: English">');
    // a bad layout is refused
    const p2 = (await sam("GET", `/v1/site/pages/${id}`)).json() as SitePage;
    const bad = await sam("PUT", `/v1/site/pages/${id}`, {
      slug: p2.slug,
      title: p2.title,
      description: p2.description,
      shareImage: null,
      categoryId: null,
      postDate: null,
      cover: null,
      excerpt: p2.excerpt,
      pinned: false,
      rev: p2.rev,
      doc: { v: 1, blocks: [{ ...p2.doc.blocks[0]!, layout: "masonry" }] },
    });
    expect(bad.statusCode).toBe(422);
  });

  it("WS-8: long text as Tiptap JSON — only known nodes, attributes dropped, HTML rendered by the server", async () => {
    const olivia = await as(OLIVIA);
    const img = (
      await olivia("POST", "/v1/media/images", {
        dataUrl: `data:image/png;base64,${PNG.toString("base64")}`,
      })
    ).json() as { id: string };
    const made = (
      await olivia("POST", "/v1/site/pages", {
        slug: "bai-tiptap",
        title: { vi: "Bài Tiptap", en: "" },
        kind: "post",
      })
    ).json() as { id: string };
    const p0 = (await olivia("GET", `/v1/site/pages/${made.id}`)).json() as SitePage;
    // a new post starts with its text block
    expect(p0.doc.blocks.map((b) => b.kind)).toEqual(["text"]);
    const vi = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2, textAlign: "left" },
          content: [{ type: "text", text: "Mở đầu" }],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Đậm", marks: [{ type: "bold" }] },
            { type: "text", text: " và " },
            {
              type: "text",
              text: "link",
              marks: [
                {
                  type: "link",
                  attrs: { href: "https://example.org", target: "_blank", class: "x" },
                },
                { type: "underline" },
              ],
            },
            { type: "hardBreak" },
            { type: "text", text: "<script>alert(1)</script>" },
          ],
        },
        {
          type: "orderedList",
          attrs: { start: 1, type: null },
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "Một" }] }],
            },
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "Hai" }] }],
            },
          ],
        },
        {
          type: "blockquote",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Trích dẫn" }] }],
        },
        {
          type: "image",
          attrs: { image: { kind: "media", id: img.id }, alt: "Sân trường", title: null },
        },
      ],
    };
    const body = (doc: unknown, extra: object = {}) => ({
      slug: p0.slug,
      title: p0.title,
      description: p0.description,
      shareImage: null,
      categoryId: null,
      postDate: null,
      cover: null,
      excerpt: p0.excerpt,
      pinned: false,
      rev: p0.rev,
      doc: {
        v: 1,
        blocks: [
          {
            id: "body",
            kind: "text",
            align: "left",
            text: { vi: "Mở đầu Đậm và link", en: "" },
            rich: { vi: doc, en: null },
            ...extra,
          },
        ],
      },
    });
    // refused: raw HTML nodes, unsafe links, a heading level outside H2/H3
    const bad = async (doc: unknown) =>
      (await olivia("PUT", `/v1/site/pages/${made.id}`, body(doc))).json();
    expect(await bad({ type: "doc", content: [{ type: "html", html: "<b>x</b>" }] })).toMatchObject(
      {
        reason: "invalid_text",
      },
    );
    expect(
      await bad({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "x",
                marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
              },
            ],
          },
        ],
      }),
    ).toMatchObject({ reason: "invalid_text" });
    expect(
      await bad({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [] }] }),
    ).toMatchObject({ reason: "invalid_text" });
    // too deep (nested quotes)
    let deep: unknown = { type: "paragraph", content: [{ type: "text", text: "x" }] };
    for (let k = 0; k < 10; k++) deep = { type: "blockquote", content: [deep] };
    expect(await bad({ type: "doc", content: [deep] })).toMatchObject({ reason: "invalid_text" });
    expect((await olivia("PUT", `/v1/site/pages/${made.id}`, body(vi))).statusCode).toBe(200);
    // stored clean: only the attributes the schema knows
    const p1 = (await olivia("GET", `/v1/site/pages/${made.id}`)).json() as SitePage;
    const stored = JSON.stringify(p1.doc);
    expect(stored).not.toContain("_blank");
    expect(stored).not.toContain("textAlign");
    expect(stored).not.toContain('"title":null');
    expect(stored).toContain('"href":"https://example.org"');
    expect((await publish(made.id)).statusCode).toBe(200);
    const html = (await pub("/s/nova-learning/tin-tuc/bai-tiptap")).body;
    expect(html).toContain("<h2>Mở đầu</h2>");
    expect(html).toContain("<strong>Đậm</strong>");
    expect(html).toContain(
      '<a href="https://example.org" target="_blank" rel="noopener noreferrer"><u>link</u></a>',
    );
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("<ol><li><p>Một</p></li><li><p>Hai</p></li></ol>");
    expect(html).toContain("<blockquote><p>Trích dẫn</p></blockquote>");
    expect(html).toContain(`<figure><img src="/s/nova-learning/_img/${img.id}" alt="Sân trường"`);
    // the picture is served because the published text uses it
    expect((await pub(`/s/nova-learning/_img/${img.id}`)).statusCode).toBe(200);
    // English: no English document and no English text → the Vietnamese one
    expect((await pub("/s/nova-learning/en/news/bai-tiptap")).body).toContain("<h2>Mở đầu</h2>");
  });
});
