/*
  * (Copy of services/iios-mock/src/relay.ts, used by the notify worker, OGC-ADR-067.)
 * Zalo answers personal details only to IP addresses in Viet Nam (error -501), and VM2 is in
 * Singapore (OGC-ADR-059). IIOS therefore reaches Zalo through a small CONNECT proxy on a server
 * in Viet Nam: an HTTP CONNECT tunnel, then TLS from IIOS to Zalo end to end — the relay sees only
 * "a connection to graph.zalo.me", never a token or the app secret, and cannot alter the answer
 * (the certificate is Zalo's, checked here). Only Node's own modules; no new dependency.
 */
import http from "node:http";
import https from "node:https";
import tls from "node:tls";

export interface RelayOptions {
  /** Extra trusted certificate (tests only). */
  ca?: string | Buffer;
  timeoutMs?: number;
}

/** A fetch for HTTPS URLs that goes through the CONNECT proxy `relay` (http://user:pass@host:port). */
export function relayFetch(relay: string, opts: RelayOptions = {}): typeof fetch {
  const proxy = new URL(relay);
  if (proxy.protocol !== "http:") throw new Error("relay: use http://user:password@host:port");
  const auth = proxy.username ? `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64")}` : undefined;
  const timeout = opts.timeoutMs ?? 10_000;

  const tunnel = (host: string, port: number) =>
    new Promise<tls.TLSSocket>((resolve, reject) => {
      const req = http.request({
        host: proxy.hostname,
        port: Number(proxy.port || 80),
        method: "CONNECT",
        path: `${host}:${port}`,
        headers: { host: `${host}:${port}`, ...(auth ? { "proxy-authorization": auth } : {}) },
        timeout,
      });
      req.on("connect", (res, socket) => {
        if (res.statusCode !== 200) {
          socket.destroy();
          return reject(new Error(`relay: CONNECT refused (${res.statusCode})`));
        }
        const s = tls.connect({ socket, servername: host, ...(opts.ca ? { ca: opts.ca } : {}) });
        s.once("secureConnect", () => resolve(s));
        s.once("error", reject);
      });
      req.on("timeout", () => req.destroy(new Error("relay: timeout")));
      req.on("error", reject);
      req.end();
    });

  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
    if (url.protocol !== "https:") throw new Error("relay: https only");
    const socket = await tunnel(url.hostname, Number(url.port || 443));
    const body = typeof init.body === "string" ? init.body : undefined;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) headers[k] = v;
    if (body !== undefined) headers["content-length"] = String(Buffer.byteLength(body));
    return new Promise<Response>((resolve, reject) => {
      const req = https.request(
        {
          host: url.hostname,
          path: `${url.pathname}${url.search}`,
          method: init.method ?? "GET",
          headers,
          // no agent: Node then uses createConnection — the tunnel (an agent would dial the host itself)
          createConnection: () => socket,
          timeout,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode ?? 502 })));
          res.on("error", reject);
        },
      );
      req.on("timeout", () => req.destroy(new Error("relay: timeout")));
      req.on("error", reject);
      if (body !== undefined) req.write(body);
      req.end();
    });
  }) as typeof fetch;
}
