// OGC brand logo — the Google-style "OGC" mark (from the OGC v2 landing), optionally
// locked up with a wordmark ("Platform" / "Learning"). The mark keeps its own brand colors
// in both themes; the wordmark uses currentColor. Decorative + labelled: callers that wrap
// it in a link should set the link's aria-label.
export function OgcLogo({
  wordmark,
  height = 26,
  className = "",
  wordmarkClassName = "",
}: {
  wordmark?: string;
  /** e.g. "hidden sm:inline" to keep only the mark on a phone */
  wordmarkClassName?: string;
  height?: number;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg
        height={height}
        viewBox="20 20 480 245"
        role="img"
        aria-label="OGC"
        style={{ display: "block" }}
      >
        <defs>
          <linearGradient id="ogc-logo-gt" x1="1" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FBBC04" />
            <stop offset="1" stopColor="#1E9E5A" />
          </linearGradient>
        </defs>
        <circle cx="110" cy="110" r="62" fill="none" stroke="#1A73E8" strokeWidth="36" />
        <circle cx="260" cy="110" r="62" fill="none" stroke="#EA4335" strokeWidth="36" />
        <path
          d="M322 110 V165 C322 215 270 235 205 222"
          fill="none"
          stroke="url(#ogc-logo-gt)"
          strokeWidth="36"
        />
        <path
          d="M457.5 70 A62 62 0 1 0 457.5 150"
          fill="none"
          stroke="#1E9E5A"
          strokeWidth="36"
        />
      </svg>
      {wordmark ? (
        <span
          className={`font-brand font-light tracking-wide ${wordmarkClassName}`}
          style={{ fontSize: `${Math.round(height * 0.82)}px` }}
        >
          {wordmark}
        </span>
      ) : null}
    </span>
  );
}
