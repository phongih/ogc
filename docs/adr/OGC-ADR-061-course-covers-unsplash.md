# OGC-ADR-061: Course covers, the school's image library and Unsplash

- Status: accepted (owner, 21/12/2026), step C-1 of the Course Studio upgrade
- Context: course cards and the editor were text only; the owner's other product (EduOS) shows a
  cover picture on every course, picked from an upload, the school's library or Unsplash.

## Decision

1. **A cover is presentation, not content.** `authored_course.cover` (jsonb) sits outside the
   versioned course: changing it needs no review and makes no new revision. Whoever may edit the
   course sets it, also while it is in review.
2. **The school's image library** (`media_image`): JPEG / PNG / WebP up to 1.5 MB, checked by
   their bytes, at most 300 per organization. Course authors add them (the browser shrinks large
   photos first); every member of the organization may see them, because learners see covers.
   The uploader or staff delete one; a course that used it loses its cover. RLS per organization.
3. **Unsplash**, following its API guidelines:
   - the access key stays on the API (`OGC_UNSPLASH_ACCESS_KEY`); browsers and the Zalo Mini App
     only call OGC (`GET /v1/media/unsplash`, course authors only);
   - photos are hotlinked from `images.unsplash.com`, never copied to OGC;
   - the photographer and Unsplash are credited with utm links (`OGC_UNSPLASH_APP_NAME`);
   - choosing a photo is reported to its `download_location`;
   - the client sends only a photo id: the API looks the photo up itself and checks every URL is
     on Unsplash's hosts, so no other address can become a cover;
   - `content_filter=high` (learners are children); searches are cached for an hour.
   Without a key, Unsplash is simply not offered.

## Consequences

- Demo mode allows 50 searches an hour; production access (5,000) is requested from Unsplash once
  covers are in use. Teachers still choose the photo: brand logos can appear in results.
- Learners' browsers load Unsplash photos from Unsplash.
