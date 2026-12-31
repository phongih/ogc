/*
 * WS-9: fetching another website from the server (the WordPress importer) without opening a door
 * into our own network (SSRF): https only, the default port, no credentials in the address; every
 * address the name resolves to must be public, and the connection is pinned to the address that
 * was checked (no DNS rebinding); redirects are followed by hand (at most 3) and checked again;
 * a time limit and a size limit on every answer.
 */
import { lookup as dnsLookup } from "node:dns";
import { request } from "node:https";
import { isIP } from "node:net";

export interface FetchResult {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}
export type Fetcher = (
  url: string,
  o: { maxBytes: number; timeoutMs: number },
) => Promise<FetchResult>;
export class FetchRefused extends Error {}

const v4 = (ip: string) => ip.split(".").map(Number) as [number, number, number, number];
/** an address on the public internet (not loopback, private, link-local, CGNAT, multicast…) */
export function publicAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const [a, b, c] = v4(ip);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if (a === 198 && b === 51 && c === 100) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  if (kind === 6) {
    const x = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    if (mapped) return publicAddress(mapped[1]!);
    if (x === "::" || x === "::1") return false;
    if (/^f[cd]/.test(x) || /^fe[89ab]/.test(x) || /^ff/.test(x)) return false;
    if (x.startsWith("64:ff9b:") || x.startsWith("2001:db8") || x.startsWith("100:")) return false;
    return true;
  }
  return false;
}

/** checks an address before any connection; returns the parsed URL */
export function checkUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new FetchRefused("bad_url");
  }
  if (u.protocol !== "https:") throw new FetchRefused("https_only");
  if (u.username || u.password) throw new FetchRefused("credentials");
  if (u.port && u.port !== "443") throw new FetchRefused("port");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !publicAddress(host)) throw new FetchRefused("private_address");
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host))
    throw new FetchRefused("private_address");
  return u;
}

export function httpsFetcher(): Fetcher {
  const once = (u: URL, o: { maxBytes: number; timeoutMs: number }) =>
    new Promise<FetchResult>((resolve, reject) => {
      const req = request(
        u,
        {
          method: "GET",
          headers: { "user-agent": "OGC-WordPress-Importer/1.0", accept: "*/*" },
          timeout: o.timeoutMs,
          // every address must be public; the socket goes to the one that was checked
          lookup: (host, opts, cb) => {
            dnsLookup(host, { all: true }, (err, addrs) => {
              if (err) return cb(err, "", 4);
              const list = addrs as { address: string; family: number }[];
              if (!list.length || list.some((x) => !publicAddress(x.address)))
                return cb(new FetchRefused("private_address"), "", 4);
              const first = list[0]!;
              if ((opts as { all?: boolean }).all)
                (cb as unknown as (e: null, a: typeof list) => void)(null, [first]);
              else cb(null, first.address, first.family);
            });
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let n = 0;
          res.on("data", (d: Buffer) => {
            n += d.length;
            if (n > o.maxBytes) {
              req.destroy(new FetchRefused("too_large"));
              return;
            }
            chunks.push(d);
          });
          res.on("end", () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: Object.fromEntries(
                Object.entries(res.headers).map(([k, v]) => [
                  k,
                  Array.isArray(v) ? v.join(",") : String(v ?? ""),
                ]),
              ),
              body: Buffer.concat(chunks),
            }),
          );
          res.on("error", reject);
        },
      );
      req.on("timeout", () => req.destroy(new FetchRefused("timeout")));
      req.on("error", reject);
      req.end();
    });
  return async (raw, o) => {
    let u = checkUrl(raw);
    for (let hop = 0; hop < 4; hop++) {
      const r = await once(u, o);
      if (r.status >= 300 && r.status < 400 && r.headers.location) {
        if (hop === 3) throw new FetchRefused("too_many_redirects");
        u = checkUrl(new URL(r.headers.location, u).toString());
        continue;
      }
      return r;
    }
    throw new FetchRefused("too_many_redirects");
  };
}
