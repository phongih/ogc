/*
 * WS-1: checking what the editor sends — every block kind of SITE_BLOCKS with its exact shape
 * (unknown kinds and fields are refused), texts trimmed and bounded, links and images checked.
 * Library images must be the school's own; Unsplash photos must come from images.unsplash.com.
 */
import { z } from "zod";
import {
  SITE_BLOCK_KINDS,
  SITE_LIMITS as L,
  DEFAULT_SITE_THEME,
  siteHrefOk,
  SITE_RICH_LIMITS,
  SITE_STAT_ICONS,
  type RichBlock,
  type RichListItem,
  type SiteBlock,
  type SiteDoc,
  type SiteImage,
  type SiteSettings,
} from "@ogc/contracts";

const S = (max: number) =>
  z
    .string()
    .max(max * 2)
    .transform((s) =>
      s
        // eslint-disable-next-line no-control-regex -- strip control characters from typed text
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
        .trim()
        .slice(0, max),
    );
export const Txt = (max: number = L.short) => z.object({ vi: S(max), en: S(max) }).strict();
const Href = z
  .string()
  .max(600)
  .transform((s) => s.trim())
  .refine((s) => s === "" || siteHrefOk(s), "bad link");
const Link = z.object({ label: Txt(), href: Href }).strict();
const isUnsplash = (u: string, host: string) => {
  try {
    const x = new URL(u);
    return x.protocol === "https:" && x.hostname === host;
  } catch {
    return false;
  }
};
export const Image = z.union([
  z.object({ kind: z.literal("media"), id: z.string().uuid() }).strict(),
  // WS-9b: a picture on the school's Shared Drive
  z.object({ kind: z.literal("drive"), id: z.string().uuid() }).strict(),
  z
    .object({
      kind: z.literal("unsplash"),
      url: z
        .string()
        .max(600)
        .refine((u) => isUnsplash(u, "images.unsplash.com")),
      photoUrl: z
        .string()
        .max(600)
        .refine((u) => isUnsplash(u, "unsplash.com")),
      author: z
        .object({
          name: S(120),
          profileUrl: z
            .string()
            .max(600)
            .refine((u) => isUnsplash(u, "unsplash.com")),
        })
        .strict(),
    })
    .strict(),
]);
const Img = Image.nullable();
const base = {
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  bg: z.enum(["white", "light", "dark", "brand"]).optional(),
  hide: z.enum(["mobile", "desktop"]).optional(),
};
const list = <T extends z.ZodTypeAny>(t: T, max: number = L.items) => z.array(t).max(max);
const align = z.enum(["left", "center"]);

// ── WS-8: Tiptap (ProseMirror) documents — a closed set of nodes and marks; unknown attributes
// (a link's target / rel / class, a list's type…) are dropped, unknown nodes refused ─────────
const RichHref = z
  .string()
  .max(500)
  .refine((h) => siteHrefOk(h));
const RichMarkZ = z.discriminatedUnion("type", [
  z.object({ type: z.literal("bold") }).strip(),
  z.object({ type: z.literal("italic") }).strip(),
  z.object({ type: z.literal("underline") }).strip(),
  z.object({ type: z.literal("link"), attrs: z.object({ href: RichHref }).strip() }).strip(),
]);
const RichInlineZ = z.union([
  z
    .object({
      type: z.literal("text"),
      text: z.string().min(1).max(5000),
      marks: z.array(RichMarkZ).max(4).optional(),
    })
    .strip(),
  z.object({ type: z.literal("hardBreak") }).strip(),
]);
const inlines = z.array(RichInlineZ).max(500).optional();
const RichBlockZ: z.ZodType<RichBlock> = z.lazy(() =>
  z.union([
    z.object({ type: z.literal("paragraph"), content: inlines }).strip(),
    z
      .object({
        type: z.literal("heading"),
        attrs: z.object({ level: z.union([z.literal(2), z.literal(3)]) }).strip(),
        content: inlines,
      })
      .strip(),
    z
      .object({ type: z.literal("bulletList"), content: z.array(RichItemZ).min(1).max(100) })
      .strip(),
    z
      .object({
        type: z.literal("orderedList"),
        attrs: z
          .object({ start: z.number().int().min(0).max(10000) })
          .strip()
          .optional(),
        content: z.array(RichItemZ).min(1).max(100),
      })
      .strip(),
    z
      .object({ type: z.literal("blockquote"), content: z.array(RichBlockZ).min(1).max(50) })
      .strip(),
    z
      .object({
        type: z.literal("image"),
        attrs: z.object({ image: Image, alt: z.string().max(200).default("") }).strip(),
      })
      .strip(),
  ]),
) as z.ZodType<RichBlock>;
const RichItemZ: z.ZodType<RichListItem> = z.lazy(() =>
  z.object({ type: z.literal("listItem"), content: z.array(RichBlockZ).min(1).max(20) }).strip(),
) as z.ZodType<RichListItem>;
/** a whole document, with the size limits (nodes, text, depth) */
export const RichDoc = z
  .object({ type: z.literal("doc"), content: z.array(RichBlockZ).max(400) })
  .strip()
  .superRefine((d, ctx) => {
    let nodes = 0;
    let chars = 0;
    let deep = 0;
    const walk = (v: unknown, depth: number) => {
      if (!v || typeof v !== "object") return;
      const o = v as { content?: unknown[]; text?: string };
      nodes++;
      deep = Math.max(deep, depth);
      if (typeof o.text === "string") chars += o.text.length;
      for (const x of o.content ?? []) walk(x, depth + 1);
    };
    walk(d, 0);
    if (
      nodes > SITE_RICH_LIMITS.nodes ||
      chars > SITE_RICH_LIMITS.text ||
      deep > SITE_RICH_LIMITS.depth + 2
    )
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "too_large" });
  });

const BLOCK: Record<SiteBlock["kind"], z.ZodTypeAny> = {
  heading: z
    .object({
      ...base,
      kind: z.literal("heading"),
      text: Txt(),
      level: z.union([z.literal(2), z.literal(3)]),
      align,
    })
    .strict(),
  text: z
    .object({
      ...base,
      kind: z.literal("text"),
      text: Txt(L.long),
      align,
      rich: z.object({ vi: RichDoc.nullable(), en: RichDoc.nullable() }).strict().optional(),
    })
    .strict(),
  callout: z
    .object({
      ...base,
      kind: z.literal("callout"),
      tone: z.enum(["info", "tip", "warning"]),
      title: Txt(),
      text: Txt(L.long),
    })
    .strict(),
  divider: z.object({ ...base, kind: z.literal("divider") }).strict(),
  image: z
    .object({
      ...base,
      kind: z.literal("image"),
      image: Img,
      alt: Txt(),
      caption: Txt(),
      wide: z.boolean(),
    })
    .strict(),
  video: z
    .object({
      ...base,
      kind: z.literal("video"),
      url: z
        .string()
        .max(300)
        .transform((s) => s.trim()),
      caption: Txt(),
      // WS-11: a slider of videos (older documents: one video)
      layout: z.enum(["single", "slider"]).optional(),
      more: list(
        z
          .object({
            url: z
              .string()
              .max(300)
              .transform((s) => s.trim()),
            caption: Txt(),
          })
          .strict(),
        L.videosMore,
      ).optional(),
    })
    .strict(),
  hero: z
    .object({
      ...base,
      kind: z.literal("hero"),
      title: Txt(),
      subtitle: Txt(400),
      image: Img,
      buttons: list(Link, 2),
      align,
      // WS-10: more slides (older documents have none)
      slides: list(
        z.object({ image: Img, title: Txt(), subtitle: Txt(400) }).strict(),
        L.heroSlides,
      ).optional(),
    })
    .strict(),
  image_text: z
    .object({
      ...base,
      kind: z.literal("image_text"),
      image: Img,
      side: z.enum(["left", "right"]),
      title: Txt(),
      text: Txt(L.long),
      button: Link.nullable(),
    })
    .strict(),
  columns: z
    .object({
      ...base,
      kind: z.literal("columns"),
      title: Txt(),
      items: list(z.object({ title: Txt(), text: Txt(L.long) }).strict(), 4),
    })
    .strict(),
  cards: z
    .object({
      ...base,
      kind: z.literal("cards"),
      title: Txt(),
      items: list(z.object({ image: Img, title: Txt(), text: Txt(600), href: Href }).strict(), 12),
    })
    .strict(),
  stats: z
    .object({
      ...base,
      kind: z.literal("stats"),
      title: Txt(),
      items: list(
        z
          .object({
            value: S(20),
            label: Txt(),
            icon: z.enum(SITE_STAT_ICONS).nullable().optional(),
          })
          .strict(),
        6,
      ),
    })
    .strict(),
  gallery: z
    .object({
      ...base,
      kind: z.literal("gallery"),
      title: Txt(),
      items: list(z.object({ image: Img, caption: Txt() }).strict()),
      layout: z.enum(["grid", "coverflow"]).optional(),
    })
    .strict(),
  testimonial: z
    .object({
      ...base,
      kind: z.literal("testimonial"),
      title: Txt(),
      items: list(z.object({ quote: Txt(800), name: S(80), role: Txt() }).strict(), 8),
    })
    .strict(),
  logos: z
    .object({
      ...base,
      kind: z.literal("logos"),
      title: Txt(),
      items: list(z.object({ image: Img, name: S(80), href: Href }).strict()),
      scroll: z.boolean().optional(),
    })
    .strict(),
  faq: z
    .object({
      ...base,
      kind: z.literal("faq"),
      title: Txt(),
      items: list(z.object({ q: Txt(300), a: Txt(L.long) }).strict(), 30),
    })
    .strict(),
  cta_band: z
    .object({
      ...base,
      kind: z.literal("cta_band"),
      title: Txt(),
      text: Txt(400),
      button: Link.nullable(),
    })
    .strict(),
  button: z
    .object({
      ...base,
      kind: z.literal("button"),
      button: Link,
      style: z.enum(["primary", "secondary"]),
      align,
    })
    .strict(),
  contact: z
    .object({
      ...base,
      kind: z.literal("contact"),
      title: Txt(),
      address: Txt(300),
      phone: S(40),
      email: S(120),
      zalo: S(40),
      hours: Txt(200),
    })
    .strict(),
  map: z
    .object({
      ...base,
      kind: z.literal("map"),
      title: Txt(),
      address: Txt(300),
      url: z
        .string()
        .max(600)
        .transform((s) => s.trim()),
    })
    .strict(),
  courses: z
    .object({
      ...base,
      kind: z.literal("courses"),
      title: Txt(),
      max: z.number().int().min(1).max(12),
    })
    .strict(),
  form: z
    .object({
      ...base,
      kind: z.literal("form"),
      title: Txt(),
      text: Txt(600),
      interests: list(z.object({ label: Txt(80), course: z.string().max(40) }).strict(), 12),
      askGrade: z.boolean(),
      button: Txt(40),
      thanks: Txt(300),
    })
    .strict(),
  events: z
    .object({
      ...base,
      kind: z.literal("events"),
      title: Txt(),
      max: z.number().int().min(1).max(12),
    })
    .strict(),
  news: z
    .object({
      ...base,
      kind: z.literal("news"),
      title: Txt(),
      category: z.string().uuid().nullable(),
      max: z.number().int().min(1).max(12),
      style: z.enum(["cards", "list"]),
      more: z.boolean(),
    })
    .strict(),
};

export function cleanDoc(input: unknown): { doc: SiteDoc } | { error: string } {
  if (!input || typeof input !== "object") return { error: "invalid" };
  const blocks = (input as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocks)) return { error: "invalid" };
  if (blocks.length > L.blocks) return { error: "too_many_blocks" };
  const out: SiteBlock[] = [];
  const ids = new Set<string>();
  for (const b of blocks) {
    const kind = (b as { kind?: unknown })?.kind;
    if (typeof kind !== "string" || !SITE_BLOCK_KINDS.includes(kind as SiteBlock["kind"]))
      return { error: "unknown_block" };
    const r = BLOCK[kind as SiteBlock["kind"]].safeParse(b);
    if (!r.success) return { error: `invalid_${kind}` };
    if (ids.has(r.data.id)) return { error: "duplicate_block" };
    ids.add(r.data.id);
    out.push(r.data as SiteBlock);
  }
  return { doc: { v: 1, blocks: out } };
}

/** library images a value names (any depth) */
export function mediaIdsOf(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) mediaIdsOf(x, out);
  else if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    // library pictures and (WS-9b) Shared Drive pictures: both served at /s/<school>/_img/<id>
    if ((o.kind === "media" || o.kind === "drive") && typeof o.id === "string") out.add(o.id);
    else for (const x of Object.values(o)) mediaIdsOf(x, out);
  }
  return out;
}

const Hex = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .transform((s) => s.toLowerCase())
  .nullable();
const Social = z
  .string()
  .max(300)
  .transform((s) => s.trim())
  .refine((s) => s === "" || siteHrefOk(s));
export const SettingsBody = z
  .object({
    name: Txt(),
    tagline: Txt(300),
    primary: Hex,
    dark: Hex,
    contact: z.object({ address: Txt(300), phone: S(40), email: S(120), zalo: S(40) }).strict(),
    social: z
      .object({
        facebook: Social,
        youtube: Social,
        zalo: Social,
        instagram: Social,
        tiktok: Social,
        linkedin: Social.default(""),
      })
      .strict(),
    seo: z.object({ description: Txt(300), image: Img }).strict(),
    homeId: z.string().uuid().nullable(),
    menu: list(
      z
        .object({
          label: Txt(60),
          href: Href,
          children: list(z.object({ label: Txt(60), href: Href }).strict(), L.menuChildren),
          // WS-6 (older clients send none: a dropdown)
          style: z.enum(["dropdown", "mega"]).default("dropdown"),
          columns: list(
            z
              .object({
                title: Txt(60),
                links: list(z.object({ label: Txt(60), href: Href }).strict(), L.megaLinks),
              })
              .strict(),
            L.megaColumns,
          ).default([]),
          feature: z
            .discriminatedUnion("kind", [
              z
                .object({
                  kind: z.literal("custom"),
                  image: Img,
                  title: Txt(80),
                  text: Txt(200),
                  cta: z.object({ label: Txt(40), href: Href }).strict(),
                })
                .strict(),
              z.object({ kind: z.literal("news") }).strict(),
              z.object({ kind: z.literal("event") }).strict(),
            ])
            .nullable()
            .default(null),
        })
        .strict(),
      L.menu,
    ),
    menuCta: Link.nullable(),
    ctaBar: list(
      z
        .object({
          label: Txt(30),
          href: Href,
          icon: z.enum(["chat", "apply", "visit", "call", "calendar"]),
        })
        .strict(),
      L.ctaBar,
    ).default([]),
    // WS-10 (older clients send none)
    topBar: z
      .object({ text: Txt(120), phone: S(40), links: list(Link, L.topBarLinks) })
      .strict()
      .nullable()
      .default(null),
    // WS-7 (older clients send none: the default look)
    theme: z
      .object({
        preset: z.string().max(40).nullable(),
        font: z.enum(["system", "serif", "rounded", "geometric"]),
        radius: z.enum(["square", "soft", "round"]),
        header: z.enum(["light", "dark", "brand"]),
      })
      .strict()
      .default(DEFAULT_SITE_THEME),
    footer: Txt(600),
    // WS-11 (older clients send none)
    footerColumns: list(
      z.object({ title: Txt(60), links: list(Link, L.footerLinks) }).strict(),
      L.footerColumns,
    ).default([]),
    legal: z
      .object({ company: Txt(200), taxId: S(40), address: Txt(300), hotline: S(40) })
      .strict()
      .nullable()
      .default(null),
    english: z.boolean(),
    live: z.boolean(),
  })
  .strict();

export const DEFAULT_SETTINGS = (name: string): SiteSettings => ({
  name: { vi: name, en: name },
  tagline: { vi: "", en: "" },
  primary: null,
  dark: null,
  contact: { address: { vi: "", en: "" }, phone: "", email: "", zalo: "" },
  social: { facebook: "", youtube: "", zalo: "", instagram: "", tiktok: "", linkedin: "" },
  seo: { description: { vi: "", en: "" }, image: null },
  homeId: null,
  menu: [],
  menuCta: null,
  ctaBar: [],
  topBar: null,
  theme: DEFAULT_SITE_THEME,
  footer: { vi: "", en: "" },
  footerColumns: [],
  legal: null,
  english: true,
  live: false,
});
export type { SiteImage };

/** WS-3: an event's settings */
export const EventBody = z
  .object({
    startsAt: z.string().datetime({ offset: true }),
    endsAt: z.string().datetime({ offset: true }),
    venue: Txt(300),
    capacity: z.number().int().min(1).max(5000).nullable(),
    open: z.boolean(),
    closesAt: z.string().datetime({ offset: true }).nullable(),
    leadCourse: z.string().max(40).nullable(),
    askGrade: z.boolean(),
  })
  .strict()
  .refine((e) => Date.parse(e.endsAt) >= Date.parse(e.startsAt), "ends before it starts");
