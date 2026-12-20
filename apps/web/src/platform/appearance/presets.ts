// Background presets (owner 20/12): soft colours, gradients and pictures drawn for OGC as SVG, each
// with a light and a dark version so text stays readable in both themes. The server stores only
// the id (`{ kind: "preset", id }`); unknown ids fall back to the default.
import type { Background } from "../client";

export type PresetKind = "color" | "gradient" | "picture" | "animated" | "video";
export interface Preset {
  id: string;
  label: string;
  kind: PresetKind;
  light: string; // CSS `background` value (for animated/video: the still shown as a fallback)
  dark: string;
  /** Animated presets: the CSS class of the moving layer (motion.css). */
  animation?: string;
  /** Video presets: a short muted loop bundled with the app, and its poster. */
  video?: { src: string; poster: string };
}

const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
const svg = (w: number, h: number, body: string, extra = "") =>
  `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}' ${extra}>${body}</svg>`;

// ── pictures (original SVG art) ──────────────────────────────────────────────────────────────
const hills = (sky: string, a: string, b: string, c: string) =>
  svg(
    1600,
    900,
    `<rect width='1600' height='900' fill='${sky}'/>` +
      `<path d='M0 560 C260 470 470 520 700 470 S1200 380 1600 450 V900 H0Z' fill='${a}'/>` +
      `<path d='M0 660 C300 590 520 650 820 600 S1300 540 1600 600 V900 H0Z' fill='${b}'/>` +
      `<path d='M0 770 C340 720 640 780 960 740 S1400 700 1600 730 V900 H0Z' fill='${c}'/>`,
    "preserveAspectRatio='xMidYMid slice'",
  );
const waves = (bg: string, a: string, b: string) =>
  svg(
    1600,
    900,
    `<rect width='1600' height='900' fill='${bg}'/>` +
      `<path d='M0 120 Q400 40 800 120 T1600 120 V0 H0Z' fill='${a}'/>` +
      `<path d='M0 900 V720 Q400 640 800 720 T1600 720 V900Z' fill='${a}'/>` +
      `<path d='M0 900 V800 Q400 740 800 800 T1600 800 V900Z' fill='${b}'/>`,
    "preserveAspectRatio='xMidYMid slice'",
  );
const aurora = (bg: string, a: string, b: string, c: string) =>
  svg(
    1600,
    900,
    `<defs><filter id='f' x='-50%' y='-50%' width='200%' height='200%'><feGaussianBlur stdDeviation='90'/></filter></defs>` +
      `<rect width='1600' height='900' fill='${bg}'/>` +
      `<g filter='url(#f)' opacity='.75'><ellipse cx='300' cy='200' rx='380' ry='220' fill='${a}'/>` +
      `<ellipse cx='1250' cy='260' rx='420' ry='240' fill='${b}'/>` +
      `<ellipse cx='800' cy='760' rx='520' ry='220' fill='${c}'/></g>`,
    "preserveAspectRatio='xMidYMid slice'",
  );
const topo = (bg: string, line: string) =>
  svg(
    600,
    600,
    `<rect width='600' height='600' fill='${bg}'/><g fill='none' stroke='${line}' stroke-width='1.4'>` +
      [0, 1, 2, 3, 4, 5, 6]
        .map((i) => `<ellipse cx='300' cy='300' rx='${60 + i * 38}' ry='${40 + i * 30}' transform='rotate(${i * 7} 300 300)'/>`)
        .join("") +
      `</g>`,
  );
const dots = (bg: string, dot: string) => svg(28, 28, `<rect width='28' height='28' fill='${bg}'/><circle cx='14' cy='14' r='1.6' fill='${dot}'/>`);
const notebook = (bg: string, line: string, margin: string) =>
  svg(
    80,
    32,
    `<rect width='80' height='32' fill='${bg}'/><path d='M0 31.5H80' stroke='${line}'/><path d='M18 0V32' stroke='${margin}' stroke-opacity='.5'/>`,
  );

const cover = (u: string, base: string) => `${svgUrl(u)} center / cover no-repeat fixed, ${base}`;
const tile = (u: string, base: string) => `${svgUrl(u)} repeat fixed, ${base}`;

export const PRESETS: Preset[] = [
  // plain colours
  { id: "sky", label: "Sky", kind: "color", light: "#eaf2ff", dark: "#0b1530" },
  { id: "mint", label: "Mint", kind: "color", light: "#e7f7ef", dark: "#0a1f19" },
  { id: "sand", label: "Sand", kind: "color", light: "#f8f1e5", dark: "#1d1811" },
  { id: "blush", label: "Blush", kind: "color", light: "#fdecef", dark: "#22121a" },
  { id: "lavender", label: "Lavender", kind: "color", light: "#f1ecfd", dark: "#17122a" },
  { id: "slate", label: "Slate", kind: "color", light: "#eef1f5", dark: "#11161f" },
  // gradients
  { id: "dawn", label: "Dawn", kind: "gradient", light: "linear-gradient(135deg,#fdf0e6 0%,#eef4ff 100%) fixed", dark: "linear-gradient(135deg,#1f1528 0%,#0b1530 100%) fixed" },
  { id: "ocean", label: "Ocean", kind: "gradient", light: "linear-gradient(160deg,#e3f1ff 0%,#e6faf3 100%) fixed", dark: "linear-gradient(160deg,#08213a 0%,#0a2a24 100%) fixed" },
  { id: "aurora-glow", label: "Aurora", kind: "gradient", light: "linear-gradient(135deg,#e8eeff 0%,#f3e9ff 50%,#e6faf2 100%) fixed", dark: "linear-gradient(135deg,#0d1636 0%,#1b1236 50%,#0a2620 100%) fixed" },
  { id: "peach", label: "Peach", kind: "gradient", light: "linear-gradient(180deg,#fff3ea 0%,#fde6ee 100%) fixed", dark: "linear-gradient(180deg,#26170f 0%,#25111b 100%) fixed" },
  { id: "forest", label: "Forest", kind: "gradient", light: "linear-gradient(160deg,#eef8ee 0%,#e1f1e8 100%) fixed", dark: "linear-gradient(160deg,#0e1d12 0%,#0b1d17 100%) fixed" },
  { id: "dusk", label: "Dusk", kind: "gradient", light: "linear-gradient(160deg,#eceeff 0%,#fbe7f2 100%) fixed", dark: "linear-gradient(160deg,#101433 0%,#2a1027 100%) fixed" },
  // pictures
  { id: "hills", label: "Hills", kind: "picture", light: cover(hills("#eef4ff", "#dbe7fb", "#c9dbf6", "#b5cdf0"), "#eef4ff"), dark: cover(hills("#0a1124", "#111d3a", "#172649", "#1d3058"), "#0a1124") },
  { id: "waves", label: "Waves", kind: "picture", light: cover(waves("#f3f8ff", "#dcecfb", "#c8e2f7"), "#f3f8ff"), dark: cover(waves("#0a1124", "#0f2340", "#123059"), "#0a1124") },
  { id: "aurora", label: "Northern lights", kind: "picture", light: cover(aurora("#f4f6ff", "#cfe0ff", "#ead6ff", "#cff3e4"), "#f4f6ff"), dark: cover(aurora("#080e1f", "#1b3a7a", "#3b1f6b", "#0f4a3c"), "#080e1f") },
  { id: "topo", label: "Contours", kind: "picture", light: cover(topo("#f5f8fd", "#d6e1f2"), "#f5f8fd"), dark: cover(topo("#0b1226", "#1c2a4a"), "#0b1226") },
  { id: "dots", label: "Dots", kind: "picture", light: tile(dots("#f3f7ff", "#c9d6ee"), "#f3f7ff"), dark: tile(dots("#0a1124", "#24345a"), "#0a1124") },
  { id: "notebook", label: "Notebook", kind: "picture", light: tile(notebook("#fbfcff", "#dbe5f5", "#f2a3b3"), "#fbfcff"), dark: tile(notebook("#0c1328", "#1d2947", "#7a3346"), "#0c1328") },
  // animated (CSS only: transform/opacity, nearly free)
  { id: "anim-flow", label: "Drifting colours", kind: "animated", animation: "ogc-anim-flow",
    light: "linear-gradient(115deg,#e8efff,#f3e8ff,#e3f8f0,#fff1e6) fixed", dark: "linear-gradient(115deg,#0c1636,#1d1340,#0a2a24,#2a1a14) fixed" },
  { id: "anim-aurora", label: "Drifting aurora", kind: "animated", animation: "ogc-anim-aurora",
    light: "radial-gradient(60% 50% at 20% 20%,#cbdaff,transparent),radial-gradient(50% 50% at 85% 35%,#ead6ff,transparent),radial-gradient(60% 50% at 45% 90%,#cff3e4,transparent),#f4f6ff",
    dark: "radial-gradient(60% 50% at 20% 20%,#1f3f8a,transparent),radial-gradient(50% 50% at 85% 35%,#46207a,transparent),radial-gradient(60% 50% at 45% 90%,#0f5040,transparent),#070d1e" },
  { id: "anim-waves", label: "Rolling waves", kind: "animated", animation: "ogc-anim-waves",
    light: "linear-gradient(180deg,#f3f8ff 60%,#c9dcfa 60%,#b3cdf5)", dark: "linear-gradient(180deg,#0a1124 60%,#14264a 60%,#1b3160)" },
  { id: "anim-stars", label: "Twinkling sky", kind: "animated", animation: "ogc-anim-stars",
    light: "radial-gradient(circle,#9fb6e8 1px,transparent 1.5px) 0 0/40px 40px,linear-gradient(180deg,#eef3ff,#f6f0ff)",
    dark: "radial-gradient(circle,#9fb6e8 1px,transparent 1.5px) 0 0/40px 40px,linear-gradient(180deg,#070c1d,#120c26)" },
  // videos bundled with the app (12 s loops, 80–380 kB each)
  ...(
    [
      ["bokeh", "Bokeh lights"],
      ["flow", "Flowing colours"],
      ["particles", "Starfield"],
      ["waves", "Ocean waves"],
    ] as const
  ).map(
    ([v, label]): Preset => ({
      id: `video-${v}`,
      label,
      kind: "video",
      light: `url("/backgrounds/${v}.jpg") center / cover no-repeat fixed`,
      dark: `url("/backgrounds/${v}.jpg") center / cover no-repeat fixed`,
      video: { src: `/backgrounds/${v}.mp4`, poster: `/backgrounds/${v}.jpg` },
    }),
  ),
];

const byId = new Map(PRESETS.map((p) => [p.id, p]));
export const presetById = (id: string) => byId.get(id);

const scrimOf = (dark: boolean) => (dark ? "rgba(10,17,36,.55)" : "rgba(243,247,255,.45)");

/** The still CSS `background` for a stored background; `mediaUrl` = an uploaded image or poster. */
export function backgroundCss(bg: Background, dark: boolean, mediaUrl?: string): string | undefined {
  if (!bg) return undefined;
  if (bg.kind === "preset") {
    const p = byId.get(bg.id);
    if (!p) return undefined;
    const css = dark ? p.dark : p.light;
    return p.kind === "video" ? `linear-gradient(${scrimOf(dark)}, ${scrimOf(dark)}) fixed, ${css}` : css;
  }
  if (!mediaUrl) return undefined;
  // a scrim of the theme's page colour keeps headings and empty states readable on any photo
  const scrim = scrimOf(dark);
  return `linear-gradient(${scrim}, ${scrim}) fixed, url("${mediaUrl}") center / cover no-repeat fixed`;
}

/** What the background layer shows. Moving only when `moving` (motion allowed and reasonable). */
export interface Layer {
  css?: string;
  animation?: string;
  video?: { src: string; poster?: string };
  scrim: string;
}
export function layerFor(
  bg: Background,
  o: { dark: boolean; moving: boolean; mediaUrl?: string; videoUrl?: string },
): Layer | null {
  const scrim = scrimOf(o.dark);
  if (!bg) return null;
  if (bg.kind === "preset") {
    const p = byId.get(bg.id);
    if (!p) return null;
    if (p.kind === "animated") return { css: o.dark ? p.dark : p.light, animation: p.animation!, scrim };
    if (p.kind === "video" && o.moving) return { video: p.video!, scrim };
  }
  if (bg.kind === "video" && o.moving && o.videoUrl) return { video: { src: o.videoUrl, ...(o.mediaUrl ? { poster: o.mediaUrl } : {}) }, scrim };
  const css = backgroundCss(bg, o.dark, o.mediaUrl);
  return css ? { css, scrim } : null;
}

/** The member's choice wins over the organization's default. */
export const effectiveBackground = (org: Background, mine: Background): Background => mine ?? org;
