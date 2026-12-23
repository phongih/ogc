# OGC-ADR-078 — The class answers on their devices (LQ-1)

Status: accepted (owner, 2026-12-23). Builds on ADR-077 (Teaching Mode).

## Decision
- The teacher asks from the remote: the question on the current slide (quiz, practice, speaking
  turn → choice; vocab card → type the word, the projector hides it; reflection → free text), or
  a quick question (A–D, True/False, a mood poll, a short typed answer). The question is part of
  the live state (`ask`).
- Learners answer:
  - on their own device, signed in with their own learner account: the learner home shows
    "B1 is live now — Join", or they scan the QR on the board (`/live/:id/join`; after sign-in the
    app returns to that page);
  - on a class device (a shared tablet signed in as the teacher): the learner taps their name and
    answers; the API takes a learner id only from the class's own roster.
- One answer per learner per question (`live_answer`, mig 0040), final once sent.
- Scoring: a choice with a key, or a typed answer that matches an accepted answer (case, spaces,
  quotes and end punctuation do not count). Polls and free answers are not scored.
  A right answer is one "Class star" (XP, ADR-077).
- The learner's device never receives the key (`correct`, `answers`) or a verdict before the
  teacher shows the results, and sees only its own stars.
- The projector shows the question with a join QR and "n/N answered"; the results show the
  chart per option (no names), the number right, the three fastest right answers, and the names
  of the other right answers. Typed answers are shown grouped, without names.

## Not now
A timer per question with speed points; answers in the learner's report; team mode.
