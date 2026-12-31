// WS-9 (owner 31/12): the WordPress importer — a fake WordPress site behind an injected fetcher
// (no network), the HTML → WS-8 document conversion, the SSRF guard, the 301 table.
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SitePage, SiteView, SiteWpCheck, SiteWpView } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";
import { checkUrl, FetchRefused, httpsFetcher, publicAddress, type Fetcher } from "./safeFetch.js";
import type { DriveClient } from "./gdrive.js";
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

// ── a fake WordPress site (Vietnamese, English and Korean posts, as sna.edu.vn) ──────────────
const WP = "https://wp.example";
const posts = Array.from({ length: 7 }, (_, i) => {
  const prefix = i === 0 ? "/vi" : i === 1 ? "/kr" : "";
  const slug =
    i === 0
      ? "l%e1%bb%85-khai-gi%e1%ba%a3ng"
      : i === 1
        ? "%ec%9e%85%ed%95%99%ec%8b%9d"
        : `bai-${i}`;
  return {
    id: 100 + i,
    date: `2024-05-0${i + 1}T08:00:00`,
    slug,
    link: `${WP}${prefix}/2024/05/${slug}/`,
    title: {
      rendered:
        i === 0 ? "Lễ khai giảng &#8211; năm mới" : i === 1 ? "입학식" : `News &amp; post ${i}`,
    },
    excerpt: { rendered: `<p>Tóm tắt ${i} [&hellip;]</p>` },
    content: {
      rendered:
        i === 0
          ? `<h2>Mở đầu</h2><p>Nội dung <em>chính</em>.</p><figure><img src="${WP}/up/a.png" alt="Ảnh A"></figure><p><img src="${WP}/up/missing.png"></p><script>alert(1)</script>`
          : `<p>Content ${i}</p>`,
    },
    categories: [i % 2 ? 4 : 3],
    featured_media: i === 0 ? 50 : 0,
  };
});
const fakeWp: Fetcher = async (url) => {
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
      { id: 3, name: "News", slug: "news", link: `${WP}/category/news/`, count: 4 },
      { id: 4, name: "News (ko)", slug: "news-ko", link: `${WP}/kr/category/news-ko/`, count: 3 },
      {
        id: 9,
        name: "Uncategorized",
        slug: "uncategorized",
        link: `${WP}/category/uncategorized/`,
        count: 2,
      },
    ]);
  if (u.pathname === "/wp-json/wp/v2/posts") {
    const per = Number(u.searchParams.get("per_page"));
    const page = Number(u.searchParams.get("page") ?? 1);
    const cats = (u.searchParams.get("categories") ?? "").split(",").filter(Boolean).map(Number);
    const xs = cats.length
      ? posts.filter((p) => p.categories.some((c) => cats.includes(c)))
      : posts;
    const h = {
      "x-wp-total": String(xs.length),
      "x-wp-totalpages": String(Math.ceil(xs.length / per)),
    };
    if ((page - 1) * per >= xs.length) return { status: 400, headers: {}, body: Buffer.from("{}") };
    return ok(xs.slice((page - 1) * per, page * per), h);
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
  if (u.pathname.startsWith("/up/") && u.pathname !== "/up/missing.png")
    return { status: 200, headers: {}, body: PNG };
  return { status: 404, headers: {}, body: Buffer.from("") };
};

/** an in-memory Shared Drive (as school.test.ts) */
const driveFiles = new Map<string, { bytes: Buffer; mime: string; trashed: boolean }>();
const driveSessions = new Map<string, { mime: string; got: Buffer[] }>();
const fakeDrive: DriveClient = {
  async ensureFolder(parts) {
    return `folder_${parts.join("_").replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 90);
  },
  async startUpload(_folder, _name, mime) {
    const id = `https://www.googleapis.com/upload/session/${randomUUID()}`;
    driveSessions.set(id, { mime, got: [] });
    return id;
  },
  async putChunk(session, bytes, start, total) {
    const x = driveSessions.get(session)!;
    x.got.push(Buffer.from(bytes));
    const n = start + bytes.length;
    if (n < total) return { received: n, fileId: null };
    const fileId = `drv${randomUUID().replace(/-/g, "")}`;
    driveFiles.set(fileId, { bytes: Buffer.concat(x.got), mime: x.mime, trashed: false });
    return { received: total, fileId };
  },
  async stat(id) {
    const f = driveFiles.get(id);
    return f
      ? { id, size: f.bytes.length, mimeType: f.mime, driveId: "drive", trashed: f.trashed }
      : null;
  },
  async download(id) {
    return new Response(driveFiles.get(id)!.bytes, { status: 200 });
  },
  async thumbnail() {
    return null;
  },
  async trash(id) {
    const f = driveFiles.get(id);
    if (f) f.trashed = true;
  },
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
      drive: fakeDrive,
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

  it("chosen categories (merged), languages from the address, pictures on Drive, drafts, 301, undo", async () => {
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
    const c = (
      await sam("POST", "/v1/site/wp-import/check", { url: "wp.example/" })
    ).json() as SiteWpCheck;
    expect(c).toMatchObject({ ok: true, name: "SNA cũ", source: WP, posts: 7, drive: true });
    expect(c.categories.map((x) => x.id)).toEqual([3, 4, 9]);
    const mediaCount = async () => {
      const c = new pg.Client({ connectionString: t.ownerUrl });
      await c.connect();
      const r = await c.query("select count(*)::int as n from media_image where org_id = $1", [
        NOVA,
      ]);
      await c.end();
      return r.rows[0].n as number;
    };
    const media0 = await mediaCount();
    // "News" and "News (ko)" become one category; "Uncategorized" is left out
    let v = (
      await sam("POST", "/v1/site/wp-import/start", {
        url: WP,
        lang: "en",
        images: "all",
        categories: [
          { id: 3, target: "Tin tức" },
          { id: 4, target: "tin tức" },
          { id: 9, target: "" },
        ],
      })
    ).json() as SiteWpView;
    expect(v.job).toMatchObject({ status: "running", total: 7, imageMode: "all" });
    for (let k = 0; k < 6 && v.job?.status === "running"; k++)
      v = (await sam("POST", "/v1/site/wp-import/step", {})).json() as SiteWpView;
    expect(v.job).toMatchObject({ status: "done", imported: 6, skipped: 1, images: 2 });
    expect(v.job!.warnings).toEqual([{ what: `${WP}/up/missing.png`, reason: "http_404" }]);
    // the pictures are on Drive, not in the database
    expect(driveFiles.size).toBe(2);
    expect(await mediaCount()).toBe(media0);

    const site = (await sam("GET", "/v1/site")).json() as SiteView;
    const cats = site.categories.filter((x) => x.name.vi.toLowerCase() === "tin tức");
    expect(cats).toHaveLength(1);
    const imported = site.pages.filter((p) => p.kind === "post" && p.categoryId === cats[0]!.id);
    expect(imported).toHaveLength(6);
    expect(imported.every((p) => p.status === "draft")).toBe(true);
    // the language of each post from its address: /vi/ → Vietnamese, none → the default (English)
    const vi = imported.find((p) => p.slug === "le-khai-giang")!;
    expect(vi.title).toEqual({ vi: "Lễ khai giảng – năm mới", en: "" });
    expect(imported.find((p) => p.slug === "bai-2")!.title).toEqual({
      vi: "",
      en: "News & post 2",
    });
    expect(site.pages.some((p) => p.title.en === "입학식" || p.title.vi === "입학식")).toBe(false);

    const page = (await sam("GET", `/v1/site/pages/${vi.id}`)).json() as SitePage;
    expect(page.cover).toMatchObject({ kind: "drive" });
    const text = page.doc.blocks[0]!;
    const doc = text.kind === "text" ? text.rich!.vi! : null;
    expect(doc!.content.map((b) => b.type)).toEqual(["heading", "paragraph", "image"]);
    expect(doc!.content[2]).toMatchObject({ attrs: { alt: "Ảnh A", image: { kind: "drive" } } });
    expect(JSON.stringify(page.doc)).not.toMatch(/<|script/);

    // publish it (WS-5) → the page, its Drive pictures and the 301 are served
    const s0 = (await olivia("GET", "/v1/site")).json() as SiteView;
    await olivia("PUT", "/v1/site", { ...s0.settings, live: true });
    expect(
      (await pub("/s/nova-learning/vi/2024/05/l%E1%BB%85-khai-gi%E1%BA%A3ng/")).statusCode,
    ).toBe(404);
    expect((await sam("POST", `/v1/site/pages/${vi.id}/submit`, {})).statusCode).toBe(200);
    expect((await olivia("POST", `/v1/site/pages/${vi.id}/approve`, {})).statusCode).toBe(200);
    const r = await pub("/s/nova-learning/vi/2024/05/l%E1%BB%85-khai-gi%E1%BA%A3ng/");
    expect(r.statusCode).toBe(301);
    expect(r.headers.location).toBe("/s/nova-learning/tin-tuc/le-khai-giang");
    const rc = await pub("/s/nova-learning/kr/category/news-ko");
    expect(rc.headers.location).toBe(`/s/nova-learning/tin-tuc?c=${cats[0]!.slug}`);
    const html = (await pub("/s/nova-learning/tin-tuc/le-khai-giang")).body;
    const imgId = (doc!.content[2] as { attrs: { image: { id: string } } }).attrs.image.id;
    expect(html).toContain(`/s/nova-learning/_img/${imgId}`);
    const im = await pub(`/s/nova-learning/_img/${imgId}`);
    expect(im.statusCode).toBe(200);
    expect(im.headers["content-type"]).toBe("image/png");
    expect(im.rawPayload.equals(PNG)).toBe(true);
    const coverId = (page.cover as { id: string }).id;
    expect((await pub(`/s/nova-learning/_img/${coverId}`)).statusCode).toBe(200);
    // the editor sees the pictures of drafts too (signed in)
    const ed = await sam("GET", `/v1/site/images/${coverId}`);
    expect(ed.statusCode).toBe(200);
    expect(
      (await (await as("iios-principal-teacher-1"))("GET", `/v1/site/images/${coverId}`))
        .statusCode,
    ).toBe(403);

    // undo: the drafts go, the published post and its category stay
    const u = (await sam("POST", "/v1/site/wp-import/undo", {})).json() as SiteWpView & {
      posts: number;
      categories: number;
    };
    expect(u).toMatchObject({ ok: true, posts: 5, categories: 0, job: null });
    const after = (await sam("GET", "/v1/site")).json() as SiteView;
    expect(after.pages.filter((p) => p.categoryId === cats[0]!.id).map((p) => p.id)).toEqual([
      vi.id,
    ]);
    expect(u.redirects.filter((x) => x.kind === "post").map((x) => x.to)).toEqual([
      "/s/nova-learning/tin-tuc/le-khai-giang",
    ]);
  });
});
