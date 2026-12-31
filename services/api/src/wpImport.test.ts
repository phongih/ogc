// WS-9 (owner 31/12): the WordPress importer — a fake WordPress site behind an injected fetcher
// (no network), the HTML → WS-8 document conversion, the SSRF guard, the 301 table.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SitePage, SiteView, SiteWpCheck, SiteWpView } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";
import { checkUrl, FetchRefused, httpsFetcher, publicAddress, type Fetcher } from "./safeFetch.js";
import { htmlToRich, imagesOfHtml, oldPath, slugify, stripShortcodes } from "./domains/wpHtml.js";

const SECRET = "wp-test-secret-0123456789abcdef";
const NOW = Date.parse("2026-12-31T07:00:00Z");
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("safeFetch: the SSRF guard", () => {
  it("public addresses only, https only", async () => {
    for (const ip of [
      "10.1.2.3",
      "127.0.0.1",
      "169.254.169.254",
      "172.20.0.1",
      "192.168.1.1",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:10.0.0.1",
    ])
      expect(publicAddress(ip)).toBe(false);
    for (const ip of ["8.8.8.8", "103.1.236.51", "2606:4700::1111"])
      expect(publicAddress(ip)).toBe(true);
    for (const u of [
      "http://example.org",
      "https://localhost/",
      "https://10.0.0.1/",
      "https://[::1]/",
      "https://u:p@example.org/",
      "https://example.org:8443/",
      "https://x.internal/",
    ])
      expect(() => checkUrl(u)).toThrow(FetchRefused);
    expect(checkUrl("https://example.org/wp-json/").host).toBe("example.org");
    // a name that resolves to a private address is refused before connecting
    await expect(
      httpsFetcher()("https://127.0.0.1/", { maxBytes: 10, timeoutMs: 500 }),
    ).rejects.toThrow(FetchRefused);
  });
});

describe("WordPress HTML → website documents", () => {
  it("keeps the structure, drops scripts and shortcodes, keeps only safe links", () => {
    const html = stripShortcodes(
      `[vc_row][vc_column]<h1>Tiêu đề</h1><p>Chữ <strong>đậm</strong> và <a href="http://insecure.example">link http</a>, <a href="/lien-he">trong trang</a>.<script>alert(1)</script></p>
       [caption id="attachment_5" align="aligncenter"]<img src="https://wp.example/a.png" srcset="https://wp.example/a-1024x512.png 1024w, https://wp.example/a-300x150.png 300w" alt="Sân">Sân trường[/caption]
       <ul><li>Một<ul><li>Một rưỡi</li></ul></li><li><b>Hai</b></li></ul><blockquote><p>Câu nói</p></blockquote>
       <table><tr><th>Lớp</th><th>Giờ</th></tr><tr><td>6A</td><td>7:30</td></tr></table>
       <iframe src="https://www.youtube.com/embed/abc"></iframe><p>&nbsp;</p>[/vc_column][/vc_row]`,
    );
    expect(html).not.toContain("[vc_row]");
    const imgs = imagesOfHtml(html, "https://wp.example");
    expect(imgs).toEqual([
      {
        key: "https://wp.example/a.png",
        candidates: [
          "https://wp.example/a-1024x512.png",
          "https://wp.example/a-300x150.png",
          "https://wp.example/a.png",
        ],
        alt: "Sân",
      },
    ]);
    const [doc] = htmlToRich(
      html,
      "https://wp.example",
      new Map([
        ["https://wp.example/a.png", { kind: "media", id: "11111111-1111-4111-8111-111111111111" }],
      ]),
    );
    const s = JSON.stringify(doc);
    expect(s).not.toContain("script");
    expect(s).not.toContain("http://insecure");
    expect(s).toContain('"href":"https://wp.example/lien-he"');
    expect(doc!.content.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "image",
      "paragraph",
      "bulletList",
      "blockquote",
      "paragraph",
      "paragraph",
      "paragraph",
    ]);
    expect(doc!.content[0]).toEqual({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Tiêu đề" }],
    });
    expect(doc!.content[6]).toEqual({
      type: "paragraph",
      content: [{ type: "text", text: "Lớp | Giờ" }],
    });
    expect(doc!.content[8]).toMatchObject({
      content: [
        {
          text: "Video",
          marks: [{ type: "link", attrs: { href: "https://www.youtube.com/embed/abc" } }],
        },
      ],
    });
    expect(oldPath("https://wp.example/2024/05/L%E1%BB%85-khai-gi%E1%BA%A3ng/")).toBe(
      "/2024/05/lễ-khai-giảng",
    );
    expect(oldPath("https://wp.example/?p=123")).toBe("/?p=123");
    expect(slugify("Lễ khai giảng — Đợt 2!")).toBe("le-khai-giang-dot-2");
  });
});

// ── a fake WordPress site ────────────────────────────────────────────────────────────────
const WP = "https://wp.example";
const posts = Array.from({ length: 7 }, (_, i) => ({
  id: 100 + i,
  date: `2024-05-0${i + 1}T08:00:00`,
  slug: i === 0 ? "l%e1%bb%85-khai-gi%e1%ba%a3ng" : `bai-${i}`,
  link: i === 0 ? `${WP}/2024/05/l%e1%bb%85-khai-gi%e1%ba%a3ng/` : `${WP}/2024/05/bai-${i}/`,
  title: { rendered: i === 0 ? "Lễ khai giảng &#8211; năm mới" : `Bài &amp; tin ${i}` },
  excerpt: { rendered: `<p>Tóm tắt ${i} [&hellip;]</p>` },
  content: {
    rendered:
      i === 0
        ? `<h2>Mở đầu</h2><p>Nội dung <em>chính</em>.</p><figure><img src="${WP}/up/a.png" alt="Ảnh A"></figure><p><img src="${WP}/up/missing.png"></p><script>alert(1)</script>`
        : `<p>Nội dung ${i}</p>`,
  },
  categories: [3],
  featured_media: i === 0 ? 50 : 0,
}));
const fakeWp: Fetcher = async (url, o) => {
  const u = new URL(url);
  const ok = (b: unknown, h: Record<string, string> = {}) => ({
    status: 200,
    headers: h,
    body: Buffer.from(JSON.stringify(b)),
  });
  if (u.host !== "wp.example") throw new FetchRefused("unreachable");
  if (u.pathname === "/wp-json/" || u.pathname === "/wp-json")
    return ok({ name: "SNA cũ", namespaces: ["wp/v2", "oembed/1.0"] });
  if (u.pathname === "/wp-json/wp/v2/categories")
    return ok([
      {
        id: 3,
        name: "Tin &amp; sự kiện",
        slug: "tin-su-kien",
        link: `${WP}/category/tin-su-kien/`,
        count: 7,
      },
      { id: 9, name: "Trống", slug: "trong", link: `${WP}/category/trong/`, count: 0 },
    ]);
  if (u.pathname === "/wp-json/wp/v2/posts") {
    const per = Number(u.searchParams.get("per_page"));
    const page = Number(u.searchParams.get("page") ?? 1);
    const h = {
      "x-wp-total": String(posts.length),
      "x-wp-totalpages": String(Math.ceil(posts.length / per)),
    };
    if ((page - 1) * per >= posts.length)
      return { status: 400, headers: {}, body: Buffer.from("{}") };
    return ok(posts.slice((page - 1) * per, page * per), h);
  }
  if (u.pathname === "/wp-json/wp/v2/media/50")
    return ok({
      source_url: `${WP}/up/cover.png`,
      alt_text: "Bìa",
      media_details: {
        sizes: {
          large: { source_url: `${WP}/up/cover-1024.png`, width: 1024 },
          huge: { source_url: `${WP}/up/cover-4000.png`, width: 4000 },
        },
      },
    });
  if (u.pathname === "/up/big.png") {
    if (o.maxBytes < 2_000_000) throw new FetchRefused("too_large");
  }
  if (u.pathname.startsWith("/up/") && u.pathname !== "/up/missing.png")
    return { status: 200, headers: {}, body: PNG };
  return { status: 404, headers: {}, body: Buffer.from("") };
};

describe.skipIf(!hasPg)("api — WordPress importer", () => {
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
      wpFetch: fakeWp,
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
          ...(method !== "GET" ? { "idempotency-key": `wp-${++seq}-key` } : {}),
        },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
  };
  const pub = (url: string) =>
    api.inject({ method: "GET", url, headers: { host: "app.ogc.eduos.vn" } });

  it("news, categories and pictures come in as drafts; the 301 table follows publishing", async () => {
    const sam = await as("iios-principal-staff-1");
    const olivia = await as("iios-principal-admin-1");
    expect(
      (
        await (
          await as("iios-principal-teacher-1")
        )("POST", "/v1/site/wp-import/check", { url: WP })
      ).statusCode,
    ).toBe(403);
    expect(
      (await sam("POST", "/v1/site/wp-import/check", { url: "https://10.0.0.1" })).json(),
    ).toMatchObject({ reason: "private_address" });
    expect(
      (await sam("POST", "/v1/site/wp-import/check", { url: "https://nope.example" })).json(),
    ).toMatchObject({ ok: false });
    const c = (
      await sam("POST", "/v1/site/wp-import/check", { url: "wp.example/" })
    ).json() as SiteWpCheck;
    expect(c).toMatchObject({ ok: true, name: "SNA cũ", source: WP, posts: 7 });
    expect(c.categories).toEqual([
      { name: "Tin & sự kiện", count: 7 },
      { name: "Trống", count: 0 },
    ]);

    let v = (
      await sam("POST", "/v1/site/wp-import/start", { url: WP, lang: "vi" })
    ).json() as SiteWpView;
    expect(v.job).toMatchObject({ status: "running", total: 7, imported: 0 });
    for (let k = 0; k < 6 && v.job?.status === "running"; k++)
      v = (await sam("POST", "/v1/site/wp-import/step", {})).json() as SiteWpView;
    expect(v.job).toMatchObject({ status: "done", imported: 7, images: 2 });
    expect(v.job!.warnings).toEqual([{ what: `${WP}/up/missing.png`, reason: "http_404" }]);

    const site = (await sam("GET", "/v1/site")).json() as SiteView;
    const cat = site.categories.find((x) => x.slug === "tin-su-kien")!;
    expect(cat.name).toEqual({ vi: "Tin & sự kiện", en: "" });
    expect(site.categories.some((x) => x.slug === "trong")).toBe(false);
    const imported = site.pages.filter((p) => p.kind === "post" && p.categoryId === cat.id);
    expect(imported).toHaveLength(7);
    expect(imported.every((p) => p.status === "draft" && p.review === null)).toBe(true);
    const first = imported.find((p) => p.slug === "le-khai-giang")!;
    expect(first).toMatchObject({
      title: { vi: "Lễ khai giảng – năm mới", en: "" },
      postDate: "2024-05-01",
    });

    const page = (await sam("GET", `/v1/site/pages/${first.id}`)).json() as SitePage;
    expect(page.cover).toMatchObject({ kind: "media" });
    expect(page.excerpt.vi).toBe("Tóm tắt 0");
    const stored = JSON.stringify(page.doc);
    expect(stored).not.toMatch(/<|script/);
    const text = page.doc.blocks[0]!;
    expect(text.kind).toBe("text");
    const doc = text.kind === "text" ? text.rich!.vi! : null;
    expect(doc!.content.map((b) => b.type)).toEqual(["heading", "paragraph", "image"]);
    expect(doc!.content[2]).toMatchObject({ attrs: { alt: "Ảnh A", image: { kind: "media" } } });

    // running again brings nothing twice
    await sam("POST", "/v1/site/wp-import/start", { url: WP, lang: "vi" });
    for (let k = 0; k < 4; k++) await sam("POST", "/v1/site/wp-import/step", {});
    const again = (await sam("GET", "/v1/site")).json() as SiteView;
    expect(again.pages.filter((p) => p.kind === "post" && p.categoryId === cat.id)).toHaveLength(7);

    // the redirect table: waiting while the post is a draft
    v = (await sam("GET", "/v1/site/wp-import")).json() as SiteWpView;
    expect(v.redirects.find((r) => r.from === "/2024/05/lễ-khai-giảng")).toMatchObject({
      kind: "post",
      to: null,
    });
    expect(v.redirects.find((r) => r.from === "/category/tin-su-kien")).toMatchObject({
      kind: "category",
      to: "/s/nova-learning/tin-tuc?c=tin-su-kien",
    });
    const s0 = (await olivia("GET", "/v1/site")).json() as SiteView;
    await olivia("PUT", "/v1/site", { ...s0.settings, live: true });
    expect((await pub("/s/nova-learning/2024/05/l%E1%BB%85-khai-gi%E1%BA%A3ng/")).statusCode).toBe(
      404,
    );
    // published (WS-5: Sam sends it, Olivia publishes) → 301 to the new address
    expect((await sam("POST", `/v1/site/pages/${first.id}/submit`, {})).statusCode).toBe(200);
    expect((await olivia("POST", `/v1/site/pages/${first.id}/approve`, {})).statusCode).toBe(200);
    const r = await pub("/s/nova-learning/2024/05/l%E1%BB%85-khai-gi%E1%BA%A3ng/");
    expect(r.statusCode).toBe(301);
    expect(r.headers.location).toBe("/s/nova-learning/tin-tuc/le-khai-giang");
    const rc = await pub("/s/nova-learning/category/tin-su-kien/");
    expect(rc.statusCode).toBe(301);
    expect(rc.headers.location).toBe("/s/nova-learning/tin-tuc?c=tin-su-kien");
    expect((await pub("/s/nova-learning/khong-co-gi")).statusCode).toBe(404);
    const html = (await pub("/s/nova-learning/tin-tuc/le-khai-giang")).body;
    expect(html).toContain("<h2>Mở đầu</h2>");
    expect(html).toContain("<em>chính</em>");
    expect(html).not.toContain("<script>alert");
    v = (await sam("GET", "/v1/site/wp-import")).json() as SiteWpView;
    expect(v.redirects.find((x) => x.from === "/2024/05/lễ-khai-giảng")?.to).toBe(
      "/s/nova-learning/tin-tuc/le-khai-giang",
    );
  });
});
