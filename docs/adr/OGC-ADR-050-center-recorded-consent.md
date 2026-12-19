# OGC-ADR-050 — The center records a parent's consent; parents need no account

**Status:** accepted (owner, 19/12/2026) · **Changes:** ADR-047 §6 (learner sign-in gate)

## Context
ADR-047 §6 lets a learner sign in only after a parent gave consent, and A2b-3 made the parent do
that themselves: a Google account invited by the center, a sign-in, the consent page, "I agree".
The owner, 19/12: in Vietnam almost no parent has (or will use) an account for a center's
software. The step blocked the pilot rather than protecting anyone.

## Decision
1. **A staff member records the parent's consent** on the Members page, for one learner, with the
   parent's name, how it was obtained (signed paper form, Zalo message, in person, phone call,
   other) and an optional note such as a form number. IIOS stores it in `iios_consent_record`
   (migration 0006) with who recorded it, when, and the consent-text version current at the time.
2. **A learner signs in with either** a consent recorded by the center **or** one the parent gave
   from their own account (the kernel's `authz.consents`, unchanged).
3. A staff member can **withdraw** a recorded consent; the learner's next sign-in is refused again.
4. The parent role with an account stays for the few parents who want it (owner's choice); their
   own consent still goes through the kernel, and the kernel's rules for what a parent account may
   see are unchanged.

## Consequences
- The kernel SQL is unchanged (hash-pinned). Center-recorded consent lives in the IIOS database
  and is backed up with it.
- Only staff record or withdraw (IIOS checks the caller's grant; the API checks the role too). The
  learner must be a learner of the organization in the kernel.
- The paper form, Zalo message, etc. stay with the center; the record says where to find it.
- This is not legal advice. Vietnam's personal data law (Law 91/2025, Decree 356/2025) asks for a
  parent's consent to process a child's data; it does not require the parent to give it in the
  software. The owner decides the form of the consent with their own advisers.
