/*
 * Unsplash as a source of course covers (owner 21/12, C-1), following the Unsplash API guidelines:
 *  - photos are shown from Unsplash's own addresses (hotlinked), never copied to OGC;
 *  - every photo carries its photographer's name and links back to Unsplash (with utm_source);
 *  - choosing a photo is reported to its download_location;
 *  - the access key stays on the API; browsers and the Zalo Mini App only call OGC.
 * Results are filtered for safety (content_filter=high) — learners are children. Searches are
 * cached for an hour so the hourly allowance goes further.
 */
import type { CourseCover, UnsplashHit } from "@ogc/contracts";

export interface UnsplashConfig {
  accessKey: string;
  /** The application's name on Unsplash, used in utm_source. */
  appName: string;
}

export interface Unsplash {
  search(query: string, page: number): Promise<{ results: UnsplashHit[]; totalPages: number }>;
  /** Look the photo up, report the download, and give the cover to store. */
  choose(photoId: string): Promise<Extract<CourseCover, { kind: "unsplash" }>>;
}

export class UnsplashError extends Error {
  constructor(
    readonly code: "rate_limited" | "not_found" | "unavailable",
    message: string,
  ) {
    super(message);
  }
}

const API = "https://api.unsplash.com";
const PHOTO_ID = /^[A-Za-z0-9_-]{6,40}$/;

interface Photo {
  id: string;
  color?: string | null;
  alt_description?: string | null;
  description?: string | null;
  urls: { raw: string; regular: string; small: string };
  links: { html: string; download_location: string };
  user: { name: string; links: { html: string } };
}

const isUnsplashUrl = (u: unknown, host: string) => {
  if (typeof u !== "string") return false;
  try {
    const x = new URL(u);
    return x.protocol === "https:" && x.hostname === host;
  } catch {
    return false;
  }
};

export function unsplashClient(cfg: UnsplashConfig, fetchImpl: typeof fetch = fetch, now: () => number = Date.now): Unsplash {
  const utm = `utm_source=${encodeURIComponent(cfg.appName)}&utm_medium=referral`;
  const withUtm = (u: string) => `${u}${u.includes("?") ? "&" : "?"}${utm}`;
  const cache = new Map<string, { at: number; value: { results: UnsplashHit[]; totalPages: number } }>();

  async function get(path: string): Promise<unknown> {
    const res = await fetchImpl(`${API}${path}`, {
      headers: { authorization: `Client-ID ${cfg.accessKey}`, "accept-version": "v1" },
      signal: AbortSignal.timeout(6000),
    });
    if (res.status === 403 || res.status === 429) throw new UnsplashError("rate_limited", `unsplash ${res.status}`);
    if (res.status === 404) throw new UnsplashError("not_found", "unsplash 404");
    if (!res.ok) throw new UnsplashError("unavailable", `unsplash ${res.status}`);
    return res.json();
  }

  const author = (p: Photo) => ({ name: String(p.user?.name ?? "").slice(0, 120), profileUrl: withUtm(p.user.links.html) });
  const checked = (p: Photo): Photo => {
    if (
      !PHOTO_ID.test(p.id) ||
      !isUnsplashUrl(p.urls?.regular, "images.unsplash.com") ||
      !isUnsplashUrl(p.urls?.small, "images.unsplash.com") ||
      !isUnsplashUrl(p.links?.html, "unsplash.com") ||
      !isUnsplashUrl(p.user?.links?.html, "unsplash.com")
    )
      throw new UnsplashError("unavailable", "unexpected photo");
    return p;
  };
  const color = (c: unknown) => (typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c) ? c : null);
  const alt = (p: Photo) => (p.alt_description ?? p.description ?? null)?.slice(0, 200) ?? null;

  return {
    async search(query, page) {
      const q = query.trim().slice(0, 80);
      const key = `${q.toLowerCase()}|${page}`;
      const hit = cache.get(key);
      if (hit && now() - hit.at < 3_600_000) return hit.value;
      const body = (await get(
        `/search/photos?query=${encodeURIComponent(q)}&page=${page}&per_page=24&orientation=landscape&content_filter=high`,
      )) as { total_pages?: number; results?: Photo[] };
      const results: UnsplashHit[] = [];
      for (const raw of body.results ?? []) {
        try {
          const p = checked(raw);
          results.push({ id: p.id, thumb: p.urls.small, color: color(p.color), alt: alt(p), author: author(p) });
        } catch {
          /* skip anything unexpected */
        }
      }
      const value = { results, totalPages: Math.min(Number(body.total_pages ?? 1) || 1, 20) };
      if (cache.size > 500) cache.clear();
      cache.set(key, { at: now(), value });
      return value;
    },
    async choose(photoId) {
      if (!PHOTO_ID.test(photoId)) throw new UnsplashError("not_found", "bad photo id");
      const p = checked((await get(`/photos/${encodeURIComponent(photoId)}`)) as Photo);
      // the guideline's "download" event — only to Unsplash's own API
      if (isUnsplashUrl(p.links.download_location, "api.unsplash.com")) {
        const u = new URL(p.links.download_location);
        await get(`${u.pathname}${u.search}`).catch(() => undefined);
      }
      return {
        kind: "unsplash",
        photoId: p.id,
        url: p.urls.regular,
        thumb: p.urls.small,
        color: color(p.color),
        alt: alt(p),
        author: author(p),
        photoUrl: withUtm(p.links.html),
      };
    },
  };
}
