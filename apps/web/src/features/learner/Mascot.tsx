/*
 * C-5 (owner 21/12): a mascot on the learner's lessons — the school's own (Brand → Mascot: a name
 * and a picture from the school's library) or OGC's: "Ogi", a small owl drawn for OGC. It cheers
 * the learner on in a speech bubble; the learner may hide it (remembered on this device).
 */
import { useEffect, useMemo, useState } from "react";
import type { MascotMood } from "@ogc/contracts";
import { useQuery } from "@tanstack/react-query";
import { useT } from "../../i18n";
import { useClassCoursePlayerApi } from "./classCoursePlayerApi";

const HIDE_KEY = "ogc.mascot.hidden";
const readHidden = () => {
  try {
    return window.localStorage.getItem(HIDE_KEY) === "1";
  } catch {
    return false;
  }
};

/** Ogi, OGC's owl (an original drawing). */
export function OgiOwl({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 130" className={className} aria-hidden="true">
      <ellipse cx="60" cy="122" rx="30" ry="5" fill="#0b1f4b" opacity="0.08" />
      <path d="M30 40 22 16 44 30M90 40 98 16 76 30" fill="#2f5bff" />
      <ellipse cx="60" cy="76" rx="40" ry="44" fill="#3d63ff" />
      <path
        d="M22 78c-8 10-8 26 4 34 2-12 4-22 6-30zM98 78c8 10 8 26-4 34-2-12-4-22-6-30z"
        fill="#2747d9"
      />
      <ellipse cx="60" cy="92" rx="25" ry="26" fill="#eef2ff" />
      <path
        d="M48 88q4 3 8 0M64 98q4 3 8 0M52 104q4 3 8 0"
        stroke="#c5d0ff"
        strokeWidth="2"
        fill="none"
        strokeLinecap="round"
      />
      <circle cx="44" cy="58" r="16" fill="#fff" />
      <circle cx="76" cy="58" r="16" fill="#fff" />
      <circle cx="46" cy="60" r="7.5" fill="#0b1f4b" />
      <circle cx="74" cy="60" r="7.5" fill="#0b1f4b" />
      <circle cx="48.5" cy="57" r="2.4" fill="#fff" />
      <circle cx="76.5" cy="57" r="2.4" fill="#fff" />
      <path d="M54 70h12l-6 9z" fill="#ff9f1c" />
      <circle cx="32" cy="72" r="4.5" fill="#ff8fb1" opacity="0.6" />
      <circle cx="88" cy="72" r="4.5" fill="#ff8fb1" opacity="0.6" />
      <path d="M46 118h10M64 118h10" stroke="#ff9f1c" strokeWidth="5" strokeLinecap="round" />
    </svg>
  );
}

/** BR-1: a stable pick from the school's lines for this moment (same moment, same line). */
function pickLine(lines: string[], seed: string): string | undefined {
  const usable = lines.map((l) => l.trim()).filter(Boolean);
  if (!usable.length) return undefined;
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return usable[Math.abs(h) % usable.length];
}

/**
 * BR-1: `mood` picks the school's picture and lines for that moment (welcome, thinking,
 * encouraging, celebrating); `keepSay` keeps an instruction ("press Complete lesson") over them.
 */
export function Mascot({
  say,
  compact = false,
  mood,
  keepSay = false,
}: {
  say: string;
  compact?: boolean;
  mood?: MascotMood;
  keepSay?: boolean;
}) {
  const t = useT();
  const api = useClassCoursePlayerApi();
  const m = useQuery({
    queryKey: [...api.key, "mascot"],
    queryFn: () => api.mascot!(),
    enabled: !!api.mascot,
    staleTime: 10 * 60_000,
  });
  const forMood = mood ? m.data?.moods?.[mood] : undefined;
  const imageId = forMood?.imageId ?? m.data?.imageId ?? null;
  const line = useMemo(
    () => (keepSay ? undefined : pickLine(forMood?.lines ?? [], `${mood}:${say}`)),
    [forMood, keepSay, mood, say],
  );
  const img = useQuery({
    queryKey: ["media-image", imageId],
    queryFn: () => api.imageUrl!(imageId!),
    enabled: !!imageId && !!api.imageUrl,
    staleTime: Infinity,
  });
  const [hidden, setHidden] = useState(readHidden);
  useEffect(() => {
    try {
      window.localStorage.setItem(HIDE_KEY, hidden ? "1" : "0");
    } catch {
      /* no storage here (Zalo Mini App): kept for this visit only */
    }
  }, [hidden]);
  const name = m.data?.name || "Ogi";
  if (hidden)
    return (
      <button
        type="button"
        onClick={() => setHidden(false)}
        className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold"
      >
        {t("Show {name}", { name })}
      </button>
    );
  return (
    <div
      className={`flex ${compact ? "flex-row items-center gap-3" : "flex-col items-center gap-2 text-center"}`}
    >
      <div className={`ogc-mascot-bob shrink-0 ${compact ? "h-16 w-16" : "h-32 w-32"}`}>
        {img.data ? (
          <img src={img.data} alt={name} className="h-full w-full object-contain" />
        ) : (
          <OgiOwl className="h-full w-full" />
        )}
      </div>
      <div className={`min-w-0 ${compact ? "" : "w-full"} space-y-1.5`}>
        <p
          className="ogc-bubble relative rounded-2xl border-2 border-[#0b1f4b] bg-surface px-4 py-2.5 font-brand text-sm font-semibold leading-snug dark:border-border"
          aria-live="polite"
        >
          {line ?? say}
        </p>
        <button
          type="button"
          onClick={() => setHidden(true)}
          className="rounded-full border border-border bg-surface px-3 py-0.5 text-[11px] font-semibold"
        >
          {t("Hide {name}", { name })}
        </button>
      </div>
    </div>
  );
}
