# OGC-ADR-065: Words I know

- Status: accepted (owner, 21/12/2026), step W-1
- Context: lessons hold vocabulary cards (word, meaning, example, translation, image link), but
  learners never met those words again. EduOS's Learning World has "Words I know" with a daily
  "Time to review!".

## Decision

1. A learner's words are the cards of the lessons they **completed**, on the version they learned;
   a word met twice is one word (keyed by the word, lower-cased).
2. **Spaced repetition** (Leitner, `word_review`, migration 0031): remembered → the next box,
   again in 1, 2, 4, 8, 16 days; not yet → box 1, again tomorrow. Box 4–5 is "known". Every
   answer is an event (`word_review_event`).
3. **XP stays derived from evidence**: a new reward in the closed catalog, `words_reviewed`
   (5 XP, staff tune it), once per center day on which the learner reviewed 5 or more words.
   It also keeps the learning streak.
4. Learners review their own words (flip cards, the mascot cheering on); guardians see each
   child's words read-only. The learner's home shows "Time to review!" when words are due.
