// How each block kind looks in the course editor: a tone (the soft colours of the stat tiles)
// and a line icon drawn for OGC. Content blocks are blue, reading purple, exercises orange,
// media pink, reflection and speaking green.
import type { BlockKind } from "@ogc/contracts";

export type BlockTone = 0 | 1 | 2 | 3 | 4; // blue · purple · orange · green · pink

const ICON: Record<BlockKind, string> = {
  heading: "M6 5v14M18 5v14M6 12h12",
  text: "M4 6h16M4 10.5h16M4 15h10M4 19.5h13",
  callout: "M12 3.5a6 6 0 0 0-3.5 10.9V17h7v-2.6A6 6 0 0 0 12 3.5zM9.5 20.5h5",
  divider: "M3.5 12h17M8 7.5l4-3 4 3M8 16.5l4 3 4-3",
  vocab: "M8 4.5h11a1.5 1.5 0 0 1 1.5 1.5v10M4.5 8.5A1.5 1.5 0 0 1 6 7h10a1.5 1.5 0 0 1 1.5 1.5V19A1.5 1.5 0 0 1 16 20.5H6A1.5 1.5 0 0 1 4.5 19zM8 12h6M8 15.5h4",
  quiz: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.3a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.2-2.5 3.8M12 17v.01",
  video: "M4.5 6.5h15v11h-15zM10.5 9.5v5l4-2.5z",
  reflection: "M4.5 5.5h15v10h-8l-4.5 3.5v-3.5h-2.5zM8.5 9.5h7M8.5 12.5h4",
  speaking: "M12 3.5a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0v-5a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v3.5M9 20.5h6",
  image: "M4.5 5.5h15v13h-15zM9 10.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM19.5 15l-4.5-4.5L6.5 18.5",
  book_page: "M4 5.5c2.7-1 5.3-1 8 .8 2.7-1.8 5.3-1.8 8-.8v13c-2.7-1-5.3-1-8 .8-2.7-1.8-5.3-1.8-8-.8zM12 6.3v13.5",
  practice: "M14.5 5.5l4 4L9 19H5v-4zM12.5 7.5l4 4",
  eagle_match: "M6.5 7.5a2 2 0 1 0 0-.01M6.5 16.5a2 2 0 1 0 0-.01M17.5 7.5a2 2 0 1 0 0-.01M17.5 16.5a2 2 0 1 0 0-.01M8.5 7.5l7 9M8.5 16.5l7-9",
  mission_box: "M5.5 20.5v-16M5.5 4.5h11l-2 4 2 4h-11",
  time_detective: "M10.5 17.5a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM10.5 8.5v3l2 1.5M15 16l4.5 4.5",
};

const TONE: Record<BlockKind, BlockTone> = {
  heading: 0,
  text: 0,
  callout: 0,
  divider: 0,
  vocab: 1,
  book_page: 1,
  image: 1,
  quiz: 2,
  practice: 2,
  eagle_match: 2,
  time_detective: 2,
  mission_box: 2,
  video: 4,
  reflection: 3,
  speaking: 3,
};

export const blockTone = (k: BlockKind): BlockTone => TONE[k] ?? 0;

export function BlockIcon({ kind, size = 18 }: { kind: BlockKind; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICON[kind] ?? ICON.text} />
    </svg>
  );
}
