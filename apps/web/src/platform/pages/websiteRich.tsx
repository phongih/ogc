/*
 * WS-8: the long-text editor of the website (the text block: news posts, event pages, any page) —
 * Tiptap, saving its ProseMirror JSON (one document per language, never HTML). The toolbar keeps
 * to what the server accepts: H2 / H3, bold / italic / underline, bullet and numbered lists, quote,
 * link (a page of the site or an address), a picture from the school's library, undo / redo.
 */
import { useContext, useState } from "react";
import {
  EditorContent,
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  mergeAttributes,
  useEditor,
  type Editor,
  type NodeViewProps,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import LinkExt from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import {
  markupToRich,
  richHas,
  richToText,
  siteHrefOk,
  type SiteBlock,
  type SiteImage,
  type SiteRich,
} from "@ogc/contracts";
import { Button } from "../../ui";
import { useI18n } from "../../i18n";
import { ImagePicker, LangCtx, LinkField, SiteImg } from "./websiteFields";

type TextBlock = Extract<SiteBlock, { kind: "text" }>;

/** a picture of the school's library (or Unsplash) inside the text; its alt text is edited here */
function ImageView({ node, updateAttributes, selected }: NodeViewProps) {
  const { t } = useI18n();
  const image = node.attrs.image as SiteImage | null;
  return (
    <NodeViewWrapper
      className={`my-3 rounded-ogc ${selected ? "ring-2 ring-brand" : ""}`}
      data-drag-handle
    >
      {image ? (
        <SiteImg image={image} className="max-h-72 w-full rounded-ogc object-cover" />
      ) : null}
      <input
        className="mt-1 w-full rounded border border-border bg-surface px-2 py-1 text-xs"
        placeholder={t("Describe the picture (for Google and screen readers)")}
        aria-label={t("Describe the picture (for Google and screen readers)")}
        value={(node.attrs.alt as string) ?? ""}
        maxLength={200}
        onChange={(e) => updateAttributes({ alt: e.target.value })}
      />
    </NodeViewWrapper>
  );
}
const SiteImageNode = Node.create({
  name: "image",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({ image: { default: null }, alt: { default: "" } }),
  parseHTML: () => [],
  renderHTML: ({ HTMLAttributes }) => [
    "figure",
    mergeAttributes({ "data-image": "" }, HTMLAttributes),
  ],
  addNodeView: () => ReactNodeViewRenderer(ImageView),
});

const EXTENSIONS = (placeholder: string) => [
  StarterKit.configure({
    heading: { levels: [2, 3] },
    code: false,
    codeBlock: false,
    strike: false,
    horizontalRule: false,
  }),
  Underline,
  LinkExt.configure({
    openOnClick: false,
    autolink: false,
    linkOnPaste: false,
    validate: (href) => siteHrefOk(href),
    HTMLAttributes: { target: null, rel: null },
  }),
  SiteImageNode,
  Placeholder.configure({ placeholder }),
];

function Tool({
  label,
  on,
  disabled,
  onClick,
  children,
}: {
  label: string;
  on?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`flex h-8 min-w-8 items-center justify-center rounded px-1.5 text-sm disabled:opacity-30 ${on ? "bg-brand text-white" : "hover:bg-surface-2"}`}
    >
      {children}
    </button>
  );
}

function Toolbar({ ed, onImage, onLink }: { ed: Editor; onImage: () => void; onLink: () => void }) {
  const { t } = useI18n();
  const c = () => ed.chain().focus();
  const sep = <span className="mx-1 h-5 w-px bg-border" aria-hidden />;
  return (
    <div
      className="sticky top-0 z-10 flex flex-wrap items-center gap-0.5 border-b border-border bg-surface px-1 py-1"
      role="toolbar"
      aria-label={t("Text formatting")}
    >
      <Tool
        label={t("Heading")}
        on={ed.isActive("heading", { level: 2 })}
        onClick={() => c().toggleHeading({ level: 2 }).run()}
      >
        H2
      </Tool>
      <Tool
        label={t("Subheading")}
        on={ed.isActive("heading", { level: 3 })}
        onClick={() => c().toggleHeading({ level: 3 }).run()}
      >
        H3
      </Tool>
      {sep}
      <Tool label={t("Bold")} on={ed.isActive("bold")} onClick={() => c().toggleBold().run()}>
        <b>B</b>
      </Tool>
      <Tool label={t("Italic")} on={ed.isActive("italic")} onClick={() => c().toggleItalic().run()}>
        <i className="font-serif">I</i>
      </Tool>
      <Tool
        label={t("Underline")}
        on={ed.isActive("underline")}
        onClick={() => c().toggleUnderline().run()}
      >
        <u>U</u>
      </Tool>
      {sep}
      <Tool
        label={t("Bulleted list")}
        on={ed.isActive("bulletList")}
        onClick={() => c().toggleBulletList().run()}
      >
        •≡
      </Tool>
      <Tool
        label={t("Numbered list")}
        on={ed.isActive("orderedList")}
        onClick={() => c().toggleOrderedList().run()}
      >
        1.
      </Tool>
      <Tool
        label={t("Quotation")}
        on={ed.isActive("blockquote")}
        onClick={() => c().toggleBlockquote().run()}
      >
        ❝
      </Tool>
      {sep}
      <Tool label={t("Link")} on={ed.isActive("link")} onClick={onLink}>
        🔗
      </Tool>
      <Tool label={t("Picture")} onClick={onImage}>
        🖼
      </Tool>
      {sep}
      <Tool label={t("Undo")} disabled={!ed.can().undo()} onClick={() => c().undo().run()}>
        ↶
      </Tool>
      <Tool label={t("Redo")} disabled={!ed.can().redo()} onClick={() => c().redo().run()}>
        ↷
      </Tool>
    </div>
  );
}

/** one language's document */
function RichEditor({
  initial,
  placeholder,
  onChange,
}: {
  initial: SiteRich | null;
  placeholder: string;
  onChange: (d: SiteRich) => void;
}) {
  const { t } = useI18n();
  const [picking, setPicking] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const ed = useEditor({
    extensions: EXTENSIONS(placeholder),
    content: initial ?? { type: "doc", content: [{ type: "paragraph" }] },
    editorProps: {
      attributes: {
        class: "site-rich min-h-40 px-3 py-2 text-sm leading-relaxed outline-none",
        "aria-label": t("Text"),
        role: "textbox",
        "aria-multiline": "true",
      },
    },
    onUpdate: ({ editor }) => onChange(editor.getJSON() as SiteRich),
  });
  if (!ed) return null;
  const openLink = () => setLink((ed.getAttributes("link").href as string | undefined) ?? "");
  return (
    <div className="overflow-hidden rounded-ogc border border-border bg-surface">
      <Toolbar ed={ed} onImage={() => setPicking(true)} onLink={openLink} />
      {link !== null ? (
        <div className="flex flex-wrap items-end gap-2 border-b border-border bg-surface-2/50 p-2">
          <div className="min-w-0 flex-1">
            <LinkField value={link} onChange={setLink} />
          </div>
          <Button
            disabled={!siteHrefOk(link)}
            onClick={() => {
              ed.chain().focus().extendMarkRange("link").setLink({ href: link.trim() }).run();
              setLink(null);
            }}
          >
            {t("Apply")}
          </Button>
          {ed.isActive("link") ? (
            <Button
              variant="ghost"
              onClick={() => {
                ed.chain().focus().extendMarkRange("link").unsetLink().run();
                setLink(null);
              }}
            >
              {t("Remove link")}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={() => setLink(null)}>
            {t("Cancel")}
          </Button>
        </div>
      ) : null}
      <EditorContent editor={ed} />
      {picking ? (
        <ImagePicker
          onClose={() => setPicking(false)}
          onPick={(image) => {
            ed.chain()
              .focus()
              .insertContent({ type: "image", attrs: { image, alt: "" } })
              .run();
            setPicking(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** the text block: a document for the language being written (WS-1 switch) */
export function RichTextBlock({ b, onChange }: { b: TextBlock; onChange: (b: TextBlock) => void }) {
  const { t } = useI18n();
  const lang = useContext(LangCtx);
  const other = lang === "en" ? "vi" : "en";
  // the stored document, or the light markup of a text saved before WS-8
  const doc = (l: "vi" | "en"): SiteRich | null =>
    b.rich?.[l] ?? (b.text[l].trim() ? markupToRich(b.text[l]) : null);
  const mine = doc(lang);
  const theirs = doc(other);
  const [seed, setSeed] = useState(0);
  const set = (d: SiteRich) =>
    onChange({
      ...b,
      rich: { vi: b.rich?.vi ?? null, en: b.rich?.en ?? null, [lang]: d },
      text: { ...b.text, [lang]: richToText(d).slice(0, 4000) },
    });
  const empty = !richHas(mine);
  return (
    <div className="space-y-1">
      {lang === "en" && empty && richHas(theirs) ? (
        <div className="flex flex-wrap items-center gap-2 rounded-ogc bg-amber-weak px-2 py-1 text-xs text-amber-ink">
          <span className="flex-1">
            {t("No English yet: visitors reading English see the Vietnamese text.")}
          </span>
          <button
            type="button"
            className="underline"
            onClick={() => {
              set(structuredClone(theirs!));
              setSeed((n) => n + 1);
            }}
          >
            {t("Copy the Vietnamese to translate")}
          </button>
        </div>
      ) : null}
      <RichEditor
        key={`${lang}-${seed}`}
        initial={mine}
        placeholder={
          lang === "en" && richHas(theirs)
            ? t("Write the English here…")
            : t("Write here… Use the toolbar for headings, lists, quotes, links and pictures.")
        }
        onChange={set}
      />
    </div>
  );
}
