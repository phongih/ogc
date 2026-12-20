// Applies the signed-in member's appearance (owner 20/12): the theme on <html data-theme> and the
// background on the shell. The member's choice wins over the organization's default; both come
// from the API, so they follow the member to any device. The last theme is also kept in the
// browser so the next page load does not flash the wrong one.
import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { platformApi, type AppearanceView, type Background, type ThemeChoice } from "../client";
import type { PlatformSession } from "../session";
import { backgroundCss, effectiveBackground } from "./presets";

const THEME_KEY = "ogc.theme";

interface Appearance {
  view: AppearanceView | null;
  background: Background;
  theme: ThemeChoice;
  dark: boolean;
  /** CSS `background` for the page, or undefined for the default. */
  css: string | undefined;
  /** Object URLs of uploaded images, by id (for previews). */
  imageUrls: Record<string, string>;
}
const Ctx = createContext<Appearance>({ view: null, background: null, theme: "system", dark: false, css: undefined, imageUrls: {} });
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

function useSystemDark(): boolean {
  const q = useMemo(
    () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null),
    [],
  );
  const [dark, setDark] = useState(() => q?.matches ?? false);
  useEffect(() => {
    if (!q) return;
    const on = (e: MediaQueryListEvent) => setDark(e.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, [q]);
  return dark;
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
  useEffect(() => {
    if (view || !session) applyTheme(session ? theme : storedTheme());
  }, [theme, view, session]);
  const systemDark = useSystemDark();
  const dark = theme === "dark" || (theme === "system" && systemDark);

  // uploaded images need the grant, so they are fetched once and shown through object URLs
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const ids = (view?.images ?? []).map((i) => i.id).join(",");
  useEffect(() => {
    if (!session || !ids) {
      setImageUrls({});
      return;
    }
    let live = true;
    const made: string[] = [];
    void Promise.all(
      ids.split(",").map(async (id) => {
        try {
          const u = await platformApi.backgroundImageUrl(session, id);
          made.push(u);
          return [id, u] as const;
        } catch {
          return null;
        }
      }),
    ).then((pairs) => {
      if (live) setImageUrls(Object.fromEntries(pairs.filter((p): p is readonly [string, string] => !!p)));
    });
    return () => {
      live = false;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [session, ids]);

  const background = view ? effectiveBackground(view.org.background, view.mine.background) : null;
  const css = backgroundCss(background, dark, background?.kind === "image" ? imageUrls[background.imageId] : undefined);
  const value = useMemo<Appearance>(
    () => ({ view, background, theme, dark, css, imageUrls }),
    [view, background, theme, dark, css, imageUrls],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
