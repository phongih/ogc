/*
 * WS-8 (owner 31/12): long text of the website (the text block, so news posts and event pages) is
 * written in a Tiptap editor and kept as its ProseMirror JSON — never HTML. The server accepts only
 * the nodes and marks below (anything else is refused; unknown attributes are dropped) and renders
 * the HTML itself, escaped. One document per language, so a later per-node rewrite or VI↔EN
 * translation can walk the same tree.
 *
 * Text blocks saved before keep their light markup (Txt) and render as before; opening one in the
 * editor converts it (markupToRich), and the plain text is kept beside the document (richToText)
 * for the empty-block checks, previews and search.
 */
import { parseMarkup, type Inline, type SiteImage, type SiteLang, type Txt } from "./site.js";

export type RichMark =
  | { type: "bold" }
  | { type: "italic" }
  | { type: "underline" }
  | { type: "link"; attrs: { href: string } };
export type RichInline = { type: "text"; text: string; marks?: RichMark[] } | { type: "hardBreak" };
export type RichListItem = { type: "listItem"; content: RichBlock[] };
export type RichBlock =
  | { type: "paragraph"; content?: RichInline[] }
  | { type: "heading"; attrs: { level: 2 | 3 }; content?: RichInline[] }
  | { type: "bulletList"; content: RichListItem[] }
  | { type: "orderedList"; attrs?: { start: number }; content: RichListItem[] }
  | { type: "blockquote"; content: RichBlock[] }
  | { type: "image"; attrs: { image: SiteImage; alt: string } };
export interface SiteRich {
  type: "doc";
  content: RichBlock[];
}
/** a text block's documents, one per language (null: none — the light-markup text is used) */
export type SiteRichTxt = Record<SiteLang, SiteRich | null>;

export const SITE_RICH_LIMITS = { nodes: 3000, text: 30000, depth: 6 } as const;

/** the plain text of a document (paragraphs apart, list items as "- ") */
export function richToText(d: SiteRich | null | undefined): string {
  if (!d) return "";
  const inl = (xs: RichInline[] | undefined) =>
    (xs ?? []).map((x) => (x.type === "text" ? x.text : "\n")).join("");
  const blocks = (bs: RichBlock[], prefix = ""): string[] =>
    bs.flatMap((b): string[] => {
      switch (b.type) {
        case "paragraph":
        case "heading":
          return [prefix + inl(b.content)];
        case "bulletList":
        case "orderedList":
          return b.content.flatMap((li) => blocks(li.content, "- "));
        case "blockquote":
          return blocks(b.content, prefix);
        case "image":
          return b.attrs.alt ? [prefix + b.attrs.alt] : [];
      }
    });
  return blocks(d.content)
    .filter((x) => x.trim())
    .join("\n\n");
}

/** something to show (text or a picture) */
export function richHas(d: SiteRich | null | undefined): boolean {
  if (!d) return false;
  const any = (bs: RichBlock[]): boolean =>
    bs.some((b) =>
      b.type === "image"
        ? true
        : b.type === "paragraph" || b.type === "heading"
          ? (b.content ?? []).some((x) => x.type === "text" && x.text.trim())
          : b.type === "blockquote"
            ? any(b.content)
            : b.content.some((li) => any(li.content)),
    );
  return any(d.content);
}

/** the light markup of a text saved before WS-8, as a document */
export function markupToRich(text: string): SiteRich {
  const inl = (xs: Inline[]): RichInline[] =>
    xs.flatMap((x): RichInline[] => {
      const marks: RichMark[] =
        x.t === "b"
          ? [{ type: "bold" }]
          : x.t === "i"
            ? [{ type: "italic" }]
            : x.t === "a"
              ? [{ type: "link", attrs: { href: x.href } }]
              : [];
      return x.s
        .split("\n")
        .flatMap((part, i): RichInline[] => [
          ...(i ? [{ type: "hardBreak" } as const] : []),
          ...(part
            ? [{ type: "text" as const, text: part, ...(marks.length ? { marks } : {}) }]
            : []),
        ]);
    });
  return {
    type: "doc",
    content: parseMarkup(text).map((p): RichBlock =>
      p.t === "p"
        ? { type: "paragraph", content: inl(p.inl) }
        : {
            type: "bulletList",
            content: p.items.map((i) => ({
              type: "listItem",
              content: [{ type: "paragraph", content: inl(i) }],
            })),
          },
    ),
  };
}

/** the document a visitor reading `lang` gets, or null for the light-markup text (as inLang:
 *  an empty English falls back to Vietnamese) */
export function richIn(b: { text: Txt; rich?: SiteRichTxt }, lang: SiteLang): SiteRich | null {
  const own = b.rich?.[lang] ?? null;
  if (own && richHas(own)) return own;
  if (b.text[lang].trim()) return null;
  const other: SiteLang = lang === "en" ? "vi" : "en";
  const alt = b.rich?.[other] ?? null;
  return alt && richHas(alt) ? alt : null;
}
