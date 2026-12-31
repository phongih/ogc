/*
 * WS-9: WordPress post HTML → WS-8 documents (ProseMirror JSON). The HTML is only read here and
 * thrown away: what is kept is a document of the closed set of nodes the website accepts —
 * paragraphs, H2 / H3, lists, quotes, pictures, bold / italic / underline / safe links. Scripts,
 * styles, forms, embeds and unknown wrappers are dropped (their text kept when it is text);
 * WordPress shortcodes left in the content ([caption], [vc_row]…) are removed.
 */
import { parseFragment } from "parse5";
import {
  SITE_RICH_LIMITS,
  siteHrefOk,
  type RichBlock,
  type RichInline,
  type RichMark,
  type SiteImage,
  type SiteRich,
} from "@ogc/contracts";

type Node = {
  nodeName: string;
  tagName?: string;
  value?: string;
  attrs?: { name: string; value: string }[];
  childNodes?: Node[];
  content?: Node;
};
const attr = (n: Node, k: string) => n.attrs?.find((a) => a.name === k)?.value ?? null;
const kids = (n: Node): Node[] => n.content?.childNodes ?? n.childNodes ?? [];

const SHORTCODE =
  /\[\/?((?:caption|gallery|embed|video|audio|playlist|row|column\w*|button|tabs?|tab_item|accordion\w*|toggle|section|divider|spacer|icon|contact-form-7|vc_\w+|et_pb_\w+|su_\w+|fusion_\w+|av_\w+|wp_\w+|elementor\w*|fl_\w+))(?:\s[^\]]*)?\]/gi;
/** WordPress shortcodes that were not turned into HTML */
export const stripShortcodes = (html: string) => html.replace(SHORTCODE, "");

/** an image of the post: the address it is known by, and the sizes to try (largest first) */
export interface WpImage {
  key: string;
  candidates: string[];
  alt: string;
}
const abs = (u: string, base: string): string | null => {
  try {
    return new URL(u, base).toString();
  } catch {
    return null;
  }
};
/** the sizes of an <img>: srcset entries up to 1600px wide (largest first), then src */
function imageOf(n: Node, base: string): WpImage | null {
  const src = attr(n, "src") ?? attr(n, "data-src") ?? attr(n, "data-lazy-src");
  if (!src || src.startsWith("data:")) return null;
  const key = abs(src, base);
  if (!key) return null;
  const set = (attr(n, "srcset") ?? attr(n, "data-srcset") ?? "")
    .split(",")
    .map((s) => s.trim().split(/\s+/))
    .map(([u, w]) => ({ u: u ? abs(u, base) : null, w: Number((w ?? "").replace(/w$/, "")) || 0 }))
    .filter((x): x is { u: string; w: number } => !!x.u && x.w > 0 && x.w <= 1600)
    .sort((a, b) => b.w - a.w)
    .map((x) => x.u);
  return {
    key,
    candidates: [...new Set([...set, key])].filter((u) => /^https:\/\//.test(u)),
    alt: (attr(n, "alt") ?? "").slice(0, 200),
  };
}

/** every picture of a post's HTML, in order */
export function imagesOfHtml(html: string, base: string): WpImage[] {
  const out: WpImage[] = [];
  const walk = (n: Node) => {
    if (n.nodeName === "img") {
      const i = imageOf(n, base);
      if (i && !out.some((x) => x.key === i.key)) out.push(i);
    }
    for (const k of kids(n)) walk(k);
  };
  walk(parseFragment(stripShortcodes(html)) as unknown as Node);
  return out;
}

/** the plain text of some HTML (titles, excerpts) */
export function htmlText(html: string): string {
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeName === "#text") parts.push(n.value ?? "");
    else if (!["script", "style", "noscript"].includes(n.nodeName)) kids(n).forEach(walk);
    if (["p", "br", "li", "div", "h1", "h2", "h3", "h4"].includes(n.nodeName)) parts.push(" ");
  };
  walk(parseFragment(stripShortcodes(html)) as unknown as Node);
  return parts.join("").replace(/\s+/g, " ").trim();
}

const DROP = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "form",
  "input",
  "button",
  "select",
  "textarea",
  "svg",
  "canvas",
  "object",
  "embed",
  "head",
  "meta",
  "link",
]);
const BLOCKISH = new Set([
  "div",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "aside",
  "center",
  "nav",
  "figcaption",
  "details",
  "summary",
  "dl",
  "dd",
  "dt",
  "address",
  "body",
  "html",
]);
type Piece = RichInline | { type: "__img"; node: Node };

/**
 * HTML → documents (more than one when the text is longer than one document may be). `images`
 * maps an image's key to the site image it became (missing / null: left out).
 */
export function htmlToRich(
  html: string,
  base: string,
  images: Map<string, SiteImage | null>,
): SiteRich[] {
  const link = (href: string | null): string | null => {
    if (!href) return null;
    const h = href.trim();
    if (/^(mailto:|tel:)/i.test(h)) return siteHrefOk(h) ? h : null;
    const u = abs(h, base);
    return u && siteHrefOk(u) ? u : null;
  };
  const inline = (n: Node, marks: RichMark[]): Piece[] => {
    if (n.nodeName === "#text") {
      const t = (n.value ?? "").replace(/\s+/g, " ");
      return t ? [{ type: "text", text: t, ...(marks.length ? { marks } : {}) }] : [];
    }
    if (n.nodeName === "#comment" || DROP.has(n.nodeName)) return [];
    if (n.nodeName === "br") return [{ type: "hardBreak" }];
    if (n.nodeName === "img") return [{ type: "__img", node: n }];
    const add = (m: RichMark) => (marks.some((x) => x.type === m.type) ? marks : [...marks, m]);
    let next = marks;
    if (n.nodeName === "strong" || n.nodeName === "b") next = add({ type: "bold" });
    else if (n.nodeName === "em" || n.nodeName === "i" || n.nodeName === "cite")
      next = add({ type: "italic" });
    else if (n.nodeName === "u" || n.nodeName === "ins") next = add({ type: "underline" });
    else if (n.nodeName === "a") {
      const h = link(attr(n, "href"));
      if (h)
        next = [...marks.filter((m) => m.type !== "link"), { type: "link", attrs: { href: h } }];
    }
    return kids(n).flatMap((k) => inline(k, next));
  };
  /** adjacent texts with the same marks joined; spaces trimmed at the ends; long texts split */
  const tidy = (xs: RichInline[]): RichInline[] => {
    const out: RichInline[] = [];
    for (const x of xs) {
      const last = out[out.length - 1];
      if (
        x.type === "text" &&
        last?.type === "text" &&
        JSON.stringify(last.marks ?? []) === JSON.stringify(x.marks ?? [])
      )
        out[out.length - 1] = { ...last, text: last.text + x.text };
      else out.push({ ...x });
    }
    while (out[0]?.type === "hardBreak") out.shift();
    while (out[out.length - 1]?.type === "hardBreak") out.pop();
    const f = out[0];
    if (f?.type === "text") out[0] = { ...f, text: f.text.replace(/^\s+/, "") };
    const l = out[out.length - 1];
    if (l?.type === "text") out[out.length - 1] = { ...l, text: l.text.replace(/\s+$/, "") };
    return out
      .filter((x) => x.type !== "text" || x.text.length > 0)
      .flatMap((x) =>
        x.type === "text" && x.text.length > 4000
          ? (x.text.match(/[\s\S]{1,4000}/g) ?? []).map((t) => ({ ...x, text: t }))
          : [x],
      )
      .slice(0, 500);
  };
  const hasText = (xs: RichInline[]) => xs.some((x) => x.type === "text" && x.text.trim());
  const picture = (n: Node): RichBlock | null => {
    const i = imageOf(n, base);
    const img = i ? images.get(i.key) : null;
    return img ? { type: "image", attrs: { image: img, alt: i!.alt } } : null;
  };
  const blocks = (nodes: Node[], depth: number): RichBlock[] => {
    const out: RichBlock[] = [];
    let buf: RichInline[] = [];
    const flush = () => {
      const t = tidy(buf);
      if (hasText(t)) out.push({ type: "paragraph", content: t });
      buf = [];
    };
    const push = (ps: Piece[]) => {
      for (const p of ps) {
        if (p.type === "__img") {
          flush();
          const b = picture(p.node);
          if (b) out.push(b);
        } else buf.push(p);
      }
    };
    for (const n of nodes) {
      const tag = n.nodeName;
      if (tag === "#text" || tag === "#comment") {
        push(inline(n, []));
        continue;
      }
      if (DROP.has(tag)) continue;
      if (tag === "p" || BLOCKISH.has(tag)) {
        flush();
        out.push(...blocks(kids(n), depth));
        continue;
      }
      if (/^h[1-6]$/.test(tag)) {
        flush();
        const t = tidy(inline(n, []).filter((p): p is RichInline => p.type !== "__img"));
        if (hasText(t))
          out.push({
            type: "heading",
            attrs: { level: tag === "h1" || tag === "h2" ? 2 : 3 },
            content: t,
          });
        continue;
      }
      if (tag === "ul" || tag === "ol") {
        flush();
        const items = kids(n)
          .filter((k) => k.nodeName === "li")
          .map((li) => {
            const inner =
              depth >= SITE_RICH_LIMITS.depth - 2
                ? [
                    {
                      type: "paragraph" as const,
                      content: tidy(
                        inline(li, []).filter((p): p is RichInline => p.type !== "__img"),
                      ),
                    },
                  ]
                : blocks(kids(li), depth + 2);
            const content = inner.slice(0, 20);
            if (content[0]?.type !== "paragraph") content.unshift({ type: "paragraph" });
            return { type: "listItem" as const, content };
          })
          .filter(
            (li) =>
              li.content.length > 1 ||
              hasText((li.content[0] as { content?: RichInline[] }).content ?? []),
          )
          .slice(0, 100);
        if (items.length) {
          const start = Number(attr(n, "start"));
          out.push(
            tag === "ul"
              ? { type: "bulletList", content: items }
              : {
                  type: "orderedList",
                  ...(Number.isInteger(start) && start > 1 && start <= 10000
                    ? { attrs: { start } }
                    : {}),
                  content: items,
                },
          );
        }
        continue;
      }
      if (tag === "blockquote") {
        flush();
        const inner = depth >= SITE_RICH_LIMITS.depth - 1 ? [] : blocks(kids(n), depth + 1);
        if (inner.length) out.push({ type: "blockquote", content: inner.slice(0, 50) });
        continue;
      }
      if (tag === "figure") {
        flush();
        const cap = kids(n).find((k) => k.nodeName === "figcaption");
        const capText = cap ? (htmlTextOf(cap) ?? "") : "";
        const inner = blocks(
          kids(n).filter((k) => k.nodeName !== "figcaption"),
          depth,
        ).map((b) =>
          b.type === "image" && !b.attrs.alt && capText
            ? { ...b, attrs: { ...b.attrs, alt: capText.slice(0, 200) } }
            : b,
        );
        out.push(...inner);
        if (capText && !inner.some((b) => b.type === "image"))
          out.push({
            type: "paragraph",
            content: [{ type: "text", text: capText.slice(0, 4000) }],
          });
        continue;
      }
      if (tag === "iframe" || tag === "video" || tag === "audio") {
        flush();
        const src = link(attr(n, "src"));
        if (src && /youtube|youtu\.be|vimeo/.test(src))
          out.push({
            type: "paragraph",
            content: [
              { type: "text", text: "Video", marks: [{ type: "link", attrs: { href: src } }] },
            ],
          });
        continue;
      }
      if (tag === "table") {
        flush();
        const rows: Node[] = [];
        const find = (x: Node) => {
          for (const k of kids(x)) {
            if (k.nodeName === "tr") rows.push(k);
            else find(k);
          }
        };
        find(n);
        for (const r of rows) {
          const cells = kids(r)
            .filter((k) => k.nodeName === "td" || k.nodeName === "th")
            .map((k) => htmlTextOf(k) ?? "")
            .filter(Boolean);
          if (cells.length)
            out.push({
              type: "paragraph",
              content: [{ type: "text", text: cells.join(" | ").slice(0, 4000) }],
            });
        }
        continue;
      }
      if (tag === "hr") {
        flush();
        continue;
      }
      if (tag === "pre") {
        flush();
        const t = htmlTextOf(n);
        if (t) out.push({ type: "paragraph", content: [{ type: "text", text: t.slice(0, 4000) }] });
        continue;
      }
      if (tag === "img") {
        flush();
        const b = picture(n);
        if (b) out.push(b);
        continue;
      }
      push(inline(n, []));
    }
    flush();
    return out;
  };
  const top = blocks(kids(parseFragment(stripShortcodes(html)) as unknown as Node), 1);
  // one document holds at most so many nodes / characters / top-level blocks: split the rest
  const size = (v: unknown): { nodes: number; chars: number } => {
    let nodes = 0;
    let chars = 0;
    const walk = (x: unknown) => {
      if (!x || typeof x !== "object") return;
      const o = x as { text?: string; content?: unknown[] };
      nodes++;
      if (typeof o.text === "string") chars += o.text.length;
      for (const k of o.content ?? []) walk(k);
    };
    walk(v);
    return { nodes, chars };
  };
  const docs: SiteRich[] = [];
  let cur: RichBlock[] = [];
  let n = 0;
  let ch = 0;
  for (const b of top) {
    const s = size(b);
    if (
      cur.length &&
      (cur.length >= 400 ||
        n + s.nodes > SITE_RICH_LIMITS.nodes - 10 ||
        ch + s.chars > SITE_RICH_LIMITS.text)
    ) {
      docs.push({ type: "doc", content: cur });
      cur = [];
      n = 0;
      ch = 0;
    }
    cur.push(b);
    n += s.nodes;
    ch += s.chars;
  }
  if (cur.length) docs.push({ type: "doc", content: cur });
  return docs;
}
function htmlTextOf(n: Node): string | null {
  const parts: string[] = [];
  const walk = (x: Node) => {
    if (x.nodeName === "#text") parts.push(x.value ?? "");
    else if (!DROP.has(x.nodeName)) kids(x).forEach(walk);
    if (x.nodeName === "br") parts.push(" ");
  };
  walk(n);
  const t = parts.join("").replace(/\s+/g, " ").trim();
  return t || null;
}

/** an address in the old site, as the redirect table keeps it: the path, decoded, lower case, no
 *  trailing slash ("/" for the root); WordPress's plain permalinks keep their ?p= / ?cat= */
export function oldPath(link: string): string | null {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  let p: string;
  try {
    p = decodeURIComponent(u.pathname);
  } catch {
    p = u.pathname;
  }
  p = p.toLowerCase().replace(/\/+$/, "") || "/";
  const q = ["p", "page_id", "cat"].find((k) => u.searchParams.get(k));
  const out = q ? `${p}?${q}=${u.searchParams.get(q)}` : p;
  return out.length <= 500 ? out : null;
}

/** a page address from any text (Vietnamese marks removed) */
export function slugify(s: string, max = 60): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
}
