// Background presets (owner 20/12): soft colours, gradients and pictures drawn for OGC as SVG, each
// with a light and a dark version so text stays readable in both themes. The server stores only
// the id (`{ kind: "preset", id }`); unknown ids fall back to the default.
import type { Background } from "../client";

export type PresetKind = "color" | "gradient" | "picture";
export interface Preset {
  id: string;
  label: string;
  kind: PresetKind;
  light: string; // CSS `background` value
  dark: string;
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
];

const byId = new Map(PRESETS.map((p) => [p.id, p]));
export const presetById = (id: string) => byId.get(id);

/** The CSS `background` for a stored background; `imageUrl` is the uploaded image's object URL. */
export function backgroundCss(bg: Background, dark: boolean, imageUrl?: string): string | undefined {
  if (!bg) return undefined;
  if (bg.kind === "preset") {
    const p = byId.get(bg.id);
    return p ? (dark ? p.dark : p.light) : undefined;
  }
  if (!imageUrl) return undefined;
  // a scrim of the theme's page colour keeps headings and empty states readable on any photo
  const scrim = dark ? "rgba(10,17,36,.55)" : "rgba(243,247,255,.45)";
  return `linear-gradient(${scrim}, ${scrim}) fixed, url("${imageUrl}") center / cover no-repeat fixed`;
}

/** The member's choice wins over the organization's default. */
export const effectiveBackground = (org: Background, mine: Background): Background => mine ?? org;
