# OGC-ADR-086 — sign in with Microsoft 365 and with an e-mail code (SI-1)

Status: accepted (owner, 2026-12-24).

## Context
SNA uses Office 365, not Gmail: its people cannot use "Sign in with Google". EduOS (the owner's
school system) offers "Continue with Microsoft" and an e-mail code. OGC signs in through IIOS with
an invite-first identity link (ADR-047); Zalo uses one-time link codes (ADR-059).

Owner decisions (24/12): both Microsoft and an e-mail code; codes sent by OGC's own sending service;
Microsoft only for the tenants a school registered; every invited role may use a code.

## Decision
- **Microsoft 365** (OpenID Connect, code flow with PKCE on the `organizations` endpoint; IIOS
  redeems the code with the client secret and checks the ID token: RS256 with Microsoft's JWKS,
  audience, issuer of its own tenant, times, no personal accounts). The account is `tid:oid`.
  The e-mail (UPN) is trusted only for a tenant that the organization registered: another tenant
  can put any e-mail on its users ("nOAuth"). The org admin registers a domain; IIOS reads its
  tenant id from Microsoft's OpenID configuration. Removing it stops Microsoft sign-ins there.
- **E-mail code**: 6 digits, 10 minutes, 5 tries; IIOS keeps an HMAC only. A code is sent only to
  an invited or linked e-mail, and every address gets the same answer (no member discovery).
  One mail a minute and 5 an hour per address, 300 an hour in all. It signs in to the person
  invited with that e-mail, or already linked with it by any provider (the code proves the mailbox
  the invite trusted); two people with one e-mail in one org → no sign-in. Mail through Resend or
  Brevo (env), text with the code only, no organization name. SI-1b (owner 24/12): or through an
  SMTP mailbox — `ogc@eduos.vn` on Google Workspace with an app password (implicit TLS, AUTH PLAIN;
  a small client on node:tls; the password only in IIOS's env).
- Both end like Google: membership from the directory, a learner only with a guardian's consent,
  the same grant; several organizations → a 5-minute sealed ticket to choose.
- A person keeps one sign-in link per organization (as before); the invite is used by the first
  method. E-mail codes still work for a person linked with Google or Microsoft.
- No account is created at sign-in (unlike EduOS).

## Consequences
- Owner: register the Microsoft app (multitenant, Web redirect `/login/microsoft`), a sending
  domain with SPF/DKIM, env for IIOS and API (ops/signin/README.md).
- A school's Microsoft admin may have to approve the app once (admin consent).
