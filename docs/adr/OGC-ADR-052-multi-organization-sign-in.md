# OGC-ADR-052: Sign-in to more than one organization

- Status: accepted (owner, 20/12/2026)
- Builds on: ADR-047 (real Google sign-in), ADR-051 (organization wizard)

## Context

Sign-in always targeted the one organization named in the API's `OGC_SIGNIN_ORG_ID`. An
organization prepared in the wizard and provisioned with `org-from-draft.mjs` therefore could
not sign in.

## Decision

1. **The account decides, not the server config.**
   - The browser sends only the Google ID token.
   - IIOS verifies it and lists the organizations this account may enter: a link by its Google
     subject, or an open invite to its e-mail (`IdentityStore.orgsFor`).
   - With a kernel, only organizations the kernel serves count.
   - The result:
     - **none**: `not_invited`;
     - **one**: sign in there, as before. The response now says which organization;
     - **several**: `{ choose: [orgIds] }`. No grant is issued and no invite is consumed.
2. **Choosing.**
   - The API names the choices: the configured organization (`OGC_SIGNIN_ORG_NAME`), else the
     public directory (`public_org`), else none. The configured organization comes first.
   - The web shows the list ("Chọn tổ chức"), with the organization used last time first
     (kept in the browser).
   - It then sends the same token again with `orgId`. IIOS checks membership and consent in
     that organization exactly as before.
3. **Who sees the list.** Only the holder of a valid Google token for that account. It holds
   the account's own organizations and nothing else.
4. `OGC_SIGNIN_ORG_ID/NAME` stay. They name the pilot organization, and `/v1/health` still
   publishes them.

## Consequences

- A second organization can sign in once two things are true:
  - its kernel login has keys: re-run `provision-keys.sh` with `OGC_IIOS_ORG_ALPHA=<pilot>`
    and `OGC_IIOS_ORG_BETA=<new org>`;
  - its first admin is invited (`org-from-draft.mjs … invites`).
- Switching organization means signing out and in again.
- Not in this ADR: an in-app organization switcher, and more than two organizations (the
  kernel has two org logins).
