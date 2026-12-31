/*
 * Course covers (owner 21/12, C-1): the picture on a course card and at the top of the editor, and
 * the picker — upload, the school's library, or Unsplash. Unsplash photos are shown from Unsplash
 * with their photographer's credit, as the Unsplash API guidelines ask.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CourseCover, UnsplashHit } from "@ogc/contracts";
import { Button } from "../../ui";
import { useT } from "../../i18n";
import { useCourseStudioApi, type CoverApi } from "./courseStudioApi";

const unsplashHome = (profileUrl: string) => {
  try {
    return `https://unsplash.com/${new URL(profileUrl).search}`;
  } catch {
    return "https://unsplash.com/";
  }
};

/** "Photo by <name> on Unsplash", both linked. */
export function UnsplashCredit({
  author,
  className = "",
}: {
  author: { name: string; profileUrl: string };
  className?: string;
}) {
  const t = useT();
  const [before, after] = t("Photo by {name} on Unsplash").split("{name}");
  const home = unsplashHome(author.profileUrl);
  const [b2, a2] = (after ?? "").split("Unsplash");
  return (
    <span className={className}>
      {before}
      <a href={author.profileUrl} target="_blank" rel="noreferrer noopener" className="underline">
        {author.name}
      </a>
      {b2}
      <a href={home} target="_blank" rel="noreferrer noopener" className="underline">
        Unsplash
      </a>
      {a2}
    </span>
  );
}

function useImage(covers: CoverApi | undefined, id: string | null) {
  return useQuery({
    queryKey: ["media-image", id],
    queryFn: () => covers!.imageUrl(id!),
    enabled: !!covers && !!id,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });
}

/** The cover picture filling its box; nothing when there is no cover (or no cover support). */
export function CoverArt({
  cover,
  className = "",
  credit = false,
  children,
}: {
  cover: CourseCover | null | undefined;
  className?: string;
  /** true: linked credit; "text": the credit as plain text (inside a link, e.g. a card). */
  credit?: boolean | "text";
  children?: ReactNode;
}) {
  const t = useT();
  const api = useCourseStudioApi();
  const img = useImage(api.covers, cover?.kind === "image" ? cover.imageId : null);
  if (!cover || !api.covers) return null;
  const src = cover.kind === "unsplash" ? cover.url : img.data;
  return (
    <div
      className={`relative overflow-hidden bg-surface-2 ${className}`}
      style={
        cover.kind === "unsplash" && cover.color ? { backgroundColor: cover.color } : undefined
      }
    >
      {src ? (
        <img
          src={src}
          alt={cover.kind === "unsplash" ? (cover.alt ?? "") : ""}
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : null}
      {credit === "text" && cover.kind === "unsplash" ? (
        <span className="absolute bottom-1.5 left-2 max-w-[80%] truncate rounded-full bg-black/45 px-2 py-0.5 text-[10px] text-white/90">
          {t("Photo by {name} on Unsplash", { name: cover.author.name })}
        </span>
      ) : null}
      {credit === true && cover.kind === "unsplash" ? (
        <UnsplashCredit
          author={cover.author}
          className="absolute bottom-2 left-2 max-w-[70%] truncate rounded-full bg-black/55 px-2.5 py-0.5 text-[11px] text-white"
        />
      ) : null}
      {children}
    </div>
  );
}

export function LibraryThumb({
  covers,
  id,
  onPick,
  onDelete,
}: {
  covers: CoverApi;
  id: string;
  onPick: () => void;
  onDelete?: () => void;
}) {
  const t = useT();
  const img = useImage(covers, id);
  return (
    <div className="group relative aspect-[16/10] overflow-hidden rounded-xl bg-surface-2">
      <button
        type="button"
        onClick={onPick}
        className="absolute inset-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        aria-label={t("Use this image")}
      >
        {img.data ? (
          <img
            src={img.data}
            alt=""
            className="h-full w-full object-cover transition group-hover:scale-105"
          />
        ) : null}
      </button>
      {onDelete ? (
        <button
          type="button"
          onClick={onDelete}
          aria-label={t("Delete this image")}
          className="absolute right-1.5 top-1.5 hidden h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white group-hover:inline-flex"
        >
          ✕
        </button>
      ) : null}
    </div>
  );
}

type Tab = "upload" | "library" | "unsplash";

/** The cover picker: upload, the school's library, or Unsplash. */
export function CoverPicker({ courseRef, onClose }: { courseRef: string; onClose: () => void }) {
  const t = useT();
  const api = useCourseStudioApi();
  const covers = api.covers!;
  const qc = useQueryClient();
  const [chosen, setTab] = useState<Tab | null>(null);
  const lib = useQuery({ queryKey: ["media-library"], queryFn: () => covers.library() });
  // an empty library opens on Unsplash (or Upload)
  const tab: Tab =
    chosen ??
    (lib.data && lib.data.images.length === 0
      ? lib.data.unsplash
        ? "unsplash"
        : "upload"
      : "library");
  const set = useMutation({
    mutationFn: (c: Parameters<CoverApi["setCover"]>[1]) => covers.setCover(courseRef, c),
    onSuccess: async (r) => {
      if (r.ok) {
        await api.onChanged(qc);
        onClose();
      }
    },
  });
  const upload = useMutation({
    mutationFn: (f: File) => covers.upload(f),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["media-library"] });
      set.mutate({ kind: "image", imageId: r.id });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => covers.remove(id),
    onSuccess: () => qc.invalidateQueries(),
  });
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const tabs: [Tab, string][] = [
    ["upload", t("Upload")],
    ["library", t("School library")],
    ...(lib.data?.unsplash ? ([["unsplash", "Unsplash"]] as [Tab, string][]) : []),
  ];
  const failed = set.data && !set.data.ok ? set.data : null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t("Choose a cover")}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-ogc-lg bg-surface shadow-2xl focus:outline-none sm:rounded-ogc-lg"
      >
        <div className="flex items-center gap-3 border-b border-border px-5 py-4">
          <h2 className="text-lg font-bold">{t("Choose a cover")}</h2>
          <span className="flex-1" />
          <button type="button" onClick={onClose} aria-label={t("Close")} className="ogc-iconbtn">
            ✕
          </button>
        </div>
        <div className="flex gap-2 px-5 pt-4" role="tablist">
          {tabs.map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${tab === k ? "bg-brand text-brand-fg" : "bg-surface-2 hover:bg-brand-weak"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="min-h-[18rem] flex-1 overflow-y-auto px-5 py-4">
          {tab === "upload" ? (
            <UploadPane
              busy={upload.isPending || set.isPending}
              error={upload.isError}
              onFile={(f) => upload.mutate(f)}
            />
          ) : tab === "library" ? (
            lib.data && lib.data.images.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {lib.data.images.map((i) => (
                  <LibraryThumb
                    key={i.id}
                    covers={covers}
                    id={i.id}
                    onPick={() => set.mutate({ kind: "image", imageId: i.id })}
                    {...(i.canDelete
                      ? {
                          onDelete: () =>
                            window.confirm(
                              t(
                                "Delete this image from the school's library? Courses using it lose their cover.",
                              ),
                            ) && remove.mutate(i.id),
                        }
                      : {})}
                  />
                ))}
              </div>
            ) : (
              <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted">
                {t(
                  "The school's library is empty. Upload an image — it is kept here for every course.",
                )}
              </p>
            )
          ) : (
            <UnsplashPane
              covers={covers}
              busy={set.isPending}
              onPick={(id) => set.mutate({ kind: "unsplash", photoId: id })}
            />
          )}
          {failed ? (
            <p role="alert" className="mt-3 text-sm text-danger">
              {failed.detail ?? t("Could not set the cover.")}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function UploadPane({
  busy,
  error,
  onFile,
}: {
  busy: boolean;
  error: boolean;
  onFile: (f: File) => void;
}) {
  const t = useT();
  const [over, setOver] = useState(false);
  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f) onFile(f);
      }}
      className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-12 text-center text-sm transition ${over ? "border-brand bg-brand-weak" : "border-border"}`}
    >
      <svg
        width={36}
        height={36}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="text-brand"
        aria-hidden="true"
      >
        <path d="M4.5 16.5v3h15v-3M12 15V4.5M7.5 9 12 4.5 16.5 9" />
      </svg>
      <span className="font-semibold">
        {busy ? t("Uploading…") : t("Drop an image here or choose one")}
      </span>
      <span className="text-xs text-muted">
        {t(
          "JPEG, PNG or WebP. Large photos are shrunk first. It is added to the school's library.",
        )}
      </span>
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        aria-label={t("Choose an image")}
        disabled={busy}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
      {error ? (
        <span role="alert" className="text-danger">
          {t("That image could not be added.")}
        </span>
      ) : null}
    </label>
  );
}

export function UnsplashPane({
  covers,
  busy,
  onPick,
}: {
  covers: CoverApi;
  busy: boolean;
  onPick: (id: string) => void;
}) {
  const t = useT();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState(1);
  const results = useQuery({
    queryKey: ["unsplash", query, pages],
    queryFn: async () => {
      const all: UnsplashHit[] = [];
      let total = 1;
      for (let p = 1; p <= pages; p++) {
        const r = await covers.searchUnsplash(query, p);
        all.push(...r.results);
        total = r.totalPages;
      }
      return { all, total };
    },
    enabled: query.length > 0,
    staleTime: 10 * 60_000,
  });
  return (
    <div className="space-y-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPages(1);
          setQuery(q.trim());
        }}
      >
        <input
          aria-label={t("Search Unsplash")}
          placeholder={t("Search photos in English, e.g. plants, history, space")}
          className="min-w-0 flex-1 rounded-full border border-border bg-surface px-4 py-2 text-sm"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Button type="submit" disabled={!q.trim()}>
          {t("Search")}
        </Button>
      </form>
      {results.isError ? (
        <p role="alert" className="text-sm text-danger">
          {t("Unsplash is not answering right now. Try again in a while.")}
        </p>
      ) : null}
      {results.isFetching && !results.data ? (
        <p className="text-sm text-muted">{t("Searching…")}</p>
      ) : null}
      {results.data ? (
        results.data.all.length ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {results.data.all.map((h) => (
                <figure
                  key={h.id}
                  className="overflow-hidden rounded-xl border border-border bg-surface"
                >
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onPick(h.id)}
                    aria-label={
                      h.alt ? t("Use this photo: {alt}", { alt: h.alt }) : t("Use this photo")
                    }
                    className="group block aspect-[16/10] w-full overflow-hidden"
                    style={h.color ? { backgroundColor: h.color } : undefined}
                  >
                    <img
                      src={h.thumb}
                      alt={h.alt ?? ""}
                      loading="lazy"
                      className="h-full w-full object-cover transition group-hover:scale-105"
                    />
                  </button>
                  <figcaption className="truncate px-2.5 py-1.5 text-[11px] text-muted">
                    <UnsplashCredit author={h.author} />
                  </figcaption>
                </figure>
              ))}
            </div>
            {pages < results.data.total ? (
              <div className="text-center">
                <Button
                  variant="ghost"
                  disabled={results.isFetching}
                  onClick={() => setPages((p) => p + 1)}
                >
                  {t("More photos")}
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted">
            {t("No photos found. Try another word (in English).")}
          </p>
        )
      ) : null}
      <p className="text-xs text-muted">
        {t(
          "Photos from Unsplash are free to use; the photographer's name is always shown with the cover.",
        )}
      </p>
    </div>
  );
}
