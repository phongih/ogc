# OGC-ADR-047 — Real sign-in (IIOS-A2b) with Google, issued by OGC's IIOS

Status: proposed
Date: 2026-12-11
Relates to: ADR-045 (IIOS-A2), ADR-046 (pilot floor F1), ADR-043 (resolve via kernel), OGC-DEC-027

## Context

ADR-046 makes real sign-in the critical path of the pilot: under `NODE_ENV=production` the API
refuses the dev persona picker, so today nobody could sign in. The owner decided (2026-12-11):
build A2b **in this repository** (no external IIOS), sign in with **Google (OIDC)**, and let the
org admin, staff/teachers, guardians **and learners** sign in.

Today `services/iios-mock` issues sealed grants through `POST /v1/dev/grants` with no credential;
the membership directory can already be the kernel cluster (ADR-043). OGC itself never decides:
it presents the grant to `/v1/grants/resolve`.

## Decision

1. **IIOS authenticates, OGC relays.** New IIOS endpoint `POST /v1/signin/google` (client-
   authenticated with the existing IIOS client secret) takes a Google **ID token**, verifies it,
   maps the Google identity to a principal, checks membership in the requested org through the
   directory, and returns a grant exactly like the dev path. The API adds a public relay
   `POST /v1/auth/google` (like `/v1/dev/login`); it never sees anything but the grant.
2. **Verification** (in IIOS, `node:crypto`, no new dependency): RS256 signature against Google's
   JWKS (cached, refreshed on unknown `kid`), `iss` ∈ {`accounts.google.com`,
   `https://accounts.google.com`}, `aud` = `OGC_GOOGLE_CLIENT_ID`, `exp` / `iat` with ≤ 60 s skew,
   `email_verified` = true. Anything else → `401 not_signed_in`, no detail.
3. **Identity link, invite first.** IIOS keeps `identity_link(provider, subject, email,
   principal_id, org_id, created_at, linked_by)`. An org admin **invites** a person by email with a
   role; the first sign-in whose verified email matches binds Google's `sub`, and from then on only
   `sub` counts (an email change does not move the account). No invite → `403 not_invited`. No
   self-registration.
4. **First admin** is created on the VM by the owner with an IIOS CLI (`invite --org … --email …
   --role staff --org-admin`); later invites by the org admin (CLI for the pilot, UI later).
5. **Guardians and D-14.** A guardian ↔ learner link is created by a staff principal **other than
   the guardian** (the kernel's p01b self-verification rule); the verifier is recorded. This covers
   the pilot case where the org admin is also a guardian.
6. **Learners (minors).** A learner signs in with their own Google account only after a guardian
   link and the guardian's recorded consent exist. Google accounts of young children are usually
   supervised (Family Link) and may not be allowed to sign in to third-party apps; the pilot
   checks this with the first learner, and if it fails the learner uses OGC through the guardian
   until a center-issued learner login is designed (separate ADR).
7. **Sessions.** Grants live 8 h, no refresh token; sign-out revokes the grant. The Google ID token
   is not stored anywhere.
8. **Staging stays as is.** `OGC_DEV_LOGIN` and `/v1/dev/*` keep working on staging; Google
   sign-in works on both. Production refuses dev login (already enforced).

## Owner prerequisites (outside the repo)

- In the GCP project, an **OAuth client (Web application)** with authorized JavaScript origin
  `https://app.ogc.eduos.vn`; OAuth consent screen with the center's name, a privacy-policy URL,
  scopes `openid email profile` only. While the consent screen is in "Testing", only listed test
  users (≤ 100) can sign in — enough for 15 learners plus guardians and staff.
- The client **id** goes into `/etc/ogc/iios-mock.env` (`OGC_GOOGLE_CLIENT_ID`) and the web build
  reads it from `/v1/health` (it is public). No client secret is needed for ID-token sign-in.
- VM 2 must reach `https://www.googleapis.com/oauth2/v3/certs` (outbound HTTPS).

## Slices (each a PR)

- **A2b-1** IIOS: token verification (tests with a locally generated RSA key and a stub JWKS),
  `identity_link` + invites in the IIOS database, `POST /v1/signin/google`, invite CLI.
- **A2b-2** API relay `/v1/auth/google` + web "Sign in with Google" (Google Identity Services);
  CSP allows `accounts.google.com`; login page shows Google only in production.
- **A2b-3** Guardian link with the D-14 rule, consent record, sign-out/revoke.

## Non-claims

Not a security review. Waived reviews (ADR-046) still apply after the pilot.
