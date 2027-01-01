/*
 * OGC Website (owner 31/12, design doc OGC_Website_CMS_thiet_ke.md): a school's public website
 * made of pages of typed blocks — the Course Studio pattern (registry, fail-closed, plain text with
 * light markup, never HTML), with blocks learnt from EduOS's CMS and event landing pages (code
 * only). WS-1: the site, pages, menu, footer, versions; the server renders published pages as
 * HTML at /s/<school>/… (Vietnamese) and /s/<school>/en/… (English).
 *
 *  - every text is bilingual { vi, en }; an empty English text shows the Vietnamese one;
 *  - text is plain text; a paragraph may use **bold**, *italic*, [a link](https://…) and lines
 *    starting with "- " (a list) — OGC renders and escapes it, nobody types HTML;
 *  - images: the school's image library or an Unsplash photo (hotlinked, credited);
 *  - links: a page of the site ("page:<slug>"), an anchor ("#…"), https://, mailto:, tel:.
 */

import { richHas, type SiteRichTxt } from "./siteRich.js";
export type SiteLang = "vi" | "en";
export const SITE_LANGS: readonly SiteLang[] = ["vi", "en"];
export interface Txt {
  vi: string;
  en: string;
}
export const txt = (vi = "", en = ""): Txt => ({ vi, en });
/** the text in a language; empty English falls back to Vietnamese */
export const inLang = (t: Txt | null | undefined, lang: SiteLang): string =>
  (lang === "en" ? t?.en?.trim() || t?.vi : t?.vi?.trim() || t?.en) ?? "";

export type SiteImage =
  | { kind: "media"; id: string }
  /** WS-9b: a picture kept on the school's Shared Drive (imported from WordPress), not in the DB */
  | { kind: "drive"; id: string }
  | {
      kind: "unsplash";
      url: string;
      photoUrl: string;
      author: { name: string; profileUrl: string };
    };

export const SITE_LIMITS = {
  blocks: 60,
  short: 160,
  long: 4000,
  items: 24,
  pages: 200,
  /** WS-9b: news posts (an imported archive) */
  posts: 5000,
  slug: 60,
  menu: 12,
  menuChildren: 12,
  /** WS-6: a mega menu has 2–4 columns of links */
  megaColumns: 4,
  megaLinks: 8,
  ctaBar: 3,
  /** WS-10: more slides after the first of a hero, links of the top bar */
  heroSlides: 4,
  topBarLinks: 3,
  /** WS-11: more videos of a slider, columns of links in the footer and their links */
  videosMore: 11,
  footerColumns: 4,
  footerLinks: 8,
  versionsShown: 20,
} as const;

export type SiteBg = "white" | "light" | "dark" | "brand";
export const SITE_BGS: readonly SiteBg[] = ["white", "light", "dark", "brand"];

interface Base {
  id: string;
  bg?: SiteBg;
  /** hide on phones or on wide screens */
  hide?: "mobile" | "desktop";
}
export interface SiteLink {
  label: Txt;
  href: string;
}
/** WS-10: another slide of a hero banner */
export interface SiteHeroSlide {
  image: SiteImage | null;
  title: Txt;
  subtitle: Txt;
}
/** WS-10: icons a number may have (drawn by OGC, no pictures to upload) */
export const SITE_STAT_ICONS = [
  "calendar",
  "award",
  "graduation",
  "globe",
  "users",
  "star",
  "book",
  "home",
  "heart",
  "trophy",
  "school",
  "chart",
] as const;
export type SiteStatIcon = (typeof SITE_STAT_ICONS)[number];
export type SiteBlock = Base &
  (
    | { kind: "heading"; text: Txt; level: 2 | 3; align: "left" | "center" }
    /** WS-8: `rich` holds the Tiptap documents (one per language); `text` stays the plain text
     *  (or, before WS-8, the light markup that is shown) */
    | { kind: "text"; text: Txt; align: "left" | "center"; rich?: SiteRichTxt }
    | { kind: "callout"; tone: "info" | "tip" | "warning"; title: Txt; text: Txt }
    | { kind: "divider" }
    | { kind: "image"; image: SiteImage | null; alt: Txt; caption: Txt; wide: boolean }
    | {
        kind: "video";
        url: string;
        caption: Txt;
        /** WS-11: "slider": this video and `more` side by side, 3 on a computer, 1 on a phone */
        layout?: "single" | "slider";
        more?: { url: string; caption: Txt }[];
      }
    | {
        kind: "hero";
        title: Txt;
        subtitle: Txt;
        image: SiteImage | null;
        buttons: SiteLink[];
        align: "left" | "center";
        /** WS-10: more slides after this one (same buttons); the banner turns every 6 s */
        slides?: SiteHeroSlide[];
      }
    | {
        kind: "image_text";
        image: SiteImage | null;
        side: "left" | "right";
        title: Txt;
        text: Txt;
        button: SiteLink | null;
      }
    | { kind: "columns"; title: Txt; items: { title: Txt; text: Txt }[] }
    | {
        kind: "cards";
        title: Txt;
        items: { image: SiteImage | null; title: Txt; text: Txt; href: string }[];
      }
    | {
        kind: "stats";
        title: Txt;
        /** WS-10: an icon above each number */
        items: { value: string; label: Txt; icon?: SiteStatIcon | null }[];
      }
    | {
        kind: "gallery";
        title: Txt;
        items: { image: SiteImage | null; caption: Txt }[];
        /** WS-11: "coverflow": one photo in the middle, the next ones set back on both sides */
        layout?: "grid" | "coverflow";
      }
    | { kind: "testimonial"; title: Txt; items: { quote: Txt; name: string; role: Txt }[] }
    | {
        kind: "logos";
        title: Txt;
        items: { image: SiteImage | null; name: string; href: string }[];
        /** WS-10: the logos run along in a band (stops under the pointer) */
        scroll?: boolean;
      }
    | { kind: "faq"; title: Txt; items: { q: Txt; a: Txt }[] }
    | { kind: "cta_band"; title: Txt; text: Txt; button: SiteLink | null }
    | { kind: "button"; button: SiteLink; style: "primary" | "secondary"; align: "left" | "center" }
    | {
        kind: "contact";
        title: Txt;
        address: Txt;
        phone: string;
        email: string;
        zalo: string;
        hours: Txt;
      }
    | { kind: "map"; title: Txt; address: Txt; url: string }
    /** the school's public courses (the showcase catalog), live */
    | { kind: "courses"; title: Txt; max: number }
    /** WS-3: an enquiry form; each interest is a catalog course of the pipeline */
    | {
        kind: "form";
        title: Txt;
        text: Txt;
        interests: { label: Txt; course: string }[];
        /** ask the learner's grade / level */
        askGrade: boolean;
        button: Txt;
        thanks: Txt;
      }
    /** WS-3: the coming events, live */
    | { kind: "events"; title: Txt; max: number }
    /** WS-2: the latest news posts (all, or one category), live */
    | {
        kind: "news";
        title: Txt;
        category: string | null;
        max: number;
        style: "cards" | "list";
        more: boolean;
      }
  );
export type SiteBlockKind = SiteBlock["kind"];
export type SiteBlockOf<K extends SiteBlockKind> = Extract<SiteBlock, { kind: K }>;

export type SiteBlockGroup = "basic" | "layout" | "showcase" | "live";
export interface SiteBlockSpec<K extends SiteBlockKind> {
  kind: K;
  label: string;
  hint: string;
  icon: string;
  group: SiteBlockGroup;
  make: (id: string) => SiteBlockOf<K>;
}
const link = (vi = "", href = ""): SiteLink => ({ label: txt(vi), href });

export const SITE_BLOCKS: { [K in SiteBlockKind]: SiteBlockSpec<K> } = {
  heading: {
    kind: "heading",
    label: "Heading",
    hint: "A section title",
    icon: "H",
    group: "basic",
    make: (id) => ({ id, kind: "heading", text: txt(), level: 2, align: "left" }),
  },
  text: {
    kind: "text",
    label: "Text",
    hint: "Long text: headings, lists, quotes, links and pictures",
    icon: "¶",
    group: "basic",
    make: (id) => ({ id, kind: "text", text: txt(), align: "left" }),
  },
  callout: {
    kind: "callout",
    label: "Callout",
    hint: "A highlighted note",
    icon: "!",
    group: "basic",
    make: (id) => ({ id, kind: "callout", tone: "info", title: txt(), text: txt() }),
  },
  divider: {
    kind: "divider",
    label: "Divider",
    hint: "A line between sections",
    icon: "—",
    group: "basic",
    make: (id) => ({ id, kind: "divider" }),
  },
  image: {
    kind: "image",
    label: "Image",
    hint: "One photo with a caption",
    icon: "▣",
    group: "basic",
    make: (id) => ({ id, kind: "image", image: null, alt: txt(), caption: txt(), wide: false }),
  },
  video: {
    kind: "video",
    label: "Video",
    hint: "A YouTube video",
    icon: "▶",
    group: "basic",
    make: (id) => ({ id, kind: "video", url: "", caption: txt() }),
  },
  hero: {
    kind: "hero",
    label: "Hero",
    hint: "A large banner: photo, title, buttons",
    icon: "★",
    group: "layout",
    make: (id) => ({
      id,
      kind: "hero",
      title: txt(),
      subtitle: txt(),
      image: null,
      buttons: [link()],
      align: "center",
    }),
  },
  image_text: {
    kind: "image_text",
    label: "Image + text",
    hint: "A photo beside a title and text",
    icon: "◨",
    group: "layout",
    make: (id) => ({
      id,
      kind: "image_text",
      image: null,
      side: "left",
      title: txt(),
      text: txt(),
      button: null,
    }),
  },
  columns: {
    kind: "columns",
    label: "Columns",
    hint: "Two to four columns of text",
    icon: "▥",
    group: "layout",
    make: (id) => ({
      id,
      kind: "columns",
      title: txt(),
      items: [
        { title: txt(), text: txt() },
        { title: txt(), text: txt() },
        { title: txt(), text: txt() },
      ],
    }),
  },
  cards: {
    kind: "cards",
    label: "Cards",
    hint: "Cards with a photo, title, text and link",
    icon: "▦",
    group: "layout",
    make: (id) => ({
      id,
      kind: "cards",
      title: txt(),
      items: [{ image: null, title: txt(), text: txt(), href: "" }],
    }),
  },
  cta_band: {
    kind: "cta_band",
    label: "Call to action",
    hint: "A coloured band with a button",
    icon: "➜",
    group: "layout",
    make: (id) => ({ id, kind: "cta_band", title: txt(), text: txt(), button: link() }),
  },
  button: {
    kind: "button",
    label: "Button",
    hint: "One button",
    icon: "◉",
    group: "layout",
    make: (id) => ({ id, kind: "button", button: link(), style: "primary", align: "center" }),
  },
  stats: {
    kind: "stats",
    label: "Numbers",
    hint: "Key numbers: 25 years, 1,200 students…",
    icon: "#",
    group: "showcase",
    make: (id) => ({ id, kind: "stats", title: txt(), items: [{ value: "", label: txt() }] }),
  },
  gallery: {
    kind: "gallery",
    label: "Gallery",
    hint: "A grid of photos",
    icon: "▤",
    group: "showcase",
    make: (id) => ({ id, kind: "gallery", title: txt(), items: [] }),
  },
  testimonial: {
    kind: "testimonial",
    label: "Testimonials",
    hint: "Quotes from parents, students, alumni",
    icon: "❝",
    group: "showcase",
    make: (id) => ({
      id,
      kind: "testimonial",
      title: txt(),
      items: [{ quote: txt(), name: "", role: txt() }],
    }),
  },
  logos: {
    kind: "logos",
    label: "Logos",
    hint: "Partners and accreditations",
    icon: "◎",
    group: "showcase",
    make: (id) => ({ id, kind: "logos", title: txt(), items: [] }),
  },
  faq: {
    kind: "faq",
    label: "FAQ",
    hint: "Questions and answers",
    icon: "?",
    group: "showcase",
    make: (id) => ({ id, kind: "faq", title: txt(), items: [{ q: txt(), a: txt() }] }),
  },
  contact: {
    kind: "contact",
    label: "Contact",
    hint: "Address, phone, e-mail, Zalo, hours",
    icon: "☎",
    group: "showcase",
    make: (id) => ({
      id,
      kind: "contact",
      title: txt(),
      address: txt(),
      phone: "",
      email: "",
      zalo: "",
      hours: txt(),
    }),
  },
  map: {
    kind: "map",
    label: "Map",
    hint: "Address with a Google Maps link",
    icon: "⌖",
    group: "showcase",
    make: (id) => ({ id, kind: "map", title: txt(), address: txt(), url: "" }),
  },
  courses: {
    kind: "courses",
    label: "Courses",
    hint: "The school's public courses, kept up to date by OGC",
    icon: "▧",
    group: "live",
    make: (id) => ({ id, kind: "courses", title: txt(), max: 6 }),
  },
  form: {
    kind: "form",
    label: "Enquiry form",
    hint: "Parents leave a name and phone; it lands in the admissions pipeline",
    icon: "✉",
    group: "live",
    make: (id) => ({
      id,
      kind: "form",
      title: txt("Đăng ký tư vấn", "Enquire"),
      text: txt(),
      interests: [],
      askGrade: true,
      button: txt("Gửi", "Send"),
      thanks: txt(
        "Cảm ơn anh/chị! Nhà trường sẽ liên hệ trong 1–2 ngày làm việc.",
        "Thank you! The school will contact you within 1–2 working days.",
      ),
    }),
  },
  events: {
    kind: "events",
    label: "Coming events",
    hint: "Open days, talks… with a link to register, kept up to date by OGC",
    icon: "📅",
    group: "live",
    make: (id) => ({ id, kind: "events", title: txt("Sự kiện sắp tới", "Coming events"), max: 3 }),
  },
  news: {
    kind: "news",
    label: "Latest news",
    hint: "The newest posts (all, or one category), kept up to date by OGC",
    icon: "✎",
    group: "live",
    make: (id) => ({
      id,
      kind: "news",
      title: txt("Tin tức", "News"),
      category: null,
      max: 3,
      style: "cards",
      more: true,
    }),
  },
};
export const SITE_BLOCK_KINDS = Object.keys(SITE_BLOCKS) as SiteBlockKind[];

export interface SiteDoc {
  v: 1;
  blocks: SiteBlock[];
}

// ── links and video ────────────────────────────────────────────────────────────────────────
export const SITE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** a link a block may carry; anything else is refused */
export function siteHrefOk(href: string): boolean {
  const h = href.trim();
  if (!h) return false;
  if (/^page:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(h)) return true;
  // WS-2: the news list, or one category of it
  if (/^news:(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(h)) return true;
  // WS-3: the events list
  if (h === "events:") return true;
  if (/^#[A-Za-z0-9_-]{1,40}$/.test(h)) return true;
  if (/^mailto:[^\s@<>"]+@[^\s@<>"]+$/.test(h)) return true;
  if (/^tel:\+?[0-9 ().-]{6,20}$/.test(h)) return true;
  try {
    const u = new URL(h);
    return u.protocol === "https:" && !u.username && !u.password;
  } catch {
    return false;
  }
}
/** a YouTube link → the video id (youtube.com / youtu.be, https only) */
export function youtubeIdOf(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const h = u.hostname.replace(/^(www|m)\./, "");
  let id: string | null = null;
  if (h === "youtu.be") id = u.pathname.slice(1);
  else if (h === "youtube.com" || h === "youtube-nocookie.com")
    id =
      u.searchParams.get("v") ??
      (u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/) ?? [])[1] ??
      null;
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}
/** a Google Maps link (https, google.com/maps, maps.google.com, maps.app.goo.gl, goo.gl/maps) */
export function mapsUrlOk(url: string): boolean {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "https:") return false;
    const h = u.hostname.replace(/^www\./, "");
    return (
      ((h === "google.com" || /^google\.[a-z.]+$/.test(h)) && u.pathname.startsWith("/maps")) ||
      h === "maps.google.com" ||
      h === "maps.app.goo.gl" ||
      (h === "goo.gl" && u.pathname.startsWith("/maps"))
    );
  } catch {
    return false;
  }
}

// ── light markup (shared by the server renderer and the editor preview) ──────────────────────
export type Inline =
  | { t: "text"; s: string }
  | { t: "b"; s: string }
  | { t: "i"; s: string }
  | { t: "a"; s: string; href: string };
export type Para = { t: "p"; inl: Inline[] } | { t: "ul"; items: Inline[][] };

/** **bold**, *italic*, [text](href) — href must pass siteHrefOk, else it stays text */
export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  const text = (x: string) => {
    const last = out[out.length - 1];
    if (last?.t === "text") last.s += x;
    else out.push({ t: "text", s: x });
  };
  const re = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\]\n]{1,200})\]\(([^)\s]{1,500})\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) text(s.slice(last, m.index));
    if (m[1] !== undefined) out.push({ t: "b", s: m[1] });
    else if (m[2] !== undefined) out.push({ t: "i", s: m[2] });
    else if (siteHrefOk(m[4]!)) out.push({ t: "a", s: m[3]!, href: m[4]! });
    else text(m[0]);
    last = m.index + m[0].length;
  }
  if (last < s.length) text(s.slice(last));
  return out;
}
/** paragraphs split by a blank line; consecutive "- " lines make a list */
export function parseMarkup(text: string): Para[] {
  const out: Para[] = [];
  for (const chunk of text.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = chunk.split("\n").filter((l) => l.trim());
    if (!lines.length) continue;
    let para: string[] = [];
    let list: string[] = [];
    const flushP = () => {
      if (para.length) out.push({ t: "p", inl: parseInline(para.join("\n")) });
      para = [];
    };
    const flushL = () => {
      if (list.length) out.push({ t: "ul", items: list.map(parseInline) });
      list = [];
    };
    for (const l of lines) {
      const li = l.match(/^\s*[-•]\s+(.*)$/);
      if (li) {
        flushP();
        list.push(li[1]!);
      } else {
        flushL();
        para.push(l);
      }
    }
    flushP();
    flushL();
  }
  return out;
}

// ── the site ───────────────────────────────────────────────────────────────────────────────
export interface SiteMenuItem {
  label: Txt;
  href: string;
  /** a dropdown: a short list under the item */
  children: { label: Txt; href: string }[];
  /** WS-6: a dropdown (the list above) or a mega menu (columns + a featured card) */
  style: "dropdown" | "mega";
  columns: SiteMenuColumn[];
  feature: SiteMenuFeature | null;
}
/** WS-6: a column of a mega menu */
export interface SiteMenuColumn {
  title: Txt;
  links: SiteLink[];
}
/** WS-6: the card at the right of a mega menu: written here, or the pinned (newest) news post, or
 *  the next event — kept up to date by OGC */
export type SiteMenuFeature =
  | { kind: "custom"; image: SiteImage | null; title: Txt; text: Txt; cta: SiteLink }
  | { kind: "news" }
  | { kind: "event" };
/** WS-6: a floating action bar (Enquire / Apply / Visit…): on the right on wide screens, along the
 *  bottom on phones */
export type SiteCtaIcon = "chat" | "apply" | "visit" | "call" | "calendar";
export interface SiteCtaBarItem extends SiteLink {
  icon: SiteCtaIcon;
}
/** WS-7: the look of the site, apart from its content. Fonts are the visitor's own (no web fonts:
 *  the site's CSP loads nothing from elsewhere), so each choice is a stack that reads Vietnamese. */
export type SiteFont = "system" | "serif" | "rounded" | "geometric";
export type SiteRadius = "square" | "soft" | "round";
export type SiteHeader = "light" | "dark" | "brand";
export interface SiteTheme {
  /** the preset it started from (null: none) */
  preset: string | null;
  font: SiteFont;
  radius: SiteRadius;
  header: SiteHeader;
}
export const DEFAULT_SITE_THEME: SiteTheme = {
  preset: null,
  font: "system",
  radius: "soft",
  header: "light",
};
export interface SiteStylePreset {
  key: string;
  name: Txt;
  note: Txt;
  primary: string;
  dark: string;
  font: SiteFont;
  radius: SiteRadius;
  header: SiteHeader;
}
/** WS-7: 5 looks (WS-10: International) a school can switch between at any time; the pages and the menu are untouched */
export const SITE_STYLE_PRESETS: SiteStylePreset[] = [
  {
    key: "academic",
    name: { vi: "Học thuật", en: "Academic" },
    note: {
      vi: "Xanh navy, tiêu đề có chân, góc vuông, header tối",
      en: "Navy, serif headings, square corners, dark header",
    },
    primary: "#1f4e8c",
    dark: "#0d2240",
    font: "serif",
    radius: "square",
    header: "dark",
  },
  {
    key: "international",
    name: { vi: "Quốc tế", en: "International" },
    note: {
      vi: "Đỏ và xanh navy, tiêu đề có chân, góc mềm, header tối",
      en: "Red and navy, serif headings, soft corners, dark header",
    },
    primary: "#b3122e",
    dark: "#0a2240",
    font: "serif",
    radius: "soft",
    header: "dark",
  },
  {
    key: "modern",
    name: { vi: "Hiện đại", en: "Modern" },
    note: {
      vi: "Xanh dương, chữ hình học, góc mềm, header sáng",
      en: "Blue, geometric type, soft corners, light header",
    },
    primary: "#2563eb",
    dark: "#0b1b3a",
    font: "geometric",
    radius: "soft",
    header: "light",
  },
  {
    key: "playful",
    name: { vi: "Vui tươi", en: "Playful" },
    note: {
      vi: "Cam san hô, chữ bo tròn, góc tròn, header sáng",
      en: "Coral, rounded type, round corners, light header",
    },
    primary: "#e4572e",
    dark: "#3d2316",
    font: "rounded",
    radius: "round",
    header: "light",
  },
  {
    key: "fresh",
    name: { vi: "Năng động", en: "Fresh" },
    note: {
      vi: "Xanh ngọc, chữ hình học, góc tròn, header màu thương hiệu",
      en: "Teal, geometric type, round corners, brand header",
    },
    primary: "#0f8b7f",
    dark: "#0b3532",
    font: "geometric",
    radius: "round",
    header: "brand",
  },
];

/** a menu item as stored before WS-6 (no style): a dropdown */
export function siteMenuItem(
  m: Partial<SiteMenuItem> & { label: Txt; href: string },
): SiteMenuItem {
  return {
    label: m.label,
    href: m.href,
    children: m.children ?? [],
    style: m.style === "mega" ? "mega" : "dropdown",
    columns: m.columns ?? [],
    feature: m.feature ?? null,
  };
}
/** WS-11: a column of links in the footer */
export interface SiteFooterColumn {
  title: Txt;
  links: SiteLink[];
}
/** WS-11: who runs the school, as the law asks a website to say */
export interface SiteLegal {
  company: Txt;
  taxId: string;
  address: Txt;
  hotline: string;
}
/** WS-10: the thin bar above the header: a line, the hotline, up to 3 links */
export interface SiteTopBar {
  text: Txt;
  phone: string;
  links: SiteLink[];
}
export interface SiteSettings {
  name: Txt;
  tagline: Txt;
  /** colours; null: the brand's */
  primary: string | null;
  dark: string | null;
  contact: { address: Txt; phone: string; email: string; zalo: string };
  social: {
    facebook: string;
    youtube: string;
    zalo: string;
    instagram: string;
    tiktok: string;
    /** WS-11 (older settings: "") */
    linkedin: string;
  };
  seo: { description: Txt; image: SiteImage | null };
  /** the page shown at /s/<school> */
  homeId: string | null;
  menu: SiteMenuItem[];
  menuCta: SiteLink | null;
  /** WS-6: up to 3 floating buttons; none: no bar */
  ctaBar: SiteCtaBarItem[];
  /** WS-10: a thin bar above the header (hotline, a few links); null: none */
  topBar: SiteTopBar | null;
  /** WS-7: the look (font of the headings, corners, header); colours stay in primary / dark */
  theme: SiteTheme;
  footer: Txt;
  /** WS-11: up to 4 columns of links in the footer; none: the footer as before */
  footerColumns: SiteFooterColumn[];
  /** WS-11: the legal line at the very bottom (company, tax code, address, hotline); null: none */
  legal: SiteLegal | null;
  /** English pages on */
  english: boolean;
  /** visitors see the site (off: only staff preview) */
  live: boolean;
}
export type SitePageStatus = "draft" | "published" | "changed";
/** WS-2: a page of the site, or a news post */
export type SitePageKind = "page" | "post" | "event";
export interface SiteCategory {
  id: string;
  slug: string;
  name: Txt;
}
/** the news list's address: /s/<school>/tin-tuc (Vietnamese), /s/<school>/en/news (English) */
export const SITE_NEWS_PATH: Record<SiteLang, string> = { vi: "tin-tuc", en: "news" };
/** page addresses the site keeps for itself */
export const SITE_EVENTS_PATH: Record<SiteLang, string> = { vi: "su-kien", en: "events" };
export const SITE_RESERVED = ["en", "tin-tuc", "news", "su-kien", "events", "sitemap-xml", "rss"];
export const SITE_NEWS_PER_PAGE = 12;
export interface SitePageSummary {
  id: string;
  kind: SitePageKind;
  slug: string;
  title: Txt;
  /** posts: the category, the date shown, pinned at the top */
  categoryId: string | null;
  postDate: string | null;
  pinned: boolean;
  /** WS-3: events: when, and the registrations (people, the waiting list) */
  event: { startsAt: string; capacity: number | null; registered: number; waitlist: number } | null;
  status: SitePageStatus;
  version: number | null;
  updatedBy: string;
  updatedAt: string;
  home: boolean;
  /** WS-5: waiting for a publisher, or sent back with a note */
  review: SiteReview | null;
}
/** WS-5 (owner 31/12, like Course Studio): editors send a draft for review; a publisher (another
 *  person) publishes it or asks for changes with a note. While in review the draft is locked. */
export interface SiteReview {
  state: "review" | "changes";
  by: string;
  at: string;
  note: string | null;
}
export type SiteReviewAction = "submitted" | "withdrawn" | "approved" | "changes" | "unpublished";
export interface SiteReviewEvent {
  action: SiteReviewAction;
  by: string;
  at: string;
  version: number | null;
  note: string | null;
}
export interface SiteView {
  /** the school's public address; null: set it on the Brand page first */
  slug: string | null;
  settings: SiteSettings;
  pages: SitePageSummary[];
  /** WS-2: news categories */
  categories: SiteCategory[];
  /** WS-3: what an enquiry or a registration may land on in the pipeline */
  catalog: { code: string; name: string }[];
  centers: { id: string; name: string }[];
  /** the brand's colours and logo (defaults) */
  brand: { primary: string | null; accent: string | null; hasLogo: boolean; name: string };
  /** WS-5: write drafts, send them for review (brand:manage) */
  canEdit: boolean;
  /** WS-5: publish, ask for changes, hide pages, change the menu, settings and categories
   *  (site:publish) — what visitors see at once */
  canPublish: boolean;
  /** WS-4: the school's primary own domain (sna.edu.vn), when it is set; null: /s/<school> */
  domain: string | null;
}

/** WS-4: a school's own domain */
export interface SiteDomain {
  host: string;
  /** the TXT record that proves the domain is the school's */
  txt: { name: string; value: string };
  verifiedAt: string | null;
  primary: boolean;
  createdAt: string;
}
/** WS-4: what OGC found in the DNS (and on https) for a domain */
export interface SiteDomainCheck {
  host: string;
  txt: {
    ok: boolean;
    found: string[];
    /** the record sits at this name instead (a DNS panel
     *  that adds the domain to a full name: _ogc.new.sna.edu.vn.sna.edu.vn) */ misplaced?: string;
  };
  /** the name's addresses (CNAMEs followed) against the server's */
  dns: { ok: boolean; found: string[] };
  /** https://<host> answers as this school's site (asked only when making it primary) */
  https?: { ok: boolean; reason?: string };
  /** another school already holds this name, verified */
  taken?: boolean;
}
export interface SiteDomainsView {
  domains: SiteDomain[];
  /** where the names must point: an A record to one of the ips (apex), or a CNAME to host */
  target: { host: string; ips: string[] };
  /** /s/<school> on OGC (always works) */
  slug: string | null;
}
export const SITE_DOMAIN_MAX = 3;
/** WS-4: a domain as the school types it (https://www.sna.edu.vn/…, SNA.edu.vn.) → the host
 *  (lower case, punycode), or null when it is not a public domain name OGC can serve */
export function siteHost(raw: string): string | null {
  let h = raw.trim().toLowerCase();
  if (!h || h.length > 300) return null;
  try {
    h = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(h) ? h : `https://${h}`).hostname;
  } catch {
    return null;
  }
  h = h.replace(/\.$/, "");
  if (
    h.length < 4 ||
    h.length > 253 ||
    !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(h)
  )
    return null;
  // OGC's own names and names that are never a school's website
  if (/(^|\.)(eduos\.vn|localhost|local|internal|example|invalid|test)$/.test(h)) return null;
  return h;
}
/** WS-3: an event (open day, admissions talk…) with registration */
export interface SiteEventFields {
  /** ISO times */
  startsAt: string;
  endsAt: string;
  venue: Txt;
  /** places; null: no limit. When full, registrations go on a waiting list */
  capacity: number | null;
  open: boolean;
  /** registration closes then (ISO); null: when the event starts */
  closesAt: string | null;
  /** also add each registration to the admissions pipeline, for this catalog course */
  leadCourse: string | null;
  askGrade: boolean;
}
export const SITE_EVENT_CONSENT = "event-v1";
export const SITE_FORM_CONSENT = "enquiry-v1";
export type SiteRegistrationStatus = "registered" | "waitlist" | "attended" | "cancelled";
export interface SiteRegistration {
  id: string;
  parentName: string;
  phone: string;
  email: string | null;
  learnerName: string;
  grade: string | null;
  guests: number;
  note: string | null;
  status: SiteRegistrationStatus;
  leadId: string | null;
  createdAt: string;
}
export interface SiteRegistrations {
  event: { id: string; title: Txt; startsAt: string; capacity: number | null };
  registrations: SiteRegistration[];
  /** registrations are erased then (12 months after the event) */
  eraseOn: string;
}
export interface SitePostFields {
  categoryId: string | null;
  /** the date shown (YYYY-MM-DD); empty: the day of the first publishing */
  postDate: string | null;
  cover: SiteImage | null;
  excerpt: Txt;
  pinned: boolean;
  /** WS-3: events only */
  event: SiteEventFields | null;
}
export interface SitePage extends SitePostFields {
  id: string;
  kind: SitePageKind;
  slug: string;
  title: Txt;
  description: Txt;
  shareImage: SiteImage | null;
  doc: SiteDoc;
  rev: number;
  status: SitePageStatus;
  version: number | null;
  updatedBy: string;
  updatedAt: string;
  versions: { version: number; by: string; at: string }[];
  /** WS-5 */
  review: SiteReview | null;
  reviews: SiteReviewEvent[];
  /** why the viewer may not publish this draft now (null: they may) */
  publishBlock: string | null;
}
export interface SitePageInput extends SitePostFields {
  slug: string;
  title: Txt;
  description: Txt;
  shareImage: SiteImage | null;
  doc: SiteDoc;
  rev: number;
}

/** what a block lacks: shown in the editor; on publishing, "error" blocks stop it */
export function siteBlockIssue(b: SiteBlock): { level: "error" | "empty"; text: string } | null {
  const has = (t: Txt) => !!(t.vi.trim() || t.en.trim());
  const empty = (text: string) => ({ level: "empty" as const, text });
  const error = (text: string) => ({ level: "error" as const, text });
  switch (b.kind) {
    case "heading":
      return has(b.text) ? null : empty("Empty: it will not show");
    case "text":
      return has(b.text) || richHas(b.rich?.vi) || richHas(b.rich?.en)
        ? null
        : empty("Empty: it will not show");
    case "callout":
      return has(b.title) || has(b.text) ? null : empty("Empty: it will not show");
    case "image":
      return b.image ? null : empty("No image: it will not show");
    case "video":
      return youtubeIdOf(b.url) ? null : error("Needs a YouTube link");
    case "hero":
      return has(b.title) ? null : error("Needs a title");
    case "image_text":
      return has(b.title) || has(b.text) ? null : empty("Empty: it will not show");
    case "columns":
      return b.items.some((x) => has(x.title) || has(x.text))
        ? null
        : empty("Empty: it will not show");
    case "cards":
      return b.items.some((x) => has(x.title) || x.image) ? null : empty("Empty: it will not show");
    case "stats":
      return b.items.some((x) => x.value.trim()) ? null : empty("Add at least one number");
    case "gallery":
      return b.items.some((x) => x.image) ? null : empty("Add at least one photo");
    case "testimonial":
      return b.items.some((x) => has(x.quote)) ? null : empty("Add at least one quote");
    case "logos":
      return b.items.some((x) => x.image) ? null : empty("Add at least one logo");
    case "faq":
      return b.items.some((x) => has(x.q) && has(x.a))
        ? null
        : empty("Add a question with an answer");
    case "cta_band":
      return has(b.title) && b.button && siteHrefOk(b.button.href)
        ? null
        : error("Needs a title and a button with a link");
    case "button":
      return has(b.button.label) && siteHrefOk(b.button.href)
        ? null
        : error("Needs a label and a link");
    case "contact":
      return has(b.address) || b.phone || b.email || b.zalo
        ? null
        : empty("Empty: it will not show");
    case "map":
      return mapsUrlOk(b.url) ? null : error("Needs a Google Maps link");
    case "form":
      return b.interests.some((x) => (x.label.vi.trim() || x.label.en.trim()) && x.course)
        ? null
        : error("Add at least one interest with its course");
    case "divider":
    case "courses":
    case "news":
    case "events":
      return null;
  }
}

// ── WS-9: the WordPress importer ───────────────────────────────────────────────────────────
export interface SiteWpCheck {
  ok: true;
  /** the site's name and address as WordPress gives them */
  name: string;
  source: string;
  posts: number;
  categories: { id: number; name: string; count: number }[];
  /** WS-9b: pictures can be kept on the school's Shared Drive */
  drive: boolean;
}
/** WS-9b: what to import: the categories (each to a news category of this website, by name —
 *  categories given the same name are merged), the pictures, the language of unmarked posts */
export interface SiteWpStart {
  url: string;
  /** the language of posts whose address has no /vi/ or /en/ (/kr/, /ko/: left out) */
  lang: SiteLang;
  images: "none" | "covers" | "all";
  categories: { id: number; target: string }[];
}
export interface SiteWpRedirect {
  /** the path in the old site */
  from: string;
  kind: "post" | "category";
  title: string;
  /** the address in this website (relative), or null while the post is not published */
  to: string | null;
}
export interface SiteWpView {
  job: {
    source: string;
    lang: SiteLang;
    status: "running" | "done";
    total: number;
    imported: number;
    images: number;
    /** WS-9b: posts left out (another language) */
    skipped: number;
    imageMode: "none" | "covers" | "all";
    warnings: { what: string; reason: string }[];
    startedBy: string;
    startedAt: string;
  } | null;
  redirects: SiteWpRedirect[];
  /** the website's public address (for the redirect files) */
  slug: string | null;
}
