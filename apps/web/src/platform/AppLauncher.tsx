// App launcher (UI-5): a 3×3-dot button in the top bar opens a panel of the member's pages as app
// tiles — favourites first (editable, remembered per browser and role), then every app by group.
// The pages are the same as the side menu: what a member may open is decided by navFor (and, for
// every request, by the API and IIOS).
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useT } from "../i18n";
import { AppIcon, TONE, TONE_CLASS } from "./appIcons";
import { navFor } from "./Shell";
import type { PlatformSession } from "./session";

const MAX_FAVOURITES = 9;
const keyFor = (role: string, admin: boolean) => `ogc.launcher.favourites.${role}${admin ? ".admin" : ""}`;

function loadFavourites(key: string): string[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null;
  } catch {
    return null;
  }
}
function saveFavourites(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* private mode: kept for this page only */
  }
}

function Dots() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="currentColor">
      {[3, 10, 17].flatMap((y) => [3, 10, 17].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.9" />))}
    </svg>
  );
}

function Tile({
  to,
  label,
  editing,
  starred,
  onStar,
}: {
  to: string;
  label: string;
  editing: boolean;
  starred: boolean;
  onStar: () => void;
}) {
  const t = useT();
  const body = (
    <>
      <span className={`relative flex h-12 w-12 items-center justify-center rounded-2xl ${TONE_CLASS[TONE[to] ?? "ink"]}`}>
        <AppIcon to={to} />
        {editing ? (
          <span
            aria-hidden="true"
            className={`absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border text-[11px] ${
              starred ? "border-amber bg-amber text-white" : "border-border bg-surface text-muted"
            }`}
          >
            ★
          </span>
        ) : null}
      </span>
      <span className="line-clamp-2 text-center text-xs leading-tight text-fg">{t(label)}</span>
    </>
  );
  const cls = "flex flex-col items-center gap-1.5 rounded-ogc px-1 py-2.5 transition hover:bg-surface-2 focus:bg-surface-2 focus:outline-none";
  return editing ? (
    <button
      type="button"
      className={cls}
      aria-pressed={starred}
      aria-label={t(starred ? "Remove {name} from favourites" : "Add {name} to favourites", { name: t(label) })}
      onClick={onStar}
    >
      {body}
    </button>
  ) : (
    <Link to={to} className={cls}>
      {body}
    </Link>
  );
}

export function AppLauncher({ session }: { session: Pick<PlatformSession, "role" | "orgAdmin"> }) {
  const t = useT();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const groups = navFor(session);
  const all = groups.flatMap((g) => g.items);
  const label = new Map(all.map((i) => [i.to, i.label]));
  const key = keyFor(session.role, session.orgAdmin === true);
  const [favourites, setFavourites] = useState<string[]>(
    () => (loadFavourites(key) ?? all.slice(0, 6).map((i) => i.to)).filter((to) => label.has(to)),
  );

  useEffect(() => {
    setOpen(false);
    setEditing(false);
  }, [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  const toggle = (to: string) =>
    setFavourites((f) => {
      const next = f.includes(to) ? f.filter((x) => x !== to) : f.length >= MAX_FAVOURITES ? f : [...f, to];
      saveFavourites(key, next);
      return next;
    });

  if (all.length === 0) return null;
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        className={`flex h-10 w-10 items-center justify-center rounded-full text-muted transition hover:bg-surface-2 hover:text-fg ${
          open ? "bg-surface-2 text-fg" : ""
        }`}
        aria-label={t("Apps")}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Dots />
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label={t("Apps")}
          className="fixed inset-x-3 top-[4.5rem] z-50 max-h-[calc(100dvh-5.5rem)] overflow-y-auto overscroll-contain rounded-ogc-lg border border-border bg-surface p-3 shadow-[0_24px_60px_-20px_rgba(20,40,90,0.35)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:max-h-[75vh] sm:w-[22rem]"
        >
          <div className="rounded-ogc-lg bg-bg p-3">
            <div className="mb-1 flex items-center justify-between">
              <h2 className="font-brand text-base font-semibold">{t("Your favourites")}</h2>
              <button
                type="button"
                className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
                  editing ? "bg-brand text-brand-fg" : "bg-brand-weak text-brand-ink hover:bg-brand hover:text-brand-fg"
                }`}
                aria-label={t(editing ? "Done" : "Edit favourites")}
                aria-pressed={editing}
                onClick={() => setEditing((e) => !e)}
              >
                {editing ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                    <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                    <path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            </div>
            {editing ? (
              <p className="mb-1 text-xs text-muted">
                {t("Tap an app below to add or remove it (up to {n}).", { n: MAX_FAVOURITES })}
              </p>
            ) : null}
            {favourites.length ? (
              <ul className="grid grid-cols-3 gap-1" aria-label={t("Your favourites")}>
                {favourites.map((to) => (
                  <li key={to}>
                    <Tile to={to} label={label.get(to) ?? to} editing={editing} starred onStar={() => toggle(to)} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-3 text-center text-xs text-muted">{t("No favourites yet — tap the pencil to choose some.")}</p>
            )}
          </div>
          {groups.map((g) => (
            <div key={g.title} className="mt-3 px-1">
              <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-2">{t(g.title)}</p>
              <ul className="grid grid-cols-3 gap-1">
                {g.items.map((i) => (
                  <li key={i.to}>
                    <Tile
                      to={i.to}
                      label={i.label}
                      editing={editing}
                      starred={favourites.includes(i.to)}
                      onStar={() => toggle(i.to)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
