// Applies the signed-in member's appearance (owner 20/12): the theme on <html data-theme> and the
// background layer behind the shell — a colour, gradient, picture, photo, an animated background
// or a video. The member's choice wins over the organization's default; both come from the API,
// so they follow the member to any device. The last theme is kept in the browser so the next page
// load does not flash the wrong one.
//
// Motion: animated and video backgrounds move only when the member's motion setting is "auto",
// the system does not ask for reduced motion, the screen is not phone-sized and the browser is
// not in data-saver mode. Otherwise they stand still (a paused animation / the video's poster),
// and an uploaded video is not even downloaded.
import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { platformApi, type AppearanceView, type Background, type MotionChoice, type ThemeChoice } from "../client";
import type { PlatformSession } from "../session";
import { effectiveBackground, layerFor, type Layer } from "./presets";

const THEME_KEY = "ogc.theme";

interface Appearance {
  view: AppearanceView | null;
  background: Background;
  theme: ThemeChoice;
  motion: MotionChoice;
  dark: boolean;
  /** True when moving backgrounds actually move here. */
  moving: boolean;
  layer: Layer | null;
  /** Object URLs of uploaded images and video posters, by id (for previews). */
  imageUrls: Record<string, string>;
  posterUrls: Record<string, string>;
}
const Ctx = createContext<Appearance>({
  view: null,
  background: null,
  theme: "system",
  motion: "auto",
  dark: false,
  moving: false,
  layer: null,
  imageUrls: {},
  posterUrls: {},
});
export const useAppearance = () => useContext(Ctx);

function storedTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

/** Set <html data-theme> ("system" removes it, so the tokens follow prefers-color-scheme). */
export function applyTheme(theme: ThemeChoice) {
  const el = document.documentElement;
  if (theme === "system") el.removeAttribute("data-theme");
  else el.setAttribute("data-theme", theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* private mode */
  }
}

function useMedia(query: string): boolean {
  const q = useMemo(
    () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(query) : null),
    [query],
  );
  const [on, setOn] = useState(() => q?.matches ?? false);
  useEffect(() => {
    if (!q) return;
    const f = (e: MediaQueryListEvent) => setOn(e.matches);
    q.addEventListener("change", f);
    return () => q.removeEventListener("change", f);
  }, [q]);
  return on;
}

/** Fetch blobs with the grant and keep their object URLs while `ids` stays the same. */
function useBlobUrls(
  session: PlatformSession | null,
  ids: string[],
  get: (s: PlatformSession, id: string) => Promise<string>,
) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = ids.join(",");
  useEffect(() => {
    if (!session || !key) {
      setUrls({});
      return;
    }
    let live = true;
    const made: string[] = [];
    void Promise.all(
      key.split(",").map(async (id) => {
        try {
          const u = await get(session, id);
          made.push(u);
          return [id, u] as const;
        } catch {
          return null;
        }
      }),
    ).then((pairs) => {
      if (live) setUrls(Object.fromEntries(pairs.filter((p): p is readonly [string, string] => !!p)));
    });
    return () => {
      live = false;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [session, key, get]);
  return urls;
}

export function AppearanceProvider({ session, children }: { session: PlatformSession | null; children: ReactNode }) {
  const q = useQuery({
    queryKey: ["appearance", session?.principalId ?? "-"],
    queryFn: () => platformApi.appearance(session!),
    enabled: !!session,
    staleTime: 60_000,
  });
  const view = session ? (q.data ?? null) : null;
  const theme: ThemeChoice = view?.mine.theme ?? storedTheme();
  const motion: MotionChoice = view?.mine.motion ?? "auto";
  useEffect(() => {
    if (view || !session) applyTheme(session ? theme : storedTheme());
  }, [theme, view, session]);

  const systemDark = useMedia("(prefers-color-scheme: dark)");
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const phone = useMedia("(max-width: 640px)");
  const saveData =
    typeof navigator !== "undefined" &&
    (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
  const dark = theme === "dark" || (theme === "system" && systemDark);
  const moving = motion === "auto" && !reduced && !phone && !saveData;

  const imageUrls = useBlobUrls(session, (view?.images ?? []).map((i) => i.id), platformApi.backgroundImageUrl);
  const posterUrls = useBlobUrls(
    session,
    (view?.videos ?? []).filter((v) => v.hasPoster).map((v) => v.id),
    platformApi.backgroundPosterUrl,
  );
  const background = view ? effectiveBackground(view.org.background, view.mine.background) : null;
  // an uploaded video is downloaded only when it will actually play here
  const playId = background?.kind === "video" && moving ? [background.videoId] : [];
  const videoUrls = useBlobUrls(session, playId, platformApi.backgroundVideoUrl);

  const mediaUrl =
    background?.kind === "image"
      ? imageUrls[background.imageId]
      : background?.kind === "video"
        ? posterUrls[background.videoId]
        : undefined;
  const videoUrl = background?.kind === "video" ? videoUrls[background.videoId] : undefined;
  const layer = layerFor(background, {
    dark,
    moving,
    ...(mediaUrl ? { mediaUrl } : {}),
    ...(videoUrl ? { videoUrl } : {}),
  });

  const value = useMemo<Appearance>(
    () => ({ view, background, theme, motion, dark, moving, layer, imageUrls, posterUrls }),
    [view, background, theme, motion, dark, moving, layer, imageUrls, posterUrls],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
