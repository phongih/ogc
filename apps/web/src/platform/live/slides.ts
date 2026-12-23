// TM-1: a lesson's blocks as projector slides. Pure; every screen derives the same list, so the
// live state only points into it (lesson, slide).
import type { CourseBlock, CourseLesson } from "@ogc/contracts";

export type Slide =
  | { kind: "title"; title: string; lesson: string }
  | { kind: "block"; block: CourseBlock; part: number; parts: number };

/** One slide per block; a deck (vocab, book pages, practice, speaking turns) gives one per item. */
export function liveSlides(lesson: CourseLesson | undefined): Slide[] {
  if (!lesson) return [{ kind: "title", title: "", lesson: "" }];
  const out: Slide[] = [{ kind: "title", title: lesson.title, lesson: lesson.id }];
  for (const b of lesson.blocks) {
    if (b.kind === "divider") continue;
    const n =
      b.kind === "vocab"
        ? b.cards.length
        : b.kind === "book_page"
          ? b.pages.length
          : b.kind === "practice"
            ? b.questions.length
            : b.kind === "speaking"
              ? b.turns.length
              : 1;
    for (let i = 0; i < Math.max(1, n); i++)
      out.push({ kind: "block", block: b, part: i, parts: Math.max(1, n) });
  }
  return out;
}

/** A stable shuffle (same order on every screen). */
export function shuffled<T>(xs: readonly T[], seed: string): T[] {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const a = xs.map((x, i) => ({ x, k: Math.abs(Math.imul(h ^ (i * 2654435761), 2246822519)) }));
  return a.sort((p, q) => p.k - q.k).map((p) => p.x);
}

export function youtubeId(url: string): string | null {
  const m = /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/.exec(url);
  return m ? m[1]! : null;
}

/** What the teacher sees on the remote for a slide (answers, models). */
export function teacherNote(s: Slide): string | null {
  if (s.kind !== "block") return null;
  const b = s.block;
  switch (b.kind) {
    case "quiz":
      return `✔ ${b.options[b.correct] ?? ""}`;
    case "practice": {
      const q = b.questions[s.part];
      return q ? `✔ ${q.options[q.correct] ?? ""}` : null;
    }
    case "vocab": {
      const c = b.cards[s.part];
      return c ? `${c.meaning}${c.translation ? ` · ${c.translation}` : ""}` : null;
    }
    case "speaking": {
      const t = b.turns[s.part];
      return t ? `✔ ${t.options[t.natural] ?? ""} — ${t.model}${t.tip ? ` (${t.tip})` : ""}` : null;
    }
    case "eagle_match":
      return b.pairs.map((p) => `${p.left} → ${p.right}`).join(" · ");
    case "time_detective":
      return b.events.map((e, i) => `${i + 1}. ${e}`).join(" · ");
    default:
      return null;
  }
}

/** LQ-1: a question the class can answer on their devices, made from a slide (or null). */
export interface AskDraft {
  kind: "choice" | "text";
  prompt: string;
  options: string[];
  correct: number | null;
  answers: string[];
  image: string | null;
}
const filled = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);
export function askFromSlide(s: Slide): AskDraft | null {
  if (s.kind !== "block") return null;
  const b = s.block;
  const choice = (prompt: string, options: string[], correct: number): AskDraft | null => {
    const o = filled(options);
    if (o.length < 2 || o.length !== options.length) return null;
    return {
      kind: "choice",
      prompt,
      options: o.slice(0, 6),
      correct: correct < 6 ? correct : null,
      answers: [],
      image: null,
    };
  };
  switch (b.kind) {
    case "quiz":
      return choice(b.question, b.options, b.correct);
    case "practice": {
      const q = b.questions[s.part];
      return q ? choice(q.question, q.options, q.correct) : null;
    }
    case "speaking": {
      const t = b.turns[s.part];
      return t ? choice(t.coach, t.options, t.natural) : null;
    }
    case "vocab": {
      // the projector hides the word while the class types it
      const c = b.cards[s.part];
      if (!c?.word.trim()) return null;
      return {
        kind: "text",
        prompt: [c.meaning, c.translation].filter((x) => x.trim()).join(" · ") || c.example,
        options: [],
        correct: null,
        answers: [c.word.trim()],
        image: c.imageUrl.trim() || null,
      };
    }
    case "reflection":
      return {
        kind: "text",
        prompt: b.prompt,
        options: [],
        correct: null,
        answers: [],
        image: null,
      };
    default:
      return null;
  }
}
