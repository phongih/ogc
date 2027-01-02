// App icons for the launcher (UI-5): one simple line icon and one tile colour per Platform page,
// drawn for OGC (24×24, stroke = currentColor). Not taken from any other product.
import type { ReactNode } from "react";

export type Tone = "brand" | "practice" | "assess" | "adapt" | "amber" | "ink";

/** Tile background + icon colour, from the OGC tokens (light and dark). */
export const TONE_CLASS: Record<Tone, string> = {
  brand: "bg-cat-learn-weak text-cat-learn",
  practice: "bg-cat-practice-weak text-cat-practice",
  assess: "bg-cat-assess-weak text-cat-assess",
  adapt: "bg-cat-adapt-weak text-cat-adapt",
  amber: "bg-amber-weak text-amber-ink",
  ink: "bg-surface-2 text-brand-ink",
};

const P = (d: string) => <path d={d} />;

/** Icon paths by route. Unknown routes get a neutral square. */
const PATHS: Record<string, ReactNode> = {
  "/schedule": (
    <>
      {P(
        "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z",
      )}
      {P("M4 9.5h16M8.5 2.5v3M15.5 2.5v3M8 13h2M12 13h2M8 16.5h2")}
    </>
  ),
  "/my-schedule": (
    <>
      {P(
        "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z",
      )}
      {P("M4 9.5h16M8.5 2.5v3M15.5 2.5v3M8 13h2M12 13h2M8 16.5h2")}
    </>
  ),
  "/teach": <>{P("M3.5 5h17v10.5h-17zM8 19.5h8M12 15.5v4M10 8.5v4l3.5-2z")}</>,
  "/attendance": (
    <>
      {P(
        "M8 3.5v3M16 3.5v3M4.5 9h15M5.5 5.5h13a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1zM9 14.5l2 2 4-4",
      )}
    </>
  ),
  "/my-report-cards": (
    <>{P("M6.5 3.5h8l3.5 3.5v13.5h-11.5zM14.5 3.5V7H18M9 11h6M9 14.5h6M9 18h4")}</>
  ),
  "/my-attendance": (
    <>
      {P(
        "M8 3.5v3M16 3.5v3M4.5 9h15M5.5 5.5h13a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1zM9 14.5l2 2 4-4",
      )}
    </>
  ),
  "/makeups": (
    <>
      {P(
        "M4.5 12a7.5 7.5 0 0 1 13-5.1L19.5 9M19.5 4.5V9H15M19.5 12a7.5 7.5 0 0 1-13 5.1L4.5 15M4.5 19.5V15H9",
      )}
    </>
  ),
  "/my-makeups": (
    <>
      {P(
        "M4.5 12a7.5 7.5 0 0 1 13-5.1L19.5 9M19.5 4.5V9H15M19.5 12a7.5 7.5 0 0 1-13 5.1L4.5 15M4.5 19.5V15H9",
      )}
    </>
  ),
  "/courses": (
    <>
      {P(
        "M4 5.5c2.7-1 5.3-1 8 .8 2.7-1.8 5.3-1.8 8-.8v13c-2.7-1-5.3-1-8 .8-2.7-1.8-5.3-1.8-8-.8zM12 6.3v13.5",
      )}
    </>
  ),
  "/my-courses": (
    <>
      {P(
        "M4 5.5c2.7-1 5.3-1 8 .8 2.7-1.8 5.3-1.8 8-.8v13c-2.7-1-5.3-1-8 .8-2.7-1.8-5.3-1.8-8-.8zM12 6.3v13.5",
      )}
    </>
  ),
  "/dashboard": <>{P("M3.5 3.5h7v9h-7zM13.5 3.5h7v5h-7zM13.5 11.5h7v9h-7zM3.5 15.5h7v5h-7z")}</>,
  "/zalo-notify": <>{P("M7 3.5h10v17H7zM10.5 17.5h3")}</>,
  "/school-fees": <>{P("M4 6.5h16v11H4zM4 10h16M7.5 14h3")}</>,
  "/awards": (
    <>
      {P(
        "M8 3.5h8v5a4 4 0 0 1-8 0zM8 5H5v1.5a3 3 0 0 0 3 3M16 5h3v1.5a3 3 0 0 1-3 3M12 12.5v4M8.5 20.5h7M10 16.5h4v4h-4z",
      )}
    </>
  ),
  "/conduct": <>{P("M12 3.5l2.5 5 5.5.8-4 3.9.9 5.5L12 16l-4.9 2.7.9-5.5-4-3.9 5.5-.8z")}</>,
  "/contact-book": (
    <>{P("M5.5 3.5h11a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-11zM5.5 3.5v17M9 8h6M9 11.5h6M9 15h3")}</>
  ),
  "/conferences": (
    <>{P("M4 5.5h16v13H4zM4 9.5h16M8.5 3.5v4M15.5 3.5v4M8 13.5h2.5M13.5 13.5H16M8 16h2.5")}</>
  ),
  "/chat": <>{P("M4 5.5h16v10H9l-4 3.5V15.5H4zM8 9.5h8M8 12h5")}</>,
  "/letters": <>{P("M3.5 6.5h17v11h-17zM4 7l8 6 8-6")}</>,
  "/my-words": (
    <>{P("M5 4.5h10a3 3 0 0 1 3 3v12H8a3 3 0 0 1-3-3zM5 16.5a3 3 0 0 1 3-3h10M9 8.5h5")}</>
  ),
  "/child-courses": (
    <>
      {P(
        "M4 5.5c2.7-1 5.3-1 8 .8 2.7-1.8 5.3-1.8 8-.8v13c-2.7-1-5.3-1-8 .8-2.7-1.8-5.3-1.8-8-.8zM12 6.3v13.5",
      )}
    </>
  ),
  "/students": (
    <>
      {P(
        "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5",
      )}
      {P("M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.8c1.9.7 3.1 2.6 3.5 5.2")}
    </>
  ),
  "/admissions": <>{P("M3.5 5h17l-6.5 8v5.5l-4 2V13z")}</>,
  "/billing": (
    <>
      {P("M6 3.5h12v17l-2.5-1.5-2 1.5-1.5-1.5-1.5 1.5-2-1.5L6 20.5z")}
      {P("M9 8h6M9 11.5h6M9 15h3.5")}
    </>
  ),
  "/tuition": (
    <>
      {P("M3.5 7.5A2 2 0 0 1 5.5 5.5h13a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z")}
      {P("M3.5 10h17M7 15h3")}
    </>
  ),
  "/partners": (
    <>
      {P(
        "M2.5 12.5l4-4 3 1.5 2.5-2.5 3 0 6.5 5.5-3 3M8 14l3 3a1.5 1.5 0 0 0 2-2l-1-1M11 17.5l1 1a1.5 1.5 0 0 0 2-2M14 16.5a1.5 1.5 0 0 0 2-2l-3-3",
      )}
    </>
  ),
  "/growth": <>{P("M3.5 19.5h17M5.5 15.5l4.5-4.5 3 3 6-6.5M14.5 7.5h4.5V12")}</>,
  "/workforce": (
    <>
      {P(
        "M3.5 8.5A1.5 1.5 0 0 1 5 7h14a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5z",
      )}
      {P("M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3.5 12.5h17")}
    </>
  ),
  "/engine": (
    <>
      {P("M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z")}
      {P(
        "M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1",
      )}
    </>
  ),
  // K12-1: a school building with a flag
  "/school": (
    <>
      {P("M3.5 20.5h17M5 20.5V10l7-4 7 4v10.5M12 6V2.5l3 1.2-3 1.2")}
      {P("M10 20.5v-4.5h4v4.5M8 12.5h1.5M14.5 12.5H16")}
    </>
  ),
  // PF-1: a photo album
  "/portfolio": (
    <>
      {P("M3.5 6.5h13v12h-13z")}
      {P("M7 3.5h13.5v12M3.5 15l3.5-3.5 3 3 2-2 4.5 4.5M7.5 10a1 1 0 1 0 0-.01")}
    </>
  ),
  // IB-1: a graduation cap
  "/ib-manager": (
    <>
      {P("M2.5 9L12 4.5 21.5 9 12 13.5z")}
      {P("M6.5 11v4.5c1.5 1.5 3.5 2.2 5.5 2.2s4-.7 5.5-2.2V11M21.5 9v5")}
    </>
  ),
  "/brand": <>{P("M12 3l2.6 5.6 6 .6-4.5 4 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.5-4 6-.6z")}</>,
  "/website": (
    <>
      {P("M3.5 5.5h17v13h-17z")}
      {P("M3.5 9h17M6.5 7.2h.01M8.7 7.2h.01")}
    </>
  ),
  "/teaching": (
    <>
      {P("M3.5 4.5h17v11h-17zM8 20l4-4.5 4 4.5")}
      {P("M7 8.5h6M7 11.5h4")}
    </>
  ),
  "/public-profile": (
    <>
      {P("M4.5 4.5h15v15h-15z")}
      {P("M12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM7.5 17c.8-2 2.4-3 4.5-3s3.7 1 4.5 3")}
    </>
  ),
  "/home": <>{P("M3.5 11 12 4l8.5 7M6 9.5V20h4.5v-5.5h3V20H18V9.5")}</>,
  "/my-rewards": (
    <>
      {P("M7.5 4h9v5a4.5 4.5 0 0 1-9 0z")}
      {P("M7.5 6H4.5a3 3 0 0 0 3 4M16.5 6h3a3 3 0 0 1-3 4M12 13.5V17M8.5 20.5h7M9.5 17h5")}
    </>
  ),
  "/referrals": (
    <>
      {P("M4 10h16v10H4zM2.5 6.5h19V10h-19zM12 6.5V20")}
      {P("M12 6.5C10.5 3 7 3 7 5s3 1.5 5 1.5zM12 6.5c1.5-3.5 5-3.5 5-1.5s-3 1.5-5 1.5z")}
    </>
  ),
  "/consent": (
    <>{P("M12 3 4.5 6v5.5c0 4.5 3.2 8 7.5 9.5 4.3-1.5 7.5-5 7.5-9.5V6zM8.5 12l2.5 2.5 4.5-5")}</>
  ),
  "/members": (
    <>
      {P(
        "M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM5.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5",
      )}
      {P("M19 8v4M17 10h4")}
    </>
  ),
  "/platform": <>{P("M3 21h18M5 21V9l7-5 7 5v12M9 21v-6h6v6")}</>,
  "/business": (
    <>
      {P("M4 20V10M10 20V4M16 20v-7M22 20H2")}
      {P("M3.5 8.5 9 4l6 5 5.5-4.5")}
    </>
  ),
  "/setup": (
    <>
      {P("M4 20 14.5 9.5M13 8l3 3")}
      {P(
        "M17 3.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7zM8 4l.5 1.2L9.7 5.7 8.5 6.2 8 7.4 7.5 6.2 6.3 5.7 7.5 5.2zM19.5 12.5l.5 1.2 1.2.5-1.2.5-.5 1.2-.5-1.2-1.2-.5 1.2-.5z",
      )}
    </>
  ),
  "/classes": <>{P("M4 4.5h7v7H4zM13 4.5h7v7h-7zM4 13.5h7v7H4zM13 13.5h7v7h-7z")}</>,
  "/iios": (
    <>
      {P("M14.5 9.5a4.5 4.5 0 1 1-1.3-3.2A4.5 4.5 0 0 1 14.5 9.5z")}
      {P("M13.2 12.7 20 19.5M17 16.5l2-2M15 14.5l1.5-1.5")}
    </>
  ),
  "/plan": (
    <>
      {P("M3.5 6.5h17v11h-17z")}
      {P("M3.5 10h17M7 14.5h3")}
    </>
  ),
  "/access": (
    <>
      {P("M5.5 10.5h13v10h-13z")}
      {P("M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3M12 14.5v2.5")}
    </>
  ),
};

/** Tile colour by route, so a page keeps its colour in every place it appears. */
export const TONE: Record<string, Tone> = {
  "/schedule": "brand",
  "/my-schedule": "brand",
  "/teach": "practice",
  "/attendance": "adapt",
  "/my-attendance": "adapt",
  "/my-report-cards": "brand",
  "/makeups": "amber",
  "/my-makeups": "amber",
  "/courses": "practice",
  "/my-courses": "practice",
  "/child-courses": "practice",
  "/my-words": "assess",
  "/letters": "amber",
  "/chat": "brand",
  "/contact-book": "practice",
  "/conferences": "brand",
  "/conduct": "amber",
  "/awards": "brand",
  "/school-fees": "adapt",
  "/zalo-notify": "practice",
  "/dashboard": "brand",
  "/students": "adapt",
  "/admissions": "assess",
  "/billing": "adapt",
  "/tuition": "adapt",
  "/partners": "amber",
  "/growth": "assess",
  "/workforce": "brand",
  "/engine": "ink",
  "/brand": "amber",
  "/website": "brand",
  "/school": "brand",
  "/ib-manager": "practice",
  "/portfolio": "amber",
  "/teaching": "brand",
  "/public-profile": "practice",
  "/home": "brand",
  "/my-rewards": "amber",
  "/referrals": "assess",
  "/consent": "adapt",
  "/members": "brand",
  "/classes": "practice",
  "/setup": "amber",
  "/business": "assess",
  "/platform": "brand",
  "/iios": "ink",
  "/plan": "assess",
  "/access": "ink",
};

export function AppIcon({ to, size = 26 }: { to: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[to] ?? P("M5 5h14v14H5z")}
    </svg>
  );
}
