# OGC-ADR-057 — Self sign-up for a trial

Status: accepted (owner, 20/12/2026)

## Context

Opening a school used to take a VM session. The owner ran `add-org-login.sh`, then
`org-from-draft`, and restarted IIOS. That does not scale to schools that only want to try OGC.

The owner's choices:

- **Approval:** a super admin approves with one click, and the system opens the school with no
  VM step.
- **Sign-up:** the school signs in with Google, then fills in a short form.
- **Trial size:** 14 days, at most 15 learners and 1 center.
- **Expiry:** only warns. Nothing is locked when the trial ends.

## Decision

1. **Sign-up page.** The public page is `/signup`. The Google ID token goes to IIOS at
   `POST /v1/signup/google`. IIOS verifies the token and returns the verified e-mail and Google
   account id; it issues nothing.
   - OGC stores the request as `signup_request` in the OGC Platform organization.
   - Limits: one open request per e-mail or Google account, 5 sign-ups per address per hour, and
     100 per day in total.
   - Super admins get a staff notice for each new request.
2. **Approval.** Approving calls `POST /v1/platform/signups/:id/approve`.
   - It locks the row, then queues `provision_org` in IIOS with the super admin's own grant.
   - IIOS accepts `provision_org` only from an organization that signs in through
     `iios_app_o_platform`.
   - IIOS, not the caller, picks the new organization id and its kernel login
     (`iios_app_o_t` plus 12 hex characters).
   - A second click is refused (`not_pending`).
3. **Opening the school.** The directory worker connects as `bootstrap` and opens the school:
   - **Kernel login:** adds it exactly as `add-org-login.sh` does. It refuses a login that serves
     another organization, maps the login, creates the role, grants `iios_app` (INHERIT TRUE,
     SET FALSE, ADMIN FALSE) and sets the signing key.
   - **Directory:** writes it through `ops/pilot/directory.mjs`, with 1 center (`ctr-<12 hex>`, as center ids are unique across organizations) and 1 admin
     (`adm-<8 hex>`). The ≤ 15 learners rule and the other directory rules apply.
   - **Consent text:** copies the platform organization's current guardian consent text, so the
     school can add learners at once.
   - **Business record:** adds a `biz_customer` row in the platform organization with status
     `trial`, the `dung-thu` plan (0 ₫, 15 learners, 1 center, inactive) and `trial_ends_on` set
     14 days ahead. It also marks the request `provisioned`.
   - **IIOS storage:** stores the login in `iios_kernel_org` in the IIOS database.
   - **Invite:** invites the admin's e-mail.

   Every step can run again safely. If the worker refuses, the platform page shows the request as
   `failed` with the reason, and it can be approved again.
4. **IIOS picks up new schools.** IIOS reads `iios_kernel_org` every 15 s and starts serving new
   organizations without a restart. Organizations in `OGC_IIOS_KERNEL_ORGS_B64` keep working as
   before.
5. **Expiry warning.** `GET /v1/me/trial` tells a school's admins how many days are left, and a
   banner shows it. When the trial ends, nothing is blocked; OGC's team follows up.

## Consequences

- **Secrets in the IIOS database.** The new logins' passwords and signing keys are stored in
  `iios_kernel_org`. Only the IIOS role can read that database, the same trust level as
  `/etc/ogc/iios-mock.env`, and backups contain them. Encrypting them at rest is a follow-up.
- **No consent text, no learners.** A school opened before the platform organization has a
  guardian consent text has none either, and must not enter learners until one is loaded. The
  owner loads the standard text once into the platform organization, with `directory.mjs` `kernel`
  and `iios` for a platform directory that has `consent`.
- **Kernel guard.** The guard (`guard.onboarding_violations()`) is not re-run by the worker. The
  grant shape is the same as `add-org-login.sh`, which passed it.
