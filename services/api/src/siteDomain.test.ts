// WS-4 (owner 31/12): a school's own domain — the TXT proof, the DNS check, the https check before
// it becomes the address; the site on the domain (Host), canonical / sitemap / RSS / sharing on the
// domain, /s/<school> and the other names moving there, the WordPress redirects on the domain.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { siteHost, type SiteDomainsView, type SiteView } from "@ogc/contracts";
import { buildIiosMock } from "@ogc/iios-mock";
import { httpIiosClient } from "./iios.js";
import { buildApi } from "./server.js";
import { LUMEN, NOVA, seedDev } from "./seed.js";
import { freshDb, hasPg, type TestDb } from "./test/pg.js";
import type { Fetcher } from "./safeFetch.js";
import type { DnsClient } from "./domains/siteDomain.js";

const SECRET = "domain-test-secret-0123456789abcdef";
const NOW = Date.parse("2026-12-31T09:00:00Z");
const SAM = "iios-principal-staff-1";
const OLIVIA = "iios-principal-admin-1";
const TARA = "iios-principal-teacher-1";
const LUMEN_STAFF = "iios-principal-staff-org2";
const VM = "34.87.8.23";

describe("the name a school types", () => {
  it("becomes a host, or nothing", () => {
    expect(siteHost("https://WWW.SNA.edu.vn/tin-tuc")).toBe("www.sna.edu.vn");
    expect(siteHost("sna.edu.vn.")).toBe("sna.edu.vn");
    expect(siteHost("trường.vn")).toMatch(/^xn--/);
    for (const bad of ["app.ogc.eduos.vn", "eduos.vn", "1.2.3.4", "localhost", "sna", "a_b.vn", ""])
      expect(siteHost(bad)).toBeNull();
  });
});

describe.skipIf(!hasPg)("api — a school's own domain (WS-4)", () => {
  let t: TestDb;
  let iios: ReturnType<typeof buildIiosMock>["app"];
  let api: ReturnType<typeof buildApi>;
  let iiosUrl = "";
  let seq = 0;
  // the DNS as the test sets it
  const txt = new Map<string, string[]>();
  const addr = new Map<string, string[]>([["app.ogc.eduos.vn", [VM]]]);
  const dns: DnsClient = {
    txt: async (n) => txt.get(n) ?? [],
    addresses: async (n) => addr.get(n) ?? [],
  };
  // https://<host>/… reaches the API through the custom-domain route, as nginx does; a host
  // marked "nocert" fails like a missing certificate
  const nocert = new Set<string>();
  const fetcher: Fetcher = async (url) => {
    const u = new URL(url);
    if (nocert.has(u.hostname)) throw new Error("certificate has expired");
    const r = await api.inject({
      method: "GET",
      url: `/_host${u.pathname}${u.search}`,
      headers: { host: u.hostname },
    });
    return { status: r.statusCode, headers: {}, body: r.rawPayload };
  };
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
      wpFetch: fetcher,
      siteDomains: { dns },
    });
    await api.ready();
  });
  afterAll(async () => {
    await api?.close();
    await iios?.close();
    await t?.drop();
  });
  const as = async (principalId: string, orgId = NOVA) => {
    const r = await fetch(`${iiosUrl}/v1/dev/grants`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ principalId, orgId }),
    });
    const g = ((await r.json()) as { grant: string }).grant;
    return (method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown) =>
      api.inject({
        method,
        url,
        headers: {
          authorization: `Bearer ${g}`,
          "x-ogc-org": orgId,
          ...(method !== "GET" ? { "idempotency-key": `dom-${++seq}-key` } : {}),
        },
        ...(body !== undefined ? { payload: body as object } : {}),
      });
  };
  const onOgc = (url: string) =>
    api.inject({ method: "GET", url, headers: { host: "app.ogc.eduos.vn" } });
  const onHost = (host: string, path: string) =>
    api.inject({ method: "GET", url: `/_host${path}`, headers: { host } });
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

  it("proves, checks and serves the school's own domain", async () => {
    const sam = await as(SAM);
    const olivia = await as(OLIVIA);
    // a live site: a home page and a post, published (WS-5: Sam sends, Olivia publishes)
    const page = async (slug: string, kind?: "post") =>
      (
        (
          await sam("POST", "/v1/site/pages", {
            slug,
            title: { vi: slug, en: "" },
            ...(kind ? { kind } : {}),
          })
        ).json() as { id: string }
      ).id;
    const home = await page("trang-chu");
    const post = await page("khai-giang", "post");
    for (const id of [home, post]) {
      expect((await sam("POST", `/v1/site/pages/${id}/submit`, {})).statusCode).toBe(200);
      expect((await olivia("POST", `/v1/site/pages/${id}/approve`, {})).statusCode).toBe(200);
    }
    const s0 = (await olivia("GET", "/v1/site")).json() as SiteView;
    expect(s0.domain).toBeNull();
    expect((await olivia("PUT", "/v1/site", { ...s0.settings, live: true })).statusCode).toBe(200);
    expect((await onOgc("/s/nova-learning")).statusCode).toBe(200);

    // only a publisher adds a name; a name that is not a public domain is refused
    expect(
      (await (await as(TARA))("POST", "/v1/site/domains", { host: "nova.edu.vn" })).statusCode,
    ).toBe(403);
    expect((await olivia("POST", "/v1/site/domains", { host: "x.eduos.vn" })).json()).toMatchObject(
      { reason: "bad_host" },
    );
    let v = (
      await olivia("POST", "/v1/site/domains", { host: "https://Nova.edu.vn/" })
    ).json() as SiteDomainsView;
    v = (
      await olivia("POST", "/v1/site/domains", { host: "www.nova.edu.vn" })
    ).json() as SiteDomainsView;
    expect(v.target).toEqual({ host: "app.ogc.eduos.vn", ips: [VM] });
    expect(v.domains.map((d) => [d.host, d.verifiedAt, d.primary])).toEqual([
      ["nova.edu.vn", null, false],
      ["www.nova.edu.vn", null, false],
    ]);
    const [apex, www] = v.domains;
    expect(apex!.txt.name).toBe("_ogc.nova.edu.vn");
    expect(apex!.txt.value).toMatch(/^ogc-site-verification=[\w-]{24}$/);
    expect(
      (await olivia("POST", "/v1/site/domains", { host: "nova.edu.vn" })).json(),
    ).toMatchObject({ reason: "exists" });
    // another school may type the same name — it is nobody's until a TXT record proves it
    const lumen = await as(LUMEN_STAFF, LUMEN);
    const lv = (
      await lumen("POST", "/v1/site/domains", { host: "nova.edu.vn" })
    ).json() as SiteDomainsView;
    expect(lv.domains.map((d) => d.host)).toEqual(["nova.edu.vn"]);
    expect(lv.domains[0]!.txt.value).not.toBe(apex!.txt.value);
    // a name that is nobody's yet does not answer
    expect((await onHost("nova.edu.vn", "/")).statusCode).toBe(404);

    // no TXT yet
    let c = (await olivia("POST", "/v1/site/domains/nova.edu.vn/check", {})).json() as {
      check: { txt: { ok: boolean }; dns: { ok: boolean } };
    } & SiteDomainsView;
    expect(c.check).toMatchObject({ txt: { ok: false }, dns: { ok: false } });
    expect(c.domains[0]!.verifiedAt).toBeNull();
    // a DNS panel that adds the domain to a full name: OGC says where the record went
    txt.set("_ogc.nova.edu.vn.nova.edu.vn", [apex!.txt.value]);
    c = (await olivia("POST", "/v1/site/domains/nova.edu.vn/check", {})).json() as typeof c;
    expect(c.check.txt).toMatchObject({ ok: false, misplaced: "_ogc.nova.edu.vn.nova.edu.vn" });
    expect(c.domains[0]!.verifiedAt).toBeNull();
    // the TXT record proves it; the name still points to the old server
    txt.set("_ogc.nova.edu.vn", [apex!.txt.value, "v=spf1 -all"]);
    addr.set("nova.edu.vn", ["203.0.113.7"]);
    c = (await olivia("POST", "/v1/site/domains/nova.edu.vn/check", {})).json() as typeof c;
    expect(c.check).toMatchObject({
      txt: { ok: true },
      dns: { ok: false, found: ["203.0.113.7"] },
    });
    expect(c.domains[0]!.verifiedAt).toBe(new Date(NOW).toISOString());
    // the other school cannot take it any more, even with its own TXT record
    txt.set("_ogc.nova.edu.vn", [apex!.txt.value, lv.domains[0]!.txt.value]);
    const lc = (await lumen("POST", "/v1/site/domains/nova.edu.vn/check", {})).json() as {
      check: { taken?: boolean };
    } & SiteDomainsView;
    expect(lc.check.taken).toBe(true);
    expect(lc.domains[0]!.verifiedAt).toBeNull();
    expect((await lumen("POST", "/v1/site/domains", { host: "nova.edu.vn" })).json()).toMatchObject(
      {
        reason: "exists",
      },
    );

    // verified: the site answers on the name (before it is the address, links are its own)
    let r = await onHost("nova.edu.vn", "/");
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('<link rel="canonical" href="https://nova.edu.vn/">');
    expect(r.body).not.toContain("/s/nova-learning");
    expect(r.headers["content-security-policy"]).toContain("connect-src 'self'");
    // not primary yet: the DNS must point here and https must work
    expect(
      (await olivia("POST", "/v1/site/domains/www.nova.edu.vn/primary", { primary: true })).json(),
    ).toMatchObject({ reason: "not_verified" });
    expect(
      (await olivia("POST", "/v1/site/domains/nova.edu.vn/primary", { primary: true })).json(),
    ).toMatchObject({ reason: "dns" });
    addr.set("nova.edu.vn", [VM]);
    nocert.add("nova.edu.vn");
    expect(
      (await olivia("POST", "/v1/site/domains/nova.edu.vn/primary", { primary: true })).json(),
    ).toMatchObject({
      reason: "https",
      check: { dns: { ok: true }, https: { ok: false, reason: "tls" } },
    });
    nocert.delete("nova.edu.vn");
    // an editor without publish cannot change it
    expect(
      (await (await as(TARA))("POST", "/v1/site/domains/nova.edu.vn/primary", { primary: true }))
        .statusCode,
    ).toBe(403);
    v = (
      await olivia("POST", "/v1/site/domains/nova.edu.vn/primary", { primary: true })
    ).json() as SiteDomainsView;
    expect(v.domains.find((d) => d.host === "nova.edu.vn")!.primary).toBe(true);
    expect(((await olivia("GET", "/v1/site")).json() as SiteView).domain).toBe("nova.edu.vn");

    // the site on its domain: canonical, Open Graph, links, sitemap, RSS, robots
    r = await onHost("nova.edu.vn", "/tin-tuc/khai-giang");
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain(
      '<link rel="canonical" href="https://nova.edu.vn/tin-tuc/khai-giang">',
    );
    expect(r.body).toContain(
      '<meta property="og:url" content="https://nova.edu.vn/tin-tuc/khai-giang">',
    );
    expect(r.body).toContain('href="/tin-tuc"');
    expect(r.body).not.toContain("/s/nova-learning");
    const sm = (await onHost("nova.edu.vn", "/sitemap.xml")).body;
    expect(sm).toContain("<loc>https://nova.edu.vn/tin-tuc/khai-giang</loc>");
    expect(sm).toContain("<loc>https://nova.edu.vn</loc>");
    expect(sm).not.toContain("/s/");
    const rss = (await onHost("nova.edu.vn", "/rss.xml")).body;
    expect(rss).toContain("<link>https://nova.edu.vn/tin-tuc/khai-giang</link>");
    expect((await onHost("nova.edu.vn", "/robots.txt")).body).toContain(
      "Sitemap: https://nova.edu.vn/sitemap.xml",
    );
    expect((await onHost("nova.edu.vn", "/.well-known/ogc-site")).body).toBe(
      "ogc-site nova-learning",
    );
    // the WordPress redirects (WS-9) work on the domain
    await ownerQuery(
      "insert into site_redirect (org_id, from_path, target_kind, target_id, created_at) values ($1, '/2024/05/khai-giang', 'post', $2, now())",
      [NOVA, post],
    );
    r = await onHost("nova.edu.vn", "/2024/05/khai-giang/");
    expect(r.statusCode).toBe(301);
    expect(r.headers.location).toBe("/tin-tuc/khai-giang");
    // /s/<school> moves to the domain (pictures stay); the other name of the school too, once
    // it is verified
    r = await onOgc("/s/nova-learning/tin-tuc?c=thong-bao");
    expect(r.statusCode).toBe(301);
    expect(r.headers.location).toBe("https://nova.edu.vn/tin-tuc?c=thong-bao");
    expect((await onOgc("/s/nova-learning")).headers.location).toBe("https://nova.edu.vn/");
    expect((await onOgc(`/s/nova-learning/_img/${www!.host}`)).statusCode).toBe(404);
    expect((await onHost("www.nova.edu.vn", "/tin-tuc")).statusCode).toBe(404);
    txt.set("_ogc.www.nova.edu.vn", [www!.txt.value]);
    await olivia("POST", "/v1/site/domains/www.nova.edu.vn/check", {});
    r = await onHost("www.nova.edu.vn", "/tin-tuc");
    expect(r.statusCode).toBe(301);
    expect(r.headers.location).toBe("https://nova.edu.vn/tin-tuc");
    // a name that belongs to nobody
    expect((await onHost("other.example.vn", "/")).statusCode).toBe(404);

    // back to /s/<school>, then the name goes
    await olivia("POST", "/v1/site/domains/nova.edu.vn/primary", { primary: false });
    r = await onOgc("/s/nova-learning");
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('href="https://app.ogc.eduos.vn/s/nova-learning"');
    v = (await olivia("DELETE", "/v1/site/domains/nova.edu.vn")).json() as SiteDomainsView;
    expect(v.domains.map((d) => d.host)).toEqual(["www.nova.edu.vn"]);
    expect((await onHost("nova.edu.vn", "/")).statusCode).toBe(404);
    // now the other school may prove it
    const lc2 = (
      await lumen("POST", "/v1/site/domains/nova.edu.vn/check", {})
    ).json() as SiteDomainsView;
    expect(lc2.domains[0]!.verifiedAt).not.toBeNull();
  });
});
