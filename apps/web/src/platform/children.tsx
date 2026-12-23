// GU-2 (owner 23/12): a parent picks which child the parent pages show — a drop-down in the
// header, as in EduOS's Parent Portal but compact. The choice is kept per account in the browser;
// "" means every child. One store per account, read without a query client (the shell renders
// outside one).
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MyChild } from "@ogc/contracts";
import { useT } from "../i18n";
import { platformApi } from "./client";
import type { PlatformSession } from "./session";
import { Avatar } from "./avatars";

type Store = { kids: MyChild[] | null; active: string };
const stores = new Map<string, Store>();
const listeners = new Set<() => void>();
const keyOf = (s: PlatformSession) => `${s.orgId}:${s.principalId}`;
const saved = (k: string) => {
  try {
    return window.localStorage.getItem(`ogc:child:${k}`) ?? "";
  } catch {
    return "";
  }
};
const emit = () => listeners.forEach((l) => l());

async function load(s: PlatformSession) {
  const k = keyOf(s);
  try {
    const kids = await platformApi.myChildren(s);
    const st = stores.get(k) ?? { kids: null, active: saved(k) };
    const active = kids.some((c) => c.id === st.active)
      ? st.active
      : kids.length === 1
        ? kids[0]!.id
        : "";
    stores.set(k, { kids, active });
  } catch {
    stores.set(k, { kids: [], active: "" });
  }
  emit();
}

export function setActiveChild(s: PlatformSession, id: string) {
  const k = keyOf(s);
  const st = stores.get(k) ?? { kids: null, active: "" };
  stores.set(k, { ...st, active: id });
  try {
    window.localStorage.setItem(`ogc:child:${k}`, id);
  } catch {
    /* the choice lasts for this visit */
  }
  emit();
}

/** The parent's children and the one chosen ("" = all). Learners get themselves. */
export function useChildren(s: PlatformSession | null): {
  kids: MyChild[];
  active: string;
  loaded: boolean;
} {
  const k = s ? keyOf(s) : "";
  const st = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (k ? (stores.get(k) ?? null) : null),
  );
  useEffect(() => {
    if (s && (s.role === "guardian" || s.role === "learner") && !stores.has(keyOf(s))) {
      stores.set(keyOf(s), { kids: null, active: saved(keyOf(s)) });
      void load(s);
    }
  }, [s]);
  return { kids: st?.kids ?? [], active: st?.active ?? "", loaded: !!st?.kids };
}

/** The header's drop-down (parents with a linked child). */
export function ChildSwitcher({ session }: { session: PlatformSession }) {
  const t = useT();
  const { kids, active } = useChildren(session);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  if (session.role !== "guardian" || !kids.length) return null;
  const cur = kids.find((k) => k.id === active) ?? null;
  const many = kids.length > 1;
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t("Child: {name}", { name: cur?.name ?? t("All children") })}
        disabled={!many}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 rounded-full border border-border bg-surface py-1 pl-1 pr-3 text-sm shadow-sm hover:bg-surface-2 disabled:cursor-default disabled:hover:bg-surface"
      >
        {cur ? (
          <Avatar session={session} id={cur.id} name={cur.name} size={28} />
        ) : (
          <span
            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-brand-weak text-sm"
            aria-hidden="true"
          >
            👨‍👩‍👧
          </span>
        )}
        <span className="max-w-[7rem] truncate font-semibold sm:max-w-[11rem]">
          {cur?.name ?? t("All children")}
        </span>
        {many ? (
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            aria-hidden="true"
            className={`transition ${open ? "rotate-180" : ""}`}
          >
            <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : null}
      </button>
      {open ? (
        <div
          role="listbox"
          aria-label={t("Children ({n})", { n: kids.length })}
          className="absolute left-0 z-50 mt-2 w-72 rounded-ogc-lg border border-border bg-surface p-1.5 shadow-xl sm:left-auto sm:right-0"
        >
          <p className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
            {t("Children ({n})", { n: kids.length })}
          </p>
          {[...kids, null].map((k) => {
            const id = k?.id ?? "";
            const on = active === id;
            return (
              <button
                key={id || "all"}
                type="button"
                role="option"
                aria-selected={on}
                onClick={() => {
                  setActiveChild(session, id);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-ogc px-2.5 py-2 text-left text-sm ${
                  on ? "bg-brand-weak" : "hover:bg-surface-2"
                }`}
              >
                {k ? (
                  <Avatar session={session} id={k.id} name={k.name} size={36} />
                ) : (
                  <span
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-surface-2"
                    aria-hidden="true"
                  >
                    👨‍👩‍👧
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">
                    {k?.name ?? t("All children")}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {k
                      ? [k.classes.join(", "), k.centers.join(", ")].filter(Boolean).join(" · ") ||
                        t("No class yet")
                      : t("Everything for the whole family")}
                  </span>
                </span>
                {on ? (
                  <span className="text-brand" aria-hidden="true">
                    ✓
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
