/*
 * WS-1: the fields of the website editor — a bilingual text (the language being written is chosen
 * once for the whole editor; an empty English text shows the Vietnamese one in grey), an image
 * (the school's library, upload, or Unsplash — the Course Studio picker panes), a link (a page of
 * the site or an address).
 */
import { createContext, useContext, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  siteHrefOk,
  type SiteCategory,
  type SiteImage,
  type SiteLang,
  type SitePageSummary,
  type Txt,
} from "@ogc/contracts";
import { Button } from "../../ui";
import { useI18n } from "../../i18n";
import { useSignedIn } from "../App";
import { platformApi } from "../client";
import { shrinkImage } from "../appearance/AppearanceDialog";
import {
  LibraryThumb,
  UnsplashCredit,
  UnsplashPane,
  UploadPane,
} from "../../features/studio/CourseCover";
import type { CoverApi } from "../../features/studio/courseStudioApi";

export const INPUT = "w-full rounded-ogc border border-border bg-surface px-3 py-2 text-sm";
export const LangCtx = createContext<SiteLang>("vi");
export const PagesCtx = createContext<SitePageSummary[]>([]);
/** WS-2: the news categories, for links and the news block */
export const CategoriesCtx = createContext<SiteCategory[]>([]);

export function TxtField({
  label,
  value,
  onChange,
  long = false,
  rows = 4,
  max = 160,
  hint,
}: {
  label: string;
  value: Txt;
  onChange: (t: Txt) => void;
  long?: boolean;
  rows?: number;
  max?: number;
  hint?: string;
}) {
  const { t } = useI18n();
  const lang = useContext(LangCtx);
  const v = value[lang];
  const ph = lang === "en" && value.vi ? value.vi : "";
  const set = (x: string) => onChange({ ...value, [lang]: x });
  return (
    <label className="flex flex-col gap-1">
      <span className="flex items-center gap-2 text-xs text-muted">
        {t(label)}
        <span className="rounded bg-surface-2 px-1 text-[10px] font-semibold uppercase">
          {lang}
        </span>
        {lang === "en" && !value.en.trim() && value.vi.trim() ? (
          <span className="text-[10px] text-amber-ink">{t("shows the Vietnamese")}</span>
        ) : null}
      </span>
      {long ? (
        <textarea
          className={INPUT}
          rows={rows}
          maxLength={max}
          value={v}
          placeholder={ph}
          onChange={(e) => set(e.target.value)}
        />
      ) : (
        <input
          className={INPUT}
          maxLength={max}
          value={v}
          placeholder={ph}
          onChange={(e) => set(e.target.value)}
        />
      )}
      {hint ? <span className="text-[11px] text-muted">{t(hint)}</span> : null}
    </label>
  );
}

export function PlainField({
  label,
  value,
  onChange,
  max = 160,
  placeholder,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  max?: number;
  placeholder?: string;
  type?: string;
}) {
  const { t } = useI18n();
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-muted">{t(label)}</span>
      <input
        className={INPUT}
        type={type}
        maxLength={max}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** a link: a page of the site, or an address (https://, mailto:, tel:, #anchor) */
export function LinkField({
  label = "Link",
  value,
  onChange,
}: {
  label?: string;
  value: string;
  onChange: (s: string) => void;
}) {
  const { t } = useI18n();
  const lang = useContext(LangCtx);
  const pages = useContext(PagesCtx);
  const cats = useContext(CategoriesCtx);
  const isPage = value.startsWith("page:") || value.startsWith("news:") || value === "events:";
  const [mode, setMode] = useState<"page" | "url">(isPage || !value ? "page" : "url");
  const bad = value.trim() && !siteHrefOk(value);
  return (
    <div className="flex flex-col gap-1">
      <span className="flex items-center gap-2 text-xs text-muted">
        {t(label)}
        <button
          type="button"
          className="underline"
          onClick={() => {
            setMode(mode === "page" ? "url" : "page");
            onChange("");
          }}
        >
          {mode === "page" ? t("an address instead") : t("a page of the site instead")}
        </button>
      </span>
      {mode === "page" ? (
        <select
          className={INPUT}
          value={isPage ? value : ""}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">{t("— choose a page —")}</option>
          <option value="news:">{t("News (all)")}</option>
          <option value="events:">{t("Events")}</option>
          {cats.map((c) => (
            <option key={c.id} value={`news:${c.slug}`}>
              {t("News")}: {lang === "en" ? c.name.en || c.name.vi : c.name.vi || c.name.en}
            </option>
          ))}
          {pages.map((p) => (
            <option key={p.id} value={`page:${p.slug}`}>
              {p.kind === "post" ? "✎ " : p.kind === "event" ? "📅 " : ""}
              {(lang === "en" ? p.title.en || p.title.vi : p.title.vi || p.title.en) || p.slug}
              {p.status === "draft" ? ` (${t("not published")})` : ""}
            </option>
          ))}
        </select>
      ) : (
        <input
          className={`${INPUT} ${bad ? "border-danger" : ""}`}
          value={value}
          placeholder="https://…  mailto:…  tel:…  #…"
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {bad ? (
        <span className="text-[11px] text-danger">{t("Use https://, mailto:, tel: or #")}</span>
      ) : null}
    </div>
  );
}

/** the API pieces the Course Studio picker panes need */
function useCovers(): CoverApi {
  const s = useSignedIn();
  return {
    library: () => platformApi.mediaImages(s),
    upload: async (file: File) => platformApi.uploadMediaImage(s, await shrinkImage(file)),
    remove: (id: string) => platformApi.deleteMediaImage(s, id),
    imageUrl: (id: string) => platformApi.mediaImageUrl(s, id),
    searchUnsplash: (q: string, page: number) => platformApi.searchUnsplash(s, q, page),
    setCover: async () => ({ ok: true }) as never,
  } as unknown as CoverApi;
}

/** the picture of a site image (library images through the signed-in API) */
export function SiteImg({ image, className = "" }: { image: SiteImage; className?: string }) {
  const s = useSignedIn();
  const q = useQuery({
    queryKey: [
      image.kind === "drive" ? "site-image" : "media-image",
      "id" in image ? image.id : null,
    ],
    queryFn: () =>
      image.kind === "drive"
        ? platformApi.siteImageUrl(s, image.id)
        : platformApi.mediaImageUrl(s, (image as { id: string }).id),
    enabled: image.kind !== "unsplash",
    staleTime: Infinity,
  });
  const src = image.kind === "unsplash" ? image.url : q.data;
  return src ? (
    <img src={src} alt="" className={className} />
  ) : (
    <div className={`bg-surface-2 ${className}`} />
  );
}

export function ImageField({
  label = "Image",
  value,
  onChange,
}: {
  label?: string;
  value: SiteImage | null;
  onChange: (i: SiteImage | null) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted">{t(label)}</span>
      <div className="flex items-center gap-2">
        {value ? (
          <SiteImg image={value} className="h-14 w-20 rounded-lg object-cover" />
        ) : (
          <div className="flex h-14 w-20 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted">
            {t("none")}
          </div>
        )}
        <Button variant="ghost" onClick={() => setOpen(true)}>
          {value ? t("Change") : t("Choose…")}
        </Button>
        {value ? (
          <button
            type="button"
            className="text-xs text-danger underline"
            onClick={() => onChange(null)}
          >
            {t("Remove")}
          </button>
        ) : null}
      </div>
      {value?.kind === "unsplash" ? (
        <UnsplashCredit author={value.author} className="text-[11px] text-muted" />
      ) : null}
      {open ? (
        <ImagePicker
          onClose={() => setOpen(false)}
          onPick={(i) => {
            onChange(i);
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

export function ImagePicker({
  onPick,
  onClose,
}: {
  onPick: (i: SiteImage) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const s = useSignedIn();
  const qc = useQueryClient();
  const covers = useCovers();
  const lib = useQuery({ queryKey: ["media-library"], queryFn: () => covers.library() });
  const [chosen, setTab] = useState<"upload" | "library" | "unsplash" | null>(null);
  const tab =
    chosen ??
    (lib.data && !lib.data.images.length ? (lib.data.unsplash ? "unsplash" : "upload") : "library");
  const [err, setErr] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: (f: File) => covers.upload(f),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["media-library"] });
      onPick({ kind: "media", id: r.id });
    },
  });
  const unsplash = useMutation({
    mutationFn: (id: string) => platformApi.siteUnsplash(s, id),
    onSuccess: (r) => (r.ok ? onPick(r.image) : setErr(t("This photo cannot be used."))),
  });
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Choose an image")}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-ogc-lg bg-surface shadow-2xl sm:rounded-ogc-lg"
      >
        <div className="flex items-center gap-3 border-b border-border px-5 py-4">
          <h2 className="text-lg font-bold">{t("Choose an image")}</h2>
          <span className="flex-1" />
          <button type="button" onClick={onClose} aria-label={t("Close")} className="ogc-iconbtn">
            ✕
          </button>
        </div>
        <div className="flex gap-2 px-5 pt-4" role="tablist">
          {(
            [
              ["upload", "Upload"],
              ["library", "School library"],
              ...(lib.data?.unsplash ? ([["unsplash", "Unsplash"]] as const) : []),
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium ${tab === k ? "bg-brand text-brand-fg" : "bg-surface-2"}`}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <div className="min-h-[18rem] flex-1 overflow-y-auto px-5 py-4">
          {tab === "upload" ? (
            <UploadPane
              busy={upload.isPending}
              error={upload.isError}
              onFile={(f) => upload.mutate(f)}
            />
          ) : tab === "library" ? (
            lib.data?.images.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {lib.data.images.map((i) => (
                  <LibraryThumb
                    key={i.id}
                    covers={covers}
                    id={i.id}
                    onPick={() => onPick({ kind: "media", id: i.id })}
                  />
                ))}
              </div>
            ) : (
              <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted">
                {t("The school's library is empty. Upload an image first.")}
              </p>
            )
          ) : (
            <UnsplashPane
              covers={covers}
              busy={unsplash.isPending}
              onPick={(id) => unsplash.mutate(id)}
            />
          )}
          {err ? <p className="mt-2 text-sm text-danger">{err}</p> : null}
          <p className="mt-3 text-[11px] text-muted">
            {t("Photos of children only with their parents' consent to photos on the website.")}
          </p>
        </div>
      </div>
    </div>
  );
}

/** a list of items with add / remove / move */
export function ItemList<T>({
  items,
  onChange,
  make,
  max,
  render,
  addLabel = "Add",
}: {
  items: T[];
  onChange: (xs: T[]) => void;
  make: () => T;
  max: number;
  render: (x: T, set: (x: T) => void, i: number) => React.ReactNode;
  addLabel?: string;
}) {
  const { t } = useI18n();
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const xs = [...items];
    [xs[i], xs[j]] = [xs[j]!, xs[i]!];
    onChange(xs);
  };
  return (
    <div className="space-y-2">
      {items.map((x, i) => (
        <div key={i} className="rounded-ogc border border-border bg-surface-2/40 p-2">
          <div className="mb-1 flex items-center gap-1 text-[11px] text-muted">
            <span className="font-semibold">#{i + 1}</span>
            <span className="flex-1" />
            <button
              type="button"
              aria-label={t("Move up")}
              onClick={() => move(i, -1)}
              disabled={!i}
            >
              ↑
            </button>
            <button
              type="button"
              aria-label={t("Move down")}
              onClick={() => move(i, 1)}
              disabled={i === items.length - 1}
            >
              ↓
            </button>
            <button
              type="button"
              className="text-danger"
              onClick={() => onChange(items.filter((_, k) => k !== i))}
            >
              {t("Remove")}
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {render(x, (v) => onChange(items.map((y, k) => (k === i ? v : y))), i)}
          </div>
        </div>
      ))}
      {items.length < max ? (
        <button
          type="button"
          className="text-xs underline"
          onClick={() => onChange([...items, make()])}
        >
          + {t(addLabel)}
        </button>
      ) : null}
    </div>
  );
}
