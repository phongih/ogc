// PB-5 (owner 23/12): the public page's two modes. Pure data and scoring, shared by the Kids mini
// game and the Adult quick placement — nothing a visitor answers is sent anywhere.

export type Mode = "kids" | "adult";
export type AgeBand = "4-6" | "7-9" | "10-12" | "13-15";
export const AGE_BANDS: { id: AgeBand; label: string; emoji: string }[] = [
  { id: "4-6", label: "4–6 years", emoji: "🧸" },
  { id: "7-9", label: "7–9 years", emoji: "🎒" },
  { id: "10-12", label: "10–12 years", emoji: "⚽" },
  { id: "13-15", label: "13–15 years", emoji: "🎧" },
];

/** The CEFR levels that usually fit an age band, best first. */
export function levelsForAge(age: AgeBand): string[] {
  switch (age) {
    case "4-6":
      return ["Pre-A1", "A1"];
    case "7-9":
      return ["A1", "Pre-A1", "A2"];
    case "10-12":
      return ["A1", "A2"];
    case "13-15":
      return ["A2", "B1", "A1"];
  }
}

/** The first of `wanted` that the school teaches (levels compared without case and spaces). */
export function pickLevel(wanted: string[], offered: string[]): string {
  const norm = (s: string) => s.toLowerCase().replace(/[\s-]/g, "");
  for (const w of wanted) {
    const hit = offered.find((o) => norm(o) === norm(w));
    if (hit) return hit;
  }
  return "";
}

// ── Kids: a picture-word game (emoji, never photos of children) ─────────────────────────────
export interface KidsItem {
  emoji: string;
  /** the right word first; the game shuffles */
  words: [string, string, string];
}
const KIDS_SMALL: KidsItem[] = [
  { emoji: "🐶", words: ["dog", "cat", "fish"] },
  { emoji: "🍎", words: ["apple", "banana", "milk"] },
  { emoji: "🚗", words: ["car", "bus", "bike"] },
  { emoji: "☀️", words: ["sun", "moon", "star"] },
  { emoji: "🐟", words: ["fish", "bird", "duck"] },
  { emoji: "🔴", words: ["red", "blue", "green"] },
  { emoji: "🏠", words: ["house", "school", "park"] },
];
const KIDS_BIG: KidsItem[] = [
  { emoji: "🪥", words: ["brush my teeth", "eat lunch", "go to bed"] },
  { emoji: "🚌", words: ["take a bus", "ride a horse", "fly a kite"] },
  { emoji: "📚", words: ["read a book", "play football", "cook dinner"] },
  { emoji: "🌧️", words: ["It's rainy", "It's sunny", "It's snowy"] },
  { emoji: "🍳", words: ["have breakfast", "have dinner", "do homework"] },
  { emoji: "🏊", words: ["swim", "run", "sing"] },
  { emoji: "😴", words: ["sleepy", "hungry", "angry"] },
];
export function kidsItems(age: AgeBand, n = 5, seed = Date.now()): KidsItem[] {
  const bank = age === "4-6" || age === "7-9" ? KIDS_SMALL : KIDS_BIG;
  return shuffle(bank, seed).slice(0, n);
}

// ── Adult: a two-minute placement (10 items, A1 → B2) ────────────────────────────────────────
export interface PlacementItem {
  level: "A1" | "A2" | "B1" | "B2";
  prompt: string;
  options: string[];
  correct: number;
}
export const PLACEMENT: PlacementItem[] = [
  { level: "A1", prompt: "She ___ a teacher.", options: ["is", "are", "am"], correct: 0 },
  {
    level: "A1",
    prompt: "I ___ coffee every morning.",
    options: ["drink", "drinks", "drinking"],
    correct: 0,
  },
  {
    level: "A1",
    prompt: "There ___ two chairs in the room.",
    options: ["is", "are", "be"],
    correct: 1,
  },
  {
    level: "A2",
    prompt: "Yesterday we ___ to the beach.",
    options: ["go", "went", "gone"],
    correct: 1,
  },
  {
    level: "A2",
    prompt: "This bag is ___ than that one.",
    options: ["cheap", "cheaper", "cheapest"],
    correct: 1,
  },
  {
    level: "A2",
    prompt: "I'm ___ to visit my parents next week.",
    options: ["going", "go", "went"],
    correct: 0,
  },
  {
    level: "B1",
    prompt: "I have lived here ___ 2019.",
    options: ["for", "since", "from"],
    correct: 1,
  },
  {
    level: "B1",
    prompt: "If it rains tomorrow, we ___ at home.",
    options: ["stay", "will stay", "stayed"],
    correct: 1,
  },
  {
    level: "B2",
    prompt: "By the time we arrived, the film ___.",
    options: ["started", "had started", "has started"],
    correct: 1,
  },
  {
    level: "B2",
    prompt: "I'd rather you ___ smoke in here.",
    options: ["don't", "didn't", "won't"],
    correct: 1,
  },
];
/** Right answers → a suggested level: 0–3 A1, 4–6 A2, 7–8 B1, 9–10 B2. */
export function placementLevel(answers: number[]): "A1" | "A2" | "B1" | "B2" {
  const right = PLACEMENT.filter((q, i) => answers[i] === q.correct).length;
  return right <= 3 ? "A1" : right <= 6 ? "A2" : right <= 8 ? "B1" : "B2";
}
/** The levels to look for after placement: the suggested one, then its neighbours. */
export function levelsAround(l: "A1" | "A2" | "B1" | "B2"): string[] {
  const all = ["A1", "A2", "B1", "B2", "C1"];
  const i = all.indexOf(l);
  return [l, all[i - 1], all[i + 1]].filter((x): x is string => !!x);
}

export function shuffle<T>(xs: readonly T[], seed: number): T[] {
  let s = seed >>> 0 || 1;
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Courses for a mode: Kids = tagged "Young learners"; Adult = the rest. Untagged schools: all. */
export function forMode<T extends { needs: string[] }>(courses: T[], mode: Mode): T[] {
  const kids = courses.filter((c) => c.needs.includes("young_learner"));
  const pick = mode === "kids" ? kids : courses.filter((c) => !c.needs.includes("young_learner"));
  return pick.length ? pick : courses;
}
