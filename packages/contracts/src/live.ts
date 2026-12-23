// TM-1 (owner 23/12, OGC-ADR-077): Teaching Mode — a lesson taught live in class. The projector
// shows the slide; the teacher's phone is the remote. The slide list is derived from the lesson's
// blocks on each screen (see liveSlides in the web app), so the state only points into it.
import type { CourseLesson } from "./authoring.js";

export interface LiveTimer {
  /** running: when it ends */
  endsAt: string | null;
  /** paused: seconds left */
  pausedLeft: number | null;
  seconds: number;
}
export interface LiveState {
  lesson: number;
  slide: number;
  /** the answer is shown (quiz, practice, vocab meaning, match, order) */
  reveal: boolean;
  /** the projector shows nothing but the class name */
  blank: boolean;
  timer: LiveTimer | null;
  /** a learner picked at random, shown big on the projector */
  pick: { learnerId: string; name: string; at: string } | null;
  /** the last stars given, shown as a cheer on the projector */
  cheer: { names: string[]; points: number; at: string } | null;
}
export const LIVE_STATE_KEYS = [
  "lesson",
  "slide",
  "reveal",
  "blank",
  "timer",
  "pick",
  "cheer",
] as const;

export interface LiveView {
  id: string;
  classId: string;
  className: string;
  centerName: string;
  sessionId: string | null;
  startedAt: string;
  endedAt: string | null;
  course: { ref: string; title: string; version: number } | null;
  lessons: CourseLesson[];
  roster: { id: string; name: string }[];
  state: LiveState;
  version: number;
  /** stars in this lesson, by learner */
  stars: Record<string, number>;
}
export interface LivePulse {
  version: number;
  state: LiveState;
  stars: Record<string, number>;
  ended: boolean;
}

/** GET /v1/live/classes — what a teacher can start. */
export interface TeachClass {
  classId: string;
  className: string;
  centerName: string;
  learners: number;
  course: {
    ref: string;
    title: string;
    lessons: { id: string; title: string; blocks: number }[];
  } | null;
  /** today's session of the class, if any */
  session: { id: string; at: string; title: string } | null;
  /** an open live lesson of the class */
  open: string | null;
  /** where the last live lesson stopped, and its notes */
  last: {
    lesson: number;
    slide: number;
    lessonTitle: string;
    notes: string | null;
    endedAt: string;
  } | null;
}
