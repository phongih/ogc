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
  /** LQ-1: a question the whole class answers on their own devices */
  ask?: LiveAsk | null;
  /** LQ-1: the projector shows the QR to join the class */
  join?: boolean;
}

/**
 * LQ-1 (owner 23/12, OGC-ADR-078): the class answers on their devices.
 *  - choice: options A–D (or True/False); `correct` null = a poll (mood, opinion), not scored;
 *  - text: a short typed answer; `answers` are the accepted ones ("/"-separated by the teacher),
 *    empty = free answer, not scored.
 * Learners never receive `correct` / `answers` until the teacher shows the results.
 */
export interface LiveAsk {
  id: string;
  kind: "choice" | "text";
  prompt: string;
  options: string[];
  correct: number | null;
  answers: string[];
  image: string | null;
  /** answers are taken */
  open: boolean;
  /** the projector shows the results */
  show: boolean;
  at: string;
}
export interface LiveTally {
  askId: string;
  total: number;
  answered: number;
  /** choice: learners per option */
  counts: number[];
  /** text: the answers given, grouped (no names) */
  texts: { text: string; count: number; correct: boolean | null }[];
  correctCount: number;
  /** correct answers, fastest first (seconds after the question opened) */
  fastest: { learnerId: string; name: string; seconds: number }[];
  /** who has answered (for the class device) */
  done: string[];
}
/** What a learner's own device knows. */
export interface LiveSeat {
  id: string;
  className: string;
  learner: { id: string; name: string };
}
export interface LiveMine {
  askId: string;
  choice: number | null;
  text: string | null;
  /** null until the results are shown, or for a poll / free answer */
  correct: boolean | null;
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
  /** LQ-1: the teacher's screens get the tally of the current question */
  tally?: LiveTally | null;
  /** LQ-1: a learner's device gets their own answer (and only their own stars) */
  mine?: LiveMine | null;
}
/**
 * TM-3 (OGC-ADR-081): another screen following a live lesson, paired with a 6-digit code.
 *  - slides: what the projector shows;
 *  - board: the timer, the stars of the lesson and the picked name, big;
 *  - answers: the join QR and the class's answers to the current question.
 */
export type DisplayRole = "slides" | "board" | "answers";
export interface LiveDisplay {
  id: string;
  role: DisplayRole;
  label: string;
  createdAt: string;
}
/** What a paired screen gets: the projector's view, without the right to change anything. */
export interface DisplayView extends Omit<LiveView, "sessionId" | "centerName" | "course"> {
  role: DisplayRole;
  tally: LiveTally | null;
}
export interface DisplayPulse extends LivePulse {
  role: DisplayRole;
  /** the teacher removed this screen */
  removed?: boolean;
}

/** TR-1: one learner's report of one live lesson (for the family, the teacher and staff). */
export interface ClassReport {
  liveId: string;
  learnerId: string;
  learnerName: string;
  className: string;
  /** when the lesson ended */
  at: string;
  lessonTitle: string;
  attendance: "present" | "late" | "absent" | null;
  stars: number;
  /** answers given on the class devices / own devices */
  answered: number;
  /** of the scored ones (polls and free answers are not scored) */
  scored: number;
  right: number;
}

/** GET /v1/me/live — live lessons running now in the learner's classes. */
export interface MyLiveClass {
  id: string;
  className: string;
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
