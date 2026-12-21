// OGC-ADR-059: IIOS reaches Zalo through a CONNECT proxy in Viet Nam; TLS is end to end.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { relayFetch } from "./relay.js";

let hasOpenssl = true;
try {
  execFileSync("openssl", ["version"], { stdio: "ignore" });
} catch {
  hasOpenssl = false;
}

describe.skipIf(!hasOpenssl)("relay (CONNECT proxy)", () => {
  let cert = "";
  let zalo: https.Server; // stands in for graph.zalo.me
  let proxy: http.Server;
  let proxyPort = 0;
  const seen: { target: string; auth: string | undefined }[] = [];

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), "relay-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", "1", "-subj", "/CN=graph.zalo.me", "-addext", "subjectAltName=DNS:graph.zalo.me"], { stdio: "ignore" });
    cert = readFileSync(join(dir, "c.pem"), "utf8");
    zalo = https.createServer({ key: readFileSync(join(dir, "k.pem")), cert }, (req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ method: req.method, url: req.url, token: req.headers.access_token ?? null, body }));
      });
    });
    await new Promise<void>((r) => zalo.listen(0, "127.0.0.1", r));
    const zaloPort = (zalo.address() as net.AddressInfo).port;
    proxy = http.createServer((_q, s) => s.writeHead(405).end());
    proxy.on("connect", (req, client) => {
      seen.push({ target: req.url ?? "", auth: req.headers["proxy-authorization"] });
      if (req.headers["proxy-authorization"] !== `Basic ${Buffer.from("ogc:pw").toString("base64")}`) {
        client.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
        return;
      }
      const up = net.connect(zaloPort, "127.0.0.1", () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        up.pipe(client);
        client.pipe(up);
      });
    });
    await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
    proxyPort = (proxy.address() as net.AddressInfo).port;
  });
  afterAll(() => {
    zalo?.close();
    proxy?.close();
  });

  it("tunnels GET and POST to the HTTPS host through the proxy, with its password", async () => {
    const f = relayFetch(`http://ogc:pw@127.0.0.1:${proxyPort}`, { ca: cert });
    const g = await f("https://graph.zalo.me/v2.0/me?fields=id", { headers: { access_token: "AT" } });
    expect(g.status).toBe(200);
    expect(await g.json()).toEqual({ method: "GET", url: "/v2.0/me?fields=id", token: "AT", body: "" });
    const p = await f("https://graph.zalo.me/v4/access_token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "a=1&b=2" });
    expect(await p.json()).toMatchObject({ method: "POST", body: "a=1&b=2" });
    expect(seen.at(-1)).toEqual({ target: "graph.zalo.me:443", auth: `Basic ${Buffer.from("ogc:pw").toString("base64")}` });
  });

  it("refuses: a wrong password, a certificate that is not the host's, plain http", async () => {
    await expect(relayFetch(`http://ogc:nope@127.0.0.1:${proxyPort}`, { ca: cert })("https://graph.zalo.me/x")).rejects.toThrow("CONNECT refused (407)");
    // without the test CA the stand-in's certificate is not trusted: the relay cannot pose as Zalo
    await expect(relayFetch(`http://ogc:pw@127.0.0.1:${proxyPort}`)("https://graph.zalo.me/x")).rejects.toThrow();
    await expect(relayFetch(`http://ogc:pw@127.0.0.1:${proxyPort}`)("http://graph.zalo.me/x")).rejects.toThrow("https only");
    expect(() => relayFetch("https://x:1")).toThrow("http://");
  });
});
