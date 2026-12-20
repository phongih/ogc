// PWA install (owner 20/12): register the service worker and keep the browser's install offer
// (`beforeinstallprompt`, Chrome / Edge / Android) so the app can ask at a good moment. Safari on
// iPhone/iPad has no such event: there the app explains "Share → Add to Home Screen".
import { useSyncExternalStore } from "react";

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: InstallEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const isStandalone = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.("(display-mode: standalone)").matches ||
    window.matchMedia?.("(display-mode: window-controls-overlay)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

export const isIos = () =>
  typeof navigator !== "undefined" &&
  /iphone|ipad|ipod/i.test(navigator.userAgent) &&
  !/crios|fxios|edgios/i.test(navigator.userAgent);

/** Call once at start-up, before React renders. */
export function setupPwa(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // we show our own offer
    deferred = e as InstallEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    deferred = null;
    emit();
  });
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        /* the app works without it */
      });
    });
  }
}

export type InstallState = "installed" | "available" | "ios" | "unavailable";

function state(): InstallState {
  if (installed || isStandalone()) return "installed";
  if (deferred) return "available";
  if (isIos()) return "ios";
  return "unavailable";
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    state,
    () => "unavailable",
  );
}

/** Show the browser's install dialog; true if the member accepted. */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null;
  emit();
  await e.prompt();
  const { outcome } = await e.userChoice;
  return outcome === "accepted";
}

// "Later" hides the offer for 14 days on this browser.
const LATER_KEY = "ogc.install.later";
const LATER_MS = 14 * 24 * 3600 * 1000;
export function snoozed(now = Date.now()): boolean {
  try {
    const t = Number(localStorage.getItem(LATER_KEY) ?? 0);
    return now - t < LATER_MS;
  } catch {
    return false;
  }
}
export function snooze(now = Date.now()): void {
  try {
    localStorage.setItem(LATER_KEY, String(now));
  } catch {
    /* private mode */
  }
}
