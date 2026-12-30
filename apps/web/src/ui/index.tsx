// Reusable, responsive, accessible UI primitives (Architecture requirement #6).
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useT } from "../i18n";

export { OgcLogo } from "./OgcLogo";

/** true on a phone-width screen (below Tailwind's md), kept in step as the window resizes */
export function useNarrow(): boolean {
  const query = "(max-width: 767px)";
  const mq = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query)
      : null;
  const [on, setOn] = useState(() => mq()?.matches ?? false);
  useEffect(() => {
    const q = mq();
    if (!q) return;
    const f = (e: MediaQueryListEvent) => setOn(e.matches);
    setOn(q.matches);
    q.addEventListener?.("change", f);
    return () => q.removeEventListener?.("change", f);
  }, []);
  return on;
}

/** a row of pills or buttons that scrolls sideways on a phone instead of wrapping */
export const SCROLL_ROW = "-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]";

// Soft, brand-tinted elevation reused by cards and tiles (OGC v2 design language).
const CARD_SHADOW = "shadow-[0_6px_24px_-6px_rgba(40,70,140,0.10)]";

export interface Crumb {
  label: string;
  to?: string;
}

/** Breadcrumb trail rendered as a navigation landmark. The final (currentless) crumb
 *  is marked aria-current="page". */
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-4 text-sm text-muted">
      <ol className="flex flex-wrap items-center gap-1.5">
        {items.map((it, i) => (
          <li key={`${it.label}-${i}`} className="flex items-center gap-1.5">
            {it.to ? (
              <Link to={it.to} className="text-brand hover:underline">
                {it.label}
              </Link>
            ) : (
              <span aria-current="page" className="text-fg">
                {it.label}
              </span>
            )}
            {i < items.length - 1 ? <span aria-hidden="true">/</span> : null}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" }) {
  const base =
    "inline-flex items-center justify-center rounded-full px-5 py-2.5 text-sm font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed";
  const styles =
    variant === "primary"
      ? "bg-brand text-brand-fg shadow-sm hover:bg-brand-700"
      : "bg-transparent text-fg border border-border hover:bg-surface-2";
  return <button className={`${base} ${styles} ${className}`} {...props} />;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-ogc border border-border bg-surface p-5 ${CARD_SHADOW} ${className}`}>
      {children}
    </div>
  );
}

export function PageHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  const t = useT();
  return (
    <header className="mb-6">
      <h1 className="text-2xl font-bold tracking-tight">{t(title)}</h1>
      {subtitle ? <p className="mt-1 text-sm text-muted">{t(subtitle)}</p> : null}
    </header>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  const t = useT();
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted">
      <span
        aria-hidden="true"
        className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-brand"
      />
      {t(label)}…
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  const t = useT();
  return (
    <Card className="text-center">
      <p className="font-medium">{t(title)}</p>
      {hint ? <p className="mt-1 text-sm text-muted">{t(hint)}</p> : null}
    </Card>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const t = useT();
  return (
    <Card className="border-danger/40">
      <p role="alert" className="text-sm text-danger">
        {t(message)}
      </p>
      {onRetry ? (
        <Button variant="ghost" className="mt-3" onClick={onRetry}>
          {t("Try again")}
        </Button>
      ) : null}
    </Card>
  );
}

/** Linear progress bar. Shared primitive (was duplicated in learner/learning features). */
export function ProgressBar({
  pct,
  label,
  className = "",
}: {
  pct: number;
  label?: string;
  className?: string;
}) {
  const v = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <div
      className={`h-2 w-full overflow-hidden rounded-full bg-brand-weak ${className}`.trim()}
      role="progressbar"
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? `Progress ${v}%`}
    >
      <div className="h-full bg-brand" style={{ width: `${v}%` }} />
    </div>
  );
}

/** Circular progress ring (SVG donut) with the percentage centered. */
export function ProgressRing({
  pct,
  label,
  size = 72,
  stroke = 8,
}: {
  pct: number;
  label?: string;
  size?: number;
  stroke?: number;
}) {
  const v = Math.max(0, Math.min(100, Math.round(pct)));
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - v / 100);
  return (
    <div
      className="relative inline-flex items-center justify-center text-brand"
      role="progressbar"
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? `Progress ${v}%`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          className="stroke-brand-weak"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-[stroke-dashoffset] duration-500"
        />
      </svg>
      <span aria-hidden="true" className="absolute text-sm font-semibold text-fg">
        {v}%
      </span>
    </div>
  );
}

/** Small rounded pill for categorical labels (level, format, status). */
export function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs font-medium">
      {children}
    </span>
  );
}

export type StatIconName =
  | "users"
  | "money"
  | "clock"
  | "pointer"
  | "chart"
  | "star"
  | "book"
  | "building"
  | "funnel"
  | "check";
export type StatTone = "blue" | "purple" | "orange" | "green" | "pink" | "red";

/** 24×24 line icons for stat tiles, drawn for OGC. */
const STAT_ICON: Record<StatIconName, string> = {
  users:
    "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.8c1.9.7 3.1 2.6 3.5 5.2",
  money: "M3.5 7h17v10h-17zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6.5 10v.01M17.5 14v.01",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5V12l3 2",
  pointer:
    "M9 11V5.5a1.5 1.5 0 0 1 3 0V10l4.6.9a2 2 0 0 1 1.6 2.3l-.8 4.3A3 3 0 0 1 14.5 20h-3.3a3 3 0 0 1-2.4-1.2L5.6 14.6a1.5 1.5 0 0 1 2.2-2L9 13.6M5 3.5l1.2 1.2M3.5 8H5M15 3.5l-1.2 1.2",
  chart: "M4 20V10M10 20V4M16 20v-7M21 20H3",
  star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
  book: "M4 5.5c2.7-1 5.3-1 8 .8 2.7-1.8 5.3-1.8 8-.8v13c-2.7-1-5.3-1-8 .8-2.7-1.8-5.3-1.8-8-.8zM12 6.3v13.5",
  building:
    "M4 20.5V8l8-4.5L20 8v12.5M2.5 20.5h19M9 20.5v-5h6v5M8 10.5h.01M12 10.5h.01M16 10.5h.01",
  funnel: "M3.5 5h17l-6.5 8v5.5l-4 2V13z",
  check: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.3l2.7 2.7L16.2 9.5",
};

/** Pick an icon from the label (English or Vietnamese) when the tile does not name one. */
const STAT_ICON_GUESS: [RegExp, StatIconName][] = [
  [/click|bấm|nhấp|truy cập|visit/i, "pointer"],
  [/point|điểm|xp|level/i, "star"],
  [/wait|chờ|upcoming|sắp|pending|hour|giờ|overdue|quá hạn|day|ngày/i, "clock"],
  [/confirm|xác nhận|complet|hoàn thành|attend|có mặt|active/i, "check"],
  [
    /revenue|doanh thu|credit|tín dụng|outstanding|chưa thu|collect|đã thu|tuition|học phí|paid|vnd|₫|mrr|ltv|price|giá|invoice|hoá đơn/i,
    "money",
  ],
  [/rate|tỉ lệ|tỷ lệ|k-factor|conversion|chuyển đổi|progress|tiến độ|%|cohort/i, "chart"],
  [/lead|tuyển sinh|funnel|phễu|enquir|inquir/i, "funnel"],
  [/course|khoá|khóa|lesson|bài/i, "book"],
  [/center|cơ sở|organi|tổ chức|campus/i, "building"],
  [
    /learner|student|học viên|referrer|người|customer|khách|member|thành viên|staff|teacher|giáo viên|guardian|phụ huynh|class|lớp/i,
    "users",
  ],
];

export function StatGlyph({ name }: { name: StatIconName }) {
  return (
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={STAT_ICON[name]} />
    </svg>
  );
}

/**
 * Labelled metric for dashboard summaries, shared across feature dashboards: a soft tinted card
 * with an icon tile (the tone cycles along a row; `tone` and `icon` override it).
 */
export function StatTile({
  label,
  value,
  hint,
  icon,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: StatIconName;
  tone?: StatTone;
}) {
  const glyph = icon ?? STAT_ICON_GUESS.find(([re]) => re.test(label))?.[1] ?? "chart";
  return (
    <div
      data-tone={tone}
      className={`ogc-stat relative isolate overflow-hidden rounded-ogc-lg p-4 sm:p-5 ${CARD_SHADOW}`}
    >
      <svg
        className="ogc-stat-deco pointer-events-none absolute -bottom-6 -right-6 -z-10"
        width={110}
        height={110}
        viewBox="0 0 110 110"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.2}
        aria-hidden="true"
      >
        {[18, 30, 42, 54].map((r) => (
          <circle key={r} cx={70} cy={70} r={r} />
        ))}
      </svg>
      <div className="flex items-center gap-2.5">
        <span className="ogc-stat-icon inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
          <StatGlyph name={glyph} />
        </span>
        <p className="min-w-0 text-sm font-medium leading-snug text-fg/80">{label}</p>
      </div>
      <p className="mt-3 text-2xl font-bold tracking-tight">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

/** a StatTile that filters the list below when pressed (press again to clear) */
export function StatFilter({
  pressed,
  onClick,
  ...tile
}: Parameters<typeof StatTile>[0] & { pressed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`rounded-ogc-lg text-left transition hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${pressed ? "ring-2 ring-brand ring-offset-2 ring-offset-bg" : ""}`}
    >
      <StatTile {...tile} />
    </button>
  );
}

export function NonProductionBanner() {
  return (
    <div className="bg-danger/10 text-danger text-center text-xs py-1 px-3 border-b border-danger/30">
      NON-PRODUCTION · synthetic demo data · mock authorization · not for real learner data
    </div>
  );
}

export type ChipTone = "plain" | "success" | "info" | "warn" | "muted" | "accent" | "danger";
const CHIP: Record<ChipTone, string> = {
  plain: "border border-border bg-surface text-fg/80",
  success: "bg-success-weak text-success-ink",
  info: "bg-brand-weak text-brand-ink",
  warn: "bg-amber-weak text-amber-ink",
  muted: "bg-surface-2 text-muted line-through",
  accent: "ogc-tone-soft",
  danger: "bg-danger-weak text-danger",
};

/** A small rounded label, optionally with a stat icon; tones from the design tokens. */
export function Chip({
  tone = "plain",
  icon,
  children,
}: {
  tone?: ChipTone;
  icon?: StatIconName;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium [&_svg]:h-3.5 [&_svg]:w-3.5 ${CHIP[tone]}`}
    >
      {icon ? <StatGlyph name={icon} /> : null}
      {children}
    </span>
  );
}
