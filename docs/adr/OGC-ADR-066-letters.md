# OGC-ADR-066: Letters of encouragement

- Status: accepted (owner, 21/12/2026), step L-1

## Context
The owner asked for "Thư từ": teachers and parents send a few warm words to a learner, as in
EduOS "My letters". Most learners are children, so the feature must not become a chat channel.

## Decision
- One table `learner_letter` (migration 0032), RLS by org. Text 1–500 characters, an optional
  sticker from a closed set of ten emoji (`LETTER_STICKERS`), sender name and role copied at send time.
- **One way.** Learners read letters and mark them read; they cannot send or reply.
- **Who may write to whom.** A teacher → learners on the rosters of their own classes; a guardian →
  their linked children; centre staff → any learner of the organization. Checked on the server
  for every recipient; up to 50 recipients per send, at most 30 letters per sender per 24 h.
- **Who reads.** The learner (not hidden letters); a guardian also reads every letter sent to their
  child (transparency for parents); staff read all letters and may hide one; a sender may withdraw
  their own. Hiding keeps the row (who and when) for audit.
- Endpoints: `GET/POST /v1/letters`, `POST /v1/letters/:id/hide`, `GET /v1/me/letters`,
  `POST /v1/me/letters/:id/read`. Writes go through `caller.write` (idempotency + audit).
- Web: `/letters` (compose with learner multi-select, quick starters and stickers; list with
  read state) for teachers, guardians and staff; learners get `/letters` ("Thư của tôi") and the
  newest three envelopes on their home.

## Consequences
- No notification yet: unread letters show on the learner home. A Zalo OA message to the
  guardian is a possible follow-up.
- No attachments or images, to keep moderation simple.
