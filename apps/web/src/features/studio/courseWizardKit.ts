/*
 * The course wizard's pure parts (owner 20/12): lesson templates, and turning pasted text into
 * blocks — vocabulary lines, multiple-choice questions, paragraphs. No network, no React.
 */
import {
  AUTHORING_LIMITS,
  BLOCK_REGISTRY,
  type BlockKind,
  type CourseBlock,
  type CourseContent,
  type CourseLesson,
  type PracticeQuestion,
  type VocabCard,
} from "@ogc/contracts";

let seq = 0;
export const newId = (p: string) => `${p}-${Date.now().toString(36)}${(++seq).toString(36)}`;
const make = (kind: BlockKind) => BLOCK_REGISTRY[kind].make(newId(kind)) as CourseBlock;
const heading = (text: string): CourseBlock => ({ id: newId("heading"), kind: "heading", text });

export type TemplateId = "standard" | "vocab" | "reading" | "blank";
export const TEMPLATES: { id: TemplateId; label: string; description: string }[] = [
  { id: "standard", label: "Standard lesson", description: "Warm-up → vocabulary → practice → speaking → reflection" },
  { id: "vocab", label: "Vocabulary & practice", description: "Vocabulary deck → matching game → practice questions" },
  { id: "reading", label: "Reading", description: "Reading pages → practice questions → reflection" },
  { id: "blank", label: "Blank", description: "One text block; add the rest in the editor" },
];

/** The blocks a new lesson starts with. */
export function templateBlocks(t: TemplateId): CourseBlock[] {
  switch (t) {
    case "standard":
      return [heading("Warm-up"), make("text"), heading("Vocabulary"), make("vocab"), heading("Practice"), make("practice"), make("speaking"), make("reflection")];
    case "vocab":
      return [make("vocab"), make("eagle_match"), make("practice")];
    case "reading":
      return [make("book_page"), make("practice"), make("reflection")];
    default:
      return [make("text")];
  }
}

/** Lessons for the structure step: keep the blocks of lessons that already exist (by id). */
export function shapeLessons(prev: CourseLesson[], titles: string[], template: TemplateId): CourseLesson[] {
  return titles.slice(0, AUTHORING_LIMITS.lessons).map((title, i) => {
    const old = prev[i];
    if (old) return { ...old, title, blocks: old.blocks.length ? old.blocks : templateBlocks(template) };
    return { id: newId("l"), title, blocks: templateBlocks(template) };
  });
}

const SEP = /\s+[-–—=]\s+|\s*:\s+|\t/;

/** "word - meaning - example" per line (dash, en dash, colon, "=" or tab). */
export function parseVocab(text: string): { cards: VocabCard[]; skipped: number } {
  const cards: VocabCard[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, "");
    if (!line) continue;
    const [word = "", meaning = "", ...rest] = line.split(SEP).map((s) => s.trim());
    if (!word || !meaning) {
      skipped++;
      continue;
    }
    cards.push({ word: word.slice(0, 60), meaning: meaning.slice(0, AUTHORING_LIMITS.shortText), example: rest.join(" - ").slice(0, AUTHORING_LIMITS.shortText), translation: "", imageUrl: "" });
  }
  return { cards, skipped };
}

/**
 * Questions separated by a blank line: the first line is the question, the others the options;
 * the correct option starts with "*" (or ends with "(x)").
 */
export function parseQuestions(text: string): { questions: PracticeQuestion[]; problems: string[] } {
  const questions: PracticeQuestion[] = [];
  const problems: string[] = [];
  const groups = text
    .split(/\r?\n\s*\r?\n/)
    .map((g) => g.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))
    .filter((g) => g.length);
  for (const [n, g] of groups.entries()) {
    const question = g[0]!.replace(/^\d+[.)]\s*/, "");
    let correct = -1;
    const options = g.slice(1).map((o, i) => {
      let s = o.replace(/^[A-Fa-f][.)]\s+/, "").replace(/^[-•]\s+/, "");
      if (s.startsWith("*")) {
        correct = i;
        s = s.slice(1).trim();
      } else if (/\(x\)$/i.test(s)) {
        correct = i;
        s = s.replace(/\(x\)$/i, "").trim();
      }
      return s.slice(0, AUTHORING_LIMITS.shortText);
    });
    if (options.length < AUTHORING_LIMITS.optionsMin || options.length > AUTHORING_LIMITS.optionsMax) {
      problems.push(`${n + 1}`);
      continue;
    }
    if (correct < 0) {
      problems.push(`${n + 1}`);
      continue;
    }
    questions.push({ question: question.slice(0, AUTHORING_LIMITS.shortText), options, correct });
  }
  return { questions, problems };
}

/** Paragraphs into text blocks of at most the long-text limit. */
export function parseText(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const p of text.split(/\r?\n\s*\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    const next = cur ? `${cur}\n\n${p}` : p;
    if (next.length <= AUTHORING_LIMITS.longText) cur = next;
    else {
      if (cur) out.push(cur);
      cur = p.slice(0, AUTHORING_LIMITS.longText);
    }
  }
  if (cur) out.push(cur);
  return out;
}

const chunk = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const emptyVocab = (b: CourseBlock) => b.kind === "vocab" && b.cards.every((c) => !c.word && !c.meaning);
const emptyPractice = (b: CourseBlock) => b.kind === "practice" && b.questions.every((q) => !q.question && q.options.every((o) => !o));
const emptyText = (b: CourseBlock) => b.kind === "text" && !b.text.trim();

/** Put pasted content into a lesson: fill the template's empty block of that kind first, then add. */
export function fillLesson(
  l: CourseLesson,
  add: { cards?: VocabCard[]; questions?: PracticeQuestion[]; paragraphs?: string[] },
): CourseLesson {
  let blocks = [...l.blocks];
  const place = (made: CourseBlock[], isEmpty: (b: CourseBlock) => boolean) => {
    if (!made.length) return;
    const at = blocks.findIndex(isEmpty);
    if (at >= 0) blocks = [...blocks.slice(0, at), ...made, ...blocks.slice(at + 1)];
    else blocks = [...blocks, ...made];
  };
  place((add.paragraphs ?? []).map((text) => ({ id: newId("text"), kind: "text", text })), emptyText);
  place(chunk(add.cards ?? [], AUTHORING_LIMITS.deckCards).map((cards) => ({ id: newId("vocab"), kind: "vocab", title: "", cards })), emptyVocab);
  place(chunk(add.questions ?? [], AUTHORING_LIMITS.practiceQuestions).map((questions) => ({ id: newId("practice"), kind: "practice", title: "", questions })), emptyPractice);
  return { ...l, blocks: blocks.slice(0, AUTHORING_LIMITS.blocksPerLesson) };
}

/** A copy of a published course under a new title, with fresh ids. */
export function cloneContent(src: CourseContent, title: string, level: string, summary: string): CourseContent {
  return {
    title,
    level,
    summary,
    lessons: src.lessons.map((l) => ({ id: newId("l"), title: l.title, blocks: l.blocks.map((b) => ({ ...structuredClone(b), id: newId(b.kind) }) as CourseBlock) })),
  };
}

/** Summary text: the description, then the audience on its own line. */
export const composeSummary = (description: string, audience: string) =>
  [description.trim(), audience.trim() ? `Đối tượng: ${audience.trim()}` : ""].filter(Boolean).join("\n").slice(0, AUTHORING_LIMITS.summary);
export function splitSummary(summary: string): { description: string; audience: string } {
  const m = /\n?Đối tượng: (.*)$/s.exec(summary);
  return m ? { description: summary.slice(0, m.index).trim(), audience: m[1]!.trim() } : { description: summary, audience: "" };
}
