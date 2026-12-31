/*
 * WS-1: the school website as HTML, rendered on the server from a published version (or, for
 * staff, the draft). Every text is escaped; paragraphs use the light markup of the contracts
 * (parseMarkup) — no HTML from editors ever reaches the page. One stylesheet and one tiny script
 * (menu, FAQ) are inline, under a nonce; YouTube plays from youtube-nocookie.com.
 */
import {
  inLang,
  parseMarkup,
  youtubeIdOf,
  type Inline,
  type ShowcaseCard,
  type SiteBlock,
  type SiteDoc,
  type SiteImage,
  type SiteLang,
  type SiteLink,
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
  nonce: string;
  /** a staff preview of a draft: banner, noindex */
  preview?: string;
}
export interface RenderPage {
  slug: string;
  title: Txt;
  description: Txt;
  shareImage: SiteImage | null;
  doc: SiteDoc;
}

const T = (c: RenderCtx, t: Txt | null | undefined) => esc(inLang(t, c.lang));
const base = (c: RenderCtx, lang = c.lang) => `/s/${c.slug}${lang === "en" ? "/en" : ""}`;
export const pageUrl = (c: RenderCtx, slug: string, lang = c.lang) =>
  slug === c.homeSlug ? base(c, lang) : `${base(c, lang)}/${slug}`;
/** a link of a block; a page link to a page that is not published gives null */
function href(c: RenderCtx, h: string): string | null {
  const x = h.trim();
  if (!x) return null;
  if (x.startsWith("page:")) {
    const s = x.slice(5);
    return c.pages.has(s) ? pageUrl(c, s) : null;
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
  i.kind === "media" ? `/s/${c.slug}/_img/${i.id}` : i.url;
const img = (c: RenderCtx, i: SiteImage | null, alt: string, cls = "") =>
  i
    ? `<img${cls ? ` class="${cls}"` : ""} src="${esc(imgSrc(c, i))}" alt="${esc(alt)}" loading="lazy" decoding="async">`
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
const h2 = (c: RenderCtx, t: Txt) => (has(c, t) ? `<h2 class="sec-title">${T(c, t)}</h2>` : "");
const btn = (c: RenderCtx, l: SiteLink | null, cls = "btn") =>
  l && has(c, l.label) && href(c, l.href) ? a(c, l.href, T(c, l.label), cls) : "";

function block(c: RenderCtx, b: SiteBlock): string {
  switch (b.kind) {
    case "heading":
      return has(c, b.text)
        ? `<h${b.level} class="h${b.level} ${b.align === "center" ? "center" : ""}">${T(c, b.text)}</h${b.level}>`
        : "";
    case "text":
      return has(c, b.text)
        ? `<div class="prose ${b.align === "center" ? "center" : ""}">${markup(c, b.text)}</div>`
        : "";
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
      return id
        ? `<figure class="video"><div class="ratio"><iframe src="https://www.youtube-nocookie.com/embed/${id}" title="${T(c, b.caption) || "YouTube"}" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>${has(c, b.caption) ? `<figcaption>${T(c, b.caption)}</figcaption>` : ""}</figure>`
        : "";
    }
    case "hero":
      return `<header class="hero ${b.image ? "has-img" : ""} ${b.align}">${b.image ? img(c, b.image, "", "hero-img") : ""}<div class="hero-in"><h1>${T(c, b.title)}</h1>${has(c, b.subtitle) ? `<p class="lead">${T(c, b.subtitle)}</p>` : ""}<div class="btns">${b.buttons.map((l, i) => btn(c, l, i ? "btn ghost" : "btn")).join("")}</div></div>${credit(c, b.image)}</header>`;
    case "image_text":
      return has(c, b.title) || has(c, b.text)
        ? `<div class="split ${b.side}"><div class="split-img">${img(c, b.image, inLang(b.title, c.lang))}${credit(c, b.image)}</div><div class="split-txt">${has(c, b.title) ? `<h2>${T(c, b.title)}</h2>` : ""}<div class="prose">${markup(c, b.text)}</div>${btn(c, b.button)}</div></div>`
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
        ? `${h2(c, b.title)}<div class="stats">${xs.map((x) => `<div class="stat"><b>${esc(x.value)}</b><span>${T(c, x.label)}</span></div>`).join("")}</div>`
        : "";
    }
    case "gallery": {
      const xs = b.items.filter((x) => x.image);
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
      return xs.length
        ? `${h2(c, b.title)}<div class="logos">${xs.map((x) => (x.href && href(c, x.href) ? a(c, x.href, img(c, x.image, x.name)) : img(c, x.image, x.name))).join("")}</div>`
        : "";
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
nav.menu li ul{display:none;position:absolute;top:100%;left:0;min-width:220px;background:#fff;border:1px solid #e8ebf2;border-radius:12px;padding:6px;box-shadow:0 12px 30px rgba(20,30,60,.12);flex-direction:column}
nav.menu li:hover>ul,nav.menu li:focus-within>ul{display:flex}
.lang{font-size:13px;display:flex;gap:2px}.lang a,.lang b{padding:4px 8px;border-radius:6px;text-decoration:none}.lang b{background:var(--p);color:#fff}
.burger{display:none;background:none;border:1px solid #d9deea;border-radius:8px;padding:6px 10px;font-size:18px}
.btn{display:inline-block;background:var(--p);color:#fff;padding:11px 22px;border-radius:999px;text-decoration:none;font-weight:600;border:2px solid var(--p)}
.btn.ghost{background:transparent;color:var(--p)}.btn.light{background:#fff;color:var(--d);border-color:#fff}
section{padding:44px 0}section.bg-light{background:#f5f7fb}section.bg-dark{background:var(--d);color:#fff}section.bg-brand{background:var(--p);color:#fff}
section.bg-dark a,section.bg-brand a{color:#fff}section.bg-dark .btn,section.bg-brand .btn{background:#fff;color:var(--d);border-color:#fff}
section.bg-white+section.bg-white{padding-top:0}
h1,h2,h3{line-height:1.25;color:inherit}.h2,.sec-title{font-size:30px;margin:0 0 18px}.h3{font-size:22px;margin:0 0 12px}
.center{text-align:center}.prose p{margin:0 0 12px}.prose ul{margin:0 0 12px;padding-left:22px}
.prose{max-width:760px}.prose.center{margin:0 auto}
.callout{border-left:4px solid var(--p);background:#f2f6ff;padding:14px 18px;border-radius:10px;color:#1d2433}.callout.tip{border-color:#2fb344;background:#effaf1}.callout.warning{border-color:#f2a600;background:#fff8e6}
hr{border:0;border-top:1px solid #e3e7ef;margin:8px 0}
figure{margin:0}figure img{border-radius:14px}figure.wide img{width:100%}figcaption{font-size:14px;color:#6b7385;margin-top:6px}
.credit{font-size:12px;color:#8a92a3}.credit a{color:inherit}
.video .ratio{position:relative;padding-top:56.25%}.video iframe{position:absolute;inset:0;width:100%;height:100%;border:0;border-radius:14px}
.hero{position:relative;padding:72px 0;background:linear-gradient(135deg,var(--d),var(--p));color:#fff;overflow:hidden;border-radius:0}
.hero.has-img{padding:110px 0}.hero-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.45;border-radius:0}
.hero-in{position:relative;max-width:820px}.hero.center .hero-in{margin:0 auto;text-align:center}
.hero h1{font-size:44px;margin:0 0 14px}.hero .lead{font-size:20px;opacity:.95;margin:0 0 24px}
.hero .btns{display:flex;gap:12px;flex-wrap:wrap}.hero.center .btns{justify-content:center}
.hero .btn{background:#fff;color:var(--d);border-color:#fff}.hero .btn.ghost{background:transparent;color:#fff}
.hero .credit{position:absolute;right:12px;bottom:8px;color:#fff;opacity:.8}
.split{display:grid;grid-template-columns:1fr 1fr;gap:36px;align-items:center}.split.right .split-img{order:2}.split h2{font-size:28px;margin:0 0 12px}.split img{border-radius:16px}.split .btn{margin-top:8px}
.grid{display:grid;gap:22px}.g2{grid-template-columns:repeat(2,1fr)}.g3{grid-template-columns:repeat(3,1fr)}.g4{grid-template-columns:repeat(4,1fr)}
.col h3{margin:0 0 8px;font-size:20px}
.card{display:block;background:#fff;border:1px solid #e8ebf2;border-radius:16px;overflow:hidden;color:#1d2433;text-decoration:none;transition:transform .15s,box-shadow .15s}
a.card:hover{transform:translateY(-3px);box-shadow:0 14px 30px rgba(20,30,60,.10)}
.card-img img{width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:0}.card-body{padding:16px 18px}.card-body h3{margin:0 0 6px;font-size:19px}.card-body p{margin:0;color:#5b6478;font-size:15px}.card-body small{color:var(--p);font-weight:600}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:18px;text-align:center}.stat b{display:block;font-size:40px;line-height:1.1;color:var(--p)}section.bg-dark .stat b,section.bg-brand .stat b{color:#fff}.stat span{font-size:15px;opacity:.85}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}.gallery img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:12px}
.quote{margin:0;background:#fff;border:1px solid #e8ebf2;border-radius:16px;padding:22px;color:#1d2433}.quote p{margin:0 0 12px;font-size:17px}.quote p:before{content:"“";color:var(--p);font-size:34px;line-height:0;vertical-align:-12px;margin-right:4px}.quote footer{font-size:14px;color:#5b6478}
.logos{display:flex;flex-wrap:wrap;gap:28px;align-items:center;justify-content:center}.logos img{height:56px;width:auto;object-fit:contain;filter:grayscale(.2)}
.faq details{border:1px solid #e3e7ef;border-radius:12px;padding:12px 16px;margin-bottom:10px;background:#fff;color:#1d2433}.faq summary{font-weight:600;cursor:pointer}.faq .prose{margin-top:8px}
.cta{display:flex;gap:24px;align-items:center;justify-content:space-between;background:linear-gradient(135deg,var(--p),var(--d));color:#fff;border-radius:20px;padding:30px 34px}.cta h2{margin:0 0 6px;font-size:26px}.cta p{margin:0;opacity:.9}
.contact{list-style:none;padding:0;margin:0;display:grid;gap:10px}.contact li{display:flex;gap:10px}.contact span{width:22px}
footer.site{background:var(--d);color:#dfe5f2;padding:40px 0 24px;font-size:15px}footer.site a{color:#fff}footer.site .cols{display:grid;grid-template-columns:2fr 1fr 1fr;gap:28px}footer.site h4{color:#fff;margin:0 0 10px}
footer.site ul{list-style:none;margin:0;padding:0}footer.site .soc{display:flex;gap:12px;flex-wrap:wrap}footer.site small{display:block;margin-top:24px;opacity:.7}
.preview{background:#f2a600;color:#1d2433;text-align:center;font-size:14px;padding:6px}
@media(max-width:860px){.burger{display:block}nav.menu{display:none;position:absolute;top:64px;left:0;right:0;background:#fff;border-bottom:1px solid #e8ebf2;padding:8px 12px}nav.menu.open{display:block}nav.menu ul{flex-direction:column}nav.menu li ul{display:flex;position:static;box-shadow:none;border:0;padding:0 0 0 12px}
.split,.g2,.g3,.g4,footer.site .cols{grid-template-columns:1fr}.split.right .split-img{order:0}.hero h1{font-size:32px}.hero{padding:56px 0}.hero.has-img{padding:80px 0}.cta{flex-direction:column;align-items:flex-start}.h2,.sec-title{font-size:25px}section{padding:32px 0}.m-hide{display:none}}
@media(min-width:861px){.d-hide{display:none}}
`;

function menu(c: RenderCtx): string {
  const s = c.settings;
  const item = (label: Txt, h: string, kids = "") => {
    const u = href(c, h);
    const inner = T(c, label);
    return `<li>${u ? `<a href="${esc(u)}"${ext(u) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${inner}</a>` : `<span>${inner}</span>`}${kids}</li>`;
  };
  const items = s.menu
    .filter((m) => has(c, m.label) && (href(c, m.href) || m.children.some((k) => href(c, k.href))))
    .map((m) => {
      const kids = m.children.filter((k) => has(c, k.label) && href(c, k.href));
      return item(
        m.label,
        m.href,
        kids.length ? `<ul>${kids.map((k) => item(k.label, k.href)).join("")}</ul>` : "",
      );
    })
    .join("");
  return items ? `<nav class="menu" id="menu"><ul>${items}</ul></nav>` : "";
}

function footer(c: RenderCtx): string {
  const s = c.settings;
  const name = inLang(s.name, c.lang) || c.brand.name;
  const ct = s.contact;
  const soc = (
    [
      ["Facebook", s.social.facebook],
      ["YouTube", s.social.youtube],
      ["Zalo", s.social.zalo],
      ["Instagram", s.social.instagram],
      ["TikTok", s.social.tiktok],
    ] as const
  ).filter(([, u]) => u);
  return `<footer class="site"><div class="wrap"><div class="cols"><div><h4>${esc(name)}</h4>${has(c, s.tagline) ? `<p>${T(c, s.tagline)}</p>` : ""}${has(c, s.footer) ? `<div class="prose">${markup(c, s.footer)}</div>` : ""}</div><div><h4>${c.lang === "en" ? "Contact" : "Liên hệ"}</h4><ul>${has(c, ct.address) ? `<li>${T(c, ct.address)}</li>` : ""}${ct.phone ? `<li><a href="tel:${esc(ct.phone.replace(/[^0-9+]/g, ""))}">${esc(ct.phone)}</a></li>` : ""}${ct.email ? `<li><a href="mailto:${esc(ct.email)}">${esc(ct.email)}</a></li>` : ""}${ct.zalo ? `<li>Zalo: ${esc(ct.zalo)}</li>` : ""}</ul></div><div>${soc.length ? `<h4>${c.lang === "en" ? "Follow us" : "Theo dõi"}</h4><div class="soc">${soc.map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${n}</a>`).join("")}</div>` : ""}</div></div><small>© ${new Date().getFullYear()} ${esc(name)} · ${c.lang === "en" ? "Made with OGC" : "Làm bằng OGC"}</small></div></footer>`;
}

/** the whole page */
export function renderSite(c: RenderCtx, p: RenderPage): string {
  const s = c.settings;
  const name = inLang(s.name, c.lang) || c.brand.name;
  const primary = s.primary ?? c.brand.primary ?? "#2f6fed";
  const dark = s.dark ?? "#0c1b35";
  const isHome = p.slug === c.homeSlug;
  const title = isHome ? name : `${inLang(p.title, c.lang)} · ${name}`;
  const desc = inLang(p.description, c.lang) || inLang(s.seo.description, c.lang);
  const share = p.shareImage ?? s.seo.image;
  const shareUrl = share
    ? share.kind === "media"
      ? `${c.origin}${imgSrc(c, share)}`
      : share.url
    : null;
  const url = (lang: SiteLang) => `${c.origin}${pageUrl(c, p.slug, lang)}`;
  const other: SiteLang = c.lang === "en" ? "vi" : "en";
  const sections: string[] = [];
  for (const b of p.doc.blocks) {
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
  const logo = c.brand.hasLogo
    ? `<img src="/v1/public/showcase/${esc(c.slug)}/logo" alt="${esc(name)}">`
    : "";
  const lang = s.english
    ? `<div class="lang">${c.lang === "vi" ? "<b>VI</b>" : `<a href="${esc(pageUrl(c, p.slug, "vi"))}" hreflang="vi">VI</a>`}${c.lang === "en" ? "<b>EN</b>" : `<a href="${esc(pageUrl(c, p.slug, "en"))}" hreflang="en">EN</a>`}</div>`
    : "";
  const cta = s.menuCta ? btn(c, s.menuCta, "btn m-hide") : "";
  return `<!doctype html><html lang="${c.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${desc ? `<meta name="description" content="${esc(desc)}">` : ""}
${c.preview ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${esc(url(c.lang))}">${s.english ? `<link rel="alternate" hreflang="${other}" href="${esc(url(other))}"><link rel="alternate" hreflang="${c.lang}" href="${esc(url(c.lang))}">` : ""}`}
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}">${desc ? `<meta property="og:description" content="${esc(desc)}">` : ""}<meta property="og:url" content="${esc(url(c.lang))}">${shareUrl ? `<meta property="og:image" content="${esc(shareUrl)}">` : ""}<meta property="og:locale" content="${c.lang === "en" ? "en_US" : "vi_VN"}">
<style nonce="${c.nonce}">:root{--p:${primary};--d:${dark}}${CSS}</style></head><body>
${c.preview ? `<div class="preview">${esc(c.preview)}</div>` : ""}<div class="top"><div class="wrap"><a class="logo" href="${esc(base(c))}">${logo}<span>${esc(name)}</span></a>${menu(c)}${lang}${cta}<button class="burger" type="button" aria-label="Menu" aria-controls="menu" aria-expanded="false">☰</button></div></div>
<main>${sections.join("\n")}</main>${footer(c)}
<script nonce="${c.nonce}">(function(){var b=document.querySelector(".burger"),m=document.getElementById("menu");if(b&&m)b.addEventListener("click",function(){var o=m.classList.toggle("open");b.setAttribute("aria-expanded",o?"true":"false")})})();</script>
</body></html>`;
}

export function notOpen(lang: SiteLang, name: string): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(name)}</title></head><body style="font:16px system-ui;padding:60px 20px;text-align:center;color:#1d2433"><h1>${esc(name)}</h1><p>${lang === "en" ? "This page is not available." : "Trang này chưa có."}</p></body></html>`;
}
