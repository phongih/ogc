/*
 * WS-1: the school website as HTML, rendered on the server from a published version (or, for
 * staff, the draft). Every text is escaped; paragraphs use the light markup of the contracts
 * (parseMarkup) — no HTML from editors ever reaches the page. One stylesheet and one tiny script
 * (menu, FAQ) are inline, under a nonce; YouTube plays from youtube-nocookie.com.
 */
import {
  inLang,
  SITE_EVENTS_PATH,
  SITE_NEWS_PATH,
  type SiteEventFields,
  SITE_NEWS_PER_PAGE,
  type SiteCategory,
  parseMarkup,
  youtubeIdOf,
  type Inline,
  type ShowcaseCard,
  type SiteBlock,
  type SiteDoc,
  type SiteImage,
  type SiteLang,
  type SiteLink,
  type SiteCtaIcon,
  type SiteHeroSlide,
  type SiteStatIcon,
  type SiteRich,
  type RichBlock,
  type RichInline,
  richIn,
  type SiteRadius,
  DEFAULT_SITE_THEME,
  type SiteMenuFeature,
  type SiteSettings,
  type Txt,
} from "@ogc/contracts";

export const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export interface RenderCtx {
  slug: string;
  lang: SiteLang;
  /** https://host, for absolute links (Open Graph, canonical) */
  origin: string;
  settings: SiteSettings;
  brand: { name: string; primary: string | null; accent: string | null; hasLogo: boolean };
  /** published pages by slug (menu and links to unpublished pages are dropped) */
  pages: Map<string, Txt>;
  homeSlug: string | null;
  courses: ShowcaseCard[];
  /** WS-2: published posts (newest first) and the categories */
  posts: PostCard[];
  /** WS-3: published events (soonest first), the centers (a form asks which when there are two
   *  or more), the time of the request */
  events: EventCard[];
  centers: { id: string; name: string }[];
  now: number;
  categories: SiteCategory[];
  nonce: string;
  /** a staff preview of a draft: banner, noindex */
  preview?: string;
  /** WS-4: where the site's paths start — "/s/<slug>" (default) or "" on the school's own domain */
  root?: string;
}
export interface PostCard {
  slug: string;
  title: Txt;
  excerpt: Txt;
  cover: SiteImage | null;
  categoryId: string | null;
  date: string;
  pinned: boolean;
}
export interface EventCard {
  slug: string;
  title: Txt;
  excerpt: Txt;
  cover: SiteImage | null;
  event: SiteEventFields;
}
export interface RenderPage {
  slug: string;
  title: Txt;
  description: Txt;
  shareImage: SiteImage | null;
  doc: SiteDoc;
  /** WS-2: a news post */
  post?: { categoryId: string | null; date: string | null; cover: SiteImage | null };
  /** WS-3: an event, with how many places are taken */
  event?: { fields: SiteEventFields; taken: number; cover: SiteImage | null };
}

const T = (c: RenderCtx, t: Txt | null | undefined) => esc(inLang(t, c.lang));
const base = (c: RenderCtx, lang = c.lang) =>
  `${c.root ?? `/s/${c.slug}`}${lang === "en" ? "/en" : ""}`;
/** the home page ("/" on the school's own domain) */
const home = (c: RenderCtx, lang = c.lang) => base(c, lang) || "/";
export const newsUrl = (c: RenderCtx, lang = c.lang, cat?: string | null) =>
  `${base(c, lang)}/${SITE_NEWS_PATH[lang]}${cat ? `?c=${encodeURIComponent(cat)}` : ""}`;
export const eventsUrl = (c: RenderCtx, lang = c.lang) =>
  `${base(c, lang)}/${SITE_EVENTS_PATH[lang]}`;
export const pageUrl = (c: RenderCtx, slug: string, lang = c.lang) =>
  c.events.some((x) => x.slug === slug)
    ? `${eventsUrl(c, lang)}/${slug}`
    : c.posts.some((x) => x.slug === slug)
      ? `${base(c, lang)}/${SITE_NEWS_PATH[lang]}/${slug}`
      : slug === c.homeSlug
        ? home(c, lang)
        : `${base(c, lang)}/${slug}`;
const dateText = (c: RenderCtx, d: string) => {
  const [y, m, day] = d.split("-");
  return c.lang === "en"
    ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : `${day}/${m}/${y}`;
};
const catOf = (c: RenderCtx, id: string | null) => c.categories.find((x) => x.id === id) ?? null;
/** a link of a block; a page link to a page that is not published gives null */
function href(c: RenderCtx, h: string): string | null {
  const x = h.trim();
  if (!x) return null;
  if (x.startsWith("page:")) {
    const s = x.slice(5);
    return c.pages.has(s) ? pageUrl(c, s) : null;
  }
  if (x === "events:") return eventsUrl(c);
  if (x.startsWith("news:")) {
    const cat = x.slice(5);
    if (cat && !c.categories.some((k) => k.slug === cat)) return null;
    return newsUrl(c, c.lang, cat || null);
  }
  return x;
}
const ext = (h: string) => /^https:/.test(h);
const a = (c: RenderCtx, h: string, inner: string, cls = "") => {
  const u = href(c, h);
  if (!u) return cls ? `<span class="${cls}">${inner}</span>` : inner;
  return `<a${cls ? ` class="${cls}"` : ""} href="${esc(u)}"${ext(u) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${inner}</a>`;
};
export const imgSrc = (c: RenderCtx, i: SiteImage) =>
  i.kind === "unsplash" ? i.url : `${c.root ?? `/s/${c.slug}`}/_img/${i.id}`;
/** `first`: the banner's photo, loaded at once (the first thing a visitor sees) */
const img = (c: RenderCtx, i: SiteImage | null, alt: string, cls = "", first = false) =>
  i
    ? `<img${cls ? ` class="${cls}"` : ""} src="${esc(imgSrc(c, i))}" alt="${esc(alt)}" ${first ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`
    : "";
const credit = (c: RenderCtx, i: SiteImage | null) =>
  i?.kind === "unsplash"
    ? `<span class="credit">${c.lang === "en" ? "Photo" : "Ảnh"}: <a href="${esc(i.author.profileUrl)}" target="_blank" rel="noopener noreferrer">${esc(i.author.name)}</a> / <a href="${esc(i.photoUrl)}" target="_blank" rel="noopener noreferrer">Unsplash</a></span>`
    : "";

function inline(c: RenderCtx, xs: Inline[]): string {
  return xs
    .map((x) =>
      x.t === "b"
        ? `<strong>${esc(x.s)}</strong>`
        : x.t === "i"
          ? `<em>${esc(x.s)}</em>`
          : x.t === "a"
            ? a(c, x.href, esc(x.s))
            : esc(x.s).replace(/\n/g, "<br>"),
    )
    .join("");
}
export function markup(c: RenderCtx, t: Txt | null | undefined): string {
  return parseMarkup(inLang(t, c.lang))
    .map((p) =>
      p.t === "p"
        ? `<p>${inline(c, p.inl)}</p>`
        : `<ul>${p.items.map((i) => `<li>${inline(c, i)}</li>`).join("")}</ul>`,
    )
    .join("");
}
const has = (c: RenderCtx, t: Txt | null | undefined) => !!inLang(t, c.lang).trim();

/** WS-8: a Tiptap document as HTML — every node and mark is known, every text escaped, links go
 *  through the site's own link rules (page:, news:, https…), pictures through the site's images */
function rich(c: RenderCtx, d: SiteRich): string {
  const inl = (xs: RichInline[] | undefined) =>
    (xs ?? [])
      .map((x) => {
        if (x.type === "hardBreak") return "<br>";
        let h = esc(x.text);
        const ms = x.marks ?? [];
        if (ms.some((m) => m.type === "underline")) h = `<u>${h}</u>`;
        if (ms.some((m) => m.type === "italic")) h = `<em>${h}</em>`;
        if (ms.some((m) => m.type === "bold")) h = `<strong>${h}</strong>`;
        const link = ms.find((m) => m.type === "link");
        return link && link.type === "link" ? a(c, link.attrs.href, h) : h;
      })
      .join("");
  const blocks = (bs: RichBlock[]): string =>
    bs
      .map((b) => {
        switch (b.type) {
          case "paragraph": {
            const h = inl(b.content);
            return h ? `<p>${h}</p>` : "";
          }
          case "heading": {
            const h = inl(b.content);
            return h ? `<h${b.attrs.level}>${h}</h${b.attrs.level}>` : "";
          }
          case "bulletList":
            return `<ul>${b.content.map((li) => `<li>${blocks(li.content)}</li>`).join("")}</ul>`;
          case "orderedList": {
            const st = b.attrs?.start ?? 1;
            return `<ol${st !== 1 ? ` start="${Math.trunc(st)}"` : ""}>${b.content.map((li) => `<li>${blocks(li.content)}</li>`).join("")}</ol>`;
          }
          case "blockquote":
            return `<blockquote>${blocks(b.content)}</blockquote>`;
          case "image":
            return `<figure>${img(c, b.attrs.image, b.attrs.alt)}${credit(c, b.attrs.image)}</figure>`;
        }
      })
      .join("");
  return blocks(d.content);
}
const h2 = (c: RenderCtx, t: Txt) => (has(c, t) ? `<h2 class="sec-title">${T(c, t)}</h2>` : "");
const btn = (c: RenderCtx, l: SiteLink | null, cls = "btn") =>
  l && has(c, l.label) && href(c, l.href) ? a(c, l.href, T(c, l.label), cls) : "";

function block(c: RenderCtx, b: SiteBlock): string {
  switch (b.kind) {
    case "heading":
      return has(c, b.text)
        ? `<h${b.level} class="h${b.level} ${b.align === "center" ? "center" : ""}">${T(c, b.text)}</h${b.level}>`
        : "";
    case "text": {
      const r = richIn(b, c.lang);
      if (r)
        return `<div class="prose ${b.align === "center" ? "center" : ""}">${rich(c, r)}</div>`;
      return has(c, b.text)
        ? `<div class="prose ${b.align === "center" ? "center" : ""}">${markup(c, b.text)}</div>`
        : "";
    }
    case "callout":
      return has(c, b.title) || has(c, b.text)
        ? `<aside class="callout ${b.tone}">${has(c, b.title) ? `<strong>${T(c, b.title)}</strong>` : ""}${markup(c, b.text)}</aside>`
        : "";
    case "divider":
      return `<hr>`;
    case "image":
      return b.image
        ? `<figure class="${b.wide ? "wide" : ""}">${img(c, b.image, inLang(b.alt, c.lang) || inLang(b.caption, c.lang))}${has(c, b.caption) || b.image.kind === "unsplash" ? `<figcaption>${T(c, b.caption)} ${credit(c, b.image)}</figcaption>` : ""}</figure>`
        : "";
    case "video": {
      const id = youtubeIdOf(b.url);
      // WS-11: a slider — thumbnails (YouTube's picture), the player comes on a click
      if (b.layout === "slider") {
        const vs = [{ url: b.url, caption: b.caption }, ...(b.more ?? [])]
          .map((v) => ({ id: youtubeIdOf(v.url), caption: v.caption }))
          .filter((v): v is { id: string; caption: Txt } => !!v.id);
        if (!vs.length) return "";
        const en = c.lang === "en";
        const items = vs
          .map(
            (v) =>
              `<figure class="vs-i"><a class="vs-play" href="https://www.youtube.com/watch?v=${v.id}" data-yt="${v.id}" target="_blank" rel="noopener noreferrer" aria-label="${en ? "Play" : "Phát video"}: ${T(c, v.caption) || "YouTube"}"><img src="https://i.ytimg.com/vi/${v.id}/hqdefault.jpg" alt="" loading="lazy" decoding="async"><span class="vs-btn"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 4.5v15l13-7.5z"/></svg></span></a>${has(c, v.caption) ? `<figcaption>${T(c, v.caption)}</figcaption>` : ""}</figure>`,
          )
          .join("");
        const ctl =
          vs.length > 1
            ? `<div class="vs-ctl"><button type="button" class="car-nav vs-prev" aria-label="${en ? "Previous" : "Trước"}">‹</button><button type="button" class="car-nav vs-next" aria-label="${en ? "Next" : "Tiếp"}">›</button></div>`
            : "";
        return `<div class="vs${vs.length <= 3 ? " few" : ""}" data-vs><div class="vs-track">${items}</div>${ctl}</div>`;
      }
      return id
        ? `<figure class="video"><div class="ratio"><iframe src="https://www.youtube-nocookie.com/embed/${id}" title="${T(c, b.caption) || "YouTube"}" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>${has(c, b.caption) ? `<figcaption>${T(c, b.caption)}</figcaption>` : ""}</figure>`
        : "";
    }
    case "hero": {
      const btns = `<div class="btns">${b.buttons.map((l, i) => btn(c, l, i ? "btn ghost" : "btn")).join("")}</div>`;
      // WS-10: more slides (with a title or a photo) turn the banner into a carousel
      const more = (b.slides ?? []).filter((x) => has(c, x.title) || x.image);
      if (!more.length)
        return `<header class="hero ${b.image ? "has-img" : ""} ${b.align}">${b.image ? img(c, b.image, "", "hero-img", true) : ""}<div class="hero-in"><h1>${T(c, b.title)}</h1>${has(c, b.subtitle) ? `<p class="lead">${T(c, b.subtitle)}</p>` : ""}${btns}</div>${credit(c, b.image)}</header>`;
      const all: SiteHeroSlide[] = [b, ...more];
      const n = all.length;
      const en = c.lang === "en";
      const slides = all
        .map((x, i) => {
          const h = i ? `<p class="h1">${T(c, x.title)}</p>` : `<h1>${T(c, x.title)}</h1>`;
          return `<div class="hero slide ${x.image ? "has-img" : ""} ${b.align}"${i ? " hidden" : ""} role="group" aria-roledescription="slide" aria-label="${i + 1} / ${n}">${x.image ? img(c, x.image, "", "hero-img", i === 0) : ""}<div class="hero-in wrap">${h}${has(c, x.subtitle) ? `<p class="lead">${T(c, x.subtitle)}</p>` : ""}${btns}</div>${credit(c, x.image)}</div>`;
        })
        .join("");
      const dots = all
        .map(
          (_x, i) =>
            `<button type="button" class="car-dot" aria-label="${en ? "Slide" : "Ảnh"} ${i + 1}"${i ? "" : ' aria-current="true"'}></button>`,
        )
        .join("");
      return `<header class="carousel" data-carousel aria-roledescription="carousel" aria-label="${en ? "Highlights" : "Nổi bật"}">${slides}<div class="car-ctl"><button type="button" class="car-nav car-prev" aria-label="${en ? "Previous" : "Trước"}">‹</button>${dots}<button type="button" class="car-nav car-next" aria-label="${en ? "Next" : "Tiếp"}">›</button></div></header>`;
    }
    case "image_text":
      return has(c, b.title) || has(c, b.text)
        ? `<div class="${b.image ? `split ${b.side}` : "split-solo"}">${b.image ? `<div class="split-img">${img(c, b.image, inLang(b.title, c.lang))}${credit(c, b.image)}</div>` : ""}<div class="split-txt">${has(c, b.title) ? `<h2>${T(c, b.title)}</h2>` : ""}<div class="prose">${markup(c, b.text)}</div>${btn(c, b.button)}</div></div>`
        : "";
    case "columns": {
      const xs = b.items.filter((x) => has(c, x.title) || has(c, x.text));
      return xs.length
        ? `${h2(c, b.title)}<div class="grid g${Math.min(4, xs.length)}">${xs.map((x) => `<div class="col">${has(c, x.title) ? `<h3>${T(c, x.title)}</h3>` : ""}<div class="prose">${markup(c, x.text)}</div></div>`).join("")}</div>`
        : "";
    }
    case "cards": {
      const xs = b.items.filter((x) => has(c, x.title) || x.image);
      return xs.length
        ? `${h2(c, b.title)}<div class="grid g3">${xs
            .map((x) => {
              const inner = `${x.image ? `<div class="card-img">${img(c, x.image, inLang(x.title, c.lang))}</div>` : ""}<div class="card-body">${has(c, x.title) ? `<h3>${T(c, x.title)}</h3>` : ""}${has(c, x.text) ? `<p>${T(c, x.text)}</p>` : ""}</div>`;
              return href(c, x.href)
                ? a(c, x.href, inner, "card")
                : `<div class="card">${inner}</div>`;
            })
            .join("")}</div>`
        : "";
    }
    case "stats": {
      const xs = b.items.filter((x) => x.value.trim());
      return xs.length
        ? `${h2(c, b.title)}<div class="stats">${xs.map((x) => `<div class="stat">${x.icon && STAT_ICONS[x.icon] ? `<i>${statSvg(x.icon)}</i>` : ""}<b>${esc(x.value)}</b><span>${T(c, x.label)}</span></div>`).join("")}</div>`
        : "";
    }
    case "gallery": {
      const xs = b.items.filter((x) => x.image);
      // WS-11: coverflow from 3 photos — one in the middle, the next ones set back on both
      // sides; without script the photos scroll sideways
      if (b.layout === "coverflow" && xs.length >= 3) {
        const en = c.lang === "en";
        const dots = xs
          .map(
            (_x, i) =>
              `<button type="button" class="car-dot" aria-label="${en ? "Photo" : "Ảnh"} ${i + 1}"${i ? "" : ' aria-current="true"'}></button>`,
          )
          .join("");
        return `${h2(c, b.title)}<div class="cf" data-cf role="group" aria-roledescription="carousel" aria-label="${T(c, b.title) || (en ? "Photos" : "Ảnh")}"><div class="cf-track">${xs.map((x) => `<figure class="cf-i">${img(c, x.image, inLang(x.caption, c.lang))}${has(c, x.caption) ? `<figcaption>${T(c, x.caption)}</figcaption>` : ""}</figure>`).join("")}</div><div class="cf-ctl"><button type="button" class="car-nav car-prev" aria-label="${en ? "Previous" : "Trước"}">‹</button>${dots}<button type="button" class="car-nav car-next" aria-label="${en ? "Next" : "Tiếp"}">›</button></div></div>`;
      }
      return xs.length
        ? `${h2(c, b.title)}<div class="gallery">${xs.map((x) => `<figure>${img(c, x.image, inLang(x.caption, c.lang))}${has(c, x.caption) ? `<figcaption>${T(c, x.caption)}</figcaption>` : ""}</figure>`).join("")}</div>`
        : "";
    }
    case "testimonial": {
      const xs = b.items.filter((x) => has(c, x.quote));
      return xs.length
        ? `${h2(c, b.title)}<div class="grid g${Math.min(3, xs.length)}">${xs.map((x) => `<blockquote class="quote"><p>${T(c, x.quote)}</p><footer><b>${esc(x.name)}</b>${has(c, x.role) ? ` · ${T(c, x.role)}` : ""}</footer></blockquote>`).join("")}</div>`
        : "";
    }
    case "logos": {
      const xs = b.items.filter((x) => x.image);
      const one = (x: (typeof xs)[number], dup: boolean) => {
        const im = img(c, x.image, dup ? "" : x.name);
        return x.href && href(c, x.href)
          ? dup
            ? `<a href="${esc(href(c, x.href)!)}" tabindex="-1"${ext(href(c, x.href)!) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${im}</a>`
            : a(c, x.href, im)
          : im;
      };
      if (!xs.length) return "";
      // WS-10: a running band (from 4 logos; the second copy is hidden from screen readers)
      if (b.scroll && xs.length >= 4)
        return `${h2(c, b.title)}<div class="logos run"><div class="run-in"><div class="run-half">${xs.map((x) => one(x, false)).join("")}</div><div class="run-half dup" aria-hidden="true">${xs.map((x) => one(x, true)).join("")}</div></div></div>`;
      return `${h2(c, b.title)}<div class="logos">${xs.map((x) => one(x, false)).join("")}</div>`;
    }
    case "faq": {
      const xs = b.items.filter((x) => has(c, x.q) && has(c, x.a));
      return xs.length
        ? `${h2(c, b.title)}<div class="faq">${xs.map((x) => `<details><summary>${T(c, x.q)}</summary><div class="prose">${markup(c, x.a)}</div></details>`).join("")}</div>`
        : "";
    }
    case "cta_band":
      return `<div class="cta"><div><h2>${T(c, b.title)}</h2>${has(c, b.text) ? `<p>${T(c, b.text)}</p>` : ""}</div>${btn(c, b.button, "btn light")}</div>`;
    case "button":
      return `<div class="${b.align === "center" ? "center" : ""}">${btn(c, b.button, b.style === "primary" ? "btn" : "btn ghost")}</div>`;
    case "contact": {
      const rows = [
        has(c, b.address) ? `<li><span>📍</span>${T(c, b.address)}</li>` : "",
        b.phone
          ? `<li><span>☎</span><a href="tel:${esc(b.phone.replace(/[^0-9+]/g, ""))}">${esc(b.phone)}</a></li>`
          : "",
        b.email
          ? `<li><span>✉</span><a href="mailto:${esc(b.email)}">${esc(b.email)}</a></li>`
          : "",
        b.zalo
          ? `<li><span>💬</span>Zalo: ${/^\+?[0-9 ]{6,}$/.test(b.zalo) ? `<a href="https://zalo.me/${esc(b.zalo.replace(/[^0-9]/g, ""))}" target="_blank" rel="noopener noreferrer">${esc(b.zalo)}</a>` : esc(b.zalo)}</li>`
          : "",
        has(c, b.hours) ? `<li><span>🕘</span>${T(c, b.hours)}</li>` : "",
      ].join("");
      return rows ? `${h2(c, b.title)}<ul class="contact">${rows}</ul>` : "";
    }
    case "map":
      return `${h2(c, b.title)}<div class="map">${has(c, b.address) ? `<p>📍 ${T(c, b.address)}</p>` : ""}<a class="btn ghost" href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">${c.lang === "en" ? "Open in Google Maps" : "Xem trên Google Maps"}</a></div>`;
    case "form":
      return formBlock(c, b);
    case "events": {
      const xs = c.events.filter((x) => Date.parse(x.event.endsAt) > c.now).slice(0, b.max);
      return xs.length
        ? `${h2(c, b.title)}${eventCards(c, xs)}<p class="more"><a href="${esc(eventsUrl(c))}">${c.lang === "en" ? "All events" : "Tất cả sự kiện"} →</a></p>`
        : "";
    }
    case "news": {
      const xs = c.posts.filter((x) => !b.category || x.categoryId === b.category).slice(0, b.max);
      if (!xs.length) return "";
      const cat = b.category ? catOf(c, b.category) : null;
      const more = b.more
        ? `<p class="more"><a href="${esc(newsUrl(c, c.lang, cat?.slug))}">${c.lang === "en" ? "All news" : "Xem tất cả tin"} →</a></p>`
        : "";
      return `${h2(c, b.title)}${b.style === "list" ? postList(c, xs) : postCards(c, xs)}${more}`;
    }
    case "courses": {
      const xs = c.courses.slice(0, b.max);
      return xs.length
        ? `${h2(c, b.title)}<div class="grid g3">${xs
            .map((x) => {
              const cover = x.cover
                ? x.cover.kind === "unsplash"
                  ? `<img src="${esc(x.cover.url)}" alt="" loading="lazy">`
                  : `<img src="/v1/public/showcase/${esc(c.slug)}/courses/${esc(x.ref)}/cover" alt="" loading="lazy">`
                : "";
              return `<a class="card" href="/showcase/${esc(c.slug)}/${esc(x.ref)}">${cover ? `<div class="card-img">${cover}</div>` : ""}<div class="card-body"><small>${esc(x.level)}</small><h3>${esc(x.title)}</h3><p>${esc(x.summary)}</p></div></a>`;
            })
            .join("")}</div>`
        : "";
    }
  }
}

// ── WS-3: forms and events ──────────────────────────────────────────────────────────────────
const VN = "Asia/Ho_Chi_Minh";
function when(c: RenderCtx, e: SiteEventFields): string {
  const loc = c.lang === "en" ? "en-GB" : "vi-VN";
  const s = new Date(e.startsAt);
  const t = new Date(e.endsAt);
  const day = (d: Date) =>
    d.toLocaleDateString(loc, {
      weekday: "long",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: VN,
    });
  const hm = (d: Date) =>
    d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: VN });
  return day(s) === day(t)
    ? `${day(s)} · ${hm(s)}–${hm(t)}`
    : `${day(s)} ${hm(s)} – ${day(t)} ${hm(t)}`;
}
function eventCards(c: RenderCtx, xs: EventCard[]): string {
  return `<div class="grid g3">${xs
    .map(
      (x) =>
        `<a class="card" href="${esc(pageUrl(c, x.slug))}">${x.cover ? `<div class="card-img">${img(c, x.cover, inLang(x.title, c.lang))}</div>` : ""}<div class="card-body"><small>${esc(when(c, x.event))}</small><h3>${T(c, x.title)}</h3>${has(c, x.excerpt) ? `<p>${T(c, x.excerpt)}</p>` : ""}${has(c, x.event.venue) ? `<p>📍 ${T(c, x.event.venue)}</p>` : ""}</div></a>`,
    )
    .join("")}</div>`;
}
const L = (c: RenderCtx, vi: string, en: string) => (c.lang === "en" ? en : vi);
const field = (label: string, input: string) =>
  `<label class="f"><span>${label}</span>${input}</label>`;
function consent(c: RenderCtx, kind: "enquiry" | "event"): string {
  const school = esc(inLang(c.settings.name, c.lang) || c.brand.name);
  const text =
    kind === "enquiry"
      ? L(
          c,
          `Tôi đồng ý để ${school} lưu tên và số điện thoại này để liên hệ tư vấn. Chỉ bộ phận tuyển sinh xem; thông tin được xoá sau 12 tháng nếu học sinh không nhập học.`,
          `I agree that ${school} keeps this name and phone number to contact me. Only its admissions staff see them; they are deleted after 12 months unless the learner enrols.`,
        )
      : L(
          c,
          `Tôi đồng ý để ${school} lưu thông tin đăng ký này để tổ chức sự kiện và liên hệ tư vấn. Thông tin được xoá 12 tháng sau sự kiện.`,
          `I agree that ${school} keeps this registration to run the event and contact me. It is deleted 12 months after the event.`,
        );
  return `<label class="consent"><input type="checkbox" name="consent" required> <span>${text}</span></label>`;
}
const centerField = (c: RenderCtx) =>
  c.centers.length > 1
    ? field(
        L(c, "Cơ sở", "Campus"),
        `<select name="center" required><option value="">${L(c, "— chọn —", "— choose —")}</option>${c.centers.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}</select>`,
      )
    : "";
const trap = `<div class="trap" aria-hidden="true"><input name="website" tabindex="-1" autocomplete="off"></div>`;
function formBlock(c: RenderCtx, b: Extract<SiteBlock, { kind: "form" }>): string {
  const xs = b.interests.filter((x) => has(c, x.label) && x.course);
  if (!xs.length) return "";
  const interest =
    xs.length > 1
      ? field(
          L(c, "Quan tâm", "Interested in"),
          `<select name="interest" required>${xs.map((x, i) => `<option value="${i}">${T(c, x.label)}</option>`).join("")}</select>`,
        )
      : `<input type="hidden" name="interest" value="0">`;
  return `${h2(c, b.title)}${has(c, b.text) ? `<div class="prose">${markup(c, b.text)}</div>` : ""}<form class="ogc-form" data-url="/v1/public/site/${esc(c.slug)}/forms" data-thanks="${T(c, b.thanks)}"><input type="hidden" name="block" value="${esc(b.id)}"><div class="fgrid">${field(L(c, "Họ tên học sinh", "Student's name"), `<input name="learnerName" required minlength="2" maxlength="60" autocomplete="off">`)}${b.askGrade ? field(L(c, "Lớp / trình độ", "Grade / level"), `<input name="grade" maxlength="40">`) : ""}${interest}${centerField(c)}${field(L(c, "Họ tên phụ huynh", "Parent's name"), `<input name="contactName" maxlength="60" autocomplete="name">`)}${field(L(c, "Số điện thoại / Zalo", "Phone / Zalo"), `<input name="contactPhone" required inputmode="tel" autocomplete="tel" maxlength="20">`)}</div>${field(L(c, "Lời nhắn", "Message"), `<textarea name="note" rows="3" maxlength="240"></textarea>`)}${trap}${consent(c, "enquiry")}<button class="btn" type="submit">${T(c, b.button) || L(c, "Gửi", "Send")}</button><p class="fmsg" role="status"></p></form>`;
}
function registerForm(c: RenderCtx, slug: string, e: SiteEventFields, taken: number): string {
  const closes = Date.parse(e.closesAt ?? e.startsAt);
  if (!e.open || c.now >= closes)
    return `<div class="callout warning"><strong>${L(c, "Đã đóng đăng ký", "Registration is closed")}</strong></div>`;
  const full = e.capacity !== null && taken >= e.capacity;
  return `${full ? `<div class="callout warning">${L(c, "Đã đủ chỗ: đăng ký bây giờ sẽ vào danh sách chờ, nhà trường báo khi có chỗ.", "Fully booked: registering now puts you on the waiting list; the school tells you when a place frees up.")}</div>` : ""}<form class="ogc-form" data-url="/v1/public/site/${esc(c.slug)}/events/${esc(slug)}/register" data-thanks="${L(c, full ? "Đã ghi vào danh sách chờ. Cảm ơn anh/chị!" : "Đăng ký thành công. Hẹn gặp anh/chị tại sự kiện!", full ? "You are on the waiting list. Thank you!" : "You are registered. See you at the event!")}"><div class="fgrid">${field(L(c, "Họ tên phụ huynh", "Parent's name"), `<input name="parentName" required minlength="2" maxlength="60" autocomplete="name">`)}${field(L(c, "Số điện thoại / Zalo", "Phone / Zalo"), `<input name="contactPhone" required inputmode="tel" autocomplete="tel" maxlength="20">`)}${field(L(c, "E-mail (không bắt buộc)", "E-mail (optional)"), `<input name="email" type="email" maxlength="120" autocomplete="email">`)}${field(L(c, "Họ tên học sinh", "Student's name"), `<input name="learnerName" required minlength="2" maxlength="60" autocomplete="off">`)}${e.askGrade ? field(L(c, "Lớp / trình độ", "Grade / level"), `<input name="grade" maxlength="40">`) : ""}${field(L(c, "Số người đi cùng", "People coming with you"), `<select name="guests">${[0, 1, 2, 3, 4, 5].map((n) => `<option value="${n}">${n}</option>`).join("")}</select>`)}${e.leadCourse ? centerField(c) : ""}</div>${field(L(c, "Ghi chú", "Note"), `<textarea name="note" rows="2" maxlength="240"></textarea>`)}${trap}${consent(c, "event")}<button class="btn" type="submit">${L(c, "Đăng ký", "Register")}</button><p class="fmsg" role="status"></p></form>`;
}

function postMeta(c: RenderCtx, x: { categoryId: string | null; date: string | null }): string {
  const cat = catOf(c, x.categoryId);
  return [
    x.date ? `<time datetime="${esc(x.date)}">${esc(dateText(c, x.date))}</time>` : "",
    cat ? esc(inLang(cat.name, c.lang)) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
function postCards(c: RenderCtx, xs: PostCard[]): string {
  return `<div class="grid g3">${xs
    .map(
      (x) =>
        `<a class="card" href="${esc(pageUrl(c, x.slug))}">${x.cover ? `<div class="card-img">${img(c, x.cover, inLang(x.title, c.lang))}</div>` : ""}<div class="card-body"><small>${postMeta(c, x)}</small><h3>${T(c, x.title)}</h3>${has(c, x.excerpt) ? `<p>${T(c, x.excerpt)}</p>` : ""}</div></a>`,
    )
    .join("")}</div>`;
}
function postList(c: RenderCtx, xs: PostCard[]): string {
  return `<ul class="posts">${xs.map((x) => `<li><a href="${esc(pageUrl(c, x.slug))}">${T(c, x.title)}</a><small>${postMeta(c, x)}</small></li>`).join("")}</ul>`;
}

/** WS-7: the corners of buttons, cards and images */
const RADII: Record<SiteRadius, string> = {
  square: "--rb:4px;--rc:6px;--ri:4px",
  soft: "--rb:999px;--rc:16px;--ri:14px",
  round: "--rb:999px;--rc:24px;--ri:20px",
};
const CSS = `
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#1d2433;background:#fff}
img{max-width:100%;height:auto;display:block}a{color:var(--p)}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
.top{position:sticky;top:0;z-index:20;background:#fff;border-bottom:1px solid #e8ebf2}
.top .wrap{display:flex;align-items:center;gap:16px;min-height:64px}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;color:var(--d);text-decoration:none;margin-right:auto}
.logo img{height:40px;width:auto}
nav.menu ul{list-style:none;margin:0;padding:0;display:flex;gap:4px}
nav.menu li{position:relative}
nav.menu a,nav.menu span{display:block;padding:8px 12px;border-radius:8px;color:#1d2433;text-decoration:none;font-weight:500;font-size:15px}
nav.menu a:hover{background:#f1f4fa}
nav.menu ul.sub{display:none;position:absolute;top:100%;left:0;min-width:220px;background:#fff;border:1px solid #e8ebf2;border-radius:12px;padding:6px;box-shadow:0 12px 30px rgba(20,30,60,.12);flex-direction:column}
nav.menu li.has-sub>a:after,nav.menu li.has-sub>span:after{content:"";display:inline-block;width:6px;height:6px;margin-left:7px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-3px) rotate(45deg);opacity:.6}
.sub-t{display:none}
nav.menu li.mega{position:static}
.mega-p{display:none;position:absolute;left:0;right:0;top:100%;background:#fff;border-top:1px solid #e8ebf2;border-bottom:1px solid #e8ebf2;box-shadow:0 18px 40px rgba(20,30,60,.12);padding:28px 0 30px}
.top .mega-in{display:flex;gap:36px;align-items:flex-start;min-height:0}nav.menu .mfeat span.go{display:inline;padding:0}
.mega-cols{flex:1;display:grid;gap:28px}.mega-cols.c2{grid-template-columns:repeat(2,1fr)}.mega-cols.c3{grid-template-columns:repeat(3,1fr)}.mega-cols.c4{grid-template-columns:repeat(4,1fr)}
nav.menu .mega-cols ul{display:flex;flex-direction:column;gap:2px}
.mh{margin:0 0 8px 10px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#6b7385}
nav.menu .mcol a{padding:6px 10px;font-size:15px}
nav.menu a.mfeat,.mfeat{flex:none;width:300px;display:block;padding:0;border-radius:var(--rc);overflow:hidden;background:#f5f7fb;color:#1d2433;text-decoration:none}
nav.menu a.mfeat:hover{background:#eef2f9}.mfeat img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:0}.mf-b{padding:14px 16px 16px}.mfeat small{color:var(--p);font-weight:600;font-size:12px}.mfeat h4{margin:2px 0 4px;font-size:17px;line-height:1.3}.mfeat p{margin:0 0 10px;font-size:14px;color:#5b6478;font-weight:400}.mfeat .go{font-weight:600;color:var(--p);font-size:14px}
@media(min-width:861px){nav.menu{align-self:stretch;display:flex}nav.menu>ul{align-items:stretch}nav.menu>ul>li{display:flex;align-items:center}nav.menu li:hover>ul.sub,nav.menu li:focus-within>ul.sub{display:flex}nav.menu li.mega:hover>.mega-p,nav.menu li.mega:focus-within>.mega-p{display:block}}
.ctabar{position:fixed;right:16px;top:50%;transform:translateY(-50%);z-index:30;display:flex;flex-direction:column;gap:8px}
.ctabar a{display:flex;flex-direction:column;align-items:center;gap:4px;width:84px;padding:10px 6px;border-radius:var(--rc);background:var(--p);color:#fff;text-decoration:none;font-size:12px;font-weight:600;line-height:1.25;text-align:center;box-shadow:0 10px 24px rgba(20,30,60,.20)}
.ctabar a:nth-child(2){background:var(--d)}.ctabar a:hover{filter:brightness(1.08)}.ctabar svg{width:22px;height:22px;flex:none}
.lang{font-size:13px;display:flex;gap:2px}.lang a,.lang b{padding:4px 8px;border-radius:6px;text-decoration:none}.lang b{background:var(--p);color:#fff}
.burger{display:none;background:none;border:1px solid #d9deea;border-radius:8px;padding:6px 10px;font-size:18px}
.btn{display:inline-block;background:var(--p);color:#fff;padding:11px 22px;border-radius:var(--rb);text-decoration:none;font-weight:600;border:2px solid var(--p)}
.btn.ghost{background:transparent;color:var(--p)}.btn.light{background:#fff;color:var(--d);border-color:#fff}
section{padding:44px 0}section.bg-light{background:#f5f7fb}section.bg-dark{background:var(--d);color:#fff}section.bg-brand{background:var(--p);color:#fff}
section.bg-dark a,section.bg-brand a{color:#fff}section.bg-dark .btn,section.bg-brand .btn{background:#fff;color:var(--d);border-color:#fff}
section.bg-white+section.bg-white{padding-top:0}
h1,h2,h3{line-height:1.25;color:inherit}.h2,.sec-title{font-size:30px;margin:0 0 18px}.h3{font-size:22px;margin:0 0 12px}
.center{text-align:center}.prose p{margin:0 0 12px}.prose ul{margin:0 0 12px;padding-left:22px}
.prose{max-width:760px}.prose.center{margin:0 auto}
.prose h2{font-size:26px;margin:26px 0 10px}.prose h3{font-size:20px;margin:20px 0 8px}.prose>:first-child{margin-top:0}
.prose ol{margin:0 0 12px;padding-left:24px}.prose li>p{margin:0 0 4px}.prose li>ul,.prose li>ol{margin:4px 0}
.prose blockquote{margin:16px 0;padding:6px 0 6px 18px;border-left:4px solid var(--p);color:#3b4458;font-size:18px}.prose blockquote p:last-child{margin:0}
.prose figure{margin:18px 0}.prose figure img{width:100%}
.callout{border-left:4px solid var(--p);background:#f2f6ff;padding:14px 18px;border-radius:10px;color:#1d2433}.callout.tip{border-color:#2fb344;background:#effaf1}.callout.warning{border-color:#f2a600;background:#fff8e6}
hr{border:0;border-top:1px solid #e3e7ef;margin:8px 0}
figure{margin:0}figure img{border-radius:var(--ri)}figure.wide img{width:100%}figcaption{font-size:14px;color:#6b7385;margin-top:6px}
.credit{font-size:12px;color:#8a92a3}.credit a{color:inherit}
.video .ratio{position:relative;padding-top:56.25%}.video iframe{position:absolute;inset:0;width:100%;height:100%;border:0;border-radius:var(--ri)}
.hero{position:relative;padding:72px 0;background:linear-gradient(135deg,var(--d),var(--p));color:#fff;overflow:hidden;border-radius:0}
.hero.has-img{padding:110px 0}.hero-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.45;border-radius:0}
.hero-in{position:relative;max-width:820px}.hero.center .hero-in{margin:0 auto;text-align:center}
.hero h1{font-size:44px;margin:0 0 14px}.hero .lead{font-size:20px;opacity:.95;margin:0 0 24px}
.hero .btns{display:flex;gap:12px;flex-wrap:wrap}.hero.center .btns{justify-content:center}
.hero .btn{background:#fff;color:var(--d);border-color:#fff}.hero .btn.ghost{background:transparent;color:#fff}
.hero .credit{position:absolute;right:12px;bottom:8px;color:#fff;opacity:.8}
.split-solo{max-width:760px}.split-solo h2{font-size:28px;margin:0 0 12px}.split-solo .btn{margin-top:8px}.split{display:grid;grid-template-columns:1fr 1fr;gap:36px;align-items:center}.split.right .split-img{order:2}.split h2{font-size:28px;margin:0 0 12px}.split img{border-radius:var(--ri)}.split .btn{margin-top:8px}
.grid{display:grid;gap:22px}.g2{grid-template-columns:repeat(2,1fr)}.g3{grid-template-columns:repeat(3,1fr)}.g4{grid-template-columns:repeat(4,1fr)}
.col h3{margin:0 0 8px;font-size:20px}
.card{display:block;background:#fff;border:1px solid #e8ebf2;border-radius:var(--rc);overflow:hidden;color:#1d2433;text-decoration:none;transition:transform .15s,box-shadow .15s}
a.card:hover{transform:translateY(-3px);box-shadow:0 14px 30px rgba(20,30,60,.10)}
.card-img img{width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:0}.card-body{padding:16px 18px}.card-body h3{margin:0 0 6px;font-size:19px}.card-body p{margin:0;color:#5b6478;font-size:15px}.card-body small{color:var(--p);font-weight:600}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:18px;text-align:center}.stat b{display:block;font-size:40px;line-height:1.1;color:var(--p)}section.bg-dark .stat b,section.bg-brand .stat b{color:#fff}.stat span{font-size:15px;opacity:.85}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}.gallery img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:var(--ri)}
.quote{margin:0;background:#fff;border:1px solid #e8ebf2;border-radius:var(--rc);padding:22px;color:#1d2433}.quote p{margin:0 0 12px;font-size:17px}.quote p:before{content:"“";color:var(--p);font-size:34px;line-height:0;vertical-align:-12px;margin-right:4px}.quote footer{font-size:14px;color:#5b6478}
.logos{display:flex;flex-wrap:wrap;gap:28px;align-items:center;justify-content:center}.logos img{height:56px;width:auto;object-fit:contain;filter:grayscale(.2)}
.faq details{border:1px solid #e3e7ef;border-radius:var(--ri);padding:12px 16px;margin-bottom:10px;background:#fff;color:#1d2433}.faq summary{font-weight:600;cursor:pointer}.faq .prose{margin-top:8px}
.cta{display:flex;gap:24px;align-items:center;justify-content:space-between;background:linear-gradient(135deg,var(--p),var(--d));color:#fff;border-radius:var(--rc);padding:30px 34px}.cta h2{margin:0 0 6px;font-size:26px}.cta p{margin:0;opacity:.9}
.contact{list-style:none;padding:0;margin:0;display:grid;gap:10px}.contact li{display:flex;gap:10px}.contact span{width:22px}
footer.site{background:var(--d);color:#dfe5f2;padding:40px 0 24px;font-size:15px}footer.site a{color:#fff}footer.site .cols{display:grid;grid-template-columns:2fr 1fr 1fr;gap:28px}footer.site h4{color:#fff;margin:0 0 10px}
footer.site ul{list-style:none;margin:0;padding:0}footer.site .soc{display:flex;gap:12px;flex-wrap:wrap}footer.site small{display:block;margin-top:24px;opacity:.7}
.more{margin:18px 0 0}.more a{font-weight:600;text-decoration:none}
.posts{list-style:none;margin:0;padding:0}.posts li{display:flex;flex-direction:column;padding:12px 0;border-bottom:1px solid #e8ebf2}.posts a{font-weight:600;font-size:18px;text-decoration:none;color:inherit}.posts small{color:#6b7385}
.article{max-width:820px;margin:0 auto}.article h1{font-size:38px;margin:6px 0 10px}.crumb{font-size:14px;color:#6b7385}.crumb a{text-decoration:none}.article .cover{margin:18px 0 0}.article .cover img{width:100%;border-radius:var(--ri)}
.ogc-form{max-width:760px;margin-top:12px}.fgrid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.f{display:flex;flex-direction:column;gap:4px;font-size:14px;margin-bottom:12px}.f span{font-weight:600}
.f input,.f select,.f textarea{font:inherit;padding:10px 12px;border:1px solid #cfd6e4;border-radius:10px;background:#fff;color:#1d2433}
.consent{display:flex;gap:8px;align-items:flex-start;font-size:13px;background:#f5f7fb;padding:10px 12px;border-radius:10px;margin:4px 0 14px;color:#1d2433}.trap{position:absolute;left:-9999px;height:0;overflow:hidden}
.fmsg{margin:10px 0 0;font-weight:600}.fmsg.err{color:#c62828}.fmsg.ok{color:#2e7d32}
.ev-meta{display:flex;flex-direction:column;gap:6px;font-size:17px;margin:10px 0 16px}
@media(max-width:860px){.fgrid{grid-template-columns:1fr}}
.article-body .wrap{max-width:860px}.article-body section:first-child{padding-top:4px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 22px}.chips a,.chips b{padding:6px 14px;border-radius:var(--rb);border:1px solid #d9deea;text-decoration:none;font-size:14px;color:#1d2433}.chips b{background:var(--p);border-color:var(--p);color:#fff}
.pager{display:flex;gap:10px;justify-content:center;margin-top:28px}
.preview{background:#f2a600;color:#1d2433;text-align:center;font-size:14px;padding:6px}
@media(max-width:860px){.burger{display:block}nav.menu{display:none;position:absolute;top:64px;left:0;right:0;background:#fff;border-bottom:1px solid #e8ebf2;padding:8px 12px;max-height:calc(100vh - 64px);overflow:auto}nav.menu.open{display:block}nav.menu ul{flex-direction:column}
nav.menu li.has-sub{position:relative}nav.menu li.has-sub>a:after,nav.menu li.has-sub>span:after{display:none}
.sub-t{display:block;position:absolute;right:0;top:2px;width:44px;height:38px;background:none;border:0;border-radius:8px;cursor:pointer}.sub-t:after{content:"";display:inline-block;width:8px;height:8px;border:solid #1d2433;border-width:0 2px 2px 0;transform:rotate(45deg);transition:transform .15s}li.open>.sub-t:after{transform:rotate(-135deg)}
nav.menu ul.sub,.mega-p{display:none;position:static;box-shadow:none;border:0;padding:0 0 6px 12px;min-width:0}nav.menu li.open>ul.sub{display:flex}nav.menu li.open>.mega-p{display:block}
.mega-p .wrap{padding:0}.top .mega-in{flex-direction:column;gap:12px;align-items:stretch}.mega-cols,.mega-cols.c2,.mega-cols.c3,.mega-cols.c4{grid-template-columns:1fr;gap:10px}.mh{margin:6px 0 2px 12px}nav.menu a.mfeat,.mfeat{width:auto;display:flex;align-items:center}.mfeat img{width:96px;aspect-ratio:1}.mfeat p{display:none}
.ctabar{top:auto;bottom:0;left:0;right:0;transform:none;flex-direction:row;gap:6px;background:#fff;border-top:1px solid #e8ebf2;padding:6px 8px calc(6px + env(safe-area-inset-bottom))}.ctabar a{flex:1;width:auto;flex-direction:row;justify-content:center;gap:6px;padding:10px 4px;border-radius:12px;box-shadow:none;font-size:13px}.ctabar svg{width:18px;height:18px}body.has-cta{padding-bottom:70px}
.split,.g2,.g3,.g4,footer.site .cols{grid-template-columns:1fr}.split.right .split-img{order:0}.hero h1{font-size:32px}.hero{padding:56px 0}.hero.has-img{padding:80px 0}.cta{flex-direction:column;align-items:flex-start}.h2,.sec-title{font-size:25px}section{padding:32px 0}.m-hide{display:none}}
@media(min-width:861px){.d-hide{display:none}}

.f-serif h1,.f-serif .h1,.f-serif h2,.f-serif h3,.f-serif .h2,.f-serif .logo span{font-family:"Noto Serif",Cambria,"Times New Roman",serif;letter-spacing:-.01em}
.f-rounded h1,.f-rounded .h1,.f-rounded h2,.f-rounded h3,.f-rounded h4,.f-rounded .logo span,.f-rounded .btn{font-family:ui-rounded,"SF Pro Rounded","Nunito","Varela Round",system-ui,sans-serif}
.f-geometric h1,.f-geometric .h1,.f-geometric h2,.f-geometric h3,.f-geometric h4,.f-geometric .logo span{font-family:"Montserrat","Segoe UI","Avenir Next",system-ui,sans-serif;letter-spacing:-.015em}
.hd-dark .top{background:var(--d);border-bottom-color:transparent}.hd-brand .top{background:var(--p);border-bottom-color:transparent}
.hd-dark .top .logo,.hd-brand .top .logo,.hd-dark .lang a,.hd-brand .lang a{color:#fff}
.hd-dark .lang b,.hd-brand .lang b{background:#fff;color:var(--d)}
.hd-dark .burger,.hd-brand .burger{color:#fff;border-color:rgba(255,255,255,.5)}
.hd-brand .top .btn,.hd-dark .top .btn{background:#fff;color:var(--d);border-color:#fff}
@media(min-width:861px){.hd-dark nav.menu>ul>li>a,.hd-dark nav.menu>ul>li>span,.hd-brand nav.menu>ul>li>a,.hd-brand nav.menu>ul>li>span{color:#fff}.hd-dark nav.menu>ul>li>a:hover,.hd-brand nav.menu>ul>li>a:hover{background:rgba(255,255,255,.12)}}
.topbar{background:var(--d);color:#fff;font-size:13px;border-bottom:1px solid rgba(255,255,255,.12)}
.topbar .wrap{display:flex;gap:18px;align-items:center;justify-content:flex-end;min-height:36px;flex-wrap:wrap}
.topbar a{color:#fff;text-decoration:none;opacity:.92}
.topbar a:hover{opacity:1;text-decoration:underline}
.topbar .tb-t{margin-right:auto;opacity:.8}
.topbar .tb-ph{display:inline-flex;gap:6px;align-items:center;font-weight:700}
.topbar svg{width:14px;height:14px}
.carousel{position:relative;background:var(--d)}
.carousel>.hero{min-height:440px;display:flex;align-items:center}
.carousel>.hero[hidden]{display:none}
.carousel .hero-in{width:100%}
.hero .h1{font-size:44px;font-weight:700;line-height:1.15;margin:0 0 14px}
.car-ctl{position:absolute;left:0;right:0;bottom:16px;display:flex;justify-content:center;align-items:center;gap:10px;z-index:2}
.car-dot{width:10px;height:10px;border-radius:50%;border:0;padding:0;background:rgba(255,255,255,.45);cursor:pointer}
.car-dot[aria-current=true]{background:#fff;width:26px;border-radius:5px}
.car-nav{width:34px;height:34px;border-radius:50%;border:0;background:rgba(0,0,0,.28);color:#fff;font-size:20px;line-height:1;cursor:pointer}
.car-nav:hover{background:rgba(0,0,0,.45)}
.stat i{display:block;width:44px;height:44px;margin:0 auto 10px;color:var(--p)}
.stat i svg{width:100%;height:100%}
section.bg-brand .stat i,section.bg-dark .stat i{color:#fff;opacity:.9}
.logos.run{display:block;overflow:hidden;-webkit-mask-image:linear-gradient(90deg,transparent,#000 6%,#000 94%,transparent);mask-image:linear-gradient(90deg,transparent,#000 6%,#000 94%,transparent)}
.run-in{display:flex;width:max-content;animation:ogc-run 45s linear infinite}
.run-half{display:flex;gap:48px;padding-right:48px;align-items:center}
.logos.run:hover .run-in,.logos.run:focus-within .run-in{animation-play-state:paused}
@keyframes ogc-run{to{transform:translateX(-50%)}}
@media (prefers-reduced-motion:reduce){.run-in{animation:none;width:auto}.run-half{flex-wrap:wrap;justify-content:center;padding:0}.run-half.dup{display:none}}
@media (max-width:760px){.topbar .tb-t{display:none}.topbar .wrap{justify-content:center;gap:14px}.carousel>.hero{min-height:360px}.hero .h1{font-size:32px}.car-nav{display:none}.stat i{width:36px;height:36px}.logos{gap:16px}.logos img{height:44px;max-width:150px}.run-half{gap:32px;padding-right:32px}}
@media(min-width:861px){.menu>ul>li>a,.menu>ul>li>span,.top .btn{white-space:nowrap}.logo span{max-width:260px;line-height:1.25}}
@media(min-width:861px) and (max-width:1180px){.menu a,nav.menu span{padding:8px 8px;font-size:14px}.menu ul{gap:0}}
.lang-dd{position:relative;font-size:14px}
.lang-dd summary{list-style:none;display:flex;align-items:center;gap:7px;cursor:pointer;padding:6px 10px;border-radius:8px;border:1px solid #e1e5ee;font-weight:600;color:#1d2433}
.lang-dd summary::-webkit-details-marker{display:none}
.lang-dd .flag{width:22px;height:15px;border-radius:2px;box-shadow:0 0 0 1px rgba(0,0,0,.15);flex:none}
.lang-dd .chev{width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-2px) rotate(45deg);opacity:.7}
.lang-dd[open] .chev{transform:translateY(1px) rotate(225deg)}
.lang-menu{position:absolute;right:0;top:calc(100% + 6px);min-width:170px;background:#fff;border:1px solid #e8ebf2;border-radius:12px;padding:6px;margin:0;list-style:none;box-shadow:0 12px 30px rgba(20,30,60,.14);z-index:40}
.lang-menu a{display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:8px;color:#1d2433;text-decoration:none}
.lang-menu a:hover{background:#f1f4fa}
.lang-menu a[aria-current]{font-weight:700;background:#f5f7fb}
.hd-dark .lang-dd summary,.hd-brand .lang-dd summary{color:#fff;border-color:rgba(255,255,255,.35)}
.cf-track{display:flex;gap:14px;overflow-x:auto;scroll-snap-type:x mandatory}
.cf-i{flex:0 0 78%;margin:0;position:relative;scroll-snap-align:center}
.cf-i img{display:block;width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:var(--ri)}
.cf-i figcaption{position:absolute;left:0;right:0;bottom:0;padding:28px 16px 12px;color:#fff;font-size:14px;background:linear-gradient(transparent,rgba(0,0,0,.6));border-radius:0 0 var(--ri) var(--ri)}
.cf:not(.on) .cf-ctl{display:none}
.cf.on .cf-track{display:block;position:relative;overflow:hidden;aspect-ratio:8/3}
.cf.on .cf-i{position:absolute;top:0;left:20%;width:60%;opacity:0;transform:scale(.5);pointer-events:none;transition:transform .45s ease,opacity .45s ease}
.cf.on .cf-i[data-d="0"]{opacity:1;transform:none;z-index:3;pointer-events:auto}
.cf.on .cf-i[data-d="-1"]{opacity:.7;transform:translateX(-42%) scale(.8);z-index:2;pointer-events:auto;cursor:pointer}
.cf.on .cf-i[data-d="1"]{opacity:.7;transform:translateX(42%) scale(.8);z-index:2;pointer-events:auto;cursor:pointer}
.cf.on .cf-i[data-d="-2"]{opacity:.35;transform:translateX(-72%) scale(.62);z-index:1}
.cf.on .cf-i[data-d="2"]{opacity:.35;transform:translateX(72%) scale(.62);z-index:1}
.cf.on .cf-i:not([data-d="0"]) figcaption{display:none}
.cf-ctl{display:flex;justify-content:center;align-items:center;gap:10px;margin-top:18px}
.cf-ctl .car-dot,.vs-ctl .car-dot{background:#c9cfdb}
.cf-ctl .car-dot[aria-current=true]{background:var(--p)}
.cf-ctl .car-nav,.vs-ctl .car-nav{background:var(--d)}
.vs-track{display:flex;gap:20px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;scroll-behavior:smooth}
.vs-track::-webkit-scrollbar{display:none}
.vs-i{flex:0 0 calc((100% - 40px)/3);margin:0;scroll-snap-align:start}
.vs-play{position:relative;display:block;aspect-ratio:16/9;overflow:hidden;border-radius:var(--ri);background:#000}
.vs-play img{display:block;width:100%;height:100%;object-fit:cover;opacity:.88;transition:transform .3s}
.vs-play:hover img{transform:scale(1.04)}
.vs-btn{position:absolute;left:50%;top:50%;width:62px;height:62px;margin:-31px 0 0 -31px;border-radius:50%;background:var(--p);color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 20px rgba(0,0,0,.35)}
.vs-btn svg{width:26px;height:26px;margin-left:3px}
.vs-i iframe{display:block;width:100%;aspect-ratio:16/9;border:0;border-radius:var(--ri)}
.vs-i figcaption{margin-top:10px;font-weight:600}
.vs-ctl{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}
.vs.few .vs-ctl{display:none}
footer.site .fcols{grid-template-columns:1.6fr repeat(4,1fr)}
footer.site .fcols.n1{grid-template-columns:2fr 1fr}
footer.site .fcols.n2{grid-template-columns:2fr 1fr 1fr}
footer.site .fcols.n3{grid-template-columns:1.8fr 1fr 1fr 1fr}
footer.site li{margin:0 0 8px}
footer.site .fcols li a{color:#dfe5f2;text-decoration:none}
footer.site .fcols li a:hover{color:#fff;text-decoration:underline}
footer.site .f-bottom{display:flex;gap:20px;align-items:flex-end;justify-content:space-between;margin-top:28px;padding-top:18px;border-top:1px solid rgba(255,255,255,.14)}
footer.site .f-bottom small{margin-top:6px}
footer.site .f-legal{margin:0;font-size:13px;line-height:1.6;opacity:.9}
footer.site .soc-i{display:flex;gap:10px;flex:none}
footer.site .soc-i a{display:flex;width:38px;height:38px;align-items:center;justify-content:center;border-radius:50%;background:rgba(255,255,255,.1);color:#fff}
footer.site .soc-i a:hover{background:var(--p)}
footer.site .soc-i svg{width:20px;height:20px}
@media (prefers-reduced-motion:reduce){.cf.on .cf-i,.vs-play img{transition:none}.vs-track{scroll-behavior:auto}}
@media (max-width:760px){.cf.on .cf-track{aspect-ratio:2/1}.cf.on .cf-i{left:10%;width:80%}.cf.on .cf-i[data-d="-1"]{transform:translateX(-52%) scale(.75);opacity:.5}.cf.on .cf-i[data-d="1"]{transform:translateX(52%) scale(.75);opacity:.5}.cf.on .cf-i[data-d="-2"],.cf.on .cf-i[data-d="2"]{opacity:0}.vs-i{flex-basis:86%}.vs.few .vs-ctl{display:flex}.cf-ctl .car-nav,.vs-ctl .car-nav{display:inline-block}footer.site .fcols,footer.site .fcols.n1,footer.site .fcols.n2,footer.site .fcols.n3{grid-template-columns:1fr 1fr}footer.site .fcols>div:first-child{grid-column:1/-1}footer.site .f-bottom{flex-direction:column;align-items:flex-start}.lang-dd summary{padding:5px 8px}}
`;

/** WS-10: the icons of the numbers */
const STAT_ICONS: Record<SiteStatIcon, string> = {
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  award: '<circle cx="12" cy="9" r="6"/><path d="M8.5 14 7 22l5-3 5 3-1.5-8"/>',
  graduation:
    '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5M22 9v6"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z"/>',
  users:
    '<circle cx="9" cy="8" r="4"/><path d="M2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M16 4a4 4 0 0 1 0 8M22 21v-1a6 6 0 0 0-4-5.6"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/>',
  book: '<path d="M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4zM20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z"/>',
  home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10M10 20v-6h4v6"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  trophy:
    '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H4a3 3 0 0 0 4 4M16 6h4a3 3 0 0 1-4 4M12 13v4M8 21h8M9 17h6"/>',
  school: '<path d="M3 21h18M5 21V10l7-5 7 5v11M9 21v-5h6v5M12 9v.01"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
};
const statSvg = (k: SiteStatIcon) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${STAT_ICONS[k]}</svg>`;

const ICONS: Record<SiteCtaIcon, string> = {
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  apply:
    '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  visit:
    '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  call: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
};
const svg = (k: SiteCtaIcon) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`;

/** WS-10: the thin bar above the header: a line, the hotline, a few links */
function topBar(c: RenderCtx): string {
  const t = c.settings.topBar;
  if (!t) return "";
  const phone = t.phone.trim();
  const tel = phone.replace(/[^\d+]/g, "");
  const links = t.links
    .map((l) => ({ l, u: href(c, l.href) }))
    .filter((y) => y.u && has(c, y.l.label))
    .map(
      ({ l, u }) =>
        `<a href="${esc(u!)}"${ext(u!) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${T(c, l.label)}</a>`,
    );
  if (!has(c, t.text) && !tel && !links.length) return "";
  return `<div class="topbar"><div class="wrap">${has(c, t.text) ? `<span class="tb-t">${T(c, t.text)}</span>` : ""}${tel ? `<a class="tb-ph" href="tel:${esc(tel)}">${svg("call")}${esc(phone)}</a>` : ""}${links.join("")}</div></div>`;
}

/** WS-6: the floating action bar (right on wide screens, along the bottom on phones) */
function ctaBar(c: RenderCtx): string {
  const xs = (c.settings.ctaBar ?? [])
    .map((x) => ({ x, u: href(c, x.href) }))
    .filter((y) => y.u && has(c, y.x.label));
  if (!xs.length) return "";
  return `<div class="ctabar" role="navigation" aria-label="${c.lang === "en" ? "Quick actions" : "Liên hệ nhanh"}">${xs
    .map(
      ({ x, u }) =>
        `<a href="${esc(u!)}"${ext(u!) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${svg(x.icon)}<span>${T(c, x.label)}</span></a>`,
    )
    .join("")}</div>`;
}

/** WS-6: the card at the right of a mega menu */
function megaFeature(c: RenderCtx, f: SiteMenuFeature | null): string {
  if (!f) return "";
  const card = (
    u: string | null,
    image: SiteImage | null,
    kicker: string,
    title: string,
    text: string,
    go: string,
  ) => {
    const body = `${image ? img(c, image, "") : ""}<div class="mf-b">${kicker ? `<small>${kicker}</small>` : ""}<h4>${title}</h4>${text ? `<p>${text}</p>` : ""}${go ? `<span class="go">${go} →</span>` : ""}</div>`;
    return u
      ? `<a class="mfeat" href="${esc(u)}"${ext(u) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${body}</a>`
      : `<div class="mfeat">${body}</div>`;
  };
  if (f.kind === "custom") {
    if (!has(c, f.title) && !f.image) return "";
    return card(href(c, f.cta.href), f.image, "", T(c, f.title), T(c, f.text), T(c, f.cta.label));
  }
  if (f.kind === "news") {
    const p = c.posts.find((x) => x.pinned) ?? c.posts[0];
    if (!p) return "";
    return card(
      pageUrl(c, p.slug),
      p.cover,
      c.lang === "en" ? "News" : "Tin tức",
      T(c, p.title),
      T(c, p.excerpt),
      c.lang === "en" ? "Read" : "Đọc tiếp",
    );
  }
  const e = c.events
    .filter((x) => Date.parse(x.event.endsAt) > c.now)
    .sort((a, b) => a.event.startsAt.localeCompare(b.event.startsAt))[0];
  if (!e) return "";
  return card(
    pageUrl(c, e.slug),
    e.cover,
    esc(when(c, e.event)),
    T(c, e.title),
    T(c, e.excerpt),
    c.lang === "en" ? "Register" : "Đăng ký",
  );
}

function menu(c: RenderCtx): string {
  const s = c.settings;
  const link = (label: Txt, h: string) => {
    const u = href(c, h);
    const inner = T(c, label);
    return u
      ? `<a href="${esc(u)}"${ext(u) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${inner}</a>`
      : null;
  };
  const toggle = (label: Txt) =>
    `<button class="sub-t" type="button" aria-expanded="false" aria-label="${esc(
      `${c.lang === "en" ? "Open" : "Mở"} ${inLang(label, c.lang)}`,
    )}"></button>`;
  const items = s.menu
    .filter((m) => has(c, m.label))
    .map((m) => {
      const top = link(m.label, m.href);
      const head = top ?? `<span>${T(c, m.label)}</span>`;
      if (m.style === "mega") {
        const cols = (m.columns ?? [])
          .map((col) => ({
            col,
            links: col.links
              .map((l) => (has(c, l.label) ? link(l.label, l.href) : null))
              .filter(Boolean),
          }))
          .filter((x) => x.links.length);
        const feat = megaFeature(c, m.feature ?? null);
        if (!cols.length && !feat) return top ? `<li>${top}</li>` : "";
        return `<li class="has-sub mega">${head}${toggle(m.label)}<div class="mega-p"><div class="wrap mega-in">${
          cols.length
            ? `<div class="mega-cols c${cols.length}">${cols
                .map(
                  (x) =>
                    `<div class="mcol">${has(c, x.col.title) ? `<p class="mh">${T(c, x.col.title)}</p>` : ""}<ul>${x.links.map((l) => `<li>${l}</li>`).join("")}</ul></div>`,
                )
                .join("")}</div>`
            : ""
        }${feat}</div></div></li>`;
      }
      const kids = m.children
        .map((k) => (has(c, k.label) ? link(k.label, k.href) : null))
        .filter(Boolean);
      if (!kids.length) return top ? `<li>${top}</li>` : "";
      return `<li class="has-sub">${head}${toggle(m.label)}<ul class="sub">${kids.map((k) => `<li>${k}</li>`).join("")}</ul></li>`;
    })
    .join("");
  return items
    ? `<nav class="menu" id="menu" aria-label="${c.lang === "en" ? "Main" : "Menu chính"}"><ul>${items}</ul></nav>`
    : "";
}

/** WS-11: the icons of the social links (drawn by OGC) */
const SOCIAL: [keyof SiteSettings["social"], string, string][] = [
  [
    "facebook",
    "Facebook",
    '<path fill="currentColor" d="M13.5 21v-7.5H16l.4-3h-2.9V8.6c0-.9.3-1.5 1.5-1.5h1.5V4.4c-.3 0-1.2-.1-2.2-.1-2.2 0-3.8 1.4-3.8 3.9v2.3H8v3h2.5V21z"/>',
  ],
  [
    "youtube",
    "YouTube",
    '<path fill="currentColor" fill-rule="evenodd" d="M6.5 5h11A4.5 4.5 0 0 1 22 9.5v5a4.5 4.5 0 0 1-4.5 4.5h-11A4.5 4.5 0 0 1 2 14.5v-5A4.5 4.5 0 0 1 6.5 5zM10 8.8v6.4l5.5-3.2z"/>',
  ],
  [
    "instagram",
    "Instagram",
    '<g fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/></g><circle cx="17.2" cy="6.8" r="1.1" fill="currentColor"/>',
  ],
  [
    "linkedin",
    "LinkedIn",
    '<path fill="currentColor" d="M4.5 9h3v11h-3zM6 3.8a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zM10 9h2.9v1.5c.5-.9 1.6-1.8 3.3-1.8 3.2 0 3.8 2.1 3.8 4.8V20h-3v-5.8c0-1.4 0-3.1-1.9-3.1s-2.2 1.5-2.2 3V20h-3z"/>',
  ],
  [
    "tiktok",
    "TikTok",
    '<path fill="currentColor" d="M15.6 3c.4 2.2 1.8 3.6 4 3.8v3c-1.5 0-2.8-.4-4-1.2v6a5.6 5.6 0 1 1-5.6-5.6h.5v3.1a2.6 2.6 0 1 0 2.1 2.5V3z"/>',
  ],
  [
    "zalo",
    "Zalo",
    '<path fill="currentColor" d="M12 3C6.5 3 2 6.8 2 11.5c0 2.6 1.4 4.9 3.6 6.5L5 21l3.6-1.8c1.1.3 2.2.4 3.4.4 5.5 0 10-3.8 10-8.6S17.5 3 12 3zm-4 5.5h5.5v1.1l-3.6 4.3h3.6v1.6H7.8V14.4l3.6-4.3H8z"/>',
  ],
];

function footer(c: RenderCtx): string {
  const s = c.settings;
  const en = c.lang === "en";
  const name = inLang(s.name, c.lang) || c.brand.name;
  const ct = s.contact;
  const tel = (x: string) => `<a href="tel:${esc(x.replace(/[^0-9+]/g, ""))}">${esc(x)}</a>`;
  const contact = `${has(c, ct.address) || ct.phone || ct.email || ct.zalo ? `<h4>${en ? "Contact" : "Liên hệ"}</h4>` : ""}<ul>${has(c, ct.address) ? `<li>${T(c, ct.address)}</li>` : ""}${ct.phone ? `<li>${tel(ct.phone)}</li>` : ""}${ct.email ? `<li><a href="mailto:${esc(ct.email)}">${esc(ct.email)}</a></li>` : ""}${ct.zalo ? `<li>Zalo: ${esc(ct.zalo)}</li>` : ""}</ul>`;
  const brand = `<h4>${esc(name)}</h4>${has(c, s.tagline) ? `<p>${T(c, s.tagline)}</p>` : ""}${has(c, s.footer) ? `<div class="prose">${markup(c, s.footer)}</div>` : ""}`;
  // WS-11: columns of links (a link to a page not published yet is left out)
  const cols = (s.footerColumns ?? [])
    .map((col) => ({
      col,
      links: col.links
        .map((l) => ({ l, u: href(c, l.href) }))
        .filter((x) => x.u && has(c, x.l.label)),
    }))
    .filter((x) => x.links.length);
  const top = cols.length
    ? `<div class="cols fcols n${cols.length}"><div>${brand}${contact}</div>${cols
        .map(
          ({ col, links }) =>
            `<div>${has(c, col.title) ? `<h4>${T(c, col.title)}</h4>` : ""}<ul>${links.map(({ l, u }) => `<li><a href="${esc(u!)}"${ext(u!) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${T(c, l.label)}</a></li>`).join("")}</ul></div>`,
        )
        .join("")}</div>`
    : `<div class="cols"><div>${brand}</div><div>${contact}</div></div>`;
  const soc = SOCIAL.filter(([k]) => (s.social as Record<string, string>)[k]);
  const icons = soc.length
    ? `<div class="soc-i">${soc.map(([k, label, path]) => `<a href="${esc((s.social as Record<string, string>)[k]!)}" target="_blank" rel="noopener noreferrer" aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg></a>`).join("")}</div>`
    : "";
  const lg = s.legal;
  const legal = lg
    ? [
        has(c, lg.company) ? `<b>${T(c, lg.company)}</b>` : "",
        lg.taxId ? `${en ? "Tax code" : "MST"}: ${esc(lg.taxId)}` : "",
        has(c, lg.address) ? T(c, lg.address) : "",
        lg.hotline ? `Hotline: ${tel(lg.hotline)}` : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  return `<footer class="site"><div class="wrap">${top}<div class="f-bottom"><div>${legal ? `<p class="f-legal">${legal}</p>` : ""}<small>© ${new Date().getFullYear()} ${esc(name)} · ${en ? "Made with OGC" : "Làm bằng OGC"}</small></div>${icons}</div></div></footer>`;
}

/** WS-11: the flags of the language switcher */
const FLAG: Record<SiteLang, string> = {
  vi: '<svg class="flag" viewBox="0 0 30 20" aria-hidden="true"><rect width="30" height="20" fill="#da251d"/><path fill="#ff0" d="M15 4l1.2 4.3h4.5l-3.6 2.6 1.3 4.3-3.4-2.6-3.4 2.6 1.3-4.3-3.6-2.6h4.5z"/></svg>',
  en: '<svg class="flag" viewBox="0 0 30 20" aria-hidden="true"><rect width="30" height="20" fill="#fff"/><path fill="#b22234" d="M0 0h30v1.54H0zM0 3.08h30v1.54H0zM0 6.15h30v1.54H0zM0 9.23h30v1.54H0zM0 12.31h30v1.54H0zM0 15.38h30v1.54H0zM0 18.46h30V20H0z"/><rect width="12.5" height="10.77" fill="#3c3b6e"/></svg>',
};

/** the whole page */
function sectionsOf(c: RenderCtx, doc: SiteDoc): string[] {
  const sections: string[] = [];
  for (const b of doc.blocks) {
    const html = block(c, b);
    if (!html) continue;
    const hide = b.hide === "mobile" ? " m-hide" : b.hide === "desktop" ? " d-hide" : "";
    if (b.kind === "hero")
      sections.push(
        `<div class="${hide.trim()}">${html.replace('<div class="hero-in">', '<div class="hero-in wrap">')}</div>`,
      );
    else
      sections.push(
        `<section id="${esc(b.id)}" class="bg-${b.bg ?? "white"}${hide}"><div class="wrap">${html}</div></section>`,
      );
  }
  return sections;
}

interface Shell {
  /** the page's own title ("" on the home page) */
  title: string;
  desc: string;
  share: SiteImage | null;
  /** the address of this page in a language */
  path: (lang: SiteLang) => string;
  main: string;
  type?: "website" | "article";
}
function shell(c: RenderCtx, p: Shell): string {
  const s = c.settings;
  const name = inLang(s.name, c.lang) || c.brand.name;
  const primary = s.primary ?? c.brand.primary ?? "#2f6fed";
  const dark = s.dark ?? "#0c1b35";
  const title = p.title ? `${p.title} · ${name}` : name;
  const desc = p.desc || inLang(s.seo.description, c.lang);
  const share = p.share ?? s.seo.image;
  const shareUrl = share
    ? share.kind === "unsplash"
      ? share.url
      : `${c.origin}${imgSrc(c, share)}`
    : null;
  const url = (lang: SiteLang) => `${c.origin}${p.path(lang)}`;
  const other: SiteLang = c.lang === "en" ? "vi" : "en";
  const logo = c.brand.hasLogo
    ? `<img src="/v1/public/showcase/${esc(c.slug)}/logo" alt="${esc(name)}">`
    : "";
  // WS-11: a flag and the code; the list opens (no script needed: <details>)
  const NAME: Record<SiteLang, string> = { vi: "Tiếng Việt", en: "English" };
  const lang = s.english
    ? `<details class="lang-dd"><summary aria-label="${c.lang === "en" ? "Language" : "Ngôn ngữ"}: ${NAME[c.lang]}">${FLAG[c.lang]}<span>${c.lang.toUpperCase()}</span><i class="chev" aria-hidden="true"></i></summary><ul class="lang-menu">${(["vi", "en"] as const).map((l) => `<li><a href="${esc(p.path(l))}" hreflang="${l}" lang="${l}"${l === c.lang ? ' aria-current="true"' : ""}>${FLAG[l]}${NAME[l]}</a></li>`).join("")}</ul></details>`
    : "";
  const cta = s.menuCta ? btn(c, s.menuCta, "btn m-hide") : "";
  const bar = ctaBar(c);
  const th = { ...DEFAULT_SITE_THEME, ...(s.theme ?? {}) };
  return `<!doctype html><html lang="${c.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${desc ? `<meta name="description" content="${esc(desc)}">` : ""}
${c.preview ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(url(c.lang))}">${s.english ? `<link rel="alternate" hreflang="${other}" href="${esc(url(other))}"><link rel="alternate" hreflang="${c.lang}" href="${esc(url(c.lang))}">` : ""}`}
<meta property="og:type" content="${p.type ?? "website"}"><meta property="og:title" content="${esc(title)}">${desc ? `<meta property="og:description" content="${esc(desc)}">` : ""}<meta property="og:url" content="${esc(url(c.lang))}">${shareUrl ? `<meta property="og:image" content="${esc(shareUrl)}">` : ""}<meta property="og:locale" content="${c.lang === "en" ? "en_US" : "vi_VN"}">
<style nonce="${c.nonce}">:root{--p:${primary};--d:${dark};${RADII[th.radius]}}${CSS}</style></head><body class="${[`f-${th.font}`, `hd-${th.header}`, bar ? "has-cta" : ""].filter(Boolean).join(" ")}">
${c.preview ? `<div class="preview">${esc(c.preview)}</div>` : ""}${topBar(c)}<div class="top"><div class="wrap"><a class="logo" href="${esc(home(c))}">${logo}<span>${esc(name)}</span></a>${menu(c)}${lang}${cta}<button class="burger" type="button" aria-label="Menu" aria-controls="menu" aria-expanded="false">☰</button></div></div>
<main>${p.main}</main>${footer(c)}${bar}
<script nonce="${c.nonce}">(function(){var b=document.querySelector(".burger"),m=document.getElementById("menu");if(b&&m)b.addEventListener("click",function(){var o=m.classList.toggle("open");b.setAttribute("aria-expanded",o?"true":"false")});document.querySelectorAll(".sub-t").forEach(function(t){t.addEventListener("click",function(){var o=t.parentNode.classList.toggle("open");t.setAttribute("aria-expanded",o?"true":"false")})});document.querySelectorAll("[data-cf]").forEach(function(w){var f=w.querySelectorAll(".cf-i"),d=w.querySelectorAll(".car-dot"),n=f.length,i=0;w.classList.add("on");function lay(){f.forEach(function(x,k){var e=k-i;if(e>n/2)e-=n;if(e<-n/2)e+=n;x.setAttribute("data-d",Math.abs(e)<=2?String(e):"x");x.setAttribute("aria-hidden",e?"true":"false")});d.forEach(function(b,k){if(k===i)b.setAttribute("aria-current","true");else b.removeAttribute("aria-current")})}function go(k){i=(k+n)%n;lay()}f.forEach(function(x,k){x.addEventListener("click",function(){if(k!==i)go(k)})});d.forEach(function(b,k){b.addEventListener("click",function(){go(k)})});w.querySelector(".car-prev").addEventListener("click",function(){go(i-1)});w.querySelector(".car-next").addEventListener("click",function(){go(i+1)});var sx=null;w.addEventListener("touchstart",function(e){sx=e.touches[0].clientX},{passive:true});w.addEventListener("touchend",function(e){if(sx===null)return;var dx=e.changedTouches[0].clientX-sx;sx=null;if(Math.abs(dx)>40)go(dx<0?i+1:i-1)});lay()});document.querySelectorAll("[data-vs]").forEach(function(w){var t=w.querySelector(".vs-track");w.querySelectorAll(".vs-play").forEach(function(a){a.addEventListener("click",function(e){e.preventDefault();var f=document.createElement("iframe");f.src="https://www.youtube-nocookie.com/embed/"+a.getAttribute("data-yt")+"?autoplay=1";f.title=a.getAttribute("aria-label");f.allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture";f.allowFullscreen=true;f.referrerPolicy="strict-origin-when-cross-origin";a.replaceWith(f)})});var p=w.querySelector(".vs-prev"),x=w.querySelector(".vs-next");p&&p.addEventListener("click",function(){t.scrollBy({left:-t.clientWidth,behavior:"smooth"})});x&&x.addEventListener("click",function(){t.scrollBy({left:t.clientWidth,behavior:"smooth"})})});document.addEventListener("click",function(e){document.querySelectorAll("details.lang-dd[open]").forEach(function(d){if(!d.contains(e.target))d.removeAttribute("open")})});document.addEventListener("keydown",function(e){if(e.key==="Escape")document.querySelectorAll("details.lang-dd[open]").forEach(function(d){d.removeAttribute("open")})});document.querySelectorAll("[data-carousel]").forEach(function(w){var s=w.querySelectorAll(".slide"),d=w.querySelectorAll(".car-dot"),i=0,t=null,still=window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches;function go(n){s[i].hidden=true;d[i].removeAttribute("aria-current");i=(n+s.length)%s.length;s[i].hidden=false;d[i].setAttribute("aria-current","true")}function play(){if(!still&&!t)t=setInterval(function(){go(i+1)},6000)}function stop(){clearInterval(t);t=null}d.forEach(function(b,k){b.addEventListener("click",function(){stop();go(k)})});w.querySelector(".car-prev").addEventListener("click",function(){stop();go(i-1)});w.querySelector(".car-next").addEventListener("click",function(){stop();go(i+1)});w.addEventListener("mouseenter",stop);w.addEventListener("mouseleave",play);w.addEventListener("focusin",stop);play()});document.querySelectorAll("form.ogc-form").forEach(function(f){f.addEventListener("submit",function(e){e.preventDefault();var o={lang:"${c.lang}"};new FormData(f).forEach(function(v,k){o[k]=v});o.consent=!!f.querySelector("[name=consent]:checked");var btn=f.querySelector("button"),msg=f.querySelector(".fmsg");btn.disabled=true;msg.className="fmsg";msg.textContent="…";fetch(f.getAttribute("data-url"),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(o)}).then(function(r){return r.json().catch(function(){return{}})}).then(function(r){if(r&&r.ok){msg.className="fmsg ok";msg.textContent=f.getAttribute("data-thanks");f.reset();}else{msg.className="fmsg err";msg.textContent=(r&&r.message)||"${c.lang === "en" ? "Could not send. Check the fields and try again." : "Chưa gửi được. Kiểm tra lại các ô và thử lại."}";btn.disabled=false}}).catch(function(){msg.className="fmsg err";msg.textContent="${c.lang === "en" ? "No connection. Try again." : "Mất kết nối. Thử lại."}";btn.disabled=false})})})})();</script>
</body></html>`;
}

/** a page of the site, or a news post */
export function renderSite(c: RenderCtx, p: RenderPage): string {
  const sections = sectionsOf(c, p.doc);
  let main = sections.join("\n");
  if (p.post) {
    const cat = catOf(c, p.post.categoryId);
    const head = `<section class="bg-white"><div class="wrap"><article class="article"><p class="crumb"><a href="${esc(newsUrl(c))}">${c.lang === "en" ? "News" : "Tin tức"}</a>${cat ? ` › <a href="${esc(newsUrl(c, c.lang, cat.slug))}">${T(c, cat.name)}</a>` : ""}</p><h1>${T(c, p.title)}</h1><p class="crumb">${postMeta(c, { categoryId: null, date: p.post.date })}</p>${p.post.cover ? `<figure class="cover">${img(c, p.post.cover, inLang(p.title, c.lang))}${credit(c, p.post.cover)}</figure>` : ""}</article></div></section>`;
    const related = c.posts
      .filter(
        (x) => x.slug !== p.slug && (!p.post!.categoryId || x.categoryId === p.post!.categoryId),
      )
      .slice(0, 3);
    const more = related.length
      ? `<section class="bg-light"><div class="wrap"><h2 class="sec-title">${c.lang === "en" ? "More news" : "Tin khác"}</h2>${postCards(c, related)}<p class="more"><a href="${esc(newsUrl(c))}">${c.lang === "en" ? "All news" : "Xem tất cả tin"} →</a></p></div></section>`
      : "";
    main = `${head}<div class="article-body">${main}</div>${more}`;
  }
  if (p.event) {
    const e = p.event.fields;
    const left = e.capacity === null ? null : Math.max(0, e.capacity - p.event.taken);
    const head = `<section class="bg-white"><div class="wrap"><article class="article"><p class="crumb"><a href="${esc(eventsUrl(c))}">${L(c, "Sự kiện", "Events")}</a></p><h1>${T(c, p.title)}</h1><div class="ev-meta"><span>🗓 ${esc(when(c, e))}</span>${has(c, e.venue) ? `<span>📍 ${T(c, e.venue)}</span>` : ""}${left !== null ? `<span>👥 ${left ? L(c, `Còn ${left} chỗ`, `${left} places left`) : L(c, "Đã đủ chỗ (nhận danh sách chờ)", "Fully booked (waiting list open)")}</span>` : ""}</div><a class="btn" href="#register">${L(c, "Đăng ký", "Register")}</a>${p.event.cover ? `<figure class="cover">${img(c, p.event.cover, inLang(p.title, c.lang))}${credit(c, p.event.cover)}</figure>` : ""}</article></div></section>`;
    const reg = `<section id="register" class="bg-light"><div class="wrap"><div class="article"><h2 class="sec-title">${L(c, "Đăng ký tham dự", "Register")}</h2>${registerForm(c, p.slug, e, p.event.taken)}</div></div></section>`;
    main = `${head}<div class="article-body">${main}</div>${reg}`;
  }
  return shell(c, {
    title: p.slug === c.homeSlug && !p.post ? "" : inLang(p.title, c.lang),
    desc:
      inLang(p.description, c.lang) ||
      (p.post ? inLang(c.posts.find((x) => x.slug === p.slug)?.excerpt, c.lang) : ""),
    share: p.shareImage ?? p.post?.cover ?? p.event?.cover ?? null,
    path: (lang) => pageUrl(c, p.slug, lang),
    main,
    type: p.post || p.event ? "article" : "website",
  });
}

/** WS-2: the news list — all posts or one category, pinned first, newest first, 12 a page */
export function renderNewsList(
  c: RenderCtx,
  catSlug: string | null,
  page: number,
): { html: string; found: boolean } {
  const cat = catSlug ? (c.categories.find((x) => x.slug === catSlug) ?? null) : null;
  if (catSlug && !cat) return { html: "", found: false };
  const all = c.posts.filter((x) => !cat || x.categoryId === cat.id);
  const pages = Math.max(1, Math.ceil(all.length / SITE_NEWS_PER_PAGE));
  if (page > pages) return { html: "", found: false };
  const xs = all.slice((page - 1) * SITE_NEWS_PER_PAGE, page * SITE_NEWS_PER_PAGE);
  const used = new Set(c.posts.map((x) => x.categoryId));
  const cats = c.categories.filter((k) => used.has(k.id));
  const q = (n: number) =>
    `${newsUrl(c, c.lang, cat?.slug)}${n > 1 ? `${cat ? "&" : "?"}p=${n}` : ""}`;
  const heading = c.lang === "en" ? "News" : "Tin tức";
  const main = `<section class="bg-white"><div class="wrap"><h1 class="h2">${cat ? `${T(c, cat.name)}` : heading}</h1>${
    cats.length
      ? `<nav class="chips">${cat ? `<a href="${esc(newsUrl(c))}">${c.lang === "en" ? "All" : "Tất cả"}</a>` : `<b>${c.lang === "en" ? "All" : "Tất cả"}</b>`}${cats.map((k) => (k.id === cat?.id ? `<b>${T(c, k.name)}</b>` : `<a href="${esc(newsUrl(c, c.lang, k.slug))}">${T(c, k.name)}</a>`)).join("")}</nav>`
      : ""
  }${xs.length ? postCards(c, xs) : `<p>${c.lang === "en" ? "No news yet." : "Chưa có tin."}</p>`}${
    pages > 1
      ? `<nav class="pager">${page > 1 ? `<a class="btn ghost" href="${esc(q(page - 1))}">← ${c.lang === "en" ? "Newer" : "Mới hơn"}</a>` : ""}${page < pages ? `<a class="btn ghost" href="${esc(q(page + 1))}">${c.lang === "en" ? "Older" : "Cũ hơn"} →</a>` : ""}</nav>`
      : ""
  }</div></section>`;
  return {
    found: true,
    html: shell(c, {
      title: cat ? `${inLang(cat.name, c.lang)} · ${heading}` : heading,
      desc: "",
      share: null,
      path: (lang) =>
        `${newsUrl(c, lang, cat?.slug)}${page > 1 ? `${cat ? "&" : "?"}p=${page}` : ""}`,
      main,
    }),
  };
}

/** WS-3: the events list — coming events, then the last past ones */
export function renderEventsList(c: RenderCtx): string {
  const coming = c.events.filter((x) => Date.parse(x.event.endsAt) > c.now);
  const past = c.events
    .filter((x) => Date.parse(x.event.endsAt) <= c.now)
    .sort((x, y) => y.event.startsAt.localeCompare(x.event.startsAt))
    .slice(0, 9);
  const heading = L(c, "Sự kiện", "Events");
  const main = `<section class="bg-white"><div class="wrap"><h1 class="h2">${heading}</h1>${coming.length ? eventCards(c, coming) : `<p>${L(c, "Chưa có sự kiện sắp tới.", "No coming events yet.")}</p>`}</div></section>${past.length ? `<section class="bg-light"><div class="wrap"><h2 class="sec-title">${L(c, "Đã diễn ra", "Past events")}</h2>${eventCards(c, past)}</div></section>` : ""}`;
  return shell(c, {
    title: heading,
    desc: "",
    share: null,
    path: (lang) => eventsUrl(c, lang),
    main,
  });
}

export function notOpen(lang: SiteLang, name: string): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(name)}</title></head><body style="font:16px system-ui;padding:60px 20px;text-align:center;color:#1d2433"><h1>${esc(name)}</h1><p>${lang === "en" ? "This page is not available." : "Trang này chưa có."}</p></body></html>`;
}
