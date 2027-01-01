/*
 * WS-4 (owner 31/12): a school's own domain for its website — the DNS side.
 *  - ownership: a TXT record `_ogc.<host>` = `ogc-site-verification=<token>` (the token is the
 *    school's, made when the name is added); a name points at OGC without it proves nothing: a
 *    school that typed another school's name first must not get its visitors;
 *  - pointing: the name's addresses (CNAMEs followed) are among the server's — those of the
 *    target name (app.ogc.eduos.vn) or the ones set in OGC_SITE_IPS;
 *  - https: https://<host>/.well-known/ogc-site answers with this school, through the same
 *    guarded fetch as the WordPress importer (public addresses only), before a name becomes the
 *    site's address — so canonical links never point to a name that does not work yet.
 * Lookups have short timeouts; a name that does not exist is "nothing found", never an error.
 */
import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import type { Fetcher } from "../safeFetch.js";

export interface DnsClient {
  /** TXT strings of a name (each record's chunks joined) */
  txt(name: string): Promise<string[]>;
  /** IPv4 and IPv6 addresses of a name, CNAMEs followed */
  addresses(name: string): Promise<string[]>;
}

export function systemDns(servers?: string[]): DnsClient {
  const r = new Resolver({ timeout: 3_000, tries: 2 });
  if (servers?.length) r.setServers(servers);
  const quiet = async <T>(p: Promise<T[]>): Promise<T[]> => {
    try {
      return await p;
    } catch {
      return [];
    }
  };
  return {
    txt: async (name) => (await quiet(r.resolveTxt(name))).map((chunks) => chunks.join("")),
    addresses: async (name) => [
      ...(await quiet(r.resolve4(name))),
      ...(await quiet(r.resolve6(name))),
    ],
  };
}

export const txtName = (host: string) => `_ogc.${host}`;
export const txtValue = (token: string) => `ogc-site-verification=${token}`;

/** the addresses a school's name must point to */
export async function targetIps(dns: DnsClient, target: string, fixed: string[]) {
  const ips = fixed.filter((x) => isIP(x));
  return [...new Set([...ips, ...(ips.length ? [] : await dns.addresses(target))])];
}

const norm = (ip: string) => ip.toLowerCase().replace(/^::ffff:/, "");

export async function checkDns(dns: DnsClient, host: string, token: string, ips: string[]) {
  const [txt, found] = await Promise.all([dns.txt(txtName(host)), dns.addresses(host)]);
  const want = new Set(ips.map(norm));
  const ok = txt.some((t) => t.trim() === txtValue(token));
  // not there: many DNS panels add the domain to the name typed, so a full name lands at
  // _ogc.<host>.<zone> — look at the likely zones (the host's parents of 2 labels or more)
  let misplaced: string | undefined;
  if (!ok) {
    const labels = host.split(".");
    const zones = labels
      .map((_l, i) => labels.slice(i).join("."))
      .filter((z) => z.split(".").length >= 2)
      .slice(0, 4);
    for (const z of zones) {
      const name = `${txtName(host)}.${z}`;
      if ((await dns.txt(name)).some((t) => t.trim() === txtValue(token))) {
        misplaced = name;
        break;
      }
    }
  }
  return {
    txt: {
      ok,
      found: txt.slice(0, 10).map((t) => t.slice(0, 200)),
      ...(misplaced ? { misplaced } : {}),
    },
    dns: {
      // every address of the name must be ours: a name split between two servers loses visitors
      ok: found.length > 0 && found.every((a) => want.has(norm(a))),
      found: found.slice(0, 10),
    },
  };
}

/** https://<host> answers as this school's site */
export async function checkHttps(
  fetcher: Fetcher,
  host: string,
  slug: string,
): Promise<{ ok: boolean; reason?: string }> {
  try {
    const r = await fetcher(`https://${host}/.well-known/ogc-site`, {
      maxBytes: 4_096,
      timeoutMs: 6_000,
    });
    if (r.status !== 200) return { ok: false, reason: `http_${r.status}` };
    return r.body.toString("utf8").trim() === `ogc-site ${slug}`
      ? { ok: true }
      : { ok: false, reason: "not_this_site" };
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    return { ok: false, reason: /cert|tls|ssl/i.test(m) ? "tls" : m || "unreachable" };
  }
}
