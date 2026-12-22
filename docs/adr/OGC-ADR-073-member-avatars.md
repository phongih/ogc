# OGC-ADR-073: Members' avatars

- Status: accepted (owner, 22/12/2026), step AV-1
- Context: the owner asked that each member can set their own avatar. Learners are children, and a
  photo of a child is personal data that needs more care than a drawn picture.

## Decision
- **Who sets what** (owner's choice): every member sets only their own avatar.
  - Adults (staff, teachers, parents) may upload a photo or pick a drawn character.
  - Learners pick a drawn character only. The API refuses a learner's photo, and the database
    refuses to keep one (`check (role <> 'learner' or bytes is null)`).
- **Storage** (migration 0036, `member_avatar`): one row per member, RLS per organization.
  - A photo is cropped square in the browser and saved as a small WebP (≤ 64 KB; the bytes are
    checked). It fits the 64 KB body limit nginx keeps on `/v1/`.
  - Removing the row brings back the initials.
- **Who sees a photo:**
  - photos of staff and teachers: every member of the organization;
  - a parent's photo: staff, teachers, the parent and their own children.
  - Characters are seen by everyone.
- **API:**
  - `GET /v1/avatars`: keyed by the ids the pages use (principal, teacher and learner ids).
  - `GET /v1/avatars/:principal/photo`.
  - `PUT /v1/me/avatar` (`{preset}` or `{dataUrl}`) and `DELETE /v1/me/avatar`, both audited.
  - Letters now carry the sender's id (`fromId`).
- **Where avatars show** (owner's choice): the account menu (the avatar there opens "Change your
  avatar"), the Members page, class chips and Current students cards, and letters.
- The 12 characters are simple faces drawn for OGC (`avatarArt.tsx`), not outside artwork.

## Not done
- Staff setting or removing another member's avatar.
- Photos for adult learners (they are learners: characters only).
