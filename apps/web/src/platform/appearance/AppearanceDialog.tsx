// "Background & theme" (owner 20/12): light / dark / system, then a background — the center's
// default, a colour, a gradient, a picture, or an uploaded image. An org admin can also set the
// center's default for everyone. Every choice is saved to the account at once.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { ApiError, platformApi, type Background, type MotionChoice, type ThemeChoice } from "../client";
import type { PlatformSession } from "../session";
import { applyTheme, useAppearance } from "./AppearanceProvider";
import { PRESETS, type PresetKind } from "./presets";

const MAX_SIDE = 1920;
const MAX_BYTES = 1_500_000;
const MAX_VIDEO_BYTES = 15 * 1024 * 1024;

/** A JPEG of the frame at ~1 s (or the first), at most 1280 px wide — the video's poster. */
export async function posterOf(file: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = url;
    await new Promise<void>((ok, bad) => {
      v.onloadeddata = () => ok();
      v.onerror = () => bad(new Error("bad_video"));
    });
    v.currentTime = Math.min(1, (v.duration || 2) / 2);
    await new Promise<void>((ok) => (v.onseeked = () => ok()));
    const scale = Math.min(1, 1280 / (v.videoWidth || 1280));
    const c = document.createElement("canvas");
    c.width = Math.round((v.videoWidth || 1280) * scale);
    c.height = Math.round((v.videoHeight || 720) * scale);
    c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
    return await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.8));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Shrink a picked photo in the browser (≤ 1920 px, ≤ 1.5 MB) and return it as a data URL. */
/**
 * Fit a picture under the upload limits. Photos become JPEG; with `keepAlpha` (logos, mascots)
 * a transparent background stays transparent: WebP (or PNG where the browser cannot write WebP),
 * made smaller until it fits — JPEG has no transparency and turns it black (BR-1b).
 */
export async function shrinkImage(file: File, opts: { keepAlpha?: boolean } = {}): Promise<string> {
  const bmp = await createImageBitmap(file);
  const draw = (side: number) => {
    const scale = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  };
  const fits = (url: string) => (url.length * 3) / 4 < MAX_BYTES;
  if (opts.keepAlpha) {
    for (const side of [1024, 768, 512, 384]) {
      const c = draw(side);
      for (const q of [0.9, 0.8, 0.65]) {
        const url = c.toDataURL("image/webp", q);
        if (!url.startsWith("data:image/webp")) break; // no WebP writer here (older Safari)
        if (fits(url)) return url;
      }
      const png = c.toDataURL("image/png");
      if (fits(png)) return png;
    }
    throw new Error("too_large");
  }
  const c = draw(MAX_SIDE);
  for (const q of [0.85, 0.75, 0.6, 0.45]) {
    const url = c.toDataURL("image/jpeg", q);
    if ((url.length * 3) / 4 < MAX_BYTES) return url;
  }
  throw new Error("too_large");
}

const keyOf = (b: Background) =>
  !b ? "" : b.kind === "preset" ? `p:${b.id}` : b.kind === "image" ? `i:${b.imageId}` : `v:${b.videoId}`;
const same = (a: Background, b: Background) => keyOf(a) === keyOf(b);

function Swatch({
  label,
  css,
  selected,
  onPick,
  onDelete,
  badge,
}: {
  label: string;
  css: string;
  selected: boolean;
  onPick: () => void;
  onDelete?: () => void;
  badge?: string;
}) {
  const t = useT();
  return (
    <div className="relative">
      <button
        type="button"
        aria-pressed={selected}
        aria-label={label}
        title={label}
        onClick={onPick}
        className={`block h-16 w-full rounded-ogc border transition ${
          selected ? "border-brand ring-2 ring-brand ring-offset-2 ring-offset-surface" : "border-border hover:border-brand"
        }`}
        style={{ background: css.replace(/ fixed/g, "") }}
      />
      {badge ? (
        <span aria-hidden="true" className="pointer-events-none absolute bottom-1 left-1 rounded-full bg-black/55 px-1.5 text-[10px] text-white">
          {badge}
        </span>
      ) : null}
      {onDelete ? (
        <button
          type="button"
          aria-label={t("Delete {name}", { name: label })}
          onClick={onDelete}
          className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-surface text-xs text-muted shadow hover:text-danger"
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

const KIND_TITLE: Record<PresetKind, string> = {
  color: "Colours",
  gradient: "Gradients",
  picture: "Pictures",
  animated: "Animated",
  video: "Videos",
};

export function AppearanceDialog({ session, onClose }: { session: PlatformSession; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const { view, theme, motion, dark, imageUrls, posterUrls } = useAppearance();
  const [target, setTarget] = useState<"mine" | "org">("mine");
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    box.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const refresh = () => void qc.invalidateQueries({ queryKey: ["appearance"] });
  const fail = (e: unknown) => {
    const code = e instanceof ApiError ? String((e.body as { error?: string } | null)?.error ?? e.status) : (e as Error).message;
    setError(
      code === "too_many_images" || code === "too_many_videos"
        ? t("You have reached the limit of uploads. Delete one first.")
        : code === "image_too_large" || code === "too_large"
          ? t("This image is too large.")
          : code === "video_too_large" || code === "413"
            ? t("This video is too large (at most 15 MB).")
            : code === "bad_image"
              ? t("Use a JPEG, PNG or WebP photo.")
              : code === "bad_video"
                ? t("Use an MP4 or WebM video.")
                : t("Could not save. Please try again."),
    );
  };
  const save = useMutation({
    mutationFn: async (v: { background?: Background; theme?: ThemeChoice; motion?: MotionChoice }) => {
      setError(null);
      if (target === "org" && v.background !== undefined) await platformApi.setOrgBackground(session, v.background);
      else await platformApi.setMyAppearance(session, v);
    },
    onSuccess: refresh,
    onError: fail,
  });
  const upload = useMutation({
    mutationFn: async (f: File) => {
      setError(null);
      let bg: Background;
      if (f.type === "video/mp4" || f.type === "video/webm") {
        if (f.size > MAX_VIDEO_BYTES) throw new Error("video_too_large");
        const { id } = await platformApi.uploadBackgroundVideo(session, target, f, f.type);
        const poster = await posterOf(f);
        if (poster) await platformApi.setVideoPoster(session, id, poster).catch(() => undefined);
        bg = { kind: "video", videoId: id };
      } else if (f.type.startsWith("video/")) {
        throw new Error("bad_video");
      } else {
        const { id } = await platformApi.uploadBackground(session, target, await shrinkImage(f));
        bg = { kind: "image", imageId: id };
      }
      if (target === "org") await platformApi.setOrgBackground(session, bg);
      else await platformApi.setMyAppearance(session, { background: bg });
    },
    onSuccess: refresh,
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: string) => platformApi.deleteBackground(session, id),
    onSuccess: refresh,
    onError: fail,
  });
  const removeVideo = useMutation({
    mutationFn: (id: string) => platformApi.deleteBackgroundVideo(session, id),
    onSuccess: refresh,
    onError: fail,
  });

  const current: Background = view ? (target === "org" ? view.org.background : view.mine.background) : null;
  const pick = (b: Background) => save.mutate({ background: b });
  const images = (view?.images ?? []).filter((i) => (target === "org" ? i.scope === "org" : true));
  const videos = (view?.videos ?? []).filter((v) => (target === "org" ? v.scope === "org" : true));
  const seg = (on: boolean) =>
    `flex-1 rounded-full px-3 py-1.5 text-sm transition ${on ? "bg-brand font-semibold text-brand-fg" : "text-muted hover:text-fg"}`;

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" role="presentation">
      <button type="button" aria-label={t("Close")} className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t("Background & theme")}
        className="relative max-h-[90dvh] w-full overflow-y-auto rounded-t-ogc-lg bg-surface p-5 shadow-xl focus:outline-none sm:max-w-2xl sm:rounded-ogc-lg"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-brand text-lg font-semibold">{t("Background & theme")}</h2>
          <button type="button" aria-label={t("Close")} onClick={onClose} className="rounded-full p-2 text-muted hover:bg-surface-2">
            ✕
          </button>
        </div>

        <section className="mb-5">
          <h3 className="mb-2 text-sm font-semibold text-muted">{t("Mode")}</h3>
          <div role="radiogroup" aria-label={t("Mode")} className="flex rounded-full border border-border p-0.5">
            {(["system", "light", "dark"] as ThemeChoice[]).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={theme === m} className={seg(theme === m)} onClick={() => {
                  applyTheme(m);
                  save.mutate({ theme: m });
                }}>
                {t(m === "system" ? "Follow system" : m === "light" ? "Light" : "Dark")}
              </button>
            ))}
          </div>
        </section>

        <section className="mb-5">
          <h3 className="mb-2 text-sm font-semibold text-muted">{t("Motion")}</h3>
          <div role="radiogroup" aria-label={t("Motion")} className="flex rounded-full border border-border p-0.5">
            {(["auto", "off"] as MotionChoice[]).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={motion === m} className={seg(motion === m)} onClick={() => save.mutate({ motion: m })}>
                {t(m === "auto" ? "Moving backgrounds on" : "Always still")}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted">
            {t("Animated and video backgrounds stay still on phones, in data-saver mode, when the system asks for less motion, and pause when the tab is hidden.")}
          </p>
        </section>

        {view?.canEditOrg ? (
          <section className="mb-5">
            <h3 className="mb-2 text-sm font-semibold text-muted">{t("Background for")}</h3>
            <div role="radiogroup" aria-label={t("Background for")} className="flex rounded-full border border-border p-0.5">
              <button type="button" role="radio" aria-checked={target === "mine"} className={seg(target === "mine")} onClick={() => setTarget("mine")}>
                {t("Only me")}
              </button>
              <button type="button" role="radio" aria-checked={target === "org"} className={seg(target === "org")} onClick={() => setTarget("org")}>
                {t("Everyone at the center (default)")}
              </button>
            </div>
            <p className="mt-1 text-xs text-muted">
              {t(
                target === "org"
                  ? "The default for every member; anyone who picked their own background keeps it."
                  : "Only you see this; it follows your account to any device.",
              )}
            </p>
          </section>
        ) : null}

        <section className="mb-5">
          <h3 className="mb-2 text-sm font-semibold text-muted">{t("Background")}</h3>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
            <div>
              <button
                type="button"
                aria-pressed={current === null}
                onClick={() => pick(null)}
                className={`flex h-16 w-full items-center justify-center rounded-ogc border bg-bg text-center text-xs text-muted transition ${
                  current === null ? "border-brand ring-2 ring-brand ring-offset-2 ring-offset-surface" : "border-border hover:border-brand"
                }`}
              >
                {t(target === "org" ? "OGC default" : "Center default")}
              </button>
            </div>
          </div>
        </section>

        {(["color", "gradient", "picture", "animated", "video"] as PresetKind[]).map((k) => (
          <section key={k} className="mb-5">
            <h3 className="mb-2 text-sm font-semibold text-muted">{t(KIND_TITLE[k])}</h3>
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
              {PRESETS.filter((p) => p.kind === k).map((p) => (
                <Swatch
                  key={p.id}
                  label={t(p.label)}
                  css={dark ? p.dark : p.light}
                  selected={same(current, { kind: "preset", id: p.id })}
                  onPick={() => pick({ kind: "preset", id: p.id })}
                  {...(k === "video" ? { badge: "▶" } : k === "animated" ? { badge: "✦" } : {})}
                />
              ))}
            </div>
          </section>
        ))}

        <section className="mb-2">
          <h3 className="mb-2 text-sm font-semibold text-muted">
            {t(target === "org" ? "The center's uploads" : "Uploads")}
          </h3>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
            {videos.map((v) => {
              const url = posterUrls[v.id];
              return (
                <Swatch
                  key={v.id}
                  label={t(v.scope === "org" ? "Center video" : "My video")}
                  css={url ? `url("${url}") center / cover no-repeat` : "linear-gradient(135deg,#1d2a55,#3b2a6b)"}
                  selected={same(current, { kind: "video", videoId: v.id })}
                  onPick={() => pick({ kind: "video", videoId: v.id })}
                  {...((v.scope === "mine" || target === "org") && (v.scope === "mine" || view?.canEditOrg)
                    ? { onDelete: () => removeVideo.mutate(v.id) }
                    : {})}
                  badge="▶"
                />
              );
            })}
            {images.map((i) => {
              const url = imageUrls[i.id];
              const mayDelete = i.scope === "mine" || view?.canEditOrg;
              return (
                <Swatch
                  key={i.id}
                  label={t(i.scope === "org" ? "Center photo" : "My photo")}
                  css={url ? `url("${url}") center / cover no-repeat` : "var(--ogc-surface-2)"}
                  selected={same(current, { kind: "image", imageId: i.id })}
                  onPick={() => pick({ kind: "image", imageId: i.id })}
                  {...(mayDelete && (i.scope === "mine" || target === "org") ? { onDelete: () => remove.mutate(i.id) } : {})}
                />
              );
            })}
            <button
              type="button"
              onClick={() => file.current?.click()}
              disabled={upload.isPending}
              className="flex h-16 flex-col items-center justify-center rounded-ogc border border-dashed border-border text-xs text-muted hover:border-brand hover:text-brand"
            >
              <span className="text-lg leading-none">+</span>
              {t(upload.isPending ? "Uploading…" : "Upload a photo or video")}
            </button>
            <input
              ref={file}
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
              className="hidden"
              aria-label={t("Upload a photo or video")}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) upload.mutate(f);
              }}
            />
          </div>
          <p className="mt-2 text-xs text-muted">
            {t("Photos: JPEG, PNG or WebP (large photos are reduced). Videos: MP4 or WebM, at most 15 MB; a short silent loop works best.")}
          </p>
        </section>
        {error ? (
          <p role="alert" className="mt-3 rounded-ogc bg-danger-weak px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
