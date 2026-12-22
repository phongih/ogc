// AV-1 (owner 22/12): members' avatars — a drawn character, or (adults only) a small photo.
// One store per organization, read without a query client (the shell renders outside one):
// pages show <Avatar id=… name=…/>; the account menu opens <AvatarDialog/> to change one's own.
import { useEffect, useState, useSyncExternalStore } from "react";
import { AVATAR_PRESETS, type AvatarPreset, type AvatarsView } from "@ogc/contracts";
import { useT } from "../i18n";
import { ApiError, platformApi } from "./client";
import type { PlatformSession } from "./session";
import { AvatarArt, AVATAR_LABEL } from "./avatarArt";

type Store = { view: AvatarsView | null; photos: Map<string, string>; loading: boolean };
const stores = new Map<string, Store>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const storeOf = (org: string) => {
  let s = stores.get(org);
  if (!s) stores.set(org, (s = { view: null, photos: new Map(), loading: false }));
  return s;
};

async function load(session: PlatformSession) {
  const s = storeOf(session.orgId);
  if (s.loading) return;
  s.loading = true;
  try {
    s.view = await platformApi.avatars(session);
  } catch {
    s.view = s.view ?? { avatars: {}, me: { photoAllowed: session.role !== "learner" } };
  } finally {
    s.loading = false;
    stores.set(session.orgId, { ...s });
    emit();
  }
}

/** Ask again (after one's own avatar changed). */
export function avatarsChanged(session: PlatformSession) {
  void load(session);
}

export function useAvatars(session: PlatformSession | null): AvatarsView | null {
  const org = session?.orgId ?? "";
  const snap = useSyncExternalStore(subscribe, () => (org ? (stores.get(org) ?? null) : null));
  useEffect(() => {
    if (session && !storeOf(session.orgId).view) void load(session);
  }, [session]);
  return snap?.view ?? null;
}

function usePhoto(session: PlatformSession | null, principal: string | undefined, v: string | undefined) {
  const key = principal && v ? `${principal}@${v}` : "";
  const cached = session && key ? storeOf(session.orgId).photos.get(key) : undefined;
  const [url, setUrl] = useState<string | undefined>(cached);
  useEffect(() => {
    if (!session || !key) {
      setUrl(undefined);
      return;
    }
    const s = storeOf(session.orgId);
    const hit = s.photos.get(key);
    if (hit) {
      setUrl(hit);
      return;
    }
    let live = true;
    platformApi
      .avatarPhotoUrl(session, principal!, v!)
      .then((u) => {
        s.photos.set(key, u);
        if (live) setUrl(u);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [session, key, principal, v]);
  return url;
}

export const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

/**
 * A member's avatar by any id pages use (principal, teacher or learner id): their photo, their
 * character, or their initials.
 */
export function Avatar({
  session,
  id,
  name,
  size = 36,
  className = "",
  fallbackClassName = "bg-brand-weak text-brand-ink",
}: {
  session: PlatformSession | null;
  id: string | undefined;
  name: string;
  size?: number;
  className?: string;
  fallbackClassName?: string;
}) {
  const view = useAvatars(session);
  const ref = id ? view?.avatars[id] : undefined;
  const photo = usePhoto(session, ref?.principal, ref?.photo);
  const box = { width: size, height: size };
  if (ref?.preset)
    return (
      <span style={box} className={`inline-block shrink-0 rounded-full ${className}`}>
        <AvatarArt preset={ref.preset} className="block h-full w-full" />
      </span>
    );
  if (photo)
    return (
      <img src={photo} alt="" style={box} className={`shrink-0 rounded-full object-cover ${className}`} />
    );
  return (
    <span
      aria-hidden="true"
      style={{ ...box, fontSize: Math.max(10, Math.round(size * 0.34)) }}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold ${fallbackClassName} ${className}`}
    >
      {initialsOf(name)}
    </span>
  );
}

const MAX_DATA_URL = 60_000; // the API's /v1/ body limit is 64 KB
/** A centred square of the picture, as a small WebP (JPEG where WebP cannot be written). */
async function squarePhoto(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  for (const px of [320, 256, 192, 160]) {
    const c = document.createElement("canvas");
    c.width = c.height = px;
    const g = c.getContext("2d")!;
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, px, px);
    g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, px, px);
    for (const q of [0.85, 0.7, 0.55]) {
      let url = c.toDataURL("image/webp", q);
      if (!url.startsWith("data:image/webp")) url = c.toDataURL("image/jpeg", q);
      if (url.length < MAX_DATA_URL) return url;
    }
  }
  throw new Error("too_large");
}

export function AvatarDialog({ session, onClose }: { session: PlatformSession; onClose: () => void }) {
  const t = useT();
  const view = useAvatars(session);
  const me = view?.me;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const photoAllowed = me?.photoAllowed ?? session.role !== "learner";
  const myPhoto = usePhoto(session, me?.photo ? session.principalId : undefined, me?.photo);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
      await load(session);
    } catch (e) {
      setError(
        e instanceof Error && e.message === "too_large"
          ? t("That picture is too large. Try another one.")
          : e instanceof ApiError && e.status === 403
            ? t("Learners choose a character.")
            : t("Could not save. Please try again."),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" role="presentation">
      <button type="button" aria-label={t("Close")} className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Your avatar")}
        className="relative max-h-[90dvh] w-full overflow-y-auto rounded-t-ogc-lg bg-surface p-5 shadow-xl sm:max-w-lg sm:rounded-ogc-lg"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-brand text-lg font-semibold">{t("Your avatar")}</h2>
          <button type="button" aria-label={t("Close")} onClick={onClose} className="rounded-full p-2 text-muted hover:bg-surface-2">
            ✕
          </button>
        </div>
        <div className="mb-5 flex items-center gap-4">
          <Avatar session={session} id={session.principalId} name={session.displayName} size={72} />
          <div className="min-w-0 space-y-2">
            <p className="truncate font-semibold">{session.displayName}</p>
            <div className="flex flex-wrap items-center gap-2">
              {photoAllowed ? (
                <label className="relative cursor-pointer rounded-full border border-border bg-surface px-4 py-1.5 text-sm font-semibold hover:bg-surface-2">
                  {t(myPhoto ? "Change the photo" : "Upload a photo")}
                  <input
                    type="file"
                    accept="image/png,image/webp,image/jpeg"
                    aria-label={t("Upload a photo")}
                    className="absolute inset-0 cursor-pointer opacity-0"
                    disabled={busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void run(async () => platformApi.setAvatar(session, { dataUrl: await squarePhoto(f) }));
                    }}
                  />
                </label>
              ) : null}
              {me?.preset || me?.photo ? (
                <button
                  type="button"
                  disabled={busy}
                  className="text-sm font-medium text-muted hover:underline"
                  onClick={() => void run(() => platformApi.clearAvatar(session))}
                >
                  {t("Use my initials")}
                </button>
              ) : null}
            </div>
          </div>
        </div>
        <h3 className="mb-2 text-sm font-semibold text-muted">{t("Or pick a character")}</h3>
        <div role="radiogroup" aria-label={t("Characters")} className="grid grid-cols-4 gap-3 sm:grid-cols-6">
          {AVATAR_PRESETS.map((p: AvatarPreset) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={me?.preset === p}
              aria-label={t(AVATAR_LABEL[p])}
              title={t(AVATAR_LABEL[p])}
              disabled={busy}
              onClick={() => void run(() => platformApi.setAvatar(session, { preset: p }))}
              className={`rounded-full p-1 transition hover:scale-105 ${
                me?.preset === p ? "bg-brand-weak ring-[3px] ring-brand" : ""
              }`}
            >
              <AvatarArt preset={p} className="h-full w-full" />
            </button>
          ))}
        </div>
        {!photoAllowed ? (
          <p className="mt-4 text-xs text-muted">{t("Learners choose a character — no photos of children are kept.")}</p>
        ) : (
          <p className="mt-4 text-xs text-muted">
            {t("Staff and teachers' photos are seen by everyone at the center; a parent's photo only by staff, teachers and their own children.")}
          </p>
        )}
        {error ? (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
