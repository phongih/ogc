# OGC-ADR-072: Brand page — school logo, mascot moods, live preview

- Status: accepted (owner, 22/12/2026), step BR-1
- Context: the Brand page was one long column of plain cards (profile, mascot, badges,
  teachers). The owner asked for an upgrade after EduOS's brand studio and chose three parts:
  a school logo, a mascot with several moods, and a live preview with tabs. Versioning and
  approval of brand changes were not chosen.

## Decision
- **Tabs** on /brand (`?tab=`): Overview, Identity, Mascot, Badges, Teachers.
  - Overview: a live brand card (logo, name, tagline, colours, sample button, the mascot's
    welcome line) and four tiles (verified badges, waiting, public teachers, moods set).
  - Identity: logo, tagline, about and colours, beside a preview of the public page that
    follows what is typed (before saving).
- **School logo** (migration 0035: `brand_profile.logo_image_id`, a picture of the school's
  library). Staff with brand:manage set or remove it (`POST /v1/brand/logo`, audited).
  - Every member reads it (`GET /v1/branding`): the app header shows it beside OGC's mark.
  - Public pages show it (`GET /v1/public/showcase/:slug/logo`, no sign-in, cached 10 minutes):
    the school's courses page, its profile page and the provider block on a course page.
  - Removing the picture from the library removes the logo.
- **Mascot moods** (migration 0035: `school_mascot.moods`, jsonb object): welcome, thinking,
  encouraging, celebrating — each a picture (or the main one) and up to 4 lines of ≤120
  characters. Unknown moods or long lines are refused; pictures must be in the library and
  leave the moods when deleted from it.
  - Lessons: welcome on the first step, encouraging after an answer, thinking otherwise,
    celebrating when finished. Words practice the same way. One of the school's lines is
    picked (stable for the moment); instructions such as "press Complete lesson" keep
    OGC's text.
- No personal data: logos and mascots are school pictures; nothing about learners is added.

## Not done
- Versioning, approval or scheduled publishing of brand changes (not chosen).
- Fonts and theme tokens per school (the app keeps OGC's theme; brand colours frame pages).
